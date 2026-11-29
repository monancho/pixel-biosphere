import {buildPixelMipChain,type PixelBuffer} from '../core/pixel-downsample.ts'
import type {ContinentalAtlas} from '../core/continental.ts'
import {regionPatch} from '../core/region.ts'
import {paintRegionVegetation} from '../ui/region-vegetation.ts'
import {paintRegionWater} from '../ui/region-pixel-art.ts'
import {
  BAKED_REGION,GLOBAL_REGION,LAST_REGION,TILE,DETAIL_MIP_WIDTH,DETAIL_MIP_HEIGHT,COARSE_MIP_WIDTH,COARSE_MIP_HEIGHT,
  density,rowsInTile,type TileKey,
} from './grid.ts'
import {stampRegionMiniTrees} from './mid-tree-layout.ts'
export type RegionRecord={base:Blob;detail:Blob;coarse:Blob}
export type RegionMode='mips'|'coarse'|undefined
export type RegionResult={base?:ArrayBuffer;detail?:ArrayBuffer;coarse:ArrayBuffer;bytes:number;mipMs:number}

function renderRegionPatch(atlas:ContinentalAtlas,{level,x,y}:TileKey){
  const height=rowsInTile(level,y)
  const patch=regionPatch(atlas,x*TILE,y*TILE,TILE,height,false,density(level))
  paintRegionVegetation(atlas,patch)
  paintRegionWater(atlas,patch)
  return {patch,buffer:{width:TILE,height,data:patch.rgba} satisfies PixelBuffer}
}

export function directRegion(atlas:ContinentalAtlas,key:TileKey):PixelBuffer{
  const {patch,buffer}=renderRegionPatch(atlas,key)
  if(key.level===2||key.level===3||key.level===4){
    stampRegionMiniTrees(atlas,patch,key.level,key.x,key.y,buffer.width,buffer.height)
  }
  return buffer
}

function stack(levels:PixelBuffer[],width:number,height:number){
  const data=new Uint8ClampedArray(width*height*4)
  let top=0
  for(const level of levels){
    for(let row=0;row<level.height;row++){
      const start=row*level.width*4
      data.set(level.data.subarray(start,start+level.width*4),(top+row)*width*4)
    }
    top+=level.height
  }
  return {data,width,height}
}

export function regionMipImages(base:PixelBuffer,key:TileKey){
  const width=DETAIL_MIP_WIDTH
  const images=buildPixelMipChain(base,LAST_REGION-BAKED_REGION,{originX:key.x*width,originY:key.y*width})
  const split=GLOBAL_REGION-BAKED_REGION-1
  return {
    detail:stack(images.slice(0,split),width,DETAIL_MIP_HEIGHT),
    coarse:stack(images.slice(split),COARSE_MIP_WIDTH,COARSE_MIP_HEIGHT),
  }
}

function encode({width,height,data}:PixelBuffer){
  const canvas=new OffscreenCanvas(width,height)
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data),width,height),0,0)
  return canvas.convertToBlob({type:'image/png'})
}

async function decode(blob:Blob,width:number,height:number){
  const bitmap=await createImageBitmap(blob)
  try{
    if(bitmap.width!==width||bitmap.height!==height)throw Error('저장한 지역 조각 크기가 다릅니다.')
    const canvas=new OffscreenCanvas(width,height)
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!
    ctx.drawImage(bitmap,0,0)
    return ctx.getImageData(0,0,width,height).data.buffer
  }finally{bitmap.close()}
}

function byteCount({base,detail,coarse}:RegionRecord){return base.size+detail.size+coarse.size}

export async function readRegion(record:RegionRecord,mode:RegionMode):Promise<RegionResult>{
  const [base,detail,coarse]=await Promise.all([
    mode?undefined:decode(record.base,TILE,TILE),
    mode==='coarse'?undefined:decode(record.detail,DETAIL_MIP_WIDTH,DETAIL_MIP_HEIGHT),
    decode(record.coarse,COARSE_MIP_WIDTH,COARSE_MIP_HEIGHT),
  ])
  return {base,detail,coarse,bytes:byteCount(record),mipMs:0}
}

export async function bakeRegion(atlas:ContinentalAtlas,key:TileKey,mode:RegionMode){
  const {patch,buffer:base}=renderRegionPatch(atlas,key)
  const start=performance.now()
  // L5 이상(detail·coarse)은 원본 지역 축소본을 그대로 보존하고, L4(base)에만 작은 나무를 찍는다.
  const {detail,coarse}=regionMipImages(base,key)
  const mipMs=performance.now()-start
  if(key.level===BAKED_REGION){
    stampRegionMiniTrees(atlas,patch,4,key.x,key.y,base.width,base.height)
  }
  const [baseBlob,detailBlob,coarseBlob]=await Promise.all([encode(base),encode(detail),encode(coarse)])
  const record={base:baseBlob,detail:detailBlob,coarse:coarseBlob}
  if(!(base.data.buffer instanceof ArrayBuffer))throw Error('지역 조각 픽셀 버퍼를 넘길 수 없습니다.')
  const result:RegionResult={base:mode?undefined:base.data.buffer,
    detail:mode==='coarse'?undefined:detail.data.buffer,coarse:coarse.data.buffer,bytes:byteCount(record),mipMs}
  return {record,result}
}
