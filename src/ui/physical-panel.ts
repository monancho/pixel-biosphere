import { salinityReading } from '../core/water-reading.ts'
import { annualPhysical,savedPhysical } from './annual-physical.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { catchmentSites,coordinate } from '../core/catchment-sites.ts'
import { button,h } from './pixels.ts'

type View={a:ContinentalAtlas;source:ContinentalAtlas;f:EnvironmentFrame;i:number}
const labels=['적설과 흡수광','유출과 염분','하상과 물골','여러 해 비교'] as const
export function physicalPanel(read:()=>View|null,select:(i:number,name:string)=>void){
  const root=h('details','sediment-panel physical-panel'),summary=h('summary','','세 시간 간격 물리 관측')
  const tools=h('div','study-tabs'),stations=h('div','formation-shortcuts'),body=h('div','bank-body')
  const tabs=labels.map((name,k)=>{const b=button(name,'text-btn');b.onclick=()=>{mode=k;draw()};tools.append(b);return b})
  root.append(summary,tools,stations,body)
  let mode=0,cache='',last:EnvironmentFrame|null=null,current:ContinentalAtlas|null=null
  function draw(){
    if(root.hidden||!root.open)return
    const v=read(),p=v?.f.planet
    if(!v||!p?.energy||!p.sections){body.replaceChildren(h('p','','선택한 날짜를 계산하고 있습니다.'));return}
    const {a,source,f,i}=v,key=i+'/'+mode
    if(last===f&&key===cache)return
    cache=key;last=f
    if(current!==a||stations.childElementCount===0){
      current=a;stations.replaceChildren()
      const sites=catchmentSites(a),choices:[string,number][]=[]
      if(sites)choices.push(['폭우 실험 상류',sites.source],['하구 직전',sites.receiver],['유역 출구',sites.mouth])
      const split=Object.entries(p.branches??{}).sort((u,v)=>v[1].side.water-u[1].side.water)[0]
      if(split)choices.push(['충적지 물골',Number(split[0])])
      const moved=a.marine.findIndex((x,k)=>x!==source.marine[k])
      if(moved>=0)choices.push(['해륙이 바뀐 곳',moved])
      for(const [name,index] of choices){const b=button(name,'text-btn');b.onclick=()=>select(index,name);stations.append(b)}
    }
    tabs.forEach((b,k)=>b.setAttribute('aria-pressed',String(mode===k)))
    if(mode===3){
      body.replaceChildren(annualPhysical(a.settings,i,select));return
    }
    const caption=h('p','study-note',a.settings.seed+' · '+coordinate(i,a)+' · 격자 '+i+' · '+f.day+'일')
    const table=h('table'),thead=h('thead'),head=h('tr'),tbody=h('tbody')
    const headers=mode===0?['시각','입사광','자연 지표 흡수광','맨땅 / 눈 흡수광','맨땅 / 눈 온도']:mode===1?['시각','수심','염분','직전 3시간 유출량']:['시각','하상 변화','수심','바다·하구 조위']
    for(const label of headers)head.append(h('th','',label));thead.append(head);table.append(thead,tbody)
    const str=(n:number,places=2)=>n.toLocaleString('ko-KR',{maximumFractionDigits:places})
    const sea=!!a.marine[i],lake=a.water[i]===2
    for(let k=0;k<p.hours.length;k++){
      const e=p.energy.hours[k],s=p.sections[k],tr=h('tr'),values=[String(k*3)+'시']
      if(mode===0)values.push(str(e.incident[i],0),str(e.incident[i]-e.reflected[i],0),sea||lake?'해당 없음':str(e.bareAbsorbed[i],0)+' / '+str(e.snowAbsorbed[i],0),sea||lake?'해당 없음':str(e.bare[i],1)+' / '+str(e.snowy[i],1))
      if(mode===1)values.push(str(s.depth[i],3),salinityReading(f,i,k*3),!k||sea?'—':str(s.flow![i]-p.sections[k-1].flow![i],3))
      if(mode===2)values.push(str(s.deposit[i]*1000,3),str(s.depth[i],3),sea||p.grains?.tidalConnected[i]?str(p.hours[k].tide[i],3):'—')
      values.forEach((value,n)=>tr.append(h(n===0?'th':'td','',value)));tbody.append(tr)
    }
    const note=mode===0?'복사량은 W/m², 온도는 °C입니다. 육지의 두 대조 지표는 0시에 같은 온도에서 시작하고 쌓인 눈의 수량을 0 mm와 100 mm로 둡니다.':mode===1?'수심은 m, 염분은 액체 물 1 kg당 소금 g, 유출량은 기준 면적 1 m²당 L입니다. 하구 출구에서 고른 수심과 염분은 바다의 값입니다.':'하상 변화는 형성 당시 대비 mm, 수심과 조위는 m입니다. 사주 양쪽의 물길은 지역 확대에서 볼 수 있습니다.'
    const wrap=h('div','physical-scroll');wrap.append(table);body.replaceChildren(caption,wrap,h('p','study-note',note))
  }
  root.ontoggle=draw
  return {root,draw,setAtlas(a:ContinentalAtlas|null){root.open=false;root.hidden=(a?.settings.terrainVersion??0)<8;tabs[3].hidden=!a||!savedPhysical(a.settings);mode=0;stations.replaceChildren();current=null;cache='';last=null}}
}

