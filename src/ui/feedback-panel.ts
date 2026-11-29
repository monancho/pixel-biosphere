import FeedbackWorker from '../feedback-worker.ts?worker&inline'
import type { FeedbackReply } from '../feedback-worker.ts'
import { observationKey } from '../core/annual-sections.ts'
import { coordinate } from '../core/catchment-sites.ts'
import type { FeedbackResult } from '../core/feedback-experiment.ts'
import { floodplainSites,makeReachFloodplain,makeFloodplainState,stepFloodplain } from '../core/floodplain.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import { button,h } from './pixels.ts'
import './feedback-panel.css'

const designStages=[.12,.30,.42,.80,1.20,.80,.42,.30,.10]
const n=(v:number,d=2)=>v.toLocaleString('ko-KR',{maximumFractionDigits:d})
const detail=(v:number)=>Math.abs(v)>0&&Math.abs(v)<.00001?v.toExponential(2):n(v,5)
const label=(s:string,input:HTMLElement)=>{const l=h('label','',s);l.append(input);return l}
const select=()=>h('select')
function table(headings:string[],rows:string[][]){
  const el=h('table','feedback-table'),tr=el.createTHead().insertRow()
  for(const title of headings)tr.append(h('th','',title))
  const body=el.createTBody()
  for(const values of rows){const row=body.insertRow();for(const v of values)row.insertCell().textContent=v}
  return el
}

export function feedbackPanel(){
  const root=h('details','feedback-panel')
  root.append(h('summary','','두 번의 비와 범람원'))
  const intro=h('p','','같은 지형에 비를 두 번 내려 토양과 모래가 물길에 미친 영향을 비교합니다. 이 실험의 하곡 지도는 일별 수위와 통과량으로 범람 면적을 추정합니다.')
  const experiment=h('section'),status=h('output'),run=button('이 행성 계산','text-btn'),cancel=button('중지','text-btn')
  status.setAttribute('aria-live','polite');cancel.hidden=true
  const date=select(),rows=h('div'),daily=h('div','feedback-controls')
  for(let i=1;i<=18;i++)date.add(new Option(i+'일'+([7,14].includes(i)?' · 비':''),String(i)))
  date.value='14';daily.append(label('비교 날짜',date));daily.hidden=true
  experiment.append(h('h3','','두 차례 강수'),h('p','','7일과 14일에 한 지점에 각각 85 mm를 공급합니다. 네 조건 모두 동향 13 m/s, 북향 3 m/s의 바람과 같은 초기 지형을 씁니다. 다른 자연 강수는 끕니다.'),run,cancel,status,daily,rows)
  const flood=h('section'),place=select(),mode=select(),phase=h('input'),controls=h('div','feedback-controls')
  mode.add(new Option('같은 수위로 두 하곡 비교','design'))
  mode.add(new Option('행성에서 계산한 일별 수심','planet'));mode.options[1].disabled=true
  phase.type='range';phase.min='0';phase.max=String(designStages.length-1);phase.value='8';phase.step='1'
  controls.append(label('하곡',place),label('수위 조건',mode),label('진행 단계',phase))
  function chart(){
    const canvas=h('canvas'),read=h('p','feedback-numbers'),caption=h('figcaption'),fig=h('figure')
    canvas.setAttribute('role','img');fig.append(canvas,caption,read)
    return {canvas,read,caption,fig}
  }
  const first=chart(),second=chart(),pair=h('div','feedback-pair')
  pair.append(first.fig,second.fig)
  const legend=h('div','feedback-legend')
  for(const [type,title] of [['channel','본류'],['flood','연결된 범람원'],['pond','물이 남은 웅덩이']]){
    const item=h('span','',title);item.prepend(h('i',type));legend.append(item)
  }
  flood.append(h('h3','','물이 넘고 빠진 자리'),controls,pair,legend,
    h('p','','동일 수위 비교는 하상 위 0.12 m에서 1.20 m까지 올린 뒤 0.10 m로 내립니다. 면적은 하천 폭을 강조한 지역 격자에서 잰 값입니다. 행성 수심 보기에서는 해당 하곡의 하루 통과량을 교환 상한으로 씁니다. 지역의 저류량은 독립적으로 집계합니다.'))
  root.append(intro,flood,experiment)
  let atlas:ContinentalAtlas|null=null,result:FeedbackResult|null=null,worker:Worker|null=null
  const patches=new Map<number,ReturnType<typeof makeReachFloodplain>>()
  const cache=new Map<string,FeedbackResult>()
  let packed:Record<string,FeedbackResult>|undefined
  function stop(){worker?.terminate();worker=null;run.disabled=false;cancel.hidden=true}
  function clearTable(){daily.hidden=true;rows.replaceChildren();mode.options[1].disabled=true}
  function describe(){
    if(!result||!atlas)return
    const day=Number(date.value),readings=result.runs.map(r=>r.rows[day-1])
    const matrix=result.runs.map((r,i)=>{const b=readings[i];return [r.name,n(b.soilMm),detail(b.sourceMm),detail(b.receiverMm),detail(b.windBedMm)]})
    const wind=readings[3].sourceMm-readings[1].sourceMm
    rows.replaceChildren(table(['계산 조건','토양수 mm','강우 지점 유출 mm','바로 하류 유출 mm','바람에 의한 하상 변화 mm'],matrix),
      h('p','','유출은 하루 동안 하류로 건너간 물을 해당 격자 전체 면적으로 나눈 환산 수심입니다. 토양 연결 조건에 모래를 추가했을 때 강우 지점 유출 차이는 '+detail(wind)+' mm입니다.'))
    status.textContent=atlas.settings.seed+' · 강우 지점 '+coordinate(result.source,atlas)+' → 하류 '+coordinate(result.receiver,atlas)
    daily.hidden=false;mode.options[1].disabled=false
  }
  function drawValley(view:ReturnType<typeof chart>,cell:number,title:string){
    if(!atlas)return
    const {canvas,caption,read}=view
    let terrain=patches.get(cell)
    if(!terrain){terrain=makeReachFloodplain(atlas,cell);patches.set(cell,terrain)}
    const seq=mode.value==='planet'?result?.stages[cell]:designStages
    if(!seq?.length)return
    phase.max=String(seq.length-1)
    const k=Math.min(Number(phase.value),seq.length-1),s=makeFloodplainState(terrain)
    const exchange=mode.value==='planet'?result?.throughM3[cell]:undefined
    let stats=stepFloodplain(terrain,s,seq[0],exchange?.[0])
    for(let i=1;i<=k;i++)stats=stepFloodplain(terrain,s,seq[i],exchange?.[i])
    canvas.width=terrain.width;canvas.height=terrain.height
    const ctx=canvas.getContext('2d')!,img=ctx.createImageData(terrain.width,terrain.height)
    img.data.set(terrain.baseRgba)
    for(let i=0;i<s.kind.length;i++){
      const kind=s.kind[i];if(!kind)continue
      const color=kind===1?[35,99,115]:kind===2?[60,151,154]:[140,106,153]
      const alpha=Math.min(.87,.58+.12*s.depthM[i])
      for(let c=0;c<3;c++)img.data[i*4+c]=img.data[i*4+c]*(1-alpha)+color[c]*alpha
      img.data[i*4+3]=255
    }
    ctx.putImageData(img,0,0)
    const at=mode.value==='planet'?(k+1)+'일 마감':k===0?'시작':k===4?'최고 수위':k<4?'상승 '+k+'단계':'감수 '+(k-4)+'단계'
    caption.textContent=title+' · '+coordinate(cell,atlas)+' · '+at+' · 도달 수위 '+n(stats.stageM,3)+' m'+(exchange?' / 목표 '+n(seq[k],3)+' m':'')
    canvas.setAttribute('aria-label',caption.textContent)
    read.textContent='하도 밖 연결 침수 '+n(stats.connectedAreaM2/1e6,3)+' km² · 남은 웅덩이 '+n(stats.pondAreaM2/1e6,3)+' km² · 총 저장 '+n(stats.storageM3,0)+' m³'
    if(exchange&&stats.exchangeLimited)read.textContent+=' · 하루 교환 한도 '+n(exchange[k],0)+' m³ 도달'
  }
  function draw(){
    if(!atlas||!place.options.length||!root.open)return
    const sel=place.selectedOptions[0]
    drawValley(first,Number(sel.value),sel.text)
    const other=Array.from(place.options).find(o=>o!==sel)
    second.fig.hidden=!other
    if(other)drawValley(second,Number(other.value),other.text)
  }
  function open(){
    if(!atlas||!root.open)return
    if(!place.options.length){
      for(const [name,cell] of Object.entries(floodplainSites(atlas)))place.add(new Option(name,String(cell)))
      if(place.options.length>1)place.selectedIndex=place.options.length-1
      const empty=!place.options.length
      controls.hidden=legend.hidden=empty
      if(empty){first.caption.textContent='이 행성에는 비교할 내륙 하천이 없습니다.';second.fig.hidden=true}
    }
    packed??=JSON.parse(document.getElementById('feedback-cache')?.textContent??'{}') as Record<string,FeedbackResult>
    const key=observationKey(atlas.settings)
    result=cache.get(key)??packed[key]??null
    if(result){describe();run.hidden=true}else status.textContent='이 시드의 18일 비교 결과를 계산할 수 있습니다.'
    draw()
  }
  run.onclick=()=>{
    if(!atlas||worker)return
    const key=observationKey(atlas.settings),w=new FeedbackWorker();worker=w;run.disabled=true;cancel.hidden=false
    status.textContent='행성을 준비하고 있습니다.'
    w.onmessage=({data}:MessageEvent<FeedbackReply>)=>{
      if(worker!==w)return
      if('step' in data){status.textContent=data.step+' / '+data.total+' 행성·일';return}
      stop()
      if('error' in data){status.textContent=data.error;return}
      result=data.result;cache.set(key,result);run.hidden=true;describe();draw()
    }
    w.onerror=e=>{if(worker===w){stop();status.textContent='계산 오류 · '+e.message}}
    w.postMessage(atlas.settings)
  }
  date.onchange=describe;phase.oninput=draw;place.onchange=draw
  mode.onchange=()=>{phase.value=mode.value==='design'?'8':'0';draw()}
  cancel.onclick=()=>{stop();status.textContent='계산을 중지했습니다.'}
  root.ontoggle=()=>{if(root.open)open();else stop()}
  return {root,close(){root.open=false;stop()},setAtlas(a:ContinentalAtlas|null){
    stop();atlas=a;patches.clear();result=null;clearTable();run.hidden=false;place.replaceChildren()
    for(const view of [first,second]){view.canvas.width=0;view.canvas.height=0;view.caption.textContent='';view.read.textContent=''}
    mode.value='design';phase.max=String(designStages.length-1);phase.value='8';date.value='14';status.textContent=''
    root.hidden=(a?.settings.terrainVersion??0)<9
    root.open=!root.hidden&&(location.hash==='#feedback'||document.documentElement.hasAttribute('data-open-feedback'))
    if(root.open){open();requestAnimationFrame(()=>root.scrollIntoView({block:'start'}))}
  }}
}
