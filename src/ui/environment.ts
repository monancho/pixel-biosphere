import { lithologies } from '../core/geologic-history.ts'
import { terrainCourse } from './terrain-course.ts'
import { habitatPanel } from './habitat-panel.ts'
import { potentialPanel } from './potential-panel.ts'
import { floraTransect } from './flora-transect.ts'
import { lakeStorageAt } from '../core/habitat-surface.ts'
import { riverWater } from '../core/river-surface.ts'
import { marineSectionPanel } from './marine-section.ts'
import { oceanIceAt } from '../core/ocean-column.ts'
import { physicalPanel } from './physical-panel.ts'
import { regimePanel } from './regime-panel.ts'
import { feedbackPanel } from './feedback-panel.ts'
import { exchangePanel } from './exchange-panel.ts'
import { bankPanel } from './bank-panel.ts'
import { sedimentPanel } from './sediment-panel.ts'
import { skyAt } from '../core/planet-clock.ts'
import { salinityReading,waterSample,formatSalinity } from '../core/water-reading.ts'
import { hourValue } from '../core/planet-model.ts'
import { floodVolumesAt } from '../core/floodplain-observation.ts'
import { orbitalSurface } from './orbital-surface.ts'
import { columnReading,viewAtmosphere } from './atmosphere-light.ts'
import EnvironmentWorker from '../environment-worker.ts?worker&inline'
import type { EnvReply } from '../environment-worker.ts'
import { environmentAt,type EnvironmentFrame } from '../core/abiotic.ts'
import { elevationMeters,type SurfaceFields } from '../core/abiotic-terrain.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import { cellAngles,direction,dot,mod,TAU } from '../core/sphere.ts'
import { regionCell,regionPatch,channelAnchor,DETAIL } from '../core/region.ts'
import { rockGroups } from '../core/tectonics.ts'
import { drawGlobe,pickGlobe,surfaceLight,type GlobeCamera } from './globe.ts'
import { envLayers,envLegends,fieldAt,environmentTexture,regionWeather,type EnvLayer,type PlanetMaterial } from './environment-material.ts'
import { riverRegion } from './river-region.ts'
import type { FieldObservation } from '../core/field-weather.ts'
import { h,button } from './pixels.ts'
import { lastEnvironmentDay,rememberEnvironmentDay,lastEnvironmentRule,rememberEnvironmentRule } from '../environment-date.ts'
import type { ObservationRule } from '../core/observation-rule.ts'

function location(a:ContinentalAtlas,i:number){
  const p=cellAngles(i,a.width,a.height)
  const angle=(v:number,pos:string,neg:string)=>(Math.abs(v)*180/Math.PI).toFixed(1)+'°'+(v<0?neg:pos)
  return angle(p.lat,'N','S')+' · '+angle(p.lon,'E','W')
}
const num=(x:number,d=1)=>(Math.abs(x)<.5*10**(-d)?0:x).toLocaleString('ko-KR',{maximumFractionDigits:d})
const dayLabel=(day:number)=>Math.floor((day-1)/360)+1+'년 '+((day-1)%360+1)+'일'
function slopeSites(a:ContinentalAtlas,t:SurfaceFields,f:EnvironmentFrame){
  let score=0,places:Record<string,number>={}
  for(let i=0;i<a.water.length;i++)if(!a.marine[i]&&t.elevation[i]>350){
    const u=f.east[i],v=f.north[i],max=Math.max(Math.abs(u),Math.abs(v))
    if(max<1)continue
    const dx=Math.round(u/max),dy=-Math.round(v/max),x=i%a.width,y=Math.floor(i/a.width)
    const up=regionCell(a,x-dx,y-dy),down=regionCell(a,x+dx,y+dy)
    if(a.marine[up]||a.marine[down]||f.lift[up]<=0||f.lift[down]>=0)continue
    const relief=Math.min(t.elevation[i]-t.elevation[up],t.elevation[i]-t.elevation[down])
    const value=relief*(f.lift[up]-f.lift[down])
    if(value>score){score=value;places={'바람받이 사면':up,'능선':i,'바람그늘 사면':down}}
  }
  return places
}
export function environmentView(baseTexture:(current:ContinentalAtlas)=>PlanetMaterial,onEcology:(i:number)=>void,
  onWalk:(point:{x:number;y:number},observation?:FieldObservation)=>void){
  const root=h('section','env-view');root.hidden=true
  const bar=h('div','formation-tools env-tools'),layer=h('select'),projection=button('평면 지도','text-btn')
  layer.setAttribute('aria-label','환경 관측층')
  for(const [value,name] of Object.entries(envLayers))layer.add(new Option(name,value))
  const detail=button('이 지점 지역 확대','text-btn'),compare=button('여름·겨울 비교','text-btn')
  const magnify=button('구면 확대','text-btn')
  for(const b of [detail,projection,magnify]){b.removeAttribute('aria-label');b.removeAttribute('title')}
  const play=button('7일 재생','text-btn'),previous=button('전날','text-btn'),next=button('다음 날','text-btn'),dayInput=h('input')
  dayInput.type='range';dayInput.min='1';dayInput.max='360';dayInput.step='1';dayInput.setAttribute('aria-label','환경 관측일')
  const yearLabel=h('label','','관측 연도 '),yearInput=h('input')
  yearInput.type='number';yearInput.min='1';yearInput.step='1';yearInput.value='1';yearLabel.append(yearInput)
  const current=h('output'),status=h('span','env-status');status.setAttribute('role','status')
  const time=h('div','formation-time env-time');time.append(previous,play,next,yearLabel,dayInput,current,status)
  const clock=h('div','formation-tools env-clock'),hourSlider=h('input'),spin=button('자전 재생','text-btn'),clockText=h('output')
  hourSlider.type='range';hourSlider.min='0';hourSlider.max='23.99';hourSlider.step='.01';hourSlider.setAttribute('aria-label','행성 시각')
  const cloudToggle=h('input'),cloudLabel=h('label'),anchor=h('input'),anchorLabel=h('label')
  cloudToggle.type=anchor.type='checkbox';cloudToggle.checked=true
  cloudLabel.append(cloudToggle,' 구름');anchorLabel.append(anchor,' 우주 고정 시점')
  const scale=h('input'),scaleLabel=h('label');scale.type='range';scale.min='1';scale.max='6';scale.step='.025';scale.value='1';scale.setAttribute('aria-label','구면 배율');scaleLabel.append('확대 ',scale)
  const moonDisc=h('canvas');moonDisc.width=moonDisc.height=22;moonDisc.setAttribute('role','img');moonDisc.style.imageRendering='pixelated'
  const noon=button('지점 남중','text-btn')
  clock.append(spin,hourSlider,clockText,moonDisc,noon,cloudLabel,anchorLabel,scaleLabel)
  const ruleSelect=h('select'),ruleLabel=h('label','','달력 계산 ')
  ruleSelect.add(new Option('토양·모래·범람원 연결','floodplain-v1'))
  ruleSelect.add(new Option('기존 PB9','pb9'))
  ruleSelect.setAttribute('aria-label','달력 계산 규칙');ruleLabel.append(ruleSelect)
  compare.classList.add('env-date-tool');ruleLabel.classList.add('env-date-tool');scaleLabel.classList.add('env-scale')
  bar.append(layer,projection,magnify,detail,compare,ruleLabel)
  const grid=h('div','formation-layout'),main=h('div','formation-main'),fig=h('figure','formation-scene'),map=h('canvas','formation-map'),cap=h('figcaption')
  map.tabIndex=0;map.setAttribute('aria-label','환경 지도. 드래그로 행성을 회전하고 클릭이나 방향키로 지점을 선택합니다.')
  fig.append(map,cap)
  const legend=h('p','formation-legend'),stations=h('div','formation-shortcuts'),flanks=h('div','formation-shortcuts')
  const comparison=h('section','env-compare');comparison.hidden=true
  main.append(fig,legend,stations,flanks,comparison)
  const side=h('aside','formation-side'),point=h('p','formation-meta'),stats=h('dl'),siteTitle=h('h3','','지점 관찰')
  side.append(siteTitle,point,stats);grid.append(main,side)
  const region=riverRegion(i=>{focus=i;siteName='';inspect()},()=>{region.root.hidden=true;grid.hidden=false;layer.value='flow';render()},()=>onEcology(focus),point=>{
    stop();stopClock();onWalk(point,a&&f?{atlas:a,frame:f,hour}:undefined)
  })
  const study=sedimentPanel(i=>{select(i,'퇴적 관측 단면',true);openRegion()})
  const banks=bankPanel(()=>a&&sourceAtlas&&t&&f?{a,original:sourceAtlas,t,f,hour,clouds:cloudToggle.checked,mouth:sites['하구']??-1}:null,
    i=>{select(i,'하구',true);openRegion()},i=>{stopClock();select(i,'비교 관측 지점',true);photoDay=true;setDate(15)})
  const physical=physicalPanel(()=>a&&sourceAtlas&&f?{a,source:sourceAtlas,f,i:focus}:null,(i,name)=>select(i,name,true))
  const course=terrainCourse(()=>a&&t&&f?.planet&&base?{a,t,f,base,hour,source:sites['상류 산지']??-1,clouds:cloudToggle.checked}:null)
  const habitat=habitatPanel(i=>select(i,'',true))
  const localPlants=floraTransect(),plants=potentialPanel(i=>select(i,'',true),()=>localPlants.walk())
  localPlants.root.hidden=true;grid.append(plants.root,localPlants.root)
  const shoreSection=marineSectionPanel(()=>a&&f?.planet?{a,f,hour}:null)
  const mobileMap=h('div','env-mobile-map')
  const regimes=regimePanel(),feedback=feedbackPanel(),exchange=exchangePanel()
  root.append(bar,mobileMap,time,clock,habitat.root,exchange.root,feedback.root,regimes.root,course.root,shoreSection.root,physical.root,banks.root,study.root,grid,region.root)
  const narrow=window.matchMedia('(max-width:720px)')
  function placeMap(){if(narrow.matches)mobileMap.append(fig);else main.prepend(fig)}
  narrow.addEventListener('change',placeMap);placeMap()
  let a:ContinentalAtlas|null=null,t:SurfaceFields|null=null,f:EnvironmentFrame|null=null,base:PlanetMaterial|null=null
  let texture:ImageData|null=null,light:ReturnType<typeof surfaceLight>|undefined,worker:Worker|null=null
  let id=0,focus=0,day=1,wanted=1,remaining=0,timer=0,flat=false,zoom=1,siteName='',key=''
  let camera:GlobeCamera={lon:0,lat:0},sites:Record<string,number>={},flankDay=0
  let task:'date'|'summer'|'winter'='date',summer:EnvironmentFrame|null=null,winter:EnvironmentFrame|null=null
  let showCompare=false,busy=false
  let route:Uint8Array|null=null
  let openEstuary=window.location.hash==='#estuary'
  let photoDay=false,comparisonKey='',hour=0,clockTimer=0,anchorHour=0,autoHour=false,routeEpoch=0
  let sourceAtlas:ContinentalAtlas|null=null,rule:ObservationRule='pb9'
  let plantTexture:ImageData|null=null
  let keepView:{cell:number;name:string;camera:GlobeCamera}|undefined
  const floodLayer=Array.from(layer.options).find(o=>o.value==='floodplain')!
  function applyRule(value:ObservationRule){
    rule=value;ruleSelect.value=value;floodLayer.hidden=value!=='floodplain-v1'
    if(floodLayer.hidden&&layer.value==='floodplain')layer.value='surface'
    if((a?.settings.terrainVersion??0)>=9)rememberEnvironmentRule(key,value)
  }
  ruleSelect.onchange=()=>{
    if(!sourceAtlas)return
    keepView={cell:focus,name:siteName,camera:{...camera}}
    stop();stopClock();worker?.terminate();worker=null;id++
    a=sourceAtlas;f=null;routeEpoch=0;base=null;texture=null;summer=winter=null;comparisonKey='';flankDay=0
    stats.replaceChildren();flanks.replaceChildren();region.setAtlas(a);comparison.hidden=true
    applyRule(ruleSelect.value==='floodplain-v1'?'floodplain-v1':'pb9')
    rememberEnvironmentDay(key,day+Math.round(hour*3600)/86400)
    open()
  }
  function stopClock(){cancelAnimationFrame(clockTimer);clockTimer=0;spin.textContent='자전 재생';spin.setAttribute('aria-label','자전 재생')}
  function actualCamera(){return anchor.checked&&a?.orbital?{...camera,lon:camera.lon-(hour-anchorHour)*TAU/22.5}:camera}
  function remember(){rememberEnvironmentDay(key,a?.orbital?day+Math.round(hour*3600)/86400:day)}
  function showHour(){
    hourSlider.value=String(hour)
    const sky=skyAt(day,hour),alpha=1-2*sky.illuminated,lateral=(sky.phase<.5?1:-1)*Math.sqrt(Math.max(0,1-alpha*alpha))
    const ctx=moonDisc.getContext('2d')!;ctx.clearRect(0,0,22,22)
    for(let y=0;y<22;y++)for(let x=0;x<22;x++){
      const u=(x-10.5)/10,v=(y-10.5)/10,z=1-u*u-v*v;if(z<0)continue
      ctx.fillStyle=u*lateral-Math.sqrt(z)*alpha>0?'#e3dfb8':'#52616b';ctx.fillRect(x,y,1,1)
    }
    moonDisc.setAttribute('aria-label','달의 밝은 면 '+Math.round(100*sky.illuminated)+'%')
    const minutes=Math.floor(hour*60+.00001);clockText.textContent=String(Math.floor(minutes/60)).padStart(2,'0')+'시 '+String(minutes%60).padStart(2,'0')+'분'
  }
  function atHour(v:number){
    hour=Math.max(0,Math.min(23.99,v));showHour()
    if(!f||!t)return
    region.setEnvironment(f,t,hour,cloudToggle.checked);banks.draw()
    if(layer.value==='surface'){inspect();paint()}else render()
    course.draw();shoreSection.draw()
  }
  function meridian(){if(!a)return 0;const lon=cellAngles(focus,a.width,a.height).lon;return mod(skyAt(day,0).sunLon-lon,TAU)*22.5/TAU}
  noon.onclick=()=>{stopClock();atHour(meridian());remember()}
  hourSlider.oninput=()=>{stopClock();atHour(Number(hourSlider.value));remember()}
  cloudToggle.onchange=()=>{paint();if(f&&t)region.setEnvironment(f,t,hour,cloudToggle.checked);banks.draw();compareTable();course.draw()}
  scale.oninput=()=>{zoom=Number(scale.value);render(false)}
  anchor.onchange=()=>{anchorHour=hour;paint()}
  spin.onclick=()=>{
    if(clockTimer){stopClock();remember();return}
    if(!f||!a?.orbital)return
    spin.textContent='자전 멈춤';spin.setAttribute('aria-label','자전 멈춤');let prev=performance.now(),accumulated=0
    const tick=(now:number)=>{
      const elapsed=Math.min(.20,(now-prev)/1000);prev=now
      if(!busy){
        accumulated+=elapsed*1.35
        // 근경의 수심·수관이 준비된 뒤 다음 시각을 보낸다. 수동 시각 선택은 즉시 적용한다.
        if(localPlants.followsClock()&&(accumulated<.25||localPlants.loading())){
          clockTimer=requestAnimationFrame(tick);return
        }
        const nextHour=hour+Math.min(1,accumulated)
        accumulated=0
        if(nextHour>=24){atHour(0);anchorHour-=24;setDate(day+1)}else atHour(nextHour)
      }
      clockTimer=requestAnimationFrame(tick)
    }
    clockTimer=requestAnimationFrame(tick)
  }
  function stop(){clearTimeout(timer);remaining=0;play.textContent='7일 재생';play.setAttribute('aria-label','7일 재생')}
  function setDate(d:number){
    if(!worker)return
    wanted=Math.max(1,Math.floor(d));task='date';busy=true
    yearInput.value=String(Math.floor((wanted-1)/360)+1)
    dayInput.value=String((wanted-1)%360+1);current.textContent=dayLabel(wanted)
    status.textContent='계산 중';worker.postMessage({type:'date',day:wanted,id:++id})
  }
  function comparisonDates(){
    const snow=f?.planet?.alpineSnow
    if(snow&&a&&!a.marine[focus]&&lakeStorageAt(a,focus)<0&&snow.lastMinimumDay[focus]>0&&snow.lastMaximumDay[focus]>0){
      return {first:snow.lastMinimumDay[focus],second:snow.lastMaximumDay[focus],labels:['최소 적설','최대 적설']}
    }
    const year=Math.floor(((f?.day??1)-1)/360)*360
    return {first:year+90,second:year+270,labels:['북반구 여름','북반구 겨울']}
  }
  function askSeason(){
    if(!worker||!showCompare||!f)return
    const {first,second}=comparisonDates()
    if(summer?.day===first&&winter?.day===second){compareTable();return}
    task=summer?.day===first?'winter':'summer';busy=true;status.textContent='관측일 두 장면 계산 중'
    worker.postMessage({type:'date',day:task==='summer'?first:second,id:++id})
  }
  function compareTable(){
    comparison.hidden=!showCompare
    if(!showCompare)return
    const {first,second,labels}=comparisonDates()
    if(!summer||!winter||summer.day!==first||winter.day!==second){
      comparisonKey='';comparison.replaceChildren(h('p','formation-meta','같은 좌표의 두 관측일을 계산하고 있습니다.'));return
    }
    const cacheKey=[focus,first,second,hour,cloudToggle.checked].join('/')
    if(comparisonKey===cacheKey||!a||!t)return
    comparisonKey=cacheKey
    const pair=h('div','env-season-pair'),size=160,p=channelAnchor(sourceAtlas??a,focus)
    const left=Math.floor(p.x*DETAIL-size/2),top=Math.floor(p.y*DETAIL-size/2)
    const headings=labels.map((label,k)=>label+' · '+dayLabel(k===0?first:second))
    for(const [k,frame] of [summer,winter].entries()){
      const terrain=sourceAtlas?{...sourceAtlas,...frame.planet?.routing}:a
      const patch=regionPatch(terrain,left,top,size,size,false,DETAIL,true)
      const fig=h('figure'),crop=h('canvas');crop.width=size;crop.height=94
      crop.getContext('2d')!.putImageData(regionWeather(terrain,t,frame,patch,left,top,size,DETAIL,hour,1,hour,undefined,cloudToggle.checked),0,-33)
      fig.append(crop,h('figcaption','',headings[k]));pair.append(fig)
    }
    const table=h('table'),head=h('tr');head.append(h('th','','선택 지점'),...headings.map(label=>h('th','',label)));table.append(head)
    const lake=lakeStorageAt(a,focus),shore=lake>=0&&lake!==focus
    for(const [name,unit,field] of [['기온',' °C','temperature'],['상대습도','%','humidity'],['비',' mm','rain'],['쌓인 눈의 수량',' mm','snow'],['유량 지수','','flow'],['염분',' g/kg','salinity']] as const){
      if((field==='salinity'&&lake<0&&!a.water[focus])||(shore&&(field==='snow'||field==='flow')))continue
      const row=h('tr');row.append(h('th','',shore&&field==='salinity'?'호수 저류 칸 염분':name))
      for(const frame of [summer,winter])row.append(h('td','',field==='salinity'?salinityReading(frame,lake>=0?lake:focus,hour):num(frame[field][focus],2)+unit))
      table.append(row)
    }
    if(lake<0&&!a.marine[focus]&&summer.planet?.alpineSnow&&winter.planet?.alpineSnow){
      for(const [label,key,unit] of [['이전 해 잔설 수량','oldMm',' mm'],['여름을 넘긴 횟수','years','회']] as const){
        const row=h('tr');row.append(h('th','',label))
        for(const observation of [summer.planet.alpineSnow,winter.planet.alpineSnow])row.append(h('td','',num(observation[key][focus],2)+unit))
        table.append(row)
      }
    }
    comparison.replaceChildren(pair,table)
  }
  function buttons(container:HTMLElement,items:Record<string,number>){
    container.replaceChildren(...Object.entries(items).map(([name,i])=>{
      const b=button(name,'text-btn');b.onclick=()=>select(i,name,true);return b
    }))
  }
  function select(i:number,name='',center=false){
    if(!a)return
    focus=i;siteName=name
    if(center){camera=cellAngles(i,a.width,a.height);anchorHour=hour}
    if(!region.root.hidden)region.open(i)
    inspect();paint()
    if(showCompare&&!(busy&&task==='date'))askSeason()
  }
  function inspect(){
    if(!a||!t||!f)return
    const staticPlants=layer.value==='potential'&&sourceAtlas?.settings.terrainVersion===10&&region.root.hidden
    plants.root.hidden=localPlants.root.hidden=!staticPlants
    side.hidden=!!staticPlants
    if(staticPlants&&sourceAtlas){
      habitat.root.hidden=true;plants.show(sourceAtlas,focus);localPlants.show(sourceAtlas,focus,{atlas:a,frame:f,hour})
      return
    }
    localPlants.suspend()
    const i=focus,v=environmentAt(f,i),marine=!!a.marine[i]
    const lake=lakeStorageAt(a,i),shore=lake>=0&&lake!==i
    const waterCell=shore?lake:i
    if(a.settings.terrainVersion===10){
      const title=!marine&&lake<0&&f.planet?.alpineSnow?.lastMinimumDay[i]?'최소·최대 적설 비교':'두 계절 비교'
      compare.textContent=title;compare.setAttribute('aria-label',title)
    }else{compare.textContent='여름·겨울 비교';compare.setAttribute('aria-label',compare.textContent)}
    habitat.root.hidden=!['habitats','seasonal'].includes(layer.value)||a.settings.terrainVersion!==10
    if(!habitat.root.hidden)habitat.show(a,f,i,layer.value==='seasonal')
    const kind=marine?(a.rivers.active[i]?'하구':'바다'):shore?'호수 가장자리':a.closed[i]?'닫힌 호수':lake>=0?'호수':a.rivers.active[i]?'하천':'육지'
    siteTitle.textContent=siteName?(shore?siteName+' · '+kind:siteName):kind
    point.textContent=location(a,i)+' · '+dayLabel(day)
    const rows=[['해발',num(t.elevation[i]+(f.planet?.bedChange[i]??0),0)+' m'],['형성 당시 해안까지',Number.isFinite(t.coastKm[i])?num(t.coastKm[i],0)+' km':'해안 없음']]
    if(shore)rows.push(['형성 당시 수심',num(elevationMeters(a.spill[lake])-elevationMeters(a.elevation[i]),1)+' m'],['수위·염분을 공유하는 호수 저류 칸','#'+lake+' · '+location(a,lake)])
    else if(marine||lake>=0)rows.push(['형성 당시 수심',num(t.depth[i],0)+' m'])
    else rows.push(['평균 경사 / 내리막 방위',num(t.slope[i],2)+'° / '+num(t.aspect[i],0)+'°'],['암석 / 표토 피복',rockGroups[a.province[i]]+' · '+num(t.regolith[i]*100,0)+'%'])
    const geo=a.geology
    if(geo&&!marine){
      rows.push(['노출 기반암 / 피복 두께',lithologies[geo.lithology[i]].name+' · '+num(geo.coverDepthM[i],2)+' m'],
        ['지층 주향 / 경사',num((Math.atan2(geo.strikeEast[i],geo.strikeNorth[i])*180/Math.PI+360)%180,0)+'° / '+num(geo.dipDegrees[i],0)+'°'],
        ['단층 변위 / 습곡 기복 / 과거 빙식', [geo.faultOffsetM[i],geo.foldReliefM[i],geo.glacialErosionM[i]].map(z=>num(z,1)).join(' / ')+' m'])
      const gw=f.planet?.groundwater
      if(gw)rows.push(['하루 지하수 · 함양 / 옆 칸에서 유입 / 유출 / 용출',[gw.recharge[i],gw.lateralIn[i],gw.lateralOut[i],gw.spring[i]].map(z=>num(z,3)).join(' / ')+' L/기준 m²'],['지하수 이동 목적지',gw.receiver[i]>=0?'격자 #'+gw.receiver[i]:'저장 또는 현지 용출'])
    }
    const bearing=(Math.atan2(v.east,v.north)*180/Math.PI+360)%360
    rows.push(['기온 / 상대습도',num(v.temperature)+' °C · '+num(v.humidity,0)+'%'],['지표풍',num(Math.hypot(v.east,v.north))+' m/s · '+num(bearing,0)+'° 향'],
      ['해면 환산 기압',num(v.pressure,0)+' hPa'],['열대류 / 지형 상승 지수',num(v.buoyancy,2)+' / '+num(v.lift,2)],
      ['비 / 눈',num(v.rain,2)+' / '+num(v.snowfall,2)+' mm/일'])
    if(!marine&&!shore)rows.push(['적설 수량 / 융설',num(v.snow,2)+' / '+num(v.melt,2)+' mm'])
    const alpine=f.planet?.alpineSnow
    if(alpine&&!marine&&lake<0){
      rows.push(['적설 피복 면적',num(100*alpine.cover[i])+'%'],['이전 해 잔설 수량',num(alpine.oldMm[i],2)+' mm'],
        ['여름을 연속으로 넘긴 횟수',alpine.years[i]+'회'+(alpine.years[i]>=3?' · 다년설':'')],
        ['고지 적도향 / 극향 사면 피복',num(100*alpine.bandCover[i*4+2])+'% / '+num(100*alpine.bandCover[i*4+3])+'%'])
    }
    if(v.snowDays>0&&!alpine)rows.push(['연속 적설',num(v.snowDays,0)+'일'+(v.snowDays>=720?' · 다년 적설':v.snowDays>=360?' · 한 해 지속':'')])
    if(f.floodplain&&!marine&&!shore){
      const q=f.floodplain,book=f.planet?.floodplainHours
      if(book){
        const now=floodVolumesAt(book,i,hour)
        rows.push(['관측 시각 연결수 / 고립수',num(now.connectedM3,1)+' / '+num(now.isolatedM3,1)+' m³'])
      }
      rows.push(['마감 범람원 저류 / 고립수',num(q.storedMm[i],4)+' / '+num(q.isolatedMm[i],4)+' mm'],
        ['하루 월류 / 본류 반환',num(q.enteredMm[i],4)+' / '+num(q.returnedMm[i],4)+' mm'])
    }
    if(!marine&&lake<0)rows.push(['토양수분 / 지하수',num(v.soil)+'% · '+num(v.ground)+' mm'])
    if(shore||a.water[i]||a.rivers.active[i])rows.push([(f.planet?'관측 시각 염분':'하루 염분')+(shore?' (호수 저류 칸)':''),salinityReading(f,waterCell,hour)])
    if(a.water[i]===2)rows.push(['호수 저류 수량',num(v.stored)+' mm'])
    if(a.rivers.active[i]&&!marine)rows.push(['배수 기준 수면',num(elevationMeters(a.rivers.head[i]),0)+' m'])
    if((a.rivers.active[i]||!marine)&&!shore)rows.push(['오늘의 유량 지수',num(v.flow,2)])
    if(marine)rows.push(['해빙 피복',num(oceanIceAt(f.planet?.oceanHours,hour,f.ice)[i]*100,0)+'%'])
    if(f.planet){
      if(f.planet.coastChanges!==undefined)rows.push(['지금까지의 행성 해륙 전환',String(f.planet.coastChanges)+'회'])
      const arms=f.planet.branches?.[i]
      if(arms)rows.push(['본물골 / 샛물골 하루 유출량',num(arms.main.water,3)+' / '+num(arms.side.water,3)+' L/기준 m²'],['샛물골 자갈 / 모래 / 고운 흙',arms.side.grains.map(v=>num(v*1000,3)).join(' / ')+' g/기준 m²'])
      const water=waterSample(f,i,hour)
      if(!shore&&(marine||a.water[i]||a.rivers.active[i])&&water.liquid!==null)rows.push(['관측 시각 액체 물 / 소금 저장량',num(water.liquid,3)+' L/m² · '+num(water.salt!,3)+' g/m²'])
      if(marine&&(a.settings.terrainVersion??0)>=8&&water.salinity>44){
        rows.push(['농축 염수', '액체 물 1 kg당 소금 저장량입니다. 44 g/kg를 넘으면 결빙점 계산은 44 g/kg에서 고정됩니다.'])
      }
      const salt=f.planet.saltLedger
      if(salt&&(marine||a.rivers.active[i]))rows.push(['오늘 염분 질량 증감 · 강 / 해류 / 조석 / 외해',[salt.river[i],salt.current[i],salt.tide[i],salt.external[i]].map(v=>num(v,2)).join(' / ')+' g/기준 m²'],['염분 질량 수지 오차',salt.residual[i].toExponential(2)+' g/기준 m²'])
      if(salt?.floodplain&&a.rivers.active[i])rows.push(['오늘 본류 염분 증감 · 범람원 교환',num(salt.floodplain[i],4)+' g/기준 m²'])
      const dilution=f.planet.saltConcentration
      if(dilution&&(marine||a.rivers.active[i]))rows.push(['오늘 농도 변화 · 강 / 해류 / 조석 / 외해 / 현지 물수지',[dilution.river[i],dilution.current[i],dilution.tide[i],dilution.external[i],dilution.local[i]].map(v=>num(v,4)).join(' / ')+' g/kg'])
      if(dilution?.floodplain&&a.rivers.active[i])rows.push(['오늘 본류 농도 변화 · 범람원 교환',num(dilution.floodplain[i],4)+' g/kg'])
      const energy=f.planet.energy,reading=energy?.hours[Math.min(8,Math.floor(hour/3))]
      if(energy&&reading&&!shore){
        const stamp=(Math.floor(hour/3)*3)+'시'
        rows.push([stamp+' 지표 온도',num(reading.skin[i],2)+' °C'],['입사 / 반사 / 흡수', [reading.incident[i],reading.reflected[i],reading.incident[i]-reading.reflected[i]].map(v=>num(v,1)).join(' / ')+' W/m²'])
        if(!marine&&a.water[i]!==2)rows.push(['같은 날 0시 맨땅 / 적설수량 100 mm로 시작',stamp+' · 같은 구름·바람·기온'],['두 지표의 온도',num(reading.bare[i],2)+' / '+num(reading.snowy[i],2)+' °C'],['두 지표의 흡수광',num(reading.bareAbsorbed[i],1)+' / '+num(reading.snowAbsorbed[i],1)+' W/m²'],['두 지표의 누적 융설',num(reading.bareMelt[i],2)+' / '+num(reading.snowMelt[i],2)+' mm'])
        const daily=energy.columns
        if(daily){
          const units=(...xs:number[])=>xs.map(v=>num(v,2)).join(' / ')+' MJ/m²'
          rows.push(['하루 흡수광 / 외부 순열 / 이웃 순유입',units(daily.absorbed[i],daily.external[i],daily.transport[i])],
            ['하루 열 저장량 변화',units(daily.storage[i])],['지표에서 대기로 간 현열 / 증발잠열',units(daily.sensible[i],daily.evaporation[i])],['순응결 / 순결빙 방출열',units(daily.condensation[i],daily.fusion[i])])
        }
        rows.push(['하루 열수지 오차 · 지점 중 최댓값',energy.localResidual.toExponential(2)+' MJ/m²'])
      }
      const grains=f.planet.grains,sections=f.planet.sections
      if(grains&&sections){
        const pos=hour/3,k=Math.floor(pos),mix=pos-k,end=Math.min(8,k+1)
        const stage=shore?riverWater(a,f,hour).node(lake):undefined
        const depth=stage?Math.max(0,stage.level-stage.change-elevationMeters(a.elevation[i])):sections[k].depth[i]*(1-mix)+sections[end].depth[i]*mix
        if(!marine&&a.rivers.active[i]&&sections[k].flow){
          const next=Math.min(8,k+1),prior=Math.max(0,next-1)
          rows.push([prior*3+'–'+next*3+'시 통과한 강물',num(sections[next].flow![i]-sections[prior].flow![i],3)+' L/기준 m²'])
        }
        rows.push(['기반암 고도',num(grains.bedrock[i],3)+' m'],['자갈 / 모래 / 고운 흙',Array.from(grains.thickness.subarray(i*3,i*3+3),v=>num(v*1000,1)).join(' / ')+' mm'],['관측 시각 수심 / 염분',num(depth,3)+' m · '+(stage&&depth===0?'노출':salinityReading(f,waterCell,hour))],['부유 토사 지수 · 일 마감'+(shore?' (호수 저류 칸)':''),num(f.sediment[waterCell],3)])
      }
      const air=viewAtmosphere(f.planet.atmosphereHours,hour),sea=f.planet.oceanHours
      const sky=skyAt(day,hour),geo=cellAngles(i,a.width,a.height),normal=direction(geo.lon,geo.lat)
      if(air){
        const column=columnReading(air,i,dot(normal,sky.sun))
        rows.push(['수평 직달광 / 산란광',num(column.direct)+' / '+num(column.diffuse)+' W/m²'],['지표 안개 / 수평 시정',num(column.fog*100,0)+'% / '+num(column.visibilityM/1000,2)+' km'])
      }
      if(sea&&marine){
        const deep=fieldAt(sea,'deepDepth',i,hour)
        rows.push(['유효 표층 / 하층 두께',[fieldAt(sea,'surfaceDepth',i,hour),deep].map(x=>num(x,2)).join(' / ')+' m'],
          ['표층 / 하층 수온',num(hourValue(f.planet.hours,'seaTemp',i,hour),2)+' / '+(deep>0?num(fieldAt(sea,'deepTemperature',i,hour),2):'—')+' °C'],
          ['표층 / 하층 염분',salinityReading(f,i,hour)+' / '+(deep>0?formatSalinity(fieldAt(sea,'deepSalinity',i,hour)):'—')],
          ['너울 높이 / 주기',num(fieldAt(sea,'swellHeight',i,hour),2)+' m / '+num(fieldAt(sea,'swellPeriod',i,hour),1)+' s'],
          ['너울 진행 방위',fieldAt(sea,'swellHeight',i,hour)>.001?num((Math.atan2(fieldAt(sea,'swellEast',i,hour),fieldAt(sea,'swellNorth',i,hour))*180/Math.PI+360)%360,0)+'°':'—'])
      }
      const altitude=(v:typeof normal)=>Math.asin(Math.max(-1,Math.min(1,dot(normal,v))))*180/Math.PI
      const h=f.planet.hours,dayLength=22.5*Math.acos(Math.max(-1,Math.min(1,-Math.tan(geo.lat)*Math.tan(sky.declination))))/Math.PI
      rows.unshift(['태양 고도 / 낮 길이',num(altitude(sky.sun),0)+'° · '+num(dayLength)+'시간'],
        ['달 고도 / 밝은 면',num(altitude(sky.moon),0)+'° · '+num(sky.illuminated*100,0)+'%'],
        ['구름량',num(hourValue(h,'cloud',i,hour)*100,0)+'%'],
        ['현재 하층 / 상층 기온',num(hourValue(h,'surfaceAir',i,hour))+' / '+num(hourValue(h,'upperAir',i,hour))+' °C'])
      if(marine)rows.push(['해수면 온도 / 조위',num(hourValue(h,'seaTemp',i,hour))+' °C · '+num(hourValue(h,'tide',i,hour),2)+' m'],
        ['해류 동향 / 북향',num(f.planet.currentEast[i],2)+' / '+num(f.planet.currentNorth[i],2)+' m/s'])
      else rows.push(['침식·퇴적으로 변한 높이',num(f.planet.bedChange[i]*1000,2)+' mm'])
    }
    stats.replaceChildren(...rows.map(([k,value])=>{const row=h('div');row.append(h('dt','',k),h('dd','',value));return row}))
    physical.draw();compareTable()
  }
  function paint(interactive=false){
    if(!a||!texture||root.hidden||!region.root.hidden)return
    map.classList.toggle('is-globe',!flat)
    if(f?.planet&&layer.value==='surface'&&base){orbitalSurface(map,a,f,base,actualCamera(),zoom,focus,hour,flat,cloudToggle.checked);return}
    if(flat){
      map.width=texture.width;map.height=texture.height
      const ctx=map.getContext('2d')!;ctx.putImageData(texture,0,0)
      const x=(focus%a.width+.5)*map.width/a.width,y=(Math.floor(focus/a.width)+.5)*map.height/a.height
      const pixel=layer.value==='potential'?map.width/Math.max(1,map.clientWidth):1
      ctx.strokeStyle='#2e3934';ctx.lineWidth=4*pixel;ctx.strokeRect(x-5*pixel,y-5*pixel,10*pixel,10*pixel)
      ctx.strokeStyle='#fff0bf';ctx.lineWidth=2*pixel;ctx.strokeRect(x-5*pixel,y-5*pixel,10*pixel,10*pixel)
    }else drawGlobe(map,texture,actualCamera(),zoom,focus,[],false,a.width,a.height,interactive,light)
  }
  function render(recolor=true){
    if(!a||!f||!t||root.hidden)return
    const mode=layer.value as EnvLayer
    root.dataset.plants=String(mode==='potential')
    if(!region.root.hidden){
      if(layer.value==='habitats'||layer.value==='seasonal')inspect()
      texture=null;magnify.hidden=true;scaleLabel.hidden=true;detail.textContent='행성으로';return
    }
    if(mode==='potential'&&sourceAtlas){
      if(!plantTexture){
        const originalMaterial=sourceAtlas===a?(base??=baseTexture(a)):baseTexture(sourceAtlas)
        plantTexture=environmentTexture(sourceAtlas,t,f,mode,originalMaterial,null)
      }
      texture=plantTexture;light=undefined
    }else if(recolor||!texture){
      base??=baseTexture(a);texture=f.planet&&mode==='surface'?base.color:environmentTexture(a,t,f,mode,base,route,hour)
      light=mode==='surface'&&!f.planet?surfaceLight(a,f):undefined
    }
    cap.textContent=envLayers[mode]+' · '+(mode==='potential'?'생성 지형':dayLabel(day));legend.textContent=envLegends[mode]+(mode==='flow'&&route?' · 노란 선은 상류 산지에서 하구까지 이어지는 관측 경로입니다.':'')
    projection.textContent=flat?'행성 구면':'평면 지도'
    magnify.hidden=flat;magnify.textContent=zoom===1?'구면 확대':'구면 축소'
    detail.textContent=mode==='potential'?'이 지점의 식생 단면':region.root.hidden?'이 지점 지역 확대':'행성으로'
    scaleLabel.hidden=flat||!region.root.hidden;scale.value=String(zoom)
    if(flankDay!==day){
      buttons(flanks,slopeSites(a,t,f))
      if(f.floodplain){
        for(const [name,field] of [['저류가 가장 많은 지점',f.floodplain.storedMm],['고립수가 가장 많은 지점',f.floodplain.isolatedMm]] as const){
          let peak=0
          for(let i=1;i<field.length;i++)if(field[i]>field[peak])peak=i
          if(field[peak]<=0)continue
          const jump=button(name,'text-btn')
          jump.title='격자 전체 면적당 환산 수심이 가장 큰 지점'
          jump.onclick=()=>{layer.value='floodplain';select(peak,name,true);render()}
          flanks.append(jump)
        }
      }
      flankDay=day
    }
    inspect();paint()
  }
  function open(){
    root.hidden=false
    if(!a)return
    grid.hidden=false;region.root.hidden=true
    if(worker){if(!f||wanted!==day)setDate(wanted);else{render();if(showCompare)askSeason()}return}
    worker=new EnvironmentWorker()
    const active=worker
    worker.onerror=e=>{if(worker===active){busy=false;stop();status.textContent='환경 계산 오류 · '+e.message}}
    worker.onmessage=({data}:MessageEvent<EnvReply>)=>{
      if(active!==worker)return
      if(data.type==='terrain'){
        t=data.terrain;sites=data.sites;buttons(stations,sites);focus=sites['상류 산지']??0;siteName=sites['상류 산지']!==undefined?'상류 산지':''
        if(sites['상류 산지']!==undefined){
          route=new Uint8Array(a!.water.length)
          for(let i=focus;i>=0;i=a!.downstream[i])route[i]=2
        }
        if(openEstuary&&sites['하구']!==undefined){focus=sites['하구'];siteName='하구';photoDay=true}
        if(keepView){focus=keepView.cell;siteName=keepView.name;camera=keepView.camera;keepView=undefined}
        else camera=cellAngles(focus,a!.width,a!.height)
        return
      }
      if(data.type==='error'){if(data.id===undefined||data.id===id){stop();busy=false;status.textContent=data.message}return}
      if(data.id!==id)return
      if(data.type==='progress'){
        status.textContent=dayLabel(data.simulated)+' 계산 완료 · '+dayLabel(data.target)+'까지'
        return
      }
      busy=false
      if(task!=='date'){
        if(task==='summer')summer=data.frame;else winter=data.frame
        status.textContent='';askSeason();return
      }
      f=data.frame;day=f.day
      if(f.planet&&sourceAtlas){
        if(routeEpoch!==f.planet.routeEpoch){base=null;routeEpoch=f.planet.routeEpoch;a=f.planet.routing?{...sourceAtlas,...f.planet.routing}:sourceAtlas;if(f.planet.routing&&(a.settings.terrainVersion??0)<7){
            const change=f.planet.bedChange
            a={...a,elevation:Float32Array.from(sourceAtlas.elevation,(z,j)=>{const m=elevationMeters(z)+change[j];return m/(m<0?5500:4800)})}
          }
          region.setAtlas(a)
          if(route){route.fill(0);for(let j=sites['상류 산지']??-1;j>=0;j=a.downstream[j])route[j]=2}
        }
        if(photoDay&&day===15){hour=meridian();photoDay=false;autoHour=false}
        if(autoHour){hour=mod(meridian()+1.2,22.5);autoHour=false}showHour()
      }
      remember();status.textContent='';current.textContent=dayLabel(day)
      if(!t)return
      region.setEnvironment(f,t,hour,cloudToggle.checked)
      if(openEstuary){openEstuary=false;banks.root.open=true}
      banks.draw();render();course.draw();shoreSection.draw()
      if(root.hidden)return
      if(remaining>0){remaining--;if(remaining>0)timer=window.setTimeout(()=>setDate(day+1),280);else stop()}
      else if(showCompare)askSeason()
    }
    worker.postMessage({type:'init',atlas:sourceAtlas,rule})
    setDate(openEstuary?15:wanted)
  }
  function hide(){
    localPlants.suspend()
    root.hidden=true;root.remove();stop();stopClock();study.close();banks.close();regimes.root.open=false;regimes.stop();feedback.close();exchange.close()
    if(busy){id++;worker?.postMessage({type:'cancel'});busy=false}
  }
  function setAtlas(nextAtlas:ContinentalAtlas|null,identity:string,restoredDay?:number,restoredRule?:ObservationRule){
    keepView=undefined
    hide();worker?.terminate();worker=null;a=sourceAtlas=nextAtlas;t=null;f=null;base=null;texture=null;light=undefined
    plantTexture=null;plants.root.hidden=localPlants.root.hidden=true;side.hidden=false;root.dataset.plants='false'
    regimes.setAtlas(nextAtlas)
    feedback.setAtlas(nextAtlas);exchange.setAtlas(nextAtlas)
    habitat.root.hidden=true;sites={};route=null;comparisonKey='';flankDay=0;compare.setAttribute('aria-pressed','false');showCompare=false;summer=winter=null
    course.root.open=false;course.root.hidden=(a?.settings.terrainVersion??0)<9
    shoreSection.root.open=false;shoreSection.root.hidden=!a?.margin
    key=identity;day=1
    const instant=restoredDay??(restoredRule!==undefined?1:lastEnvironmentDay(key))
    wanted=Math.floor(instant??1);hour=instant===undefined?0:Math.round((instant%1)*86400)/3600;autoHour=instant===undefined
    anchorHour=hour;anchor.checked=false;routeEpoch=0;clock.hidden=!a?.orbital;showHour()
    for(const op of layer.options)op.hidden=(['perennial','habitats','seasonal','potential'].includes(op.value)&&a?.settings.terrainVersion!==10)||((a?.settings.terrainVersion??0)<9&&['lithology','fog','swell','spring'].includes(op.value))||!a?.orbital&&['front','cloud','seaTemp','tide','bedChange','current'].includes(op.value)
    if(layer.selectedOptions[0]?.hidden)layer.value='surface'
    ruleLabel.hidden=(a?.settings.terrainVersion??0)<9
    ruleSelect.options[1].textContent=a?.settings.terrainVersion===10?'기본 물 순환':'기존 PB9'
    applyRule(ruleLabel.hidden?'pb9':restoredRule??lastEnvironmentRule(key)??(instant===undefined?'floodplain-v1':'pb9'))
    if(!ruleLabel.hidden||restoredDay!==undefined)rememberEnvironmentDay(key,instant??1)
    if(restoredDay!==undefined||!a||(a.settings.terrainVersion??0)<8)openEstuary=false
    photoDay=false;physical.setAtlas(a);banks.setAtlas(a);study.setAtlas(a);region.setAtlas(a);region.root.hidden=true;grid.hidden=false;flat=false;zoom=1;busy=false
    layer.value=window.location.hash==='#potential-flora'&&a?.settings.terrainVersion===10?'potential':'surface'
    siteTitle.textContent='지점 관찰';point.textContent='';cap.textContent='';stats.replaceChildren();stations.replaceChildren();flanks.replaceChildren();comparison.hidden=true
  }
  play.onclick=()=>{
    if(remaining){stop();return}
    if(!f)return
    showCompare=false;comparison.hidden=true;compare.setAttribute('aria-pressed','false');stop();remaining=7;play.textContent='재생 멈춤';play.setAttribute('aria-label','재생 멈춤');setDate(day+1)
  }
  previous.onclick=()=>{stop();setDate(wanted-1)};next.onclick=()=>{stop();setDate(wanted+1)}
  yearInput.onchange=()=>{
    const requested=(yearInput.valueAsNumber-1)*360+Number(dayInput.value)
    if(Number.isSafeInteger(requested)&&requested>=1){stop();setDate(requested)}
    else yearInput.value=String(Math.floor((wanted-1)/360)+1)
  }
  dayInput.oninput=()=>{stop();setDate(Math.floor((wanted-1)/360)*360+Number(dayInput.value))}
  layer.onchange=()=>{
    if(!region.root.hidden){region.root.hidden=true;grid.hidden=false}
    if(layer.value==='potential'){
      stop();stopClock()
      if(showCompare){showCompare=false;comparison.hidden=true;compare.setAttribute('aria-pressed','false');if(busy&&task!=='date')setDate(day)}
    }
    render()
  }
  projection.onclick=()=>{flat=!flat;region.root.hidden=true;grid.hidden=false;render(false)}
  function openRegion(){
    if(!f||!t)return
    if(layer.value==='potential'){localPlants.root.open=true;localPlants.root.scrollIntoView({block:'start'});return}
    grid.hidden=true;region.open(focus);render(false)
  }
  detail.onclick=()=>{if(!f||!t)return;if(region.root.hidden)openRegion();else{region.root.hidden=true;grid.hidden=false;render(false)}}
  compare.onclick=()=>{
    if(!f)return
    stop();showCompare=!showCompare;compare.setAttribute('aria-pressed',String(showCompare))
    region.root.hidden=true;grid.hidden=false;render(false)
    if(showCompare)askSeason();else if(busy&&task!=='date')setDate(day)
  }
  let drag:{id:number;x:number;y:number;start:GlobeCamera;moved:boolean}|null=null,raf=0
  map.onpointerdown=e=>{if(e.button!==0||drag)return;map.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:{...camera},moved:false}}
  map.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId||flat)return
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y
    if(!drag.moved&&Math.hypot(dx,dy)<4)return
    drag.moved=true;const rate=2.8/(map.getBoundingClientRect().height*(1+.775*(zoom-1)))
    camera={lon:mod(drag.start.lon-dx*rate+Math.PI,TAU)-Math.PI,lat:Math.max(-Math.PI/2,Math.min(Math.PI/2,drag.start.lat+dy*rate))}
    if(!raf)raf=requestAnimationFrame(()=>{raf=0;paint(!!drag?.moved)})
  }
  map.onpointercancel=()=>{drag=null;paint()}
  map.onpointerup=e=>{
    if(!a||!drag||drag.id!==e.pointerId)return
    const moved=drag.moved;drag=null;map.releasePointerCapture(e.pointerId)
    if(moved){paint();return}
    const box=map.getBoundingClientRect(),x=(e.clientX-box.left)/box.width,y=(e.clientY-box.top)/box.height
    const i=flat?regionCell(a,x*a.width,y*a.height):pickGlobe(x*map.width,y*map.height,map.width,map.height,zoom,actualCamera(),a.width,a.height)
    if(i>=0)select(i)
  }
  map.onkeydown=e=>{
    if(!a)return
    const offsets:Record<string,number[]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}
    const d=offsets[e.key];if(!d)return;e.preventDefault();e.stopPropagation()
    select(regionCell(a,focus%a.width+d[0],Math.floor(focus/a.width)+d[1]),'',true)
  }
  function toggleZoom(){if(!flat&&a){zoom=zoom===1?3:1;camera=cellAngles(focus,a.width,a.height);render(false)}}
  magnify.onclick=toggleZoom;map.ondblclick=toggleZoom
  new ResizeObserver(()=>{if(!flat&&!root.hidden&&region.root.hidden)paint()}).observe(fig)
  return {root,open,hide,setAtlas,openRegion}
}

