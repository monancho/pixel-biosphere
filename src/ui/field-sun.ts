import type {FieldLight} from './field-types.ts'

type Vector={x:number;y:number;z:number}
const clamp=(t:number)=>Math.min(1,Math.max(0,t))

/** x는 화면 오른쪽, y는 지면의 위, z는 관찰자 쪽이다. 0°에서 태양은 피사체 뒤에 있다. */
export function fieldSun(degrees:number,power:number,elevationDeg=24):FieldLight{
  const azimuth=((degrees%360+360)%360)*Math.PI/180
  const elevation=Math.max(-90,Math.min(90,elevationDeg))*Math.PI/180
  const ring=Math.cos(elevation)
  return {x:Math.sin(azimuth)*ring,y:Math.sin(elevation),z:-Math.cos(azimuth)*ring,power}
}

/** 지면의 노멀맵 초록 채널은 화면 위쪽이다. 수직 성분은 단위 법선으로 복원한다. */
export function groundIncidence(nx:number,ny:number,light:Vector){
  const up=Math.sqrt(Math.max(0,1-nx*nx-ny*ny))
  return clamp(nx*light.x+up*light.y-ny*light.z)
}

/** 여울 원화의 고정 사선 카메라 시선과 광원 사이 반벡터. */
export function groundHalfVector(light:Vector):Vector{
  const inverseViewLength=1/Math.hypot(.68,.73)
  const x=light.x,y=light.y+.68*inverseViewLength,z=light.z+.73*inverseViewLength
  const length=Math.hypot(x,y,z)||1
  return {x:x/length,y:y/length,z:z/length}
}

export function groundSpecular(nx:number,ny:number,roughness:number,reflectance:number,halfVector:Vector){
  const gloss=1-clamp(roughness)
  const exponent=7+34*gloss*gloss
  return clamp(reflectance)*groundIncidence(nx,ny,halfVector)**exponent
}
