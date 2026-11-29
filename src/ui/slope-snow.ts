import { clamp } from '../core/abiotic-terrain.ts'

// 구면과 지역 화면에서 같은 고도와 사면을 네 적설 구획에 투영한다.
export function slopeSnowCover(snow:{bandCover:Float32Array;bandReliefM:Float32Array},cell:number,relativeM:number,facingNorth:number,sinLat:number,meanAirC?:number){
  const bandM=Math.max(1,snow.bandReliefM[cell])
  const high=clamp(.5+.5*relativeM/bandM,0,1)
  const poleward=.5+.5*clamp(facingNorth,-1,1)*Math.sign(sinLat)
  const start=cell*4,cover=snow.bandCover
  const low=cover[start]+poleward*(cover[start+1]-cover[start])
  const upper=cover[start+2]+poleward*(cover[start+3]-cover[start+2])
  const observed=low+high*(upper-low)
  // 최저 관측 사면보다 수천 m 아래인 해빈까지 고산의 적설 피복을 연장하지 않는다.
  // 관측 구획 밖의 따뜻한 저지만 기온 감률로 외삽하며 관측된 적설 질량은 유지한다.
  const below=-relativeM-bandM
  if(below<=0||observed===0||meanAirC===undefined)return observed
  const warm=clamp((meanAirC-relativeM*.0065-1)/6,0,1)
  return observed*(1-warm*below/(below+300))
}
