import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { connectedHabitats,habitatNames,waterDomain,edgeNeighbors } from '../core/connected-habitats.ts'
import { elevationMeters } from '../core/abiotic-terrain.ts'
import { coordinate } from '../core/catchment-sites.ts'
import { regionCell } from '../core/region.ts'
import { surfaceCover } from '../core/habitat-surface.ts'
import { seasonalHabitatAt } from '../core/seasonal-habitats.ts'
import { riparianStudy } from './riparian-study.ts'
import { button,h } from './pixels.ts'

export function habitatPanel(onSelect:(i:number)=>void){
  const root=h('section','habitat-panel'),heading=h('h3','','연결된 환경'),potential=h('p'),links=h('p'),weather=h('p')
  const controls=h('div','formation-shortcuts')
  root.hidden=true
  const directions=['서쪽','동쪽','북쪽','남쪽','유출 방향','주 유입 방향'] as const
  const destinations:number[]=[]
  const buttons=directions.map((name,k)=>{
    const b=button(name,'text-btn');b.onclick=()=>{if(destinations[k]>=0)onSelect(destinations[k])};controls.append(b);return b
  })
  const cover=h('p'),history=h('p'),coast=h('p'),slope=h('p'),examples=h('div','formation-shortcuts'),study=riparianStudy(onSelect)
  const kinds=['염습지 후보','해안 사구 후보','고산 사면 비교']
  let atlas:ContinentalAtlas|undefined,observation:EnvironmentFrame|undefined
  const sites=[-1,-1,-1],jumps=kinds.map((name,k)=>{
    const b=button(name,'text-btn');examples.append(b);b.onclick=()=>{if(sites[k]>=0)onSelect(sites[k])};return b
  })
  function findExamples(a:ContinentalAtlas,f:EnvironmentFrame){
    if(atlas===a&&observation===f)return
    atlas=a;observation=f;sites.fill(-1)
    const best=[0,0,0]
    for(let j=0;j<a.water.length;j++){
      if(waterDomain(a,j)!==0)continue
      const obs=seasonalHabitatAt(a,f,j)
      if(!obs)continue
      const hill=obs.alpine
      const scores=[obs.coast?.marsh??0,obs.coast?.dune??0,hill?Math.abs(hill.equator-hill.pole)+Math.abs(hill.equatorFreeDays-hill.poleFreeDays)/hill.samples:0]
      scores.forEach((value,k)=>{if(value>best[k]){best[k]=value;sites[k]=j}})
    }
    jumps.forEach((b,k)=>{b.disabled=sites[k]<0})
  }
  root.append(heading,potential,cover,links,weather,history,coast,slope,examples,controls,study.root)
  let showingSeason=false
  function show(a:ContinentalAtlas,frame:EnvironmentFrame,i:number,seasonal:boolean){
    if(showingSeason!==seasonal){
      if(seasonal)heading.after(history,coast,slope)
      else weather.after(history,coast,slope)
      showingSeason=seasonal
    }
    const g=connectedHabitats(a),name=habitatNames[g.primary[i]],mixture=g.second[i]>.08?' · '+habitatNames[g.secondary[i]]+' '+Math.round(g.second[i]*100)+'%':''
    const medium=waterDomain(a,i),body=['연결 육지','호수 수역','연결 해역'][medium]
    const parts=surfaceCover(a).fractions(i),obs=seasonalHabitatAt(a,frame,i)
    const index=(v:number|null)=>v===null?'산출 전':(v*100).toFixed(1)+'/100'
    const percent=(v:number)=>(v*100).toFixed(1)+'%'
    cover.textContent='칸 중심 '+['육지·하천','호수','바다'][medium]+' · 면적 비율은 육지·하천 '+percent(parts.land)+', 호수 '+percent(parts.lake)+', 바다 '+percent(parts.sea)
    history.textContent=obs?'누적 관측 '+obs.startDay+'~'+obs.endDay+'일 · '+obs.days+'일':'계절 누적 자료 없음'
    const c=obs?.coast,s=obs?.alpine
    coast.hidden=!c;slope.hidden=!s
    if(c)coast.textContent='해안 · '+c.samples+'회 관측(3시간 간격) · 침수 '+c.wetHours+'시간 · 침수 중 염분 '+(c.wetSalinity===null?'관측 없음':c.wetSalinity.toFixed(1)+' g/kg')+' · 염습지 '+index(c.marsh)+' · 사구 '+index(c.dune)
    if(s)slope.textContent='고산 초지 · '+s.samples+'일 중 눈 없는 날 '+s.equatorFreeDays+'일(적도향) / '+s.poleFreeDays+'일(극향) · 생장 적합일 비중 '+index(s.equator)+' / '+index(s.pole)
    if(obs&&!c&&!s)history.textContent+=' · 이 지점은 해안·고산 후보 평가 범위 밖'
    findExamples(a,frame);study.show(a,frame,i)
    let observedName:string=name
    if(seasonal&&medium===0){
      observedName='해안·고산 평가 범위 밖'
      if(c)observedName=c.marsh===null||c.dune===null?'해안 바닥 자료 부족'
        :Math.max(c.marsh,c.dune)===0?'해안 식생 지수 0':c.marsh>=c.dune?'염습지 후보':'해안 사구 후보'
      if(s&&(!c||Math.max(s.equator,s.pole)>Math.max(c.marsh??0,c.dune??0)))observedName='고산 초지 후보'
      if(!obs)observedName='계절 관측 전'
    }
    heading.textContent=coordinate(i,a)+' · '+observedName
    potential.textContent='생성 기후의 환경 적합도 비중 · '+name+' '+Math.round(g.first[i]*100)+'%'+mixture
    const outlet=a.outlet[i],z=elevationMeters(a.elevation[i])
    let steepest=0
    edgeNeighbors(i,a.width,a.height,j=>{if(waterDomain(a,j)===medium)steepest=Math.max(steepest,Math.abs(z-elevationMeters(a.elevation[j])))})
    const exit=outlet>=0?(a.marine[outlet]?'해양 유출구':a.closed[outlet]?'내륙 종착지':'유역 종착지')+' '+coordinate(outlet,a):'유출구 없음'
    links.textContent=body+' '+g.component[i]+(medium===2?'':' · '+exit)+(medium===0?' · 인접 육지의 최대 표고차 '+Math.round(steepest)+' m':'')
    const ice=medium===2?' · 해빙 '+Math.round(frame.ice[i]*100)+'%':''
    const water=medium===0?' · 토양수분 '+Math.round(frame.soil[i])+'% · 적설 수량 '+Math.max(0,frame.snow[i]).toFixed(1)+' mm':''
    weather.textContent='오늘의 물리 조건 · '+frame.temperature[i].toFixed(1)+' °C'+water+ice
    const x=i%a.width,y=Math.floor(i/a.width)
    destinations.splice(0,destinations.length,regionCell(a,x-1,y),regionCell(a,x+1,y),regionCell(a,x,y-1),regionCell(a,x,y+1),a.downstream[i],g.upstream[i])
    buttons.forEach((b,k)=>{b.disabled=destinations[k]<0})
  }
  return {root,show}
}
