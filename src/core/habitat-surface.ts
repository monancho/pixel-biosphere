import type { ContinentalAtlas } from './continental.ts'
import { lakeBedSources,shoreFractions } from './coastal-profile.ts'
import { DETAIL } from './region.ts'
import { gridNeighbors,rowWeights } from './sphere.ts'

type SurfaceFractions={land:number;lake:number;sea:number}
const cache=new WeakMap<ContinentalAtlas,ReturnType<typeof buildSurfaceCover>>()

/** 형성 당시 기준 수면을 읽는다. 수로가 지나는 육지는 하천변 식생이 퍼질 수 있다. */
export function surfaceCover(a:ContinentalAtlas){
  let saved=cache.get(a)
  if(!saved){saved=buildSurfaceCover(a);cache.set(a,saved)}
  return saved
}

/** 관측소의 수위·염분은 물이 저장된 칸에서 읽고, 수심에는 관측 지점의 바닥을 쓴다. */
export function lakeStorageAt(a:ContinentalAtlas,i:number){
  return (a.settings.terrainVersion??0)>=10?surfaceCover(a).lakeSource![i]:a.water[i]===2?i:-1
}

function buildSurfaceCover(a:ContinentalAtlas){
  const lakes=(a.settings.terrainVersion??0)>=9?lakeBedSources(a):undefined
  const representative=new Uint8Array(a.water.length)
  for(let i=0;i<representative.length;i++){
    // 격자 중심에서는 물가 보간의 다른 세 가중치와 국지 해안 변위가 0이다.
    representative[i]=a.marine[i]?2:(lakes?lakes[i]>=0:a.water[i]===2)?1:0
  }
  const observed=new Map<number,SurfaceFractions>(),rowArea=rowWeights(a.height*DETAIL)
  function fractions(i:number):SurfaceFractions{
    const saved=observed.get(i)
    if(saved)return saved
    const medium=representative[i]
    let mixed=false
    gridNeighbors(i,a.width,a.height,j=>{if(representative[j]!==medium)mixed=true},a.spherical)
    // 서로 다른 수위의 호수가 인접한 곳에는 같은 매질 안에도 분수령이 남을 수 있다.
    if(!mixed&&medium!==1)return {land:Number(medium===0),lake:0,sea:Number(medium===2)}
    const result=shoreFractions(a,i,DETAIL,rowArea)
    observed.set(i,result)
    return result
  }
  return {representative,lakeSource:lakes,fractions}
}
