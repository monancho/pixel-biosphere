import type { ContinentalAtlas } from './continental.ts'
import type { AbioticTerrain } from './abiotic-terrain.ts'
import { gridNeighbors } from './sphere.ts'

/** 격자를 잇는 얕은 대수층의 유효 바닥과 표면 유출점. 투수성은 지역 평균 상대값이다. */
export function makeAquifer(a:ContinentalAtlas,t:AbioticTerrain){
  if(!a.geology)throw Error('지하수 연결을 만들 암상 자료가 없습니다.')
  const geo=a.geology,n=a.water.length,arr=()=>new Float64Array(n)
  const floor=arr(),yieldFraction=arr(),conductance=arr(),rechargeRate=arr()
  const receiver=new Int32Array(n).fill(-1),lengthKm=arr(),contact=arr()
  for(let i=0;i<n;i++){
    const k=geo.permeability[i]
    // 자유수면 높이는 저장수량(mm)을 비산출률과 면적으로 나누어 m 단위로 환산한다.
    yieldFraction[i]=.035+.18*k
    floor[i]=a.marine[i]?0:t.elevation[i]-(.45+3.5*geo.coverDepthM[i]+2*k)
    rechargeRate[i]=a.marine[i]?0:(.002+.048*k)*(.72+.28*t.regolith[i])
  }
  for(let i=0;i<n;i++){
    if(a.marine[i])continue
    let best=0
    gridNeighbors(i,a.width,a.height,j=>{
      if(i===j||floor[j]>=floor[i])return
      const chord=Math.hypot(t.wx[i]-t.wx[j],t.latSin[i]-t.latSin[j],t.wz[i]-t.wz[j])
      const distance=Math.max(.01,12742*Math.asin(Math.min(1,chord*.5)))
      const ki=geo.permeability[i],kj=a.marine[j]?ki:geo.permeability[j]
      const shared=2*ki*kj/(ki+kj),score=shared*(floor[i]-floor[j])/distance
      if(score<=best)return
      best=score;receiver[i]=j;lengthKm[i]=distance;conductance[i]=shared
    },true)
    const j=receiver[i]
    // 하도 절개, 대수층 말단, 하류의 저투수 접촉면에서는 지표와 쉽게 만난다.
    contact[i]=j<0?1:Math.max(a.water[i]===2?.9:a.rivers.active[i]?.60:0,
      .85*Math.max(0,geo.permeability[i]-geo.permeability[j]))
  }
  return {floor,yieldFraction,conductance,rechargeRate,receiver,lengthKm,contact,
    lateralIn:arr(),lateralOut:arr(),spring:arr(),recharge:arr(),maxLocalResidual:0}
}
export type Aquifer=ReturnType<typeof makeAquifer>

/** 하루치 함양을 더한 뒤 실행한다. 전달은 동시에 정산하며 같은 물이 한 날 두 칸을 건너가지 않는다. */
export function advanceGroundwater(a:ContinentalAtlas,t:AbioticTerrain,g:Aquifer,ground:Float64Array,channel:Float64Array){
  const n=ground.length
  g.lateralIn.fill(0);g.lateralOut.fill(0);g.spring.fill(0);g.maxLocalResidual=0
  for(let i=0;i<n;i++){
    const j=g.receiver[i]
    if(j<0||ground[i]<=0||a.marine[i])continue
    const supplyHead=g.floor[i]+ground[i]/(1000*t.area[i]*g.yieldFraction[i])
    const receivingHead=a.marine[j]?0:g.floor[j]+ground[j]/(1000*t.area[j]*g.yieldFraction[j])
    const gradient=Math.max(0,(supplyHead-receivingHead)/g.lengthKm[i])
    const fraction=Math.min(.18,g.conductance[i]*(1-Math.exp(-gradient*.08))*.17)
    const transfer=ground[i]*fraction
    g.lateralOut[i]=transfer;g.lateralIn[j]+=transfer
  }
  for(let i=0;i<n;i++){
    const before=ground[i]-g.recharge[i],available=ground[i]-g.lateralOut[i]+g.lateralIn[i]
    const space=(t.elevation[i]-g.floor[i])*1000*t.area[i]*g.yieldFraction[i]
    const surplus=Math.max(0,available-Math.max(0,space))
    // 바다에서는 이날 새로 들어온 담수만 표층에 넘긴다.
    const released=a.marine[i]?g.lateralIn[i]:Math.min(available,.4*surplus+available*.065*g.contact[i])
    const after=available-released
    ground[i]=after;channel[i]+=released;g.spring[i]=released
    const accounted=g.recharge[i]+g.lateralIn[i]-g.lateralOut[i]-released
    g.maxLocalResidual=Math.max(g.maxLocalResidual,Math.abs(after-before-accounted))
  }
}

export function aquiferObservation(g:Aquifer){
  return {recharge:g.recharge.slice(),lateralIn:g.lateralIn.slice(),lateralOut:g.lateralOut.slice(),
    spring:g.spring.slice(),receiver:g.receiver.slice(),maxLocalResidual:g.maxLocalResidual}
}
