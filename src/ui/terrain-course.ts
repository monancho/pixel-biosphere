import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import type { SurfaceFields } from '../core/abiotic-terrain.ts'
import { drainageCourse,ridgeCrossing } from '../core/terrain-transect.ts'
import { bankSpan,reachBed,wetSpans } from '../core/bank-profile.ts'
import { riverWater } from '../core/river-surface.ts'
import { channelAnchor,DETAIL,regionPatch,visitChannelArc } from '../core/region.ts'
import { cellAngles,direction,dot,TAU } from '../core/sphere.ts'
import { skyAt } from '../core/planet-clock.ts'
import { coordinate } from '../core/catchment-sites.ts'
import { type PlanetMaterial,regionWeather } from './environment-material.ts'
import { orbitalSurface } from './orbital-surface.ts'
import { h,button } from './pixels.ts'

type View={a:ContinentalAtlas;t:SurfaceFields;f:EnvironmentFrame;base:PlanetMaterial;hour:number;source:number;clouds:boolean}
const width=320,rows=210
function stationName(a:ContinentalAtlas,path:number[],n:number){
  const i=path[n],next=a.downstream[i]
  if(a.marine[i])return '하구 해역'
  if(a.water[i]===2)return a.closed[i]?'닫힌 호수':'호수'
  if(n===0)return '상류 산지'
  if(next>=0&&a.marine[next])return '하구 입구'
  if(a.rivers.active[i]&&!a.rivers.active[path[n-1]])return '첫 하천'
  if(a.rivers.incoming[i]>=2)return '합류점'
  return a.rivers.active[i]?'본류':'유출 사면'
}
function drawProfile(c:HTMLCanvasElement,points:{distance:number;meters:number}[],units:string,water?:{level:number;intervals:{left:number;right:number}[]}){
  const g=c.getContext('2d')!,w=c.width,h=c.height,min=Math.min(...points.map(p=>p.meters))
  const max=water?min+Math.max(1,(water.level-min)*2.7):Math.max(...points.map(p=>p.meters))
  const interval=water?(max-min<5?.1:1):10,lo=Math.floor(min/interval)*interval,hi=Math.max(lo+interval,Math.ceil(max/interval)*interval)
  const total=points.at(-1)!.distance||1,x=(d:number)=>49+(w-67)*d/total,y=(m:number)=>13+(h-41)*(hi-m)/(hi-lo)
  g.fillStyle='#1d302f';g.fillRect(0,0,w,h);g.font='12px sans-serif'
  for(const m of [lo,(lo+hi)/2,hi]){g.fillStyle='#536660';g.fillRect(48,y(m),w-63,1);g.fillStyle='#dedecb';g.fillText(m.toFixed(interval<1?1:0),4,y(m)+4)}
  g.save();g.beginPath();g.rect(x(0),y(hi),x(total)-x(0),y(lo)-y(hi)+1);g.clip()
  g.beginPath();g.moveTo(x(0),y(lo));for(const p of points)g.lineTo(x(p.distance),y(p.meters))
  g.lineTo(x(total),y(lo));g.closePath();g.fillStyle='#686c56';g.fill()
  g.beginPath();for(const [n,p] of points.entries()){if(n)g.lineTo(x(p.distance),y(p.meters));else g.moveTo(x(p.distance),y(p.meters))}
  g.strokeStyle='#eacb83';g.lineWidth=1.7;g.stroke()
  if(water){g.strokeStyle='#8de5e6';g.lineWidth=2;for(const span of water.intervals){g.beginPath();g.moveTo(x(span.left),y(water.level));g.lineTo(x(span.right),y(water.level));g.stroke()}}
  g.restore()
  g.fillStyle='#e7e3cf';g.fillText('A  0 '+units,45,h-6);g.textAlign='right';g.fillText('B  '+total.toFixed(1)+' '+units,w-10,h-6);g.textAlign='left'
  return lo.toFixed(interval<1?1:0)+'–'+hi.toFixed(interval<1?1:0)+' m'
}
function markSection(c:HTMLCanvasElement,s:{x:number;y:number}[]){
  const g=c.getContext('2d')!,from=s[0],to=s.at(-1)!
  g.save();g.lineWidth=1;g.setLineDash([3,4]);g.strokeStyle='#ffdf8d';g.beginPath();g.moveTo(from.x,from.y);g.lineTo(to.x,to.y);g.stroke()
  g.setLineDash([]);g.font='bold 12px sans-serif'
  for(const [p,text] of [[from,'A'],[to,'B']] as const){g.fillStyle='#27322e';g.fillRect(p.x-7,p.y-8,14,16);g.fillStyle='#ffe0a0';g.fillText(text,p.x-4,p.y+5)}
  g.restore()
}
function markCourse(c:HTMLCanvasElement,a:ContinentalAtlas,path:number[],focus:number,zoom:number){
  const g=c.getContext('2d')!,camera=cellAngles(focus,a.width,a.height),forward=direction(camera.lon,camera.lat),east=direction(camera.lon+Math.PI/2,0),north=direction(camera.lon,camera.lat+Math.PI/2)
  const r=Math.min(c.width*.47,c.height*.46)*(1+(zoom-1)*.775)
  let started=false
  g.save();g.lineWidth=1;g.setLineDash([2,3]);g.strokeStyle='#f3d995';g.beginPath()
  for(const i of path){
    const p=channelAnchor(a,i),v=direction((p.x/a.width-.5)*TAU,(.5-p.y/a.height)*Math.PI)
    if(dot(v,forward)<=0){started=false;continue}
    const x=c.width/2+r*dot(east,v),y=c.height/2-r*dot(north,v)
    if(started)g.lineTo(x,y);else g.moveTo(x,y)
    started=true
  }
  g.stroke();g.restore()
}
export function terrainCourse(view:()=>View|null){
  const root=h('details','sediment-panel terrain-course'),tools=h('div','study-tabs'),body=h('div','bank-body')
  root.append(h('summary','','산지 단면과 하구 경로'),tools,body)
  const sites=h('select'),mode=h('select'),prev=button('상류로','text-btn'),next=button('하류로','text-btn'),size=h('select')
  sites.setAttribute('aria-label','배수 경로 관측점');mode.setAttribute('aria-label','지역 지형 표현');size.setAttribute('aria-label','경로 구면 배율')
  for(const label of ['지표 조명','고도','사면 기울기','지형 음영'])mode.add(new Option(label,label))
  size.add(new Option('구면 확대','3'));size.add(new Option('행성 전체','1'))
  tools.append(prev,sites,next,size,mode)
  const gallery=h('div','bank-gallery'),meta=h('p','formation-meta'),hydro=h('p','study-note')
  function figure(text:string,w:number,hg:number){
    const fig=h('figure'),c=h('canvas'),cap=h('figcaption','',text)
    c.width=w;c.height=hg;c.setAttribute('aria-label',text);fig.append(c,cap);gallery.append(fig);return {c,cap}
  }
  const globe=figure('행성 배수 경로 · 점선은 관측 지점을 연결합니다',320,180),local=figure('지역 지형과 단면선 A–B',width,rows),section=figure('단면 고도 (m)',width,rows)
  body.append(meta,gallery,hydro)
  let atlas:ContinentalAtlas|null=null,source=-1,path:number[]=[],index=0
  let patch:ReturnType<typeof regionPatch>|undefined,line:ReturnType<typeof ridgeCrossing>=[],riverEnds:{x:number;y:number}[]=[],left=0,top=0,cell=-1
  function draw(){
    if(!root.open||root.hidden)return
    const v=view()
    if(!v){body.hidden=true;return}
    const {a,f,hour}=v
    if(atlas!==a||source!==v.source){
      const previous=atlas?.settings.seed===a.settings.seed?path[index]:-1
      atlas=a;source=v.source;path=drainageCourse(a,source);index=Math.max(0,path.indexOf(previous??-1));cell=-1
      sites.replaceChildren(...path.map((_,k)=>new Option((k+1)+' · '+stationName(a,path,k),String(k))))
    }
    body.hidden=path.length===0;tools.hidden=body.hidden
    if(body.hidden)return
    const i=path[index],z=Number(size.value)
    sites.value=String(index);prev.disabled=index===0;next.disabled=index===path.length-1
    if(i!==cell||!patch){
      let anchor=channelAnchor(a,i),dx=0,dy=0
      riverEnds=[]
      if(a.rivers.active[i]&&!a.marine[i]&&a.water[i]!==2&&a.downstream[i]>=0){
        let previous=anchor
        visitChannelArc(a,i,{...anchor,flip:1},(x,y,k)=>{
          if(k===5)previous={x,y}
          if(k===6)anchor={x,y}
          if(k===7){const length=Math.hypot(x-previous.x,y-previous.y)||1;dx=-(y-previous.y)/length;dy=(x-previous.x)/length}
        })
      }
      left=Math.floor(anchor.x*DETAIL-width/2);top=Math.floor(anchor.y*DETAIL-rows/2)
      if(dx||dy)riverEnds=[-bankSpan,bankSpan].map(v=>({x:(anchor.x+v*dx)*DETAIL-left,y:(anchor.y+v*dy)*DETAIL-top}))
      patch=regionPatch(a,left,top,width,rows,false,DETAIL,true)
      if(!riverEnds.length)line=ridgeCrossing(a,patch,left,top,width,rows,DETAIL)
      cell=i
    }
    const camera=cellAngles(i,a.width,a.height)
    orbitalSurface(globe.c,a,f,v.base,camera,z,i,hour,false,v.clouds);markCourse(globe.c,a,path,i,z)
    const g=local.c.getContext('2d')!
    if(mode.selectedIndex===0)g.putImageData(regionWeather(a,v.t,f,patch,left,top,width,DETAIL,hour,1,hour,undefined,v.clouds),0,0)
    else{
      const im=g.createImageData(width,rows)
      const sun=skyAt(f.day,hour).sun
      const eastSun=dot(sun,direction(camera.lon+Math.PI/2,0)),northSun=dot(sun,direction(camera.lon,camera.lat+Math.PI/2))
      const upSun=dot(sun,direction(camera.lon,camera.lat)),eastScale=1/Math.max(.1,Math.abs(Math.cos(camera.lat)))
      let lo=Infinity,hi=-Infinity
      for(const n of patch.height){lo=Math.min(lo,n);hi=Math.max(hi,n)}
      for(let j=0;j<patch.height.length;j++){
        const k=j*4,t=(patch.height[j]-lo)/Math.max(.00001,hi-lo)
        if(mode.selectedIndex===1){im.data[k]=54+t*170;im.data[k+1]=68+t*148;im.data[k+2]=73+t*117}
        else if(mode.selectedIndex===2){im.data[k]=128+Math.tanh(patch.normalEast[j]*4)*105;im.data[k+1]=128+Math.tanh(patch.normalNorth[j]*4)*105;im.data[k+2]=145}
        else{
          // 중립색 사면에 관측점의 태양 방향을 비춘다. 기울기는 판독용으로 확대한다.
          const nx=-patch.normalEast[j]*eastScale*3,ny=-patch.normalNorth[j]*3
          const beam=upSun<=0?0:Math.max(0,(nx*eastSun+ny*northSun+upSun)/Math.hypot(nx,ny,1))
          const shade=45+175*beam
          im.data[k]=shade;im.data[k+1]=shade;im.data[k+2]=shade
        }
        im.data[k+3]=255
      }
      g.putImageData(im,0,0)
    }
    local.cap.textContent=['지역 지형과 단면선 A–B','상대 고도 · 밝을수록 높은 지점','기울기 · 동쪽 오르막은 빨강, 북쪽 오르막은 초록','지형 음영 · 관측점 태양 방향, 중립색, 기울기 강조'][mode.selectedIndex]
    meta.textContent=a.settings.seed+' · '+f.day+'일 · 행성 시각 '+hour.toFixed(2)+' h · '+coordinate(i,a)+' · 경로 '+(index+1)+' / '+path.length
    const downstream=a.downstream[i]
    if(f.planet?.sections&&riverEnds.length){
      const bed=reachBed(a,i),{stage,shift,datum}=riverWater(a,f,hour).section(i,.5),spans=wetSpans(bed.middle,stage)
      const lateralPx=(v:number)=>(v+bankSpan)*DETAIL
      const points=Array.from(bed.middle.floor,(m,k)=>({distance:2*bankSpan*DETAIL*k/(bed.middle.floor.length-1),meters:datum+shift+m}))
      markSection(local.c,riverEnds)
      section.cap.textContent='A–B 하상 고도 · '+drawProfile(section.c,points,'px',{level:datum+shift+stage,intervals:spans.map(s=>({left:lateralPx(s.left),right:lateralPx(s.right)}))})+' · 수위 주변 확대, 청록선은 수면'
      const widthPx=spans.reduce((sum,s)=>sum+s.right-s.left,0)*DETAIL
      const end=cellAngles(downstream,a.width,a.height),km=6371*Math.acos(Math.min(1,Math.max(-1,dot(direction(camera.lon,camera.lat),direction(end.lon,end.lat)))))
      const grade=(bed.start.datum-bed.end.datum)/Math.max(.001,km)
      const grains=f.planet.grains?.thickness,at=3*i,total=grains?grains[at]+grains[at+1]+grains[at+2]:0
      hydro.textContent='구간 중간 단면 · 물이 덮인 폭 '+widthPx.toFixed(1)+' px (한 칸 64 px) · 중심 수심 '+stage.toFixed(2)+' m · 하상 낙차 '+grade.toFixed(2)+' m/km · 일 유량 지수 '+f.flow[i].toFixed(2)+(total>0?' · 모래층 비율 '+Math.round(100*grains![at+1]/total)+'%':'')+' · 퇴적에 따른 하상 변화 '+shift.toFixed(3)+' m'+(spans.length>1?' · 드러난 둔덕을 사이에 둔 물길 '+spans.length+'개':'')
    }else{
      markSection(local.c,line);section.cap.textContent='A–B 기준 지형 고도 · '+drawProfile(section.c,line.map(p=>({distance:p.km,meters:p.meters})),'km')
      hydro.textContent=a.marine[i]?'경로가 바다에 도달한 지점입니다.':a.water[i]===2?'호수 저류 구간입니다.':'상류 사면을 따라 첫 하천으로 물이 모이는 구간입니다.'
    }
  }
  sites.onchange=()=>{index=Number(sites.value);draw()};prev.onclick=()=>{index--;draw()};next.onclick=()=>{index++;draw()}
  size.onchange=mode.onchange=root.ontoggle=draw
  return {root,draw}
}
