import type { ContinentalAtlas } from './continental.ts'
import { cellAngles } from './sphere.ts'

export function catchmentSites(a:ContinentalAtlas){
  const steps=new Uint32Array(a.water.length),lakes=new Uint16Array(a.water.length)
  let chosen=-1,best=-Infinity
  for(let k=a.order.length-1;k>=0;k--){
    const i=a.order[k],j=a.downstream[i]
    if(j<0||a.marine[i]||!a.marine[a.outlet[i]])continue
    steps[i]=steps[j]+1;lakes[i]=lakes[j]+Number(a.water[i]===2)
    if(a.water[i]===2)continue
    const distance=steps[i],score=(distance>=4&&distance<=8?6:0)-.50*Math.abs(distance-6)
      +2*Math.min(1,Math.max(0,a.elevation[i]))+.21*Math.log1p(a.runoff[i])+.13*Math.log1p(a.runoff[a.outlet[i]])-2*lakes[i]
    if(score>best){chosen=i;best=score}
  }
  if(chosen<0)return null
  const path:number[]=[]
  for(let i=chosen;i>=0;i=a.downstream[i])path.push(i)
  const mouth=path[path.length-1],receiver=path[Math.max(0,path.length-2)]
  return {source:chosen,receiver,mouth,path}
}
export function coordinate(i:number,a:ContinentalAtlas){
  const {lon,lat}=cellAngles(i,a.width,a.height)
  return Math.abs(lat*180/Math.PI).toFixed(2)+'°'+(lat>=0?'N':'S')+' · '+Math.abs(lon*180/Math.PI).toFixed(2)+'°'+(lon>=0?'E':'W')
}
