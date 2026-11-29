import RegimeWorker from '../regimes-worker.ts?worker&inline'
import type { RegimeReply } from '../regimes-worker.ts'
import { observationKey } from '../core/annual-sections.ts'
import { metricKeys,metrics,type Metric,type RegimeSnapshot } from '../core/environment-regimes.ts'
import { coordinate } from '../core/catchment-sites.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import { h,button } from './pixels.ts'
import './regime-panel.css'

type Packed=Omit<RegimeSnapshot,'fields'>&{data:string}
type Stored=Record<string,Packed[]>
let archive:Stored|undefined
function forAtlas(a:ContinentalAtlas){
  archive??=JSON.parse(document.getElementById('regime-cache')?.textContent??'{}') as Stored
  return archive[observationKey(a.settings)]??[]
}
async function unpack(p:Packed,n:number):Promise<RegimeSnapshot>{
  const bytes=Uint8Array.from(atob(p.data),v=>v.charCodeAt(0))
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  const buf=await new Response(stream).arrayBuffer()
  if(buf.byteLength!==n*metricKeys.length*4)throw Error('관측 자료의 격자 크기가 일치하지 않습니다.')
  const fields={} as RegimeSnapshot['fields']
  metricKeys.forEach((k,i)=>{fields[k]=new Float32Array(buf,i*n*4,n)})
  return {year:p.year,days:p.days,sites:p.sites,budgets:p.budgets,months:p.months,fields}
}

const ranges:Record<Metric,[number,number]>={wetHours:[0,8640],bankHours:[0,8640],exposed:[0,8640],dryDays:[0,360],snowDays:[0,360],
  freezeDay:[1,360],thawDay:[1,360],upperWater:[0,55],lowerWater:[0,100],frostDepth:[0,1.5],
  sandChange:[-2,2],sandMoved:[0,2],surfaceOxygen:[4,15],deepOxygen:[4,15],surfaceNitrate:[0,10],deepNitrate:[0,10],
  seaIceDays:[0,360],seaIceOn:[1,360],seaIceOff:[1,360]}
const specialTicks:Partial<Record<Metric,number[]>>={sandChange:[-2,-.15,0,.15,2],sandMoved:[0,.02,.1,.5,2],
  surfaceNitrate:[0,.001,.01,.1,1,10],deepNitrate:[0,.001,.01,.1,1,10]}
function colorPosition(value:number,ticks:number[]){
  if(value<=ticks[0])return 0
  for(let i=1;i<ticks.length;i++)if(value<=ticks[i])
    return (i-1+(value-ticks[i-1])/(ticks[i]-ticks[i-1]))/(ticks.length-1)
  return 1
}
const colors={water:[[198,164,109],[149,168,140],[85,151,149],[53,108,133],[31,64,90]],
  dry:[[78,111,109],[116,147,115],[177,172,117],[200,153,97],[171,104,69]],
  sand:[[136,77,52],[198,146,96],[179,177,144],[117,157,148],[49,102,115]],
  ice:[[94,99,98],[120,146,151],[152,178,184],[191,213,211],[237,238,218]]}
const fmt=(v:number)=>Number.isFinite(v)?v.toLocaleString('ko-KR',{maximumFractionDigits:v!==0&&Math.abs(v)<.001?7:Math.abs(v)<1?5:2}):'해당 없음'
function palette(k:Metric){if(k==='sandChange')return colors.sand
  if(['sandMoved','dryDays','exposed','freezeDay','thawDay'].includes(k))return colors.dry
  if(k==='frostDepth'||k==='snowDays'||k.startsWith('seaIce'))return colors.ice
  return colors.water
}
function limits(k:Metric,r:RegimeSnapshot){
  if(['wetHours','bankHours','exposed'].includes(k))return [0,r.days*24]
  if(['dryDays','snowDays','seaIceDays'].includes(k))return [0,r.days]
  if(['freezeDay','thawDay','seaIceOn','seaIceOff'].includes(k))return [1,Math.max(2,r.days)]
  return ranges[k]
}

export function regimePanel(){
  const root=h('details','regime-panel'),summary=h('summary','','연중 물리환경 · 기존 PB9 두 해 비교')
  const controls=h('div','regime-controls'),period=h('select'),field=h('select'),place=h('select')
  function label(title:string,select:HTMLSelectElement){const l=h('label','',title);l.append(select);return l}
  for(const [v,title] of [['30','첫 30일'],['360','1년차'],['720','2년차']])period.add(new Option(title,v))
  period.value='360'
  for(const k of metricKeys)field.add(new Option(metrics[k][0],k))
  field.value='dryDays'
  const run=button('계산 시작','text-btn'),cancel=button('계산 중지','text-btn')
  cancel.hidden=true
  controls.append(label('관측 기간',period),label('물리량',field),label('관측 지점',place),run,cancel)
  const status=h('output','regime-status'),map=h('canvas'),mapBox=h('div','regime-map'),mark=h('i','regime-mark')
  status.setAttribute('aria-live','polite');map.tabIndex=0;map.setAttribute('aria-label','행성 환경 분포. 클릭 또는 방향키로 격자를 선택합니다.')
  mapBox.append(map,mark)
  const scale=h('div','regime-scale'),ramp=h('div','regime-ramp'),tickLabels=h('div','regime-ticks'),units=h('span')
  scale.append(ramp,tickLabels,units)
  const reading=h('p','regime-reading'),note=h('p','regime-note'),pair=h('p','regime-pair'),table=h('dl','regime-table')
  const method=h('details','regime-method'),mt=h('summary','','계산 조건과 표시 단위')
  method.append(mt,h('p','','매년 360일입니다. 수심은 3시간마다, 강수·토양·산소는 하루 마감에 읽습니다. 최장 연속 기간은 각 연도 안에서 계산합니다. 옅은 색과 짙은 색의 양 끝에서는 범위 밖 값도 끝 색으로 표시합니다. 회색은 미적용 또는 전환 없음입니다. 지도는 경위도 격자로, 고위도에서 동서 거리가 늘어 보입니다.'),
    h('p','','모래는 행성 격자의 평균 두께입니다. 토양·모래·해양 물질은 같은 행성의 날씨와 물길을 입력으로 받는 연구 모형입니다. 산소는 해수의 표준 염 조성을 가정한 근사이고 생물 생산·소비는 없습니다. 질산염은 하천 유입 농도를 15 µmol N/kg으로 둔 초과 농도입니다.'))
  const history=h('details','regime-method'),historyTable=h('table','regime-months')
  history.append(h('summary','','이 지점의 월별 침수·토층·산소'),h('p','','침수는 월 누적 시간이고 나머지는 월말 값입니다. 해동 깊이는 표면부터 연속으로 녹아 있는 토층 두께입니다.'),historyTable)
  const duneLink=h('a','regime-dunes','2 m 모래밭에서 반대 방향 바람 비교 ↗')
  duneLink.hidden=true;duneLink.target='_blank';duneLink.rel='noopener'
  const duneBytes=document.getElementById('regime-dunes')?.textContent
  if(duneBytes){
    const data=Uint8Array.from(atob(duneBytes),v=>v.charCodeAt(0))
    const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
    void new Response(stream).arrayBuffer().then(buf=>{
      duneLink.href=URL.createObjectURL(new Blob([buf],{type:'text/html;charset=utf-8'}));duneLink.hidden=false
    }).catch(()=>{duneLink.hidden=true})
  }
  root.append(summary,controls,status,mapBox,scale,reading,pair,note,table,history,duneLink,method)
  let atlas:ContinentalAtlas|null=null,record:RegimeSnapshot|null=null,worker:Worker|null=null,request=0,focus=-1
  let showOnOpen=false
  const cache=new Map<number,RegimeSnapshot>()
  const clear=()=>{record=null;mapBox.hidden=scale.hidden=history.hidden=true;reading.textContent='';pair.textContent='';note.textContent='';table.replaceChildren();place.disabled=true;field.disabled=true;run.hidden=false}
  const stop=()=>{request++;worker?.terminate();worker=null;cancel.hidden=true;run.disabled=false}
  function inspect(){
    if(!record||!atlas)return
    const k=field.value as Metric,v=record.fields[k][focus],name=Object.entries(record.sites).find(([,i])=>i===focus)?.[0]??'선택 격자'
    place.value=String(focus)
    if(place.selectedIndex<0)place.value=''
    mark.style.left=((focus%atlas.width+.5)/atlas.width*100)+'%'
    mark.style.top=((Math.floor(focus/atlas.width)+.5)/atlas.height*100)+'%'
    reading.textContent=name+' · '+coordinate(focus,atlas)+' · '+fmt(v)+(Number.isFinite(v)?' '+metrics[k][1]:'')
    const first=cache.get(360),second=cache.get(720)
    pair.textContent=''
    if(record.days===360&&first&&second){
      const a=first.fields[k][focus],b=second.fields[k][focus],d=b-a
      pair.textContent='같은 좌표 · 1년차 '+fmt(a)+' → 2년차 '+fmt(b)+(Number.isFinite(d)?' · 차이 '+(d>0?'+':'')+fmt(d)+' '+metrics[k][1]:'')
    }
    const entries=[['수심 1 cm 이상','wetHours'],['최장 건조','dryDays'],['하층 토양수','lowerWater'],['최대 동결 깊이','frostDepth'],['순 모래 증감','sandChange'],['표층 산소','surfaceOxygen']] as const
    table.replaceChildren(...entries.map(([title,key])=>{const box=h('div'),value=record!.fields[key][focus];box.append(h('dt','',title),h('dd','',fmt(value)+(Number.isFinite(value)?' '+metrics[key][1]:'')));return box}))
    const months=record.months?.[focus]??[]
    history.hidden=!months.length;historyTable.replaceChildren()
    if(months.length){
      const head=historyTable.createTHead().insertRow()
      for(const label of ['월','침수 h','표층 mm','하층 mm','동결 m','해동 m','산소 mg/kg'])head.append(h('th','',label))
      const body=historyTable.createTBody()
      for(const m of months){
        const row=body.insertRow()
        for(const n of [m.month,m.wetHours,m.upperMm,m.lowerMm,m.frostM,m.thawM,m.oxygen])
          row.insertCell().textContent=n===null?'—':n.toLocaleString('ko-KR',{maximumFractionDigits:2})
      }
    }
  }
  function draw(){
    if(!record||!atlas)return
    const k=field.value as Metric,pal=palette(k),[lo,hi]=limits(k,record),ticks=specialTicks[k]??[lo,(lo+hi)/2,hi]
    const ctx=map.getContext('2d')!,im=ctx.createImageData(atlas.width,atlas.height),src=record.fields[k]
    for(let i=0;i<src.length;i++){
      const v=src[i],at=colorPosition(v,ticks)*(pal.length-1),j=Math.floor(at),f=at-j
      const c=i*4
      for(let q=0;q<3;q++)im.data[c+q]=Number.isFinite(v)?pal[j][q]*(1-f)+pal[Math.min(j+1,pal.length-1)][q]*f:[65,72,70][q]
      im.data[c+3]=255
    }
    ctx.putImageData(im,0,0)
    tickLabels.replaceChildren(...ticks.map(v=>h('span','',fmt(v))));units.textContent=metrics[k][1]
    ramp.style.background='linear-gradient(to right,'+pal.map(c=>'rgb('+c.join(',')+')').join(',')+')'
    note.textContent=metrics[k][2];inspect()
  }
  function show(data:RegimeSnapshot){
    if(!atlas)return
    clear();run.hidden=true;record=data;place.replaceChildren(new Option('지도에서 선택',''))
    if(focus<0)focus=data.sites['같은 위도대 내륙']??data.sites['상류 산지']??0
    for(const [k,i] of Object.entries(data.sites))place.add(new Option(k,String(i)))
    field.disabled=place.disabled=false;mapBox.hidden=scale.hidden=false
    map.width=atlas.width;map.height=atlas.height
    status.textContent=atlas.settings.seed+' · '+atlas.width+' × '+atlas.height+' · '+data.year+'년차 '+data.days+'일 관측'
    draw()
    if(showOnOpen){
      showOnOpen=false
      requestAnimationFrame(()=>{if(root.open&&root.isConnected)root.scrollIntoView({block:'start'})})
    }
  }
  async function load(start:boolean){
    stop();clear()
    if(!atlas||!root.open)return
    const tag=request,target=Number(period.value),prior=cache.get(target)
    if(prior){show(prior);return}
    try{
      const archive=forAtlas(atlas),packed=archive.find(p=>(p.year-1)*360+p.days===target)
      if(packed){
        status.textContent='저장한 격자 여는 중'
        const data=await unpack(packed,atlas.water.length)
        if(tag!==request)return
        cache.set(target,data);show(data)
        const other=target===360?720:360,entry=archive.find(p=>(p.year-1)*360+p.days===other)
        if(entry&&!cache.has(other)){
          const otherResult=await unpack(entry,atlas.water.length)
          if(tag===request){cache.set(other,otherResult);inspect()}
        }
        return
      }
      status.textContent='현재 행성에서 '+target+'일까지 계산할 수 있습니다.'
      if(!start)return
      run.disabled=true;cancel.hidden=false
      worker=new RegimeWorker()
      const fail=(msg:string)=>{if(tag===request){stop();status.textContent='계산을 마치지 못했습니다. '+msg}}
      worker.onerror=e=>fail(e.message)
      worker.onmessage=({data}:MessageEvent<RegimeReply>)=>{
        if(tag!==request)return
        if('error' in data){fail(data.error);return}
        if('progress' in data){status.textContent=data.progress+' / '+target+'일 계산 중';return}
        if('checkpoint' in data){cache.set(360,data.checkpoint);return}
        stop();cache.set(target,data.result);show(data.result)
      }
      status.textContent='지형과 물리 상태를 준비하는 중';worker.postMessage({settings:atlas.settings,target})
    }catch(e){if(tag===request){stop();status.textContent='자료 열기 오류 · '+String(e)}}
  }
  map.onclick=e=>{if(!atlas)return;const r=map.getBoundingClientRect(),x=Math.max(0,Math.min(atlas.width-1,Math.floor((e.clientX-r.left)*atlas.width/r.width))),y=Math.max(0,Math.min(atlas.height-1,Math.floor((e.clientY-r.top)*atlas.height/r.height)));focus=y*atlas.width+x;inspect()}
  map.onkeydown=e=>{if(!atlas||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return
    e.preventDefault();const w=atlas.width,x=focus%w,y=Math.floor(focus/w)
    focus=Math.min(atlas.height-1,Math.max(0,y+Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp')))*w+(x+w+Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'))%w;inspect()}
  place.onchange=()=>{if(place.value!=='')focus=Number(place.value);inspect()}
  field.onchange=draw;period.onchange=()=>void load(false);run.onclick=()=>void load(true)
  cancel.onclick=()=>{stop();status.textContent='계산을 중지했습니다.'}
  root.ontoggle=()=>{if(root.open)void load(false);else stop()}
  clear()
  return {root,stop,setAtlas(a:ContinentalAtlas|null){stop();clear();cache.clear();atlas=a;root.hidden=(a?.settings.terrainVersion??0)<9
    summary.textContent='연중 물리환경 · PB'+(a?.settings.terrainVersion??9)+' 두 해 비교'
    root.open=false;focus=-1
    period.value='360';showOnOpen=(location.hash==='#regimes'||document.documentElement.hasAttribute('data-open-regimes'))&&!root.hidden
    if(showOnOpen)root.open=true}}
}
