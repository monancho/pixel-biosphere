import { clamp } from '../core/abiotic-terrain.ts'
import { solarFlux } from '../core/column-energy.ts'
import { opticalRange,sightTransmission } from '../core/atmosphere-optics.ts'

type OpticalHour={
  directHorizontal:Float32Array;diffuseHorizontal:Float32Array;extinctionPerM:Float32Array;fog:Float32Array
}
type ViewFields={direct:Float32Array;diffuse:Float32Array;extinction:Float32Array;fog:Float32Array}
const cache=new WeakMap<OpticalHour[],{hour:number;fields:ViewFields}>()

// 시각이 같으면 구면·미리보기·인접 지역 타일이 같은 격자 보간을 공유한다.
export function viewAtmosphere(hours:OpticalHour[]|undefined,hour:number){
  if(!hours?.length)return null
  const saved=cache.get(hours)
  if(saved?.hour===hour)return saved.fields
  const index=clamp(hour/3,0,hours.length-1),lo=Math.floor(index),mix=index-lo
  const from=hours[lo],to=hours[Math.min(lo+1,hours.length-1)],n=from.fog.length
  const fields=saved?.fields??{direct:new Float32Array(n),diffuse:new Float32Array(n),
    extinction:new Float32Array(n),fog:new Float32Array(n)}
  for(let i=0;i<n;i++){
    fields.direct[i]=(from.directHorizontal[i]+mix*(to.directHorizontal[i]-from.directHorizontal[i]))/solarFlux
    fields.diffuse[i]=(from.diffuseHorizontal[i]+mix*(to.diffuseHorizontal[i]-from.diffuseHorizontal[i]))/solarFlux
    fields.extinction[i]=from.extinctionPerM[i]+mix*(to.extinctionPerM[i]-from.extinctionPerM[i])
    fields.fog[i]=from.fog[i]+mix*(to.fog[i]-from.fog[i])
  }
  cache.set(hours,{hour,fields})
  return fields
}

export function newAirLight(){
  return {red:0,green:0,blue:0,beam:0,fog:0,extinction:0,hazeRed:0,hazeGreen:0,hazeBlue:0}
}
type AirLight=ReturnType<typeof newAirLight>
const unit=(x:number)=>clamp(x,0,1)

function solarScale(sun:number,direct:number,diffuse:number){
  return Math.min(1,Math.max(0,sun)/Math.max(.00001,direct+diffuse))
}

/** 관측표도 지표를 그릴 때와 같은 태양 고도와 보간한 대기 기둥을 읽는다. */
export function columnReading(fields:ViewFields,i:number,sun:number){
  const direct=fields.direct[i],diffuse=fields.diffuse[i],scale=solarScale(sun,direct,diffuse)*solarFlux
  return {direct:direct*scale,diffuse:diffuse*scale,visibilityM:opticalRange(fields.extinction[i]),fog:fields.fog[i]}
}

function bilinear(a:Float32Array,i0:number,i1:number,i2:number,i3:number,fx:number,fy:number){
  const near=a[i0]+(a[i1]-a[i0])*fx,far=a[i2]+(a[i3]-a[i2])*fx
  return near+(far-near)*fy
}

/** 태양각과 광량 제한은 3시간 표본 사이의 일몰·일출에 직달이 새는 것을 방지한다. */
export function sampleAirLight(out:AirLight,fields:ViewFields,i0:number,i1:number,i2:number,i3:number,
  fx:number,fy:number,sun:number,moon:number,beamVisibility=1){
  const direct=bilinear(fields.direct,i0,i1,i2,i3,fx,fy)
  const diffuse=bilinear(fields.diffuse,i0,i1,i2,i3,fx,fy)
  const daylightScale=solarScale(sun,direct,diffuse)
  const litBeam=direct*daylightScale*unit(beamVisibility),sky=diffuse*daylightScale
  const dusk=unit(1-Math.abs(sun+.018)/.14)
  const warmth=unit((.38-sun)/.4)
  const ambient=.105+moon*.115+dusk*.095
  const skyLight=.70*Math.sqrt(sky),sunLight=.84*Math.sqrt(litBeam)
  out.red=ambient+skyLight*.95+sunLight*(1+.13*warmth)+dusk*.045
  out.green=ambient+skyLight+sunLight*(1-.03*warmth)+.018
  out.blue=ambient+skyLight*1.09+sunLight*(1-.29*warmth)+.04
  out.beam=unit(litBeam/.46)
  out.fog=bilinear(fields.fog,i0,i1,i2,i3,fx,fy)
  out.extinction=bilinear(fields.extinction,i0,i1,i2,i3,fx,fy)
  // 그늘로 들어가는 직달은 줄어도 안개층이 받는 광량은 해당 기둥의 전체 입사량을 따른다.
  const airLit=.09+.11*moon+.14*dusk+.71*Math.sqrt((direct+diffuse)*daylightScale)
  out.hazeRed=(177+28*warmth)*airLit
  out.hazeGreen=(192+4*warmth)*airLit
  out.hazeBlue=(202-22*warmth)*airLit+3
}

/** 근지표층 내부를 지나온 사선 거리로 대비를 줄인다. 지역 지도의 화면 y값을 거리로 쓰지 않는다. */
export function airVeil(light:AirLight,aboveFloorM:number,slant:number){
  const layerDepthM=clamp(28+145*light.fog-aboveFloorM,0,240)
  return 1-sightTransmission(light.extinction,layerDepthM*slant)
}
