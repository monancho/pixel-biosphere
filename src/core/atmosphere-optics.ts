import { clamp } from './abiotic-terrain.ts'
import { solarFlux } from './column-energy.ts'

const opticalDepthAtFivePercent=-Math.log(.05)
/** 기상광학거리. 소산계수를 먼저 시각 보간한 뒤 거리를 구한다. */
export function opticalRange(extinctionPerM:number){
  return extinctionPerM>0?opticalDepthAtFivePercent/extinctionPerM:Infinity
}

/** 수평면에 도달한 직달·산란 단파 복사량(W/m²). 열수지에는 두 항의 합이 한 번 들어간다. */
export function shortwave(sineAltitude:number,cloudCover:number){
  const mu=clamp(sineAltitude,0,1), cloud=clamp(cloudCover,0,1)
  if(mu===0)return {directHorizontal:0,diffuseHorizontal:0,total:0}
  const incident=solarFlux*mu
  // 저각의 긴 광로를 근사한다. 분광 복사나 지평선 아래의 황혼 열유입은 계산하지 않는다.
  const clearBeam=incident*Math.exp(-.16/Math.sqrt(mu*mu+.0016))
  const clearSky=(incident-clearBeam)*.50
  const intercepted=clearBeam*cloud*(.68+.32*cloud)
  const directHorizontal=clearBeam-intercepted
  const diffuseHorizontal=clearSky*(1-.25*cloud)+intercepted*(.37-.15*cloud)
  return {directHorizontal,diffuseHorizontal,total:directHorizontal+diffuseHorizontal}
}

/** 직달광이 산·지물에 차폐되는 수평면. 확산 하늘광의 가시 영역은 열린 하늘로 가정한다. */
export function litHorizontal(directHorizontal:number,diffuseHorizontal:number,beamVisibility:number){
  return directHorizontal*clamp(beamVisibility,0,1)+diffuseHorizontal
}

/** 시정은 투과율 5%의 기상광학거리(m)다. 안개는 수분 장부와 독립인 광학 진단이다. */
export function columnVisibility(relativeHumidity:number,skinMinusAirK:number,valleyReliefM:number,
  windMS:number,sineAltitude:number,cloudCover:number,marine:boolean){
  const night=1-clamp((sineAltitude+.04)/.34,0,1)
  const weakMix=1/(1+(Math.max(0,windMS)/4)**2)
  const depression=marine?0:clamp(valleyReliefM/260,0,1)
  const clearSky=1-.85*clamp(cloudCover,0,1)
  const poolingK=3*depression*night*clearSky*weakMix
  const surfaceContact=(marine?.65:.30+.35*night)*weakMix
  const localMinusAirK=clamp(skinMinusAirK,-12,12)*surfaceContact-poolingK
  // 모형 포화수증기량의 온도 의존성 exp(.057*T)과 같은 비율을 쓴다.
  const localRH=clamp(relativeHumidity,0,2)*Math.exp(-.057*localMinusAirK)
  const saturationExcess=clamp((localRH-1)/.15,0,1)
  const persistence=(.28+.72*weakMix)*(marine?1:.35+.65*night)
  const fog=saturationExcess*persistence
  const humidHaze=clamp((localRH-.78)/.22,0,1)
  const extinctionPerM=.00005+.00030*humidHaze*humidHaze+.011*fog
  return {fog,visibilityM:opticalRange(extinctionPerM),extinctionPerM}
}

/** 0~1의 대비 투과율. 거리(m)는 광선을 따라 누적한 실제 길이다. */
export function sightTransmission(extinctionPerM:number,distanceM:number){
  if(distanceM<=0||extinctionPerM<=0)return 1
  return Math.exp(-extinctionPerM*distanceM)
}
