import { clamp,type AbioticTerrain } from './abiotic-terrain.ts'
import type { ContinentalAtlas } from './continental.ts'

// 물은 kg, 소금은 g, 현열은 0 °C 기준 MJ. 두 층은 실제 전 수심이 아닌 유효 물기둥이다.
export const waterHeat=.00418
export function makeOcean(a:ContinentalAtlas,t:AbioticTerrain,surface:Float64Array,salt:Float64Array,temperature:Float64Array,nominal:Float64Array,capacity:Float64Array){
  const n=surface.length,deepWater=new Float64Array(n),deepSalt=new Float64Array(n),deepHeat=new Float64Array(n)
  for(let i=0;i<n;i++){
    if(!a.marine[i])continue
    const depth=t.depth[i],share=.24+.46*depth/(depth+90),water=surface[i]*share
    deepWater[i]=water;deepSalt[i]=salt[i]*share
    const thermocline=clamp(depth/(depth+180),0,1)*.82
    const lower=temperature[i]+(Math.min(temperature[i],4)-temperature[i])*thermocline
    deepHeat[i]=water*waterHeat*lower
    surface[i]-=water;salt[i]-=deepSalt[i];nominal[i]-=water
    capacity[i]=Math.max(2,waterHeat*nominal[i]/t.area[i])
  }
  return {deepWater,deepSalt,deepHeat,wave:new Float32Array(n*4),periodMoment:new Float32Array(n*4)}
}
export type OceanState=ReturnType<typeof makeOcean>
// 새로 바다가 된 얕은 격자는 실제로 차오른 물에서 아래층을 떼어 낸다.
export function floodColumn(o:OceanState,i:number,area:number,surface:Float64Array,salt:Float64Array,temp:number,nominal:Float64Array,capacity:Float64Array){
  if(o.deepWater[i]>0||surface[i]<=area)return
  const water=.26*Math.min(surface[i],nominal[i],capacity[i]*area/waterHeat)
  const mass=salt[i]*(water/surface[i])
  o.deepWater[i]=water;o.deepSalt[i]=mass;o.deepHeat[i]=water*waterHeat*temp
  surface[i]-=water;salt[i]-=mass;nominal[i]-=water;capacity[i]-=water*waterHeat/area
}
export function exposeColumn(o:OceanState,i:number,area:number,surface:Float64Array,salt:Float64Array,temp:Float64Array,nominal:Float64Array,capacity:Float64Array){
  const water=o.deepWater[i],energy=capacity[i]*area*temp[i]+o.deepHeat[i]
  surface[i]+=water;salt[i]+=o.deepSalt[i];nominal[i]+=water
  capacity[i]+=water*waterHeat/area;temp[i]=energy/(capacity[i]*area)
  o.deepWater[i]=0;o.deepSalt[i]=0;o.deepHeat[i]=0
}
export function oceanHour(n:number){
  const f=()=>new Float32Array(n)
  return {surfaceDepth:f(),deepDepth:f(),deepTemperature:f(),deepSalinity:f(),iceCover:f(),swellEast:f(),swellNorth:f(),swellHeight:f(),swellPeriod:f(),breaking:f(),driftEast:f(),driftNorth:f()}
}
export type OceanHour=ReturnType<typeof oceanHour>
const iceViews=new WeakMap<OceanHour[],{hour:number;field:Float32Array}>()
export function oceanIceAt(hours:OceanHour[]|undefined,hour:number,daily:Float32Array){
  if(!hours?.length)return daily
  const at=clamp(hour/3,0,hours.length-1),lo=Math.floor(at),mix=at-lo
  const a=hours[lo].iceCover,b=hours[Math.min(hours.length-1,lo+1)].iceCover
  if(!a||!b)return daily
  if(!mix)return a
  const cached=iceViews.get(hours)
  if(cached?.hour===hour)return cached.field
  const field=new Float32Array(a.length)
  for(let i=0;i<field.length;i++)field[i]=a[i]+mix*(b[i]-a[i])
  iceViews.set(hours,{hour,field});return field
}
export function oceanLedger(){
  // 수직으로 교환한 물은 양방향 각각 mixedWater다. 물 잔차는 행성 전체 재고에서 독립 측정한다.
  return {mixedWater:0,mixedSalt:0,mixedHeat:0,exchangeSaltResidual:0,exchangeHeatResidual:0}
}
export type OceanLedger=ReturnType<typeof oceanLedger>
// 같은 양을 양방향으로 교환한다. 정적 안정도는 혼합을 억제하고 바람·조류는 혼합을 강화한다.
export function verticalExchange(o:OceanState,i:number,water:number,salt:Float64Array,temp:Float64Array,capacity:number,wind:number,tidalSpeed:number,book:OceanLedger){
  const lower=o.deepWater[i]
  if(water<=1e-9||lower<=1e-9)return 0
  const upperS=salt[i]/water,lowerS=o.deepSalt[i]/lower,lowerT=o.deepHeat[i]/(lower*waterHeat)
  const stratification=.77*(lowerS-upperS)-.20*(lowerT-temp[i])
  const stirring=.003+.0015*wind+.012*tidalSpeed+.028*Math.max(0,-stratification)
  const fraction=clamp(stirring/(1+.14*Math.max(0,stratification)),.0003,.35)
  const exchanged=fraction*Math.min(water,lower,capacity/waterHeat)
  const saltFlux=exchanged*(lowerS-upperS),heatFlux=exchanged*waterHeat*(lowerT-temp[i])
  const beforeSalt=salt[i]+o.deepSalt[i],beforeHeat=temp[i]*capacity+o.deepHeat[i]
  salt[i]+=saltFlux;o.deepSalt[i]-=saltFlux
  temp[i]+=heatFlux/capacity;o.deepHeat[i]-=heatFlux
  book.mixedWater+=exchanged;book.mixedSalt+=Math.abs(saltFlux);book.mixedHeat+=Math.abs(heatFlux)
  book.exchangeSaltResidual=Math.max(book.exchangeSaltResidual,Math.abs(salt[i]+o.deepSalt[i]-beforeSalt))
  book.exchangeHeatResidual=Math.max(book.exchangeHeatResidual,Math.abs(temp[i]*capacity+o.deepHeat[i]-beforeHeat))
  return saltFlux
}
export function breakingFraction(height:number,depth:number){
  if(depth<=0||height<=0)return 0
  return clamp((height/(.78*depth)-.65)/.35,0,1)
}
export function waveBuffers(n:number){return {wave:new Float32Array(n*4),periodMoment:new Float32Array(n*4)}}
// 네 방위 성분이 에너지(Hs²)와 주기의 1차 모멘트를 함께 옮긴다. 한 번의 갱신은 3시간이다.
export function advanceSwell(o:OceanState,t:AbioticTerrain,marine:Uint8Array,windE:Float32Array,windN:Float32Array,ice:Float64Array,width:number,height:number,next:ReturnType<typeof waveBuffers>){
  next.wave.fill(0);next.periodMoment.fill(0)
  const dx=40030173.6/width,dy=20015086.8/height
  for(let i=0;i<marine.length;i++){
    if(!marine[i])continue
    const east=windE[i],north=windN[i],speed=Math.hypot(east,north),sum=Math.abs(east)+Math.abs(north)
    const sourceH=Math.min(4.5,.015*speed*speed),period=clamp(3+.65*speed,4,15)
    const open=1-clamp(ice[i],0,1),key=4*i
    for(let k=0;k<4;k++){
      const j=k===0?t.east[i]:k===1?t.west[i]:k===2?t.north[i]:t.south[i]
      const component=k===0?east:k===1?-east:k===2?north:-north
      const source=sum>0?Math.max(0,component)/sum*sourceH*sourceH*.13*open:0
      const energy=o.wave[key+k]*.96*open+source,moment=o.periodMoment[key+k]*.96*open+source*period
      if(energy<1e-11)continue
      const group=.78065*moment/energy,cellM=k<2?dx*Math.max(.001,t.latCos[i]):dy
      const f=Math.min(.94,10800*group/cellM)
      next.wave[key+k]+=energy*(1-f);next.periodMoment[key+k]+=moment*(1-f)
      if(!marine[j])continue
      // 극점을 가로지르면 같은 대권을 따라 현지 북·남의 부호가 바뀐다.
      const polar=k>=2&&Math.floor(i/width)===Math.floor(j/width)
      const dest=4*j+(polar?(k===2?3:2):k)
      // Hs²는 단위 면적당 에너지에 비례한다. 좁아지는 극지 격자에도 송출 총량을 넘긴다.
      // 이미 출발지의 개수면 비율을 적용했으므로 도착지가 더 얼어 있을 때만 추가 감쇠한다.
      const openAtTarget=1-clamp(ice[j],0,1)
      const transfer=f*(t.area[i]/t.area[j])*(openAtTarget<open?openAtTarget/open:1)
      next.wave[dest]+=energy*transfer;next.periodMoment[dest]+=moment*transfer
    }
  }
  o.wave.set(next.wave);o.periodMoment.set(next.periodMoment)
}
export function readOceanHour(out:OceanHour,i:number,o:OceanState,area:number,water:number,depth:number,currentE:number,currentN:number,iceCover=0){
  const lower=o.deepWater[i],k=4*i
  out.iceCover[i]=iceCover
  out.surfaceDepth[i]=water/(1000*area);out.deepDepth[i]=lower/(1000*area)
  if(lower>0){out.deepTemperature[i]=o.deepHeat[i]/(waterHeat*lower);out.deepSalinity[i]=o.deepSalt[i]/lower}
  const e=o.wave[k],w=o.wave[k+1],n=o.wave[k+2],s=o.wave[k+3],energy=e+w+n+s
  const h=Math.sqrt(energy),d=Math.hypot(e-w,n-s),ex=d>1e-10?(e-w)/d:0,ny=d>1e-10?(n-s)/d:0
  const period=energy>1e-10?(o.periodMoment[k]+o.periodMoment[k+1]+o.periodMoment[k+2]+o.periodMoment[k+3])/energy:0
  const coherence=energy>0?d/energy:0
  const stokes=period>0?Math.min(.25,Math.PI**3*2*energy/(9.81*period**3))*coherence:0
  out.swellHeight[i]=h;out.swellPeriod[i]=period;out.swellEast[i]=ex;out.swellNorth[i]=ny
  out.driftEast[i]=currentE+stokes*ex;out.driftNorth[i]=currentN+stokes*ny
  out.breaking[i]=breakingFraction(h,depth)
}
