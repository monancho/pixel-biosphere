import type { ContinentalAtlas } from './continental.ts'
import { floraColor,floraGuilds,potentialFloraAt } from './potential-flora.ts'
import { DETAIL,regionCell,regionPatch } from './region.ts'
import { mod,TAU } from './sphere.ts'

/** 행성의 선택점 양옆에 반 칸씩 더 열어 경계 양쪽을 같은 축척에서 비교한다. */
export function localFloraWindow(a:ContinentalAtlas,cell:number){
  const width=2*DETAIL,rows=DETAIL,centerX=(cell%a.width+.5)*DETAIL
  const left=Math.floor(centerX-width/2),top=Math.floor(cell/a.width)*DETAIL
  const patch=regionPatch(a,left,top,width,rows,false,DETAIL,true)
  function sample(index:number){
    const x=(left+index%width+.5)/DETAIL,y=(top+Math.floor(index/width)+.5)/DETAIL
    return potentialFloraAt(a,regionCell(a,x,y),{patch,index})
  }
  const n=width*rows,kinds=floraGuilds.length,scores=new Float32Array(n*kinds)
  const rgba=new Uint8ClampedArray(n*4)
  for(let j=0;j<n;j++){
    const result=sample(j),rgb=floraColor(result.scores,result.site.domain)
    scores.set(result.scores,j*kinds)
    for(let k=0;k<3;k++)rgba[j*4+k]=rgb[k]
    rgba[j*4+3]=255
  }
  function coordinateAt(j:number){
    const lon=mod((left+j%width+.5)/(a.width*DETAIL)*360,360)-180
    const lat=90-(top+Math.floor(j/width)+.5)/(a.height*DETAIL)*180
    return {lon,lat}
  }
  function section(j:number,eastWest:boolean){
    const x=j%width,y=Math.floor(j/width)
    const indices=Array.from({length:eastWest?width:rows},(_,k)=>eastWest?y*width+k:k*width+x)
    const totals=new Float64Array(kinds)
    for(const index of indices)for(let k=0;k<kinds;k++)totals[k]+=scores[index*kinds+k]
    const guilds=Array.from(totals.keys()).filter(k=>totals[k]>0).sort((u,v)=>totals[v]-totals[u]||u-v).slice(0,3)
    const {lat}=coordinateAt(j)
    const spacingKm=eastWest?6371*TAU*Math.cos(lat*Math.PI/180)/(a.width*DETAIL):6371*Math.PI/(a.height*DETAIL)
    return {indices,guilds,spacingKm}
  }
  return {width,rows,scores,rgba,terrainRgba:patch.rgba,waterKind:patch.waterKind,sample,coordinateAt,section}
}
