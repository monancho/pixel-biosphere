import type { ContinentalAtlas } from '../core/continental.ts'
import { regionNoise } from '../core/region.ts'
import { mod,TAU } from '../core/sphere.ts'

type Grain={bank:Float32Array;chips:Float32Array}
const tiles=new WeakMap<object,{atlas:ContinentalAtlas;key:string;grain:Grain}>()

/** 대륙 한 칸에 32개의 바탕 점과 64개의 세부 점을 둔다. 확대·이동해도 같은 점을 다시 읽는다. */
export function materialGrain(a:ContinentalAtlas,patch:object,left:number,top:number,w:number,h:number,density:number){
  const key=[left,top,w,h,density].join('/'),cached=tiles.get(patch)
  if(cached?.atlas===a&&cached.key===key)return cached.grain
  const bank=new Float32Array(w*h),chips=new Float32Array(w*h),scale=a.width/TAU
  function coordinate(gx:number,gy:number,grainSize:number,frequency:number,seed:number){
    const y=mod(gy,2*a.height),fold=y>=a.height
    const cx=Math.floor(mod(gx+(fold?a.width/2:0),a.width)*grainSize)+.5
    const cy=Math.min(a.height*grainSize-.5,Math.floor((fold?2*a.height-y:y)*grainSize)+.5)
    const lon=(cx/(a.width*grainSize)-.5)*TAU,lat=(.5-cy/(a.height*grainSize))*Math.PI
    const r=Math.cos(lat)*scale*frequency
    return regionNoise(Math.cos(lon)*r,Math.sin(lat)*scale*frequency,Math.sin(lon)*r,seed)
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,gx=(left+x+.5)/density,gy=(top+y+.5)/density
    bank[i]=coordinate(gx,gy,32,3.4,a.detailSeed+137)
    const coarse=coordinate(gx,gy,32,13,a.detailSeed+198)
    chips[i]=.75*coarse+.25*coordinate(gx,gy,64,20,a.detailSeed+198)
  }
  const grain={bank,chips};tiles.set(patch,{atlas:a,key,grain});return grain
}
