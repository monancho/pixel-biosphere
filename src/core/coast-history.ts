import type { AbioticTerrain } from './abiotic-terrain.ts'
import type { ContinentalAtlas } from './continental.ts'

// 하루 중 가장 높은 조위보다 계속 높거나 가장 낮은 조위보다 계속 낮은 날을 센다.
export function coastDecision(sea:boolean,floor:number,low:number,high:number,days:number){
  const persistent=sea?floor>high+.15:floor<low-.15
  const count=persistent?days+1:0
  return {count,change:count>=15}
}
export function crossedTidalBand(sea:boolean,reference:number,floor:number,low:number,high:number){
  return sea?floor-reference>.015&&reference<=high+.15&&floor>high+.15:
    reference-floor>.015&&reference>=low-.15&&floor<low-.15
}
export function coastHistory(a:ContinentalAtlas,t:AbioticTerrain){
  const n=a.marine.length
  return {marine:a.marine.slice(),reference:Float64Array.from(t.elevation),days:new Uint8Array(n),wetStage:new Float64Array(n),
    volume:Float64Array.from(t.area,(v,i)=>Math.max(t.seaVolume[i],450*v)),changes:0}
}

