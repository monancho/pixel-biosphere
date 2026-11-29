import type { ObservationRule } from './core/observation-rule.ts'

const rules=new Map<string,ObservationRule>()
export function lastEnvironmentRule(identity:string):ObservationRule|undefined{
  const current=rules.get(identity)
  if(current)return current
  try{
    const saved=localStorage.getItem('pb-환경규칙-v1/'+identity)
    if(saved==='pb9'||saved==='floodplain-v1')return saved
  }catch{/* 파일로 연 관측소의 임시 보관 */}
  return undefined
}
export function rememberEnvironmentRule(identity:string,rule:ObservationRule){
  rules.set(identity,rule)
  try{localStorage.setItem('pb-환경규칙-v1/'+identity,rule)}catch{/* 임시 보관 */}
}
const dates=new Map<string,number>()
export function lastEnvironmentDay(identity:string){
  try{
    const d=Number(localStorage.getItem('pb-환경관측-v1/'+identity))
    if(Number.isFinite(d)&&d>=1&&d<=Number.MAX_SAFE_INTEGER)return d
  }catch{/* 저장 공간이 없는 환경에서도 날짜를 직접 선택할 수 있다. */}
  return dates.get(identity)
}
export function rememberEnvironmentDay(identity:string,day:number){
  dates.set(identity,day)
  try{localStorage.setItem('pb-환경관측-v1/'+identity,String(day))}catch{/* 임시 관측 */}
}

