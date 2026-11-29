import {ALPINE_PLANET} from '../core/balance.ts'
import {GLOBE_LEVEL,VIEW_HEIGHT,WORLD_WIDTH,WORLD_HEIGHT,type Camera} from './grid.ts'

export const GLOBE_MAP={width:ALPINE_PLANET.width,height:ALPINE_PLANET.height}
export const CLOUD_SLOTS=2
export const SOURCE_FADE_MS=600
export const GLOBE_CLOUD_OPACITY=.80
export const ATLAS_FALLBACK_LEVEL=4
export const ALBEDO_FALLBACK_LEVEL=6
export const MORPH_START=4.5
export const MORPH_END=4
export const ASPECT_END=1
const tau=2*Math.PI
const clamp=(x:number)=>Math.min(1,Math.max(0,x))
const smooth=(x:number)=>x*x*(3-2*x)
const smoothstep=(lo:number,hi:number,x:number)=>smooth(clamp((x-lo)/(hi-lo)))

export function cloudLayerOpacity(level:number){
  return GLOBE_CLOUD_OPACITY*smoothstep(5.8,10.2,level)
}

export function cloudShadowStrength(level:number){
  // 10-B: 가장 뚜렷한 지역(L4–L7) 구름 그림자에서 근경(L0) 미세 변조와 궤도(L11) 입체 그림자로 이어진다.
  const nearToRegion=.22+(.38-.22)*smoothstep(0,4.5,level)
  return nearToRegion+(.28-nearToRegion)*smoothstep(7.2,10.5,level)
}

function easedProgress(value:number,span:number,ramp:number){
  const progress=Math.min(span,Math.max(0,value))
  const width=span-ramp
  return progress<ramp?progress**2/(2*ramp*width):
    progress>span-ramp?1-(span-progress)**2/(2*ramp*width):(progress-ramp/2)/width
}

export function globeProjection(level:number,height=VIEW_HEIGHT){
  const flat=1-smoothstep(MORPH_END,MORPH_START,level)
  // 구면의 시작 반지름과 평면의 타일 픽셀 크기를 연속적인 확대율로 잇는다.
  const orbit=easedProgress(level-MORPH_END,GLOBE_LEVEL-MORPH_END,.5)
  const angular=tau*2**level/WORLD_WIDTH
  const correction=tau*2**GLOBE_LEVEL/WORLD_WIDTH*height*.46
  return {angle:angular/correction**orbit,flat}
}

export function longitudeScale(camera:Camera){
  if(camera.level<=ASPECT_END)return 1
  const weight=1-easedProgress(MORPH_END-camera.level,MORPH_END-ASPECT_END,.35)
  const latitude=(.5-camera.y/WORLD_HEIGHT)*Math.PI
  return Math.max(.2,Math.abs(Math.cos(latitude)))**-weight
}

export function sourceMix(allReady:boolean,baseReady:boolean,since:number|undefined,now:number){
  if(!allReady)return {since:undefined,mix:0}
  const start=since??(baseReady?now:now-SOURCE_FADE_MS)
  return {since:start,mix:clamp((now-start)/SOURCE_FADE_MS)}
}

export type GlobeFrame={
  camera:Camera;now:number;atlasMix:number;fallback:boolean;cloud:boolean
  blend:number;sun:readonly [number,number,number];power:number
}

export function globeUniform(frame:GlobeFrame,out:Float32Array<ArrayBuffer>,height=VIEW_HEIGHT,regionTiles=false){
  const {camera,now,atlasMix,fallback,cloud,blend,sun,power}=frame
  const {angle,flat}=globeProjection(camera.level,height)
  const widen=1-smoothstep(2.5,MORPH_END,camera.level)
  const fallbackAngle=(level:number)=>angle*2**(Math.max(0,level-camera.level)*widen)
  out.set([camera.x/WORLD_WIDTH,camera.y/WORLD_HEIGHT,camera.level,angle,
    flat,atlasMix,Number(fallback),Number(cloud),
    ...sun,blend,
    now/1000,power,cloudLayerOpacity(camera.level),cloudShadowStrength(camera.level),
    fallbackAngle(ATLAS_FALLBACK_LEVEL),fallbackAngle(ALBEDO_FALLBACK_LEVEL),
    longitudeScale(camera),Number(regionTiles)])
}
