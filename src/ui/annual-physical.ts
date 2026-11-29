import { formatSalinity } from '../core/water-reading.ts'
import data from '../physical-records.json?raw'
import { observationKey } from '../core/annual-sections.ts'
import type { Settings } from '../core/types.ts'
import { h,button } from './pixels.ts'

type Hour={hour:number;tide:number;salinity:number;depth:number;liquid?:number;saltBracket?:number[]}
type Point={i:number;temp:number;bed:number;hours:Hour[]}
type RecordSet={coast:number;annual:{day:number;points:Point[]}[]}
const archive:Record<string,RecordSet>=JSON.parse(data)
export const savedPhysical=(s:Settings)=>archive[observationKey(s)]
function atTide(left:Hour,right:Hour,level:number):Hour{
  const t=(level-left.tide)/(right.tide-left.tide)
  if(t===0)return left
  if(t===1)return right
  const result={hour:left.hour+t*(right.hour-left.hour),tide:level,depth:left.depth+t*(right.depth-left.depth)}
  if(left.liquid!==undefined&&right.liquid!==undefined){
    const a=left.liquid*(1-t),b=right.liquid*t,liquid=a+b
    return {...result,liquid,salinity:liquid>1e-8?(a*left.salinity+b*right.salinity)/liquid:0}
  }
  return {...result,salinity:0,saltBracket:[left.salinity,right.salinity]}
}
function archiveSalinity(v:Hour){
  if(v.liquid!==undefined&&v.liquid<=1e-8)return '액체 부족 · 측정 불가'
  if(v.depth<=1e-8)return '수면 없음'
  if(v.saltBracket)return v.saltBracket.map(n=>formatSalinity(n)).join(' → ')+' (양끝 표본)'
  return formatSalinity(v.salinity)
}
// 두 해에 공통으로 관측한 밀물 구간에서 비교한다. 표본 밖으로 외삽하지 않는다.
export function comparableTides(first:Hour[],second:Hour[]){
  let span=.001,result:Hour[]|undefined
  for(let i=1;i<first.length;i++)for(let j=1;j<second.length;j++){
    const a=first[i-1],b=first[i],c=second[j-1],d=second[j]
    const low=Math.max(a.tide,c.tide),high=Math.min(b.tide,d.tide)
    if(high-low<=span)continue
    const level=Math.min(high,Math.max(low,0));span=high-low
    result=[atTide(a,b,level),atTide(c,d,level)]
  }
  return result
}
export function annualPhysical(s:Settings,focus:number,select:(i:number,name:string)=>void){
  const panel=h('div'),r=savedPhysical(s)
  if(!r)return panel
  const all=r.annual[0].points,index=all.find(p=>p.i===focus)?.i??all[0].i
  const nav=h('div','formation-shortcuts')
  for(const {i} of all){
    const b=button('격자 '+i,'text-btn');b.setAttribute('aria-pressed',String(i===index))
    b.onclick=()=>select(i,'다년 관측 지점');nav.append(b)
  }
  const points=r.annual.map(d=>d.points.find(p=>p.i===index)!)
  const common=points.length===2?comparableTides(points[0].hours,points[1].hours):undefined
  const samples=common??points.map(p=>p.hours[4])
  const note=h('p','study-note',s.seed+' · '+s.width+' × '+s.height+' · 격자 '+index+' · '+(common?'같은 밀물 조위에서 세 시간 표본을 보간했습니다.':'관측일의 같은 시각 12시를 비교합니다.'))
  const table=h('table'),head=h('tr')
  for(const label of ['관측일','시각 h','조위 m','수심 m','염분 g/kg','하상 변화 mm'])head.append(h('th','',label))
  table.append(head)
  samples.forEach((v,k)=>{
    const tr=h('tr')
    for(const value of [String(r.annual[k].day),v.hour.toFixed(2),v.tide.toFixed(3),v.depth.toFixed(3),archiveSalinity(v),(points[k].bed*1000).toFixed(3)])tr.append(h('td','',value))
    table.append(tr)
  })
  const wrap=h('div','physical-scroll');wrap.append(table)
  panel.append(nav,note,wrap,h('p','study-note','저장한 자연 강우 실행에서 행성 전체의 해륙 전환은 '+r.coast+'회였습니다. 하상 변화는 관측일 종료 시점입니다. 염분은 액체 물 1 kg당 소금 질량입니다.'+(samples.some(v=>v.liquid===undefined)?' 액상 저장량이 빠진 기록은 인접한 두 시각의 염분을 표시합니다. 완전 결빙 여부는 당일 관측에서 확인할 수 있습니다.':'')))
  return panel
}

