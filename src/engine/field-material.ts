import {TILE} from './grid.ts'

export const FIELD_PAD=32
export const FIELD_SIDE=TILE+2*FIELD_PAD
export const FIELD_LAYERS=12
export const FIELD_PLANE_BYTES=FIELD_SIDE**2*4
// 9-B 단계 축소본 규격: 왼쪽 반은 L1(128×128)·L2(64×64) 단계색, 오른쪽 반은 수심·수관·그림자·흐름 보조 마스크다.
export const MIP_SIDE=TILE
export const MIP_ROWS=TILE*3/4

export type FieldMaterial={material:ArrayBuffer;mips:ArrayBuffer}

// 정규화 수심과 부호 있는 광학·재질 값의 RGBA8 부호화다.
export const unit=(v:number)=>Math.max(0,Math.min(1,v))
export const byte=(v:number)=>Math.round(unit(v)*255)
export const signedByte=(v:number)=>Math.max(1,Math.min(255,128+Math.round(v*127)))
export const depthByte=(v:number)=>v>0?Math.max(1,byte(Math.sqrt(v))):0

// 0은 하천 단면이 없는 픽셀이다. 하상고와 접근고는 각각 약 0.24mm 단위로 저장한다.
export function writeRiverSection(buffer:Uint8Array,index:number,floorM:number,accessM:number){
  const encode=(meters:number)=>Math.max(1,Math.min(65535,Math.round(meters*4096)+8193))
  const floor=encode(floorM),access=encode(accessM)
  buffer[index]=floor&255;buffer[index+1]=floor>>>8
  buffer[index+2]=access&255;buffer[index+3]=access>>>8
}

export function validField(value:FieldMaterial|undefined):value is FieldMaterial{
  return value?.material instanceof ArrayBuffer&&value.material.byteLength===FIELD_LAYERS*FIELD_PLANE_BYTES&&
    validFieldMips(value.mips)
}

export function validFieldMips(value:unknown):value is ArrayBuffer{
  return value instanceof ArrayBuffer&&value.byteLength===MIP_SIDE*MIP_ROWS*4
}
