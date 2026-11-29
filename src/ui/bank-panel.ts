import { reachStations } from '../core/reach-stations.ts'
import { lithologies } from '../core/geologic-history.ts'
import { driftOverlay } from './river-drift.ts'
import { salinityReading,surfaceVelocity,riverMaterial } from '../core/water-reading.ts'
import EnvironmentWorker from '../environment-worker.ts?worker&inline'
import type { EnvReply } from '../environment-worker.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { elevationMeters,type SurfaceFields } from '../core/abiotic-terrain.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import { channelAnchor,nearestImage,regionCell,regionPatch,visitChannelArc } from '../core/region.ts'
import { bankSpan,reachBed,wetSpans,sectionFootprint } from '../core/bank-profile.ts'
import { riverWater } from '../core/river-surface.ts'
import { coordinate } from '../core/catchment-sites.ts'
import { regionWeather,fieldAt } from './environment-material.ts'
import { h,button } from './pixels.ts'

type View={a:ContinentalAtlas;original:ContinentalAtlas;t:SurfaceFields;f:EnvironmentFrame;hour:number;mouth:number;clouds:boolean}
function comparisonSite(a:ContinentalAtlas,mouth:number,river:boolean){
  if(a.settings.seed==='솔바람'&&a.width===256&&a.height===128&&a.settings.seaRatio===.70&&a.settings.terrainVersion===8)return river?6721:7231
  if(!river||mouth<0)return mouth
  const near=a.rivers.primary[mouth],up=near>=0?a.rivers.primary[near]:-1
  return up>=0?up:near
}
const variants=[['갈수',.30],['현재 저류량',1],['홍수',4]] as const
function stationAt(a:ContinentalAtlas,i:number,k:number){
  const p=channelAnchor(a,i);let point=p
  if(k)visitChannelArc(a,i,{...p,flip:1},(x,y,j)=>{if(j===k)point={x,y}})
  return {i,along:k/12,p:point,s:k?reachBed(a,i).middle:reachBed(a,i).start}
}
function tideBounds(f:EnvironmentFrame,mouth:number){
  const records=f.planet!.hours
  let low=0,high=0
  for(let k=1;k<records.length;k++){
    if(records[k].tide[mouth]<records[low].tide[mouth])low=k
    if(records[k].tide[mouth]>records[high].tide[mouth])high=k
  }
  return [low,high]
}
function profilePlot(s:ReturnType<typeof stationAt>,water:ReturnType<typeof riverWater>[],scale:number){
  const v=water.map(w=>w.section(s.i,s.along).stage),c=h('canvas','bank-profile')
  c.width=250;c.height=95
  const ctx=c.getContext('2d')!,w=c.width,height=c.height,highest=Math.max(.7,Math.max(...v)*1.2)
  const y=(level:number)=>height-12-Math.min(1.06,level/highest)*(height-20)
  ctx.fillStyle='#263731';ctx.fillRect(0,0,w,height)
  const floor=s.s.floor
  ctx.beginPath();ctx.moveTo(0,height)
  for(let i=0;i<floor.length;i++)ctx.lineTo(i/(floor.length-1)*w,y(floor[i]))
  ctx.lineTo(w,height);ctx.closePath();ctx.fillStyle='#a48c6b';ctx.fill()
  const colors=['#d5c88c','#85d1cb','#78acd5']
  for(let j=v.length-1;j>=0;j--){
    ctx.strokeStyle=colors[j];ctx.lineWidth=2;ctx.beginPath()
    for(const span of wetSpans(s.s,v[j])){
      ctx.moveTo((.5+span.left/(2*bankSpan))*w,y(v[j]));ctx.lineTo((.5+span.right/(2*bankSpan))*w,y(v[j]))
    }
    ctx.stroke()
  }
  const at=sectionFootprint(s.s,v[1])
  c.setAttribute('aria-label','현재 수위에서 왼쪽 '+(at[0]*scale).toFixed(1)+'픽셀, 오른쪽 '+(at[1]*scale).toFixed(1)+'픽셀')
  return c
}
export function bankPanel(view:()=>View|null,go:(cell:number)=>void,photo:(i:number)=>void){
  const root=h('details','sediment-panel bank-panel'),summary=h('summary','','하구·강 비교판'),body=h('div','bank-body')
  const tools=h('div','study-tabs'),scene=button('물의 양 비교','text-btn'),tides=button('조위 비교','text-btn'),prev=button('PB6와 비교','text-btn'),reference=button('15일 지점 남중','text-btn'),jump=button('하구 지역 확대','text-btn')
  const optics=button('맑은 물 / 토사 유입','text-btn'),motion=button('표면 흐름 재생','text-btn')
  const scale=h('select');scale.setAttribute('aria-label','비교판 공통 배율')
  for(const n of [1,2,3])scale.add(new Option(n+'배',String(n)))
  const station=h('select');station.setAttribute('aria-label','비교판 관측 지점')
  station.add(new Option('하구','mouth'));station.add(new Option('연결된 본류','river'))
  tools.append(optics,scene,tides,station,scale,motion,reference,jump,prev);root.append(summary,tools,body);root.hidden=true
  let mode:'volume'|'versions'|'tides'|'optics'='optics',worker:Worker|null=null,old:EnvironmentFrame|null=null,base:ContinentalAtlas|null=null,ticket=0,pending=0,error=''
  let cacheAtlas:ContinentalAtlas|null=null,patchCache=new Map<string,ReturnType<typeof regionPatch>>(),key=''
  let legacyTerrain:SurfaceFields|undefined
  let reachChoices:Record<string,number>={}
  let animation=0,playing=false,painters:((dt:number)=>void)[]=[]
  function pause(){playing=false;cancelAnimationFrame(animation);motion.textContent='표면 흐름 재생';motion.setAttribute('aria-label',motion.textContent)}
  motion.onclick=()=>{
    if(playing){pause();return}
    playing=true;motion.textContent='표면 흐름 멈춤';motion.setAttribute('aria-label',motion.textContent)
    let last=performance.now()
    function tick(now:number){
      if(!playing||!root.open||root.hidden||!root.isConnected){pause();return}
      const dt=(now-last)/1000
      if(dt>0){painters.forEach(paint=>paint(Math.min(.12,dt)));last=now}
      animation=requestAnimationFrame(tick)
    }
    animation=requestAnimationFrame(tick)
  }
  scale.onchange=station.onchange=()=>{key='';patchCache.clear();draw()}
  function patch(a:ContinentalAtlas,x:number,y:number,w:number,z:number,d:number){
    const id=[a.settings.terrainVersion,x,y,w,z,d].join('/')
    let value=patchCache.get(id)
    if(!value){value=regionPatch(a,x,y,w,z,false,d,true);patchCache.set(id,value)}
    return value
  }
  function cancel(){worker?.terminate();worker=null;pending=0}
  function legacy(v:View){
    if(!worker){
      const active=worker=new EnvironmentWorker()
      active.onerror=e=>{error='PB6 비교 계산 오류 · '+e.message;cancel();draw()}
      active.onmessage=({data}:MessageEvent<EnvReply>)=>{
        if(worker!==active)return
        if(data.type==='terrain'){base=data.atlas??null;legacyTerrain=data.terrain;return}
        if(data.type==='error'){error=data.message;cancel();draw();return}
        if(data.type!=='frame'||data.id!==ticket)return
        old=data.frame;pending=0;key='';patchCache.clear();draw()
      }
      active.postMessage({type:'historical',settings:{...v.original.settings,terrainVersion:6}})
    }
    if(old?.day!==v.f.day&&pending!==v.f.day){pending=v.f.day;worker.postMessage({type:'date',id:++ticket,day:pending})}
  }
  function draw(){
    if(!root.open||root.hidden)return
    const v=view()
    if(!v){body.replaceChildren(h('p','','관측일 자료를 계산하고 있습니다.'));return}
    const {a,f,t,mouth,hour,clouds}=v
    if(a!==cacheAtlas){
      cacheAtlas=a;key='';patchCache.clear()
      const old=station.value
      reachChoices=reachStations(a,mouth)
      station.replaceChildren(new Option('하구','mouth'),new Option('연결된 본류','river'),...Object.keys(reachChoices).map(name=>new Option(name,name)))
      station.value=old in reachChoices||old==='river'?old:'mouth'
    }
    if(mode==='versions'&&old?.day!==f.day&&!error)legacy(v)
    const id=[f.day,hour,mode,station.value,scale.value,v.clouds,old?.day,error].join('/')
    if(id===key)return
    key=id;painters=[];body.replaceChildren()
    scene.setAttribute('aria-pressed',String(mode==='volume'));tides.setAttribute('aria-pressed',String(mode==='tides'));prev.setAttribute('aria-pressed',String(mode==='versions'))
    const site=reachChoices[station.value]??comparisonSite(a,mouth,station.value==='river')
    const last=site>=0&&!a.marine[site]&&a.rivers.active[site]?site:mouth>=0?a.rivers.primary[mouth]:-1
    const up=last>=0?a.rivers.primary[last]:-1
    if(last<0||a.downstream[last]<0){body.append(h('p','','이 하구에는 단면을 표시할 하천 구간이 없습니다.'));return}
    const stations=[...(up<0?[]:[stationAt(a,up,6)]),stationAt(a,last,0),stationAt(a,last,6)]
    const d=128*Number(scale.value),w=320,rows=182,center=channelAnchor(a,site),x=Math.floor(center.x*d-w/2),y=Math.floor(center.y*d-rows/2)
    const note=h('p','study-note',a.settings.seed+' · 격자 #'+site+' · '+coordinate(site,a)+' · '+f.day+'일 · '+Math.floor(hour)+'시 '+String(Math.floor(hour*60)%60).padStart(2,'0')+'분')
    const gallery=h('div','bank-gallery'),read=h('output','bank-pick')
    body.append(note,gallery,read)
    const waters=variants.map(([,factor])=>riverWater(a,f,hour,factor))
    function map(atlas:ContinentalAtlas,frame:EnvironmentFrame,factor:number,label:string,seaHour=hour,viewHour=hour,sediment?:number,terrain=t){
      const p=patch(atlas,x,y,w,rows,d),fig=h('figure'),c=h('canvas')
      c.width=w;c.height=rows;c.setAttribute('aria-label',label+' 하구 지도')
      const ctx=c.getContext('2d')!;ctx.putImageData(regionWeather(atlas,terrain,frame,p,x,y,w,d,viewHour,factor,seaHour,sediment,clouds),0,0)
      ctx.font='bold 11px sans-serif'
      stations.forEach((s,i)=>{const n=nearestImage(a,s.p,center),px=n.x*d-x,py=n.y*d-y
        ctx.strokeStyle='#fff3cb';ctx.strokeRect(Math.round(px)-2,Math.round(py)-2,4,4);ctx.fillStyle='#24352c';ctx.fillRect(px+4,py-12,11,13);ctx.fillStyle='#fff3cb';ctx.fillText(String(i+1),px+6,py-2)})
      if(p.bank){
        const hyd=riverWater(atlas,frame,viewHour,factor,seaHour),speed=surfaceVelocity(atlas,frame,viewHour)
        if(mode!=='versions')painters.push(driftOverlay(c,atlas,frame,p,x,y,d,viewHour,factor,seaHour))
        c.onclick=e=>{const rect=c.getBoundingClientRect(),px=Math.min(w-1,Math.max(0,Math.floor((e.clientX-rect.left)*w/rect.width))),py=Math.min(rows-1,Math.max(0,Math.floor((e.clientY-rect.top)*rows/rect.height)))
          const v=hyd.pixel(p,py*w+px,regionCell(atlas,(x+px+.5)/d,(y+py+.5)/d))
          const cell=regionCell(atlas,(x+px+.5)/d,(y+py+.5)/d),n=py*w+px
          const i=v.kind===3?v.owner:p.bank!.neighbor[n]>=0&&v.kind?p.bank!.neighbor[n]:cell
          const ocean=frame.planet?.oceanHours
          const drift=v.kind===3?speed(i,v.depth):v.kind===1?(ocean?Math.hypot(fieldAt(ocean,'driftEast',i,seaHour),fieldAt(ocean,'driftNorth',i,seaHour)):Math.hypot(frame.planet!.currentEast[i],frame.planet!.currentNorth[i])):0
          const bed=v.owner>=0&&Number.isFinite(p.bank!.access[n])?riverMaterial(atlas,frame,v.owner,p.bank!.along[n],p.bank!.lateral[n]):v.kind===1?'해저 퇴적층':atlas.geology?lithologies[atlas.geology.lithology[cell]].name:['결정질 기반암','퇴적분지 표층','변성대 표층','화산대 표층'][atlas.province[cell]]
          read.textContent=label+' · '+viewHour.toFixed(2)+'시 · '+['노출','바다','호수','하천'][v.kind]+' · 바닥 '+bed+' ('+v.bed.toFixed(3)+' m) · 수심 '+v.depth.toFixed(3)+' m · 표면 속도 '+drift.toFixed(3)+' m/s · 토사 지수 '+(sediment??frame.sediment[i]).toFixed(3)+(sediment===undefined?' (일 마감)':' (통제 입력)')+(v.kind?' · 염분 '+salinityReading(frame,i,viewHour):'')}
      }
      fig.append(c,h('figcaption','',label));gallery.append(fig);return c
    }
    optics.setAttribute('aria-pressed',String(mode==='optics'));motion.hidden=mode==='versions'
    if(mode==='optics'){
      map(a,f,1,'맑은 물',hour,hour,0);map(a,f,1,'토사 유입',hour,hour,.85)
      body.append(h('p','study-note','통제 실험 · 같은 바닥·수위·빛에서 부유 토사 지수만 0과 0.85로 바꿉니다. 표면 흐름 재생은 양쪽에 같은 시간 배율로 표류 표지를 띄웁니다.'))
    }else if(mode==='versions'){
      if(!old||old.day!==f.day||!base){body.append(h('p','study-note',error||'같은 날의 PB6 물과 조위를 계산하고 있습니다.'));return}
      const route=old.planet?.routing,change=old.planet!.bedChange
      const original=route?{...base,...route,elevation:Float32Array.from(base.elevation,(z,i)=>{const m=elevationMeters(z)+change[i];return m/(m<0?5500:4800)})}:base
      map(original,old,1,'PB6 · 기존 하상',hour,hour,undefined,legacyTerrain);map(a,f,1,'PB'+a.settings.terrainVersion+' · 비대칭 강둑')
    }else if(mode==='tides'){
      const [low,high]=tideBounds(f,mouth)
      const maps:HTMLCanvasElement[]=[]
      for(const [kind,k] of [['저조',low],['고조',high]] as const){
        const level=f.planet!.hours[k].tide[mouth]
        maps.push(map(a,f,1,kind+' · '+k*3+'시 · '+level.toFixed(2)+' m',k*3,k*3))
      }
      const p=patch(a,x,y,w,rows,d),ebb=riverWater(a,f,low*3),flood=riverWater(a,f,high*3)
      const fig=h('figure'),mask=h('canvas');mask.width=w;mask.height=rows
      mask.setAttribute('aria-label','저조와 고조 사이 물가 변화')
      const ctx=mask.getContext('2d')!;ctx.drawImage(maps[1],0,0)
      const overlay=ctx.getImageData(0,0,w,rows);let submerged=0,exposed=0
      for(let j=0;j<w*rows;j++){
        const cell=regionCell(a,(x+j%w+.5)/d,(y+Math.floor(j/w)+.5)/d)
        const before=ebb.pixel(p,j,cell).kind>0,after=flood.pixel(p,j,cell).kind>0
        if(before===after)continue
        if(after)submerged++;else exposed++
        overlay.data.set(after?[251,201,104,255]:[203,155,226,255],4*j)
      }
      ctx.putImageData(overlay,0,0)
      const label='황금색 · 새로 잠긴 '+submerged+' px'+(exposed?' / 보라색 · 드러난 '+exposed+' px':'')
      fig.append(mask,h('figcaption','',label));gallery.append(fig)
      body.append(h('p','study-note','이날 3시간 간격으로 관측한 바다 수위 중 가장 낮은 값과 높은 값입니다. 실제 시각 비교 · 각 관측 시각의 수위·조명·하천 저류량을 함께 읽습니다.'))
    }else{
      for(const [name,factor] of variants)map(a,f,factor,name+' · '+factor+'배')
      body.append(h('p','study-note','같은 시각의 하천 저류량만 0.3배·1배·4배로 바꾼 비교입니다. 호수 수면과 해안 조위는 고정합니다. 지도를 누르면 바닥과 수심을 읽을 수 있습니다.'))
    }
    let lake=last
    while(lake>=0&&a.water[lake]!==2)lake=a.rivers.primary[lake]
    if(lake>=0){
      const level=waters[1].node(lake).level,sill=elevationMeters(a.spill[lake])
      body.append(h('p','study-note','상류 호수 · 수면 '+level.toFixed(2)+' m · 넘침점 '+sill.toFixed(2)+' m · '+(level>sill?'넘침점 위':'넘침점 아래')))
    }
    if(mode!=='versions')body.append(h('p','study-note','표류 표지는 기본 배율에서 1 m/s당 초당 36픽셀로 확대해 보여줍니다. 수심과 유속의 숫자는 모형 단위입니다.'))
    const profiles=h('div','bank-gallery')
    stations.forEach((s,i)=>{
      const fig=h('figure'),stage=waters[1].section(s.i,s.along),widths=sectionFootprint(s.s,stage.stage)
      fig.append(h('figcaption','',String(i+1)+' · '+(up<0?['구간 입구','구간 중앙']:['상류 쪽','구간 입구','구간 중앙'])[i]),profilePlot(s,waters,d),h('small','','현재 좌우 폭 '+(widths[0]*d).toFixed(1)+' / '+(widths[1]*d).toFixed(1)+' px · 중심 수심 '+stage.stage.toFixed(3)+' m'))
      if(mode==='volume'){
        const widthAt=(w:ReturnType<typeof riverWater>)=>sectionFootprint(s.s,w.section(s.i,s.along).stage).map(z=>(z*d).toFixed(1)).join(' / ')
        fig.append(h('small','','갈수 좌·우 '+widthAt(waters[0])+' px · 증수 좌·우 '+widthAt(waters[2])+' px'))
      }
      profiles.append(fig)
    })
    body.append(profiles,h('p','study-note','좌우 폭은 위 지도의 원본 픽셀로 환산했습니다. 단면의 황토·청록·파란 선은 각각 갈수·현재·홍수 수위입니다.'))
  }
  optics.onclick=()=>{mode='optics';cancel();draw()}
  tides.onclick=()=>{mode='tides';cancel();draw()}
  scene.onclick=()=>{mode='volume';cancel();draw()};prev.onclick=()=>{mode='versions';pause();error='';key='';draw()}
  reference.onclick=()=>{const v=view();if(v){const site=reachChoices[station.value]??comparisonSite(v.a,v.mouth,station.value==='river');if(site>=0)photo(site)}};jump.onclick=()=>{const v=view();if(v&&v.mouth>=0){root.open=false;go(v.mouth)}}
  root.ontoggle=()=>{if(root.open){key='';draw()}else {cancel();pause();painters=[]}}
  function close(){root.open=false;cancel();pause();painters=[]}
  return {root,draw,close,setAtlas(a:ContinentalAtlas|null){close();root.hidden=(a?.settings.terrainVersion??0)<7;old=null;base=null;key='';error='';mode='optics';station.value='mouth';scale.value='1';patchCache.clear()}}
}
