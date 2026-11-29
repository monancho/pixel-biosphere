import './sediment.css'
import StudyWorker from '../sediment-worker.ts?worker&inline'
import type { StudyMessage } from '../sediment-worker.ts'
import observations from '../observations.json?raw'
import courseObservations from '../course-flood-records.json?raw'
import type { ContinentalAtlas } from '../core/continental.ts'
import type { FloodResult,TideSample,FloodBasin } from '../core/flood-experiment.ts'
import { observationKey,type AnnualSection } from '../core/annual-sections.ts'
import { formatSalinity } from '../core/water-reading.ts'
import { coordinate } from '../core/catchment-sites.ts'
import { channelAnchor,regionPatch,nearestImage } from '../core/region.ts'
import { h,button } from './pixels.ts'

const archives:Record<string,{annual?:AnnualSection[];flood?:FloodResult}>=JSON.parse(observations)
const courses:Record<string,FloodResult>=JSON.parse(courseObservations)
const n=(v:number,d=2)=>v.toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d})
const delta=(v:number,d=2)=>(v>0?'+':'')+n(v,d)
const tabs=['폭우 전후','두 번째 홍수','흙의 행방','밀물·썰물','1년·10년'] as const
const colors=['#cfd6c0','#d6ac69','#a66d51']
function table(labels:string[],rows:string[][]){
  const box=h('div','study-scroll'),t=h('table'),head=t.createTHead().insertRow()
  for(const label of labels)head.append(h('th','',label))
  const body=t.createTBody()
  for(const values of rows){const row=body.insertRow();values.forEach((v,i)=>row.append(h(i?'td':'th','',v)))}
  box.append(t);return box
}
type Column={bed:number;rock:number;depth:number;salinity:number;liquid?:number;change:number;grains?:number[]}
function hasLiquid(v:Pick<Column,'depth'|'liquid'>){return (v.liquid??v.depth)>1e-8}
function sampleSalt(v:Pick<Column,'depth'|'liquid'|'salinity'>){
  return hasLiquid(v)?formatSalinity(v.salinity):'액체 부족 · 측정 불가'
}
function measurements(first:Column,last:Column,labels:string[],extra:string[][]=[]){
  const pair=h('div','study-pair')
  const max=Math.max(.02,first.bed-first.rock+first.depth,last.bed-last.rock+last.depth)
  for(const [j,s] of [first,last].entries()){
    const fig=h('figure','study-column'),c=h('canvas');c.width=184;c.height=78
    const x=c.getContext('2d')!,solid=Math.round(58*(s.bed-s.rock)/max),water=Math.round(58*s.depth/max)
    x.fillStyle='#23332e';x.fillRect(0,0,184,78)
    x.fillStyle='#56564b';x.fillRect(0,66,184,12)
    x.fillStyle='#aa8560';x.fillRect(0,66-solid,184,solid)
    const frac=s.grains?.map(v=>v/Math.max(.000001,s.bed-s.rock))??[.24,.46,.3]
    for(let y=66-solid;y<66;y+=3)for(let px=2;px<184;px+=5){
      const hash=((px*131+y*157+px*y*11)%997)/997
      if(hash>.61)continue
      x.fillStyle=colors[hash/.61<frac[0]?0:hash/.61<frac[0]+frac[1]?1:2]
      x.fillRect(px+(y%3),y,hash<.12?3:1,1)
    }
    x.fillStyle='#568e91';x.fillRect(0,66-solid-water,184,water)
    if(water>0){x.fillStyle='#a9d6c8';x.fillRect(0,66-solid-water,184,1)}
    x.fillStyle='#edd8aa';x.fillRect(0,65-solid,184,1)
    fig.append(h('figcaption','',labels[j]),c,h('strong','',n(s.bed,3)+' m'),h('small','','하상 고도'));pair.append(fig)
  }
  const metrics:[string,number,number,string,number][]=[
    ['기반암 고도',first.rock,last.rock,'m',3],['하상 고도',first.bed,last.bed,'m',3],
    ['퇴적층 전체',(first.bed-first.rock)*1000,(last.bed-last.rock)*1000,'mm',2],
    ['수심',first.depth,last.depth,'m',3]]
  if(first.grains&&last.grains)for(const [k,name] of ['자갈','모래','고운 흙'].entries())metrics.push([name,1000*first.grains[k],1000*last.grains[k],'mm',2])
  const rows=metrics.map(([name,a,b,unit,d])=>[name+' ('+unit+')',n(a,d),n(b,d),delta(b-a,d)])
  rows.push(['염분 (액체 물 기준)',sampleSalt(first),sampleSalt(last),hasLiquid(first)&&hasLiquid(last)?delta(last.salinity-first.salinity,3)+' g/kg':'측정 불가'])
  return [pair,h('p','study-note','같은 수직 눈금 · 청록은 물, 황토색은 입도가 섞인 퇴적층, 회색은 기반암입니다.'),table(['단면 관측값',...labels,'차이'],rows.concat(extra))]
}
function hydrograph(r:FloodResult){
  const width=600,height=145,pad=46,c=h('canvas','study-graph')
  c.width=width*2;c.height=height*2;c.setAttribute('aria-label','일별 유출량과 고정 하상 대조군의 차이')
  const ctx=c.getContext('2d')!,series=r.series,peak=Math.max(.001,...series.map(p=>Math.max(p.live,p.fixed,p.local)))
  const range=Math.max(.00001,...series.map(p=>Math.abs(p.live-p.fixed)))
  const pts=(i:number)=>pad+i*(width-pad-10)/Math.max(1,series.length-1)
  ctx.scale(2,2);ctx.fillStyle='#21322f';ctx.fillRect(0,0,width,height);ctx.font='10px sans-serif';ctx.fillStyle='#c7cdbd';ctx.fillText(n(peak,0),2,13);ctx.fillText('0',10,76)
  ctx.strokeStyle='#526158';ctx.beginPath();ctx.moveTo(pad,76);ctx.lineTo(width-10,76);ctx.moveTo(pad,102);ctx.lineTo(width-10,102);ctx.stroke()
  for(const [key,color] of [['fixed','#eccb80'],['local','#d78f77'],['live','#8dd5c2'],['diff','#b7dfd1']] as const){
    ctx.strokeStyle=color;ctx.lineWidth=key==='live'?1.6:1;ctx.beginPath()
    series.forEach((v,i)=>{const y=key==='diff'?102-18*(v.live-v.fixed)/range:76-66*v[key]/peak;if(i)ctx.lineTo(pts(i),y);else ctx.moveTo(pts(i),y)});ctx.stroke()
  }
  ctx.fillStyle='#c7cdbd';ctx.fillText('Δ '+n(range,2),1,90);ctx.fillText('0',10,106);ctx.fillText('−'+n(range,2),2,123)
  ctx.textAlign='center';for(const j of [0,Math.floor((series.length-1)/2),series.length-1])ctx.fillText(series[j].day+'일',Math.min(width-18,pts(j)),140)
  return c
}
function locality(a:ContinentalAtlas,i:number,path:number[]){
  const tile=h('canvas','study-locator'),w=180,height=100,anchor=channelAnchor(a,i)
  const points=path.map(j=>nearestImage(a,channelAnchor(a,j),anchor))
  const nearby=points.some(p=>Math.hypot(p.x-anchor.x,p.y-anchor.y)<8)
  const xs=[anchor.x],ys=[anchor.y]
  if(nearby)for(const p of points){xs.push(p.x);ys.push(p.y)}
  const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys)
  const d=Math.max(2,Math.min(16,Math.floor(Math.min((w-26)/(x1-x0+2),(height-20)/(y1-y0+2)))))
  const left=Math.floor((x0+x1)*d/2-w/2),top=Math.floor((y0+y1)*d/2-height/2)
  tile.width=w;tile.height=height;tile.setAttribute('aria-label','유역 위치도와 선택한 관측 지점')
  const patch=regionPatch(a,left,top,w,height,false,d,true),ctx=tile.getContext('2d')!,img=ctx.createImageData(w,height)
  img.data.set(patch.rgba)
  for(let j=0;j<w*height;j++){
    const shade=Math.max(-30,Math.min(24,(patch.normalEast[j]-patch.normalNorth[j])*98))
    for(let k=0;k<3;k++)img.data[4*j+k]+=shade
  }
  ctx.putImageData(img,0,0)
  if(nearby&&points.length>1){
    for(const [color,size] of [['#34463f',3],['#f0ca72',1]] as const){
      ctx.strokeStyle=color;ctx.lineWidth=size;ctx.beginPath()
      points.forEach((p,k)=>{const x=p.x*d-left,y=p.y*d-top;if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y)});ctx.stroke()
    }
  }
  const x=Math.round(anchor.x*d-left),y=Math.round(anchor.y*d-top)
  ctx.strokeStyle='#353128';ctx.lineWidth=3;ctx.strokeRect(x-3,y-3,6,6)
  ctx.strokeStyle='#fff1b6';ctx.lineWidth=1;ctx.strokeRect(x-3,y-3,6,6)
  return tile
}
export function sedimentPanel(onMap:(cell:number)=>void){
  const root=h('details','sediment-panel'),title=h('summary','','침식·퇴적 단면 비교'),nav=h('div','study-tabs'),body=h('div','study-content')
  const basin=h('select');basin.setAttribute('aria-label','폭우 실험 유역')
  basin.add(new Option('산지에서 하구까지의 관측 유역','course'));basin.add(new Option('단거리 실험 유역','short'))
  nav.append(basin);root.append(title,nav,body)
  let a:ContinentalAtlas|null=null,tab=0,study:{annual?:AnnualSection[];flood?:FloodResult;course?:FloodResult}={},worker:Worker|null=null
  let basinMode:FloodBasin='short',phase:'storm'|'settled'='settled',pending:HTMLElement|null=null
  let coast:'flat'|'mouth'='flat',pick='bar',annualPick:'source'|'receiver'|'mouth'='receiver'
  const buttons=tabs.map((label,i)=>{const b=button(label,'text-btn');b.onclick=()=>{if((tab===4)!==(i===4))stop();tab=i;draw()};nav.append(b);return b})
  function stop(){worker?.terminate();worker=null;pending=null}
  basin.onchange=()=>{stop();basinMode=basin.value as FloodBasin;coast=basinMode==='course'?'mouth':'flat';pick='source';phase='settled';draw()}
  function setAtlas(next:ContinentalAtlas|null){
    stop();root.open=false;root.hidden=(next?.settings.terrainVersion??0)<6;a=next
    const key=a?observationKey(a.settings):''
    study={...archives[key],course:courses[key]};tab=0;annualPick='receiver';body.replaceChildren()
    basinMode=(a?.settings.terrainVersion??0)>=9?'course':'short';basin.value=basinMode
    coast=basinMode==='course'?'mouth':'flat';pick=basinMode==='course'?'source':'bar';phase='settled'
  }
  function calculate(mode:'annual'|'flood'){
    if(!a||worker)return
    const w=worker=new StudyWorker(),state=pending=h('p','formation-meta','유역을 계산하고 있습니다.')
    state.setAttribute('role','status');body.replaceChildren(state)
    w.onerror=e=>{if(w===worker){stop();state.textContent='계산 오류 · '+e.message}}
    w.onmessage=({data}:MessageEvent<StudyMessage>)=>{
      if(w!==worker)return
      if(data.type==='progress'){state.textContent=(mode==='annual'?'자연 강우':'폭우 실험')+' · '+data.day+' / '+data.total+'일';return}
      stop()
      if(data.type==='error'){state.textContent=data.message;return}
      if(data.type==='flood')study[basinMode==='course'?'course':'flood']=data.result;else study.annual=data.result
      draw()
    }
    w.postMessage({atlas:a,mode,basin:basinMode})
  }
  function draw(){
    if(!root.open||!a||root.hidden)return
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(tab===i)))
    basin.hidden=(a.settings.terrainVersion??0)<9||tab===4
    if(pending){body.replaceChildren(pending);return}
    body.replaceChildren()
    if(tab===4&&!study.annual?.some(v=>v.year===10)){calculate('annual');return}
    const r=tab===4?study.flood:study[basinMode==='course'?'course':'flood']
    if(tab!==4&&!r){calculate('flood');return}
    const meta=h('div','study-meta'),read=h('div','study-read'),numbers=h('div','study-numbers')
    body.append(meta,numbers)
    const location=(cell:number,name:string,choices?:HTMLSelectElement)=>{
      const link=button('관측 지도에서 위치 보기','text-btn');link.onclick=()=>{root.open=false;onMap(cell)}
      read.append(h('h3','',name),h('p','formation-meta',a!.settings.seed+' · '+coordinate(cell,a!)))
      if(choices)read.append(choices)
      read.append(link);meta.append(locality(a!,cell,r?.sites.path??[]),read)
    }
    const summary=(s:string)=>numbers.append(h('p','study-summary',s))
    if(tab===4){
      const years=study.annual!,first=years.find(v=>v.year===1)!,last=years.find(v=>v.year===10)!
      const sel=h('select');sel.setAttribute('aria-label','다년 관측 위치')
      for(const [value,label] of [['source','상류 산지'],['receiver','하구 직전 하천'],['mouth','하구 바다']])sel.add(new Option(label,value))
      sel.value=annualPick;sel.onchange=()=>{annualPick=sel.value as typeof annualPick;draw()}
      const u=first[annualPick],v=last[annualPick];location(u.cell,'자연 강우로 지난 열 해',sel)
      summary('단거리 실험 유역의 각 해 마지막 날 · 이 단면의 하상 높이가 '+delta((v.bed-u.bed)*1000)+' mm 변했습니다.')
      numbers.append(...measurements(u,v,['1년 360일','10년 360일']))
      numbers.append(h('p','study-note','행성 전체에서 초기와 하류 방향이 다른 격자 · 1년 '+first.routes+'개 / 10년 '+last.routes+'개'));return
    }
    if(!r)return
    const {sites,bar}=r
    if(tab===0){
      const choices:Record<string,[number,string]>={source:[sites.source,'상류 산지'],bar:[bar,'표지 흙 퇴적 단면'],receiver:[sites.receiver,'하구 직전 하천'],mouth:[sites.mouth,'하구 바다']}
      if(r.course)for(const [name,cell] of Object.entries(r.course.stations))choices[name]=[cell,name]
      const sel=h('select');sel.setAttribute('aria-label','폭우 관측 위치')
      for(const [key,v] of Object.entries(choices))sel.add(new Option(v[1],key))
      sel.value=pick;sel.onchange=()=>{pick=sel.value;draw()}
      const [i,name]=choices[pick],index=sites.path.indexOf(i),u=r.before[index],v=phase==='storm'&&r.course?r.course.stormDay[index]:r.after[index]
      location(i,name,sel);summary(r.first+'일에 상류 한 칸에 '+r.rain+' mm를 더 내렸습니다. 이 단면의 순높이 변화는 '+delta((v.bed-u.bed)*1000)+' mm입니다.')
      if(r.course){
        const moment=h('select');moment.setAttribute('aria-label','첫 폭우 비교 시점')
        moment.add(new Option('첫 폭우 당일 마감','storm'));moment.add(new Option('다음 폭우 직전','settled'));moment.value=phase
        moment.onchange=()=>{phase=moment.value as typeof phase;draw()};read.append(moment)
        numbers.append(h('p','study-note','산지에서 하구까지 초기 배수 경로 '+sites.path.length+'개 격자 중 '+(index+1)+'번째 지점입니다.'))
      }
      numbers.append(...measurements(u,v,[u.day+'일 · 비 오기 전',v.day+(phase==='storm'?'일 · 첫 폭우 당일':'일 · 다음 비 직전')]));return
    }
    if(tab===1){
      location(bar,'같은 비를 다시 내린 하천')
      const at=r.series.reduce((b,v)=>Math.abs(v.live-v.fixed)>Math.abs(b.live-b.fixed)?v:b)
      const iso=r.series.reduce((b,v)=>Math.abs(v.live-v.local)>Math.abs(b.live-b.local)?v:b)
      const signal=Math.min(Math.abs(iso.local-iso.live)||Infinity,Math.abs(at.fixed-at.live)||Infinity)
      const digits=Number.isFinite(signal)?Math.min(9,Math.max(3,1-Math.floor(Math.log10(signal)))):3
      summary('첫 폭우에서 온 흙 '+n(r.taggedThickness*1000,3)+' mm를 수리 계산에서 제외했을 때 '+iso.day+'일 유출량 차이는 '+delta(iso.local-iso.live,digits)+' L/기준 m²·일입니다.')
      numbers.append(hydrograph(r),h('p','study-note','위 · 변화 하상(청록), 초기 하상 고정(황토), 표지층 제외(주홍)　 아래 · 변화 하상 − 고정 하상. 양쪽 세로축의 눈금은 서로 다릅니다.'),
        table(['날짜','변화 하상','초기 하상 고정','표지층 제외'],[...new Set([r.second,at.day,iso.day,r.series.at(-1)!.day])].sort((x,y)=>x-y).map(d=>{const v=r.series.find(x=>x.day===d)!;return [d+'일',n(v.live,digits),n(v.fixed,digits),n(v.local,digits)]})),
        h('p','study-note',r.second+'일 같은 물·염분 저장 상태로 분기해 '+r.rain+' mm를 다시 내렸습니다. 유출량은 기준 면적 1 m²당 L/일입니다. 이 지점의 하류 격자 '+(at.actual===at.control?'주소는 두 실험에서 같습니다.':'주소가 두 실험에서 다릅니다.')))
      if(r.course){
        const names:Record<number,string>={[sites.source]:'상류 산지',[bar]:'표지 흙 퇴적 단면',[sites.receiver]:'하구 직전 하천',[sites.mouth]:'하구 유입'}
        for(const [name,cell] of Object.entries(r.course.stations))names[cell]=name
        const rows=[...r.course.contrasts].sort((u,v)=>sites.path.indexOf(u.cell)-sites.path.indexOf(v.cell))
        numbers.append(h('h3','','같은 경로에서 두 번째 폭우 관측'),h('p','study-note','지점별로 변화 하상과 고정 하상의 일 유출량 차이가 가장 컸던 날입니다. 유출량에는 자연 강우와 기존 저류수도 포함됩니다.'),
          table(['관측 지점','날짜','변화 하상','고정 하상','차이 (L/기준 m²·일)'],rows.map(v=>{
            const difference=v.live-v.fixed
            const digits=difference?Math.min(9,Math.max(3,1-Math.floor(Math.log10(Math.abs(difference))))):3
            return [names[v.cell],v.day+'일',n(v.live,digits),n(v.fixed,digits),delta(difference,digits)]
          })))
      }
      return
    }
    if(tab===2){
      location(sites.source,'첫 폭우에서 깎인 흙')
      const names=['상류 원위치에 재퇴적','다른 육지 하상','선택한 하구 바닥','다른 바다 바닥','물속에 떠 있는 양','외해 경계로 나간 양']
      const sum=(row:number[])=>row.reduce((x,y)=>x+y,0),total=sum(r.ledger.released)
      summary('상류에서 처음 움직인 '+n(total,3)+' kg 중 '+n(sum(r.ledger.rows[2]),3)+' kg이 '+(r.second-1)+'일에 선택한 하구 바닥에 남았습니다.')
      numbers.append(table(['표지 흙의 위치','자갈','모래','고운 흙','합계'],[...r.ledger.rows.map((v,k)=>[names[k],...v.map(x=>n(x,4)),n(sum(v),4)]),['처음 움직인 양',...r.ledger.released.map(x=>n(x,4)),n(total,4)]]),
        h('p','study-note','기준 격자 면적 1 m²로 환산한 kg입니다. 다시 떠오른 입자도 같은 표지를 유지합니다.'));return
    }
    const t=coast==='mouth'?r.mouthTide:r.tide
    if(!t){summary('이 행성에 조위를 관측할 바다가 없습니다.');return}
    const coastSelect=h('select');coastSelect.setAttribute('aria-label','조석 관측 위치')
    const sameCoast=r.tide&&(r.tide.cell===sites.mouth||a.outlet[r.tide.cell]===sites.mouth)
    coastSelect.add(new Option(sameCoast?'유역 해안 관측점':'별도 해안 관측점','flat'));coastSelect.add(new Option('폭우 실험의 하구','mouth'));coastSelect.value=coast
    coastSelect.onchange=()=>{coast=coastSelect.value as typeof coast;draw()}
    location(t.cell,t.intertidal?'조석이 드나드는 해안':'하구의 바다 조위',coastSelect)
    if(coast==='flat'&&!sameCoast)numbers.append(h('p','study-note','다른 유역에 있는 해안 관측점입니다. 같은 하구의 조위는 위치 선택에서 볼 수 있습니다.'))
    const low=t.samples[t.low],high=t.samples[t.high],label=t.intertidal?'조석 침수 깊이':'평균면 기준 조위'
    summary(t.day+'일 · '+label+'가 '+n(low.stage,3)+' m에서 '+n(high.stage,3)+' m까지 변했습니다.')
    const col=(s:TideSample)=>({...s,rock:t.rock})
    numbers.append(...measurements(col(low),col(high),['저조 '+low.hour+'시','고조 '+high.hour+'시']),
      table(['시각',label+' (m)','전체 수심 (m)','염분 (액체 물 기준)'],t.samples.map(v=>[v.hour+'시',n(v.stage,3),n(v.depth,3),sampleSalt(v)])))
  }
  root.ontoggle=()=>{if(root.open)draw();else stop()}
  return {root,setAtlas,close(){root.open=false;stop()}}
}
