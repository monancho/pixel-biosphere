import type { ContinentalAtlas } from './continental.ts'
import type { AbioticTerrain } from './abiotic-terrain.ts'
import { advanceSoilTemperature, drainSoilLayers, makeSoilProfile, soilIntakeRate, soilLiquidFraction } from './soil-profile.ts'

type WaterStores = {soil:Float64Array;ground:Float64Array;channel:Float64Array;temp:Float64Array;snow:Float64Array}

/** s.soil은 행성 장부에 들어가는 합계다. 두 토층에 분할하면서 새 물을 만들지 않는다. */
export function coupledSoil(a:ContinentalAtlas,t:AbioticTerrain,s:WaterStores){
  const p=makeSoilProfile(a,t),n=s.soil.length
  for(let i=0;i<n;i++){
    const capacity=p.upperCapacityMm[i]+p.lowerCapacityMm[i],old=s.soil[i]
    const retained=p.active[i]?Math.min(old,capacity*t.area[i]):0
    const amount=retained/t.area[i]
    p.upperMm[i]=capacity?amount*p.upperCapacityMm[i]/capacity:0
    p.lowerMm[i]=amount-p.upperMm[i]
    s.soil[i]=retained
    s.channel[i]+=old-retained
  }
  return {...p,startMm:new Float64Array(n),inputMm:new Float64Array(n),
    rateMm:new Float64Array(n),availableMm:new Float64Array(n),liquid:new Float64Array(n)}
}
export type CoupledSoil=ReturnType<typeof coupledSoil>

export function beginSoilDay(p:CoupledSoil,a:ContinentalAtlas,t:AbioticTerrain,s:WaterStores,water:Uint8Array,day:number){
  p.day=day;p.maxResidualMm=0
  for(const field of [p.inputMm,p.evaporationMm,p.runoffMm,p.capillaryMm,p.rechargeMm,p.shoreExportMm])field.fill(0)
  for(let i=0;i<p.active.length;i++){
    const area=t.area[i],stored=p.upperMm[i]+p.lowerMm[i]
    p.startMm[i]=stored
    if(a.marine[i]||water[i]===2||p.depthM[i]<=0){
      if(p.active[i]){
        // 바다 또는 호수가 된 날에는 남은 토양수를 한 번만 수체로 돌린다.
        s.channel[i]+=s.soil[i];s.soil[i]=0;p.shoreExportMm[i]=stored
        p.upperMm[i]=p.lowerMm[i]=p.frostDepthM[i]=p.thawedDepthM[i]=0
        p.upperTempC[i]=p.lowerTempC[i]=0
        p.active[i]=0
      }
      p.rateMm[i]=0
      continue
    }
    if(!p.active[i]){
      p.active[i]=1;p.upperTempC[i]=p.lowerTempC[i]=s.temp[i]
    }
    advanceSoilTemperature(p,i,s.temp[i],s.snow[i]/area,a.temperature[i])
    const k=a.geology!.permeability[i]
    p.liquid[i]=soilLiquidFraction(p.upperTempC[i])
    p.rateMm[i]=soilIntakeRate(k,p.liquid[i],t.slope[i])
  }
}

/** 한 구간의 강제 강우·자연 비·융설은 같은 침투 여력을 나눠 쓴다. */
export function soilIntake(p:CoupledSoil,i:number,area:number,supply:number){
  if(supply<=0)return 0
  const mm=supply/area
  const intake=Math.min(mm,Math.max(0,p.upperCapacityMm[i]-p.upperMm[i]),p.availableMm[i])
  p.inputMm[i]+=mm;p.runoffMm[i]+=mm-intake
  p.upperMm[i]+=intake;p.availableMm[i]-=intake
  return intake*area
}

export function soilEvaporation(p:CoupledSoil,i:number,area:number,demand:number,snow:number){
  if(!p.active[i])return 0
  const upper=p.upperMm[i],liquid=p.liquid[i]
  const mm=Math.min(upper*liquid,demand/area*Math.min(1,upper/(.55*p.upperCapacityMm[i]))*liquid/(1+snow*.04))
  p.upperMm[i]-=mm;p.evaporationMm[i]+=mm
  return mm*area
}

export function closeSoilCell(p:CoupledSoil,a:ContinentalAtlas,t:AbioticTerrain,s:WaterStores,i:number){
  const area=t.area[i]
  if(p.active[i]){
    drainSoilLayers(p,i,a.geology!.permeability[i],a.geology!.coverDepthM[i],s.ground[i]/area)
    s.ground[i]+=(p.rechargeMm[i]-p.capillaryMm[i])*area
  }
  const stored=p.upperMm[i]+p.lowerMm[i]
  s.soil[i]=stored*area
  const change=p.inputMm[i]+p.capillaryMm[i]-p.runoffMm[i]-p.evaporationMm[i]-p.rechargeMm[i]-p.shoreExportMm[i]
  p.maxResidualMm=Math.max(p.maxResidualMm,Math.abs(stored-p.startMm[i]-change))
}
