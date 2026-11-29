import { clamp } from './abiotic-terrain.ts'

// 면적당 열량은 MJ/m², 저장수는 kg/m², 온도차는 K로 계산한다.
export const solarFlux=1361, periodMJ=10800/1e6, vaporHeat=2.45, fusionHeat=.334
export const airCapacity=3.6, upperCapacity=5.4
export function albedo(sea:boolean,soil:number,snow:number,ice:number){
  const bare=sea?.075:.18+.10*(1-soil)
  const cover=sea?ice:1-Math.exp(-Math.max(0,snow)/16)
  return bare+((sea?.62:.78)-bare)*cover
}
export function surfaceCapacity(sea:boolean,soil:number,waterColumn:number){
  return sea?Math.max(2,waterColumn*.00418):.9+soil*.85
}
export function energyState(ground:number,air:number,upper:number,capacity:number,area:number,vapor:number,frozen:number){
  return area*(capacity*ground+airCapacity*air+upperCapacity*upper)+vaporHeat*vapor-fusionHeat*frozen
}
// 순장파는 기후 기준의 하향 장파와 국지 온도의 선형화한 방출을 합친다.
export function heatFlux(light:number,reflectance:number,skin:number,air:number,wind:number,target:number,meanSun:number){
  const absorbed=solarFlux*light*(1-reflectance)
  const exchange=(5+.65*wind)*(skin-air)
  const longwave=-solarFlux*meanSun*.68*.70-5.4*(skin-target)
  return {absorbed,exchange,longwave}
}
export function phaseChange(temperature:number,threshold:number,capacity:number,ice:number,liquid:number){
  return clamp((threshold-temperature)*capacity/fusionHeat,-ice,liquid)
}

