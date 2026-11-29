import type { ContinentalAtlas } from './continental.ts'
import type { regionPatch } from './region.ts'
import { elevationMeters } from './abiotic-terrain.ts'
import { direction,dot,TAU } from './sphere.ts'

export function drainageCourse(a:ContinentalAtlas,source:number){
  const path:number[]=[]
  for(let i=source;i>=0&&i<a.water.length;i=a.downstream[i]){
    path.push(i)
    if(a.marine[i])break
  }
  return path
}

type Point={x:number;y:number}
export function ridgeCrossing(a:ContinentalAtlas,p:Pick<ReturnType<typeof regionPatch>,'height'|'waterKind'>,left:number,top:number,width:number,rows:number,density:number){
  // 중앙 부근에서 양편이 낮아지는 방향을 고른다. 평탄한 곳에서는 가운데 동서 단면을 쓴다.
  const radius=Math.floor(Math.min(width,rows)*.35)
  const index=(x:number,y:number)=>Math.round(y)*width+Math.round(x)
  let center:Point={x:Math.floor(width/2),y:Math.floor(rows/2)},dx=1,dy=0,best=0
  for(const sx of [0,-.12,.12])for(const sy of [0,-.12,.12]){
    const x=Math.floor(width*(.5+sx)),y=Math.floor(rows*(.5+sy)),i=index(x,y)
    if(p.waterKind[i])continue
    for(let k=0;k<12;k++){
      const u=Math.cos(k*Math.PI/12),v=Math.sin(k*Math.PI/12)
      const a=index(x-u*radius,y-v*radius),b=index(x+u*radius,y+v*radius)
      if(p.waterKind[a]||p.waterKind[b])continue
      const prominence=p.height[i]-Math.max(p.height[a],p.height[b])
      if(prominence>best){best=prominence;center={x,y};dx=u;dy=v}
    }
  }
  const samples:{x:number;y:number;km:number;meters:number}[]=[]
  const pointOnSphere=(step:number)=>direction(
    ((left+center.x+step*dx+.5)/(density*a.width)-.5)*TAU,
    (.5-(top+center.y+step*dy+.5)/(density*a.height))*Math.PI)
  let km=0,previous=pointOnSphere(-radius)
  for(let j=-radius;j<=radius;j++){
    const current=pointOnSphere(j)
    if(j>-radius)km+=6371*Math.acos(Math.max(-1,Math.min(1,dot(previous,current))))
    previous=current
    const x=Math.round(center.x+j*dx),y=Math.round(center.y+j*dy)
    // 거리는 직선 단면을 따라 재고 높이만 가장 가까운 도트에서 읽는다.
    samples.push({x,y,km,meters:elevationMeters(p.height[index(x,y)])})
  }
  return samples
}
