import type { EnvironmentFrame } from './abiotic.ts'
import type { ContinentalAtlas } from './continental.ts'
import { hourValue } from './planet-model.ts'
import { nodeBed,reachBed } from './bank-profile.ts'
import { reachSpeed } from './reach-transport.ts'
import { cellAngles,direction,dot,rowWeights } from './sphere.ts'

// 3시간 사이에는 액체와 소금 저장량을 각각 보간해 같은 시각의 농도를 구한다.
export function waterSample(f:EnvironmentFrame,i:number,hour:number){
  const p=f.planet
  if(!p?.hours.length)return {valid:f.stored[i]>1e-8,salinity:f.salinity[i],liquid:null,salt:null}
  const pos=Math.min(8,Math.max(0,hour/3)),k=Math.floor(pos),j=Math.min(8,k+1),mix=pos-k
  const lo=p.hours[k],hi=p.hours[j]
  if(lo.liquid&&hi.liquid){
    const left=lo.liquid[i]*(1-mix),right=hi.liquid[i]*mix,liquid=left+right
    const salt=lo.salinity[i]*left+hi.salinity[i]*right
    return {valid:liquid>1e-8,salinity:liquid>1e-8?salt/liquid:0,liquid,salt}
  }
  const s=p.sections
  const depth=s?s[k].depth[i]*(1-mix)+s[j].depth[i]*mix:f.stored[i]
  return {valid:depth>1e-8,salinity:hourValue(p.hours,'salinity',i,hour),liquid:null,salt:null}
}
export function formatSalinity(value:number){
  return value.toFixed(3)+' g/kg'+(value>44?' · 농축 범위 (액체 물 기준)':'')
}
export function salinityReading(f:EnvironmentFrame,i:number,hour:number){
  const v=waterSample(f,i,hour)
  return v.valid?formatSalinity(v.salinity):'액체 부족 · 측정 불가'
}
// 지역 그림의 유속은 수송과 같은 수리반경 근사를 쓴다. 단면 안에서는 얕은 가장자리가 느려진다.
export function surfaceVelocity(a:ContinentalAtlas,f:EnvironmentFrame,hour:number){
  const sections=f.planet?.sections
  const weights=rowWeights(a.height)
  const cached=new Map<number,{fall:number;length:number;roughness:number;moving:boolean;mean:number|null;referenceDepth:number}>()
  return (owner:number,depth:number)=>{
    if(!sections||owner<0||depth<=0||a.downstream[owner]<0||a.marine[owner])return 0
    let q=cached.get(owner)
    if(!q){
      const j=a.downstream[owner],start=cellAngles(owner,a.width,a.height),end=cellAngles(j,a.width,a.height)
      const length=6371000*Math.acos(Math.min(1,Math.max(-1,dot(direction(start.lon,start.lat),direction(end.lon,end.lat)))))
      const k=Math.max(1,Math.min(8,Math.ceil(hour/3))),grains=f.planet?.grains?.thickness,at=3*owner
      const gravel=grains?grains[at]*1800/Math.max(.000001,grains[at]*1800+grains[at+1]*1600+grains[at+2]*1250):.35
      const current=sections[k],last=sections[k-1],moving=current.flow&&last.flow?current.flow[owner]>last.flow[owner]:f.flow[owner]>0
      // 직전 표본의 저장액 중 3시간 동안 하류에 도달한 비율에서 구간 평균 속도를 복원한다.
      const storage=(f.planet!.hours[k-1].liquid?.[owner]??0)*(a.spherical?weights[Math.floor(owner/a.width)]:1)
      const transport=current.flow&&last.flow?Math.max(0,current.flow[owner]-last.flow[owner]):null
      const mean=storage>1e-8&&transport!==null?Math.min(4,transport/storage*length/10800):null
      q={mean,referenceDepth:last.depth[owner],length:Math.max(1,length),fall:Math.max(0,nodeBed(a,owner).datum-nodeBed(a,j).datum+current.deposit[owner]-current.deposit[j],(a.rivers.head[owner]-a.rivers.head[j])*4800),roughness:.026+.034*gravel,moving}
      cached.set(owner,q)
    }
    if(!q.moving)return 0
    if(q.mean!==null&&q.referenceDepth>.001)return Math.min(4,q.mean*(depth/q.referenceDepth)**(2/3))
    return reachSpeed(depth,q.fall,q.length,q.roughness)
  }
}
export function riverMaterial(a:ContinentalAtlas,f:EnvironmentFrame,i:number,along:number,lateral:number){
  const grains=f.planet?.grains?.thickness
  if(!grains||i<0)return '기반암·표토'
  const k=i*3,which=grains[k]>grains[k+1]&&grains[k]>grains[k+2]?0:grains[k+1]>=grains[k+2]?1:2
  const side=reachBed(a,i).middle.sideChannel
  return ['자갈','모래','고운 흙'][which]+(side&&along>.25&&along<.75&&Math.sign(lateral)===Math.sign(side)?' · 사주 쪽':'')
}
