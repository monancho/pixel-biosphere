import ExchangeWorker from '../exchange-worker.ts?worker&inline'
import type { ExchangeReply } from '../exchange-worker.ts'
import type { ExchangeResult,ExchangeRun } from '../core/exchange-experiment.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import { observationKey } from '../core/annual-sections.ts'
import { coordinate } from '../core/catchment-sites.ts'
import { rowWeights } from '../core/sphere.ts'
import { exchangePlot,hourLabel,plotIndex } from './exchange-plot.ts'
import { button,h } from './pixels.ts'
import './exchange-panel.css'

const format=(x:number,places=2)=>x.toLocaleString('ko-KR',{maximumFractionDigits:places})
const small=(x:number)=>x!==0&&Math.abs(x)<.005?x.toExponential(2):format(x)
const label=(text:string,el:HTMLElement)=>{const l=h('label','',text);l.append(el);return l}
function chart(title:string,legend:string){
  const fig=h('figure'),canvas=h('canvas'),cap=h('figcaption','',title),key=h('p','exchange-key',legend)
  canvas.setAttribute('aria-label',title);canvas.setAttribute('role','img')
  fig.append(cap,canvas,key);return {fig,canvas,cap,key}
}
export function exchangePanel(){
  const root=h('details','exchange-panel'),summary=h('summary','','범람원이 하류 유량을 바꾸는 과정')
  const status=h('p','exchange-location'),notice=h('output'),run=button('이 행성에서 비교','text-btn'),stop=button('계산 중지','text-btn')
  notice.setAttribute('aria-live','polite')
  const body=h('section'),bed=h('select'),controls=h('div','exchange-controls'),timeline=h('input'),instant=h('output')
  bed.add(new Option('변하는 하상','moving'));bed.add(new Option('고정 하상','fixed'))
  timeline.type='range';timeline.min='0';timeline.step='1';timeline.setAttribute('aria-label','3시간 관측 시점')
  controls.append(label('하상 조건',bed),label('관측 시점',timeline),instant)
  const grid=h('div','exchange-charts')
  const q=chart('하류 유량 · m³/s','청록 실선은 범람원 연결, 모래색 점선은 교환을 닫은 대조군입니다.')
  const flux=chart('본류와 범람원이 주고받은 물 · m³ / 3시간','위쪽은 본류에서 범람원으로 넘은 물, 아래쪽은 본류로 돌아온 물입니다.')
  const zoomReturn=button('돌아온 물 확대','text-btn'),fluxTitle=flux.cap.textContent,fluxLegend=flux.key.textContent
  let returnOnly=false
  flux.fig.append(zoomReturn);grid.append(q.fig,flux.fig)
  const station=h('p','exchange-station'),values=h('dl','exchange-values')
  const note=h('details','exchange-method')
  note.append(h('summary','','실험 조건과 측정 단위'),h('p','','같은 초기 지형과 날씨에서 하상 고정 여부와 측방 교환 여부를 각각 바꿔 네 번 계산합니다. 고정 조건에서는 물길 계산에 쓰는 바닥 높이를 유지합니다. 각 그래프의 세로 눈금은 두 하상 조건이 공유합니다.'),
    h('p','','유량은 하류 격자의 출구를 3시간 동안 통과한 체적을 초로 나눈 값입니다. 하류 유량 차이에는 유역 내 여러 하천의 교환이 함께 반영됩니다. 저류와 고립수는 강우 지점 격자의 마감 재고이며, 고립수는 전체 저류에 포함됩니다. 월류 4시간·배수 12시간은 이 모형에서 가정한 완화시간입니다.'))
  const guide=h('p','exchange-guide'),peaks=h('table','exchange-peaks')
  body.append(guide,controls,grid,station,values,peaks,note)
  root.append(summary,status,notice,run,stop,body)
  let atlas:ContinentalAtlas|null=null,data:ExchangeResult|null=null,worker:Worker|null=null
  const cache=new Map<string,ExchangeResult>()
  let embedded:Record<string,ExchangeResult>|undefined
  function halt(){worker?.terminate();worker=null;run.disabled=false;stop.hidden=true}
  function pair():[ExchangeRun,ExchangeRun]{
    const list=data!.runs.filter(r=>r.fixed===(bed.value==='fixed'))
    return [list.find(r=>r.coupled)!,list.find(r=>!r.coupled)!]
  }
  function paint(){
    if(!root.open||!data?.site||body.hidden||!root.isConnected)return
    const [live,closed]=pair(),k=Number(timeline.value),s=live.samples[k],c=closed.samples[k]
    const all=data.runs.flatMap(r=>r.samples),hours=live.samples.map(row=>row.hour)
    const qMax=Math.max(1,...all.map(v=>v.receiverM3s))*1.03
    const exchangeMax=Math.max(1,...all.map(v=>Math.max(v.enteredM3,v.returnedM3)))*1.03
    exchangePlot(q.canvas,[{values:live.samples.map(v=>v.receiverM3s),color:'#71d5bc'},{values:closed.samples.map(v=>v.receiverM3s),color:'#dfc48f',dashed:true}],hours,data.rainDays,k,[0,qMax])
    if(returnOnly){
      const maxReturn=Math.max(1,...all.map(v=>v.returnedM3))*1.03
      exchangePlot(flux.canvas,[{values:live.samples.map(v=>v.returnedM3),color:'#e0a47e'}],hours,data.rainDays,k,[0,maxReturn])
    }else{
      exchangePlot(flux.canvas,[{values:live.samples.map(v=>v.enteredM3),color:'#71d5bc'},{values:live.samples.map(v=>-v.returnedM3),color:'#e0a47e'}],hours,data.rainDays,k,[-exchangeMax,exchangeMax])
    }
    flux.cap.textContent=returnOnly?'범람원에서 본류로 돌아온 물 · m³ / 3시간':fluxTitle
    flux.key.textContent=returnOnly?'살구색 선이 높을수록 그 3시간 동안 더 많은 물이 돌아왔습니다.':fluxLegend
    zoomReturn.textContent=returnOnly?'월류·반환 함께 보기':'돌아온 물 확대'
    zoomReturn.setAttribute('aria-label',zoomReturn.textContent);zoomReturn.setAttribute('aria-pressed',String(returnOnly))
    instant.textContent=hourLabel(s.hour);timeline.setAttribute('aria-valuetext',instant.textContent)
    q.canvas.setAttribute('aria-label',instant.textContent+' 하류 유량, 연결 '+small(s.receiverM3s)+' · 닫힘 '+small(c.receiverM3s)+' m³/s')
    flux.canvas.setAttribute('aria-label',instant.textContent+' 월류 '+format(s.enteredM3)+' · 반환 '+format(s.returnedM3)+' m³')
    const stats=[['하류 유량 · 연결 / 닫힘',small(s.receiverM3s)+' / '+small(c.receiverM3s)+' m³/s'],
      ['본류에서 넘은 물',small(s.enteredM3)+' m³'],['본류로 돌아온 물',small(s.returnedM3)+' m³'],
      ['범람원 저류 / 고립수',small(s.storedM3)+' / '+small(s.pondM3)+' m³'],
      ['범람원 염분 질량',small(s.saltKg)+' kg'],
      ['부유 자갈 / 모래 / 고운 흙',s.grainsKg.map(v=>small(v)).join(' / ')+' kg']]
    values.replaceChildren(...stats.map(([name,value])=>{const div=h('div');div.append(h('dt','',name),h('dd','',value));return div}))
  }
  function comparePeaks(){
    peaks.replaceChildren()
    if(!data?.site)return
    peaks.createCaption().textContent='강우 후 관측 구간의 하류 최대 유량'
    const head=peaks.createTHead().insertRow()
    for(const title of ['강우','연결 · m³/s','닫힘 · m³/s','최대 시각 차이'])head.append(h('th','',title))
    const tbody=peaks.createTBody(),[live,closed]=pair()
    for(const [i,day] of data.rainDays.entries()){
      const from=(day-1)*24,to=((data.rainDays[i+1]??(data.days+1))-1)*24
      const maximum=(r:ExchangeRun)=>r.samples.filter(s=>s.hour>from&&s.hour<=to).reduce((best,s)=>s.receiverM3s>best.receiverM3s?s:best)
      const a=maximum(live),b=maximum(closed),delta=a.hour-b.hour
      const stamp=(s:typeof a)=>hourLabel(s.hour)+(s.hour===from+3||s.hour===to?' (구간 경계)':'')
      const line=tbody.insertRow()
      for(const text of [day+'일',format(a.receiverM3s)+' · '+stamp(a),format(b.receiverM3s)+' · '+stamp(b),
        delta===0?'같은 표본':Math.abs(delta)+'시간 '+(delta>0?'늦음':'빠름')])line.insertCell().textContent=text
    }
  }
  function show(result:ExchangeResult){
    data=result;halt();run.hidden=true;notice.textContent='';body.hidden=!result.site
    if(!result.site){status.textContent=result.reason;return}
    const {source,receiver}=result.site
    status.textContent=atlas!.settings.seed+' · 강우 지점 '+coordinate(source,atlas!)+' → 하류 '+coordinate(receiver,atlas!)
    const {width,height}=atlas!,area=4*Math.PI*6371**2/(width*height)*rowWeights(height)[Math.floor(source/width)]
    guide.textContent=result.rainDays.join('일과 ')+'일 첫 3시간에 같은 격자 전체(약 '+format(area,0)+' km²)에 각각 '+result.rainMm+' mm를 공급했습니다. 황토색 띠는 두 강우 시각입니다.'
    station.textContent='강우 지점의 물질 재고와 하류 유량'
    const [live]=pair()
    timeline.max=String(live.samples.length-1)
    let peak=0
    for(let i=1;i<live.samples.length;i++)if(live.samples[i].enteredM3>live.samples[peak].enteredM3)peak=i
    timeline.value=String(peak);comparePeaks();paint()
  }
  function open(){
    if(!atlas||root.hidden||!root.open)return
    if(data){paint();return}
    embedded??=JSON.parse(document.getElementById('exchange-cache')?.textContent??'{}') as Record<string,ExchangeResult>
    const key=observationKey(atlas.settings),stored=cache.get(key)??embedded[key]
    if(stored){show(stored);return}
    status.textContent=atlas.settings.seed+' · 새 시드의 하곡과 하류를 찾아 네 조건을 계산할 수 있습니다.';run.hidden=false
  }
  run.onclick=()=>{
    if(!atlas||worker)return
    const current=new ExchangeWorker(),key=observationKey(atlas.settings);worker=current;stop.hidden=false;run.disabled=true
    notice.textContent='하천 단면과 관측 지점을 준비하고 있습니다.'
    current.onmessage=({data:r}:MessageEvent<ExchangeReply>)=>{
      if(current!==worker)return
      if('step' in r){notice.textContent=r.step+' / '+r.total+' 행성·일 계산';return}
      halt()
      if('error' in r){notice.textContent=r.error;return}
      cache.set(key,r.result);show(r.result)
    }
    current.onerror=e=>{if(current===worker){halt();notice.textContent=e.message}}
    current.postMessage(atlas.settings)
  }
  function cancel(){
    if(!worker)return
    halt();notice.textContent='계산을 중지했습니다.'
  }
  stop.onclick=cancel
  function selectPeakReturn(){
    const samples=pair()[0].samples
    const peak=samples.reduce((best,v,i)=>v.returnedM3>samples[best].returnedM3?i:best,0)
    if(samples[peak].returnedM3>0)timeline.value=String(peak)
  }
  zoomReturn.onclick=()=>{returnOnly=!returnOnly;if(returnOnly)selectPeakReturn();paint()}
  timeline.oninput=paint;bed.onchange=()=>{if(returnOnly)selectPeakReturn();comparePeaks();paint()}
  for(const {canvas} of [q,flux])canvas.onclick=e=>{if(data?.site){timeline.value=String(plotIndex(canvas,e.clientX,pair()[0].samples.length));paint()}}
  const resize=new ResizeObserver(()=>{if(root.open)paint()});resize.observe(grid)
  root.ontoggle=()=>{if(root.open)open();else cancel()}
  return {root,close(){root.open=false;cancel()},setAtlas(a:ContinentalAtlas|null){
    halt();atlas=a;data=null;returnOnly=false;body.hidden=true;run.hidden=true;status.textContent=notice.textContent='';bed.value='moving'
    root.hidden=(a?.settings.terrainVersion??0)<9
    root.open=!root.hidden&&(location.hash==='#exchange'||document.documentElement.hasAttribute('data-open-exchange'))
    if(root.open){open();requestAnimationFrame(()=>root.scrollIntoView({block:'start'}))}
  }}
}
