import type { ContinentalAtlas } from './continental.ts'
import { elevationMeters } from './abiotic-terrain.ts'
import { DETAIL,regionPatch } from './region.ts'
import { angles,cellAngles,direction,dot,gridNeighbors,normalized,TAU } from './sphere.ts'

export type MarineSection=ReturnType<typeof marineSection>

/** 해안과 같은 분지 안에서 외해 쪽으로 실제 이웃 칸을 따라간다. 닫힌 만의 단면은 만 안에서 끝난다. */
export function marineSection(a:ContinentalAtlas,station:number){
  const m=a.margin
  if(!m||station<0||m.origin[station]<0)return []
  const coast=m.origin[station],chain:number[]=[]
  for(let i=station;i>=0;i=m.shoreward[i])chain.push(i)
  chain.reverse()
  chain.unshift(m.land[coast])
  for(let j=0;j<Math.min(a.height,32);j++){
    const i=chain.at(-1)!
    if(m.seaward[i]>m.shelfKm[i]+360)break
    let next=-1,score=0
    gridNeighbors(i,a.width,a.height,k=>{
      if(!a.marine[k]||m.seaward[k]<=m.seaward[i]+.1)return
      const grade=(m.seaward[k]-m.seaward[i])+.018*(a.elevation[i]-a.elevation[k])*5500
      if(grade>score){score=grade;next=k}
    },true)
    if(next<0)break
    chain.push(next)
  }
  const points:{distance:number;meters:number;source:number;connected:boolean;marine:boolean;cell:number;x:number;y:number}[]=[]
  const block=12,tiles=new Map<number,ReturnType<typeof regionPatch>>(),cols=Math.ceil(a.width*DETAIL/block)
  let traveled=0
  for(let k=1;k<chain.length;k++){
    const from=cellAngles(chain[k-1],a.width,a.height),to=cellAngles(chain[k],a.width,a.height)
    const u=direction(from.lon,from.lat),v=direction(to.lon,to.lat)
    const length=Math.acos(Math.max(-1,Math.min(1,dot(u,v))))*6371
    const count=Math.max(2,Math.ceil(length/(20015/a.height/DETAIL)))
    for(let s=k===1?0:1;s<=count;s++){
      const t=s/count,p=normalized(u[0]+(v[0]-u[0])*t,u[1]+(v[1]-u[1])*t,u[2]+(v[2]-u[2])*t),coord=angles(p)
      const x=Math.min(a.width*DETAIL-1,Math.floor((coord.lon/TAU+.5)*a.width*DETAIL))
      const y=Math.min(a.height*DETAIL-1,Math.floor((.5-coord.lat/Math.PI)*a.height*DETAIL))
      const left=Math.floor(x/block),top=Math.floor(y/block),key=top*cols+left
      let tile=tiles.get(key)
      if(!tile){tile=regionPatch(a,left*block,top*block,block,block,false,DETAIL,true);tiles.set(key,tile)}
      const j=(y-top*block)*block+x-left*block,neighbor=tile.bank!.neighbor[j]
      const cell=Math.floor(y/DETAIL)*a.width+Math.floor(x/DETAIL)
      const connected=neighbor>=0&&!!a.marine[neighbor]&&!a.closed[a.outlet[cell]]
      const tidalBed=tile.bank!.waterbed[j]
      const meters=connected&&(tile.waterKind[j]===1||tile.waterKind[j]===0&&tidalBed<=2.3)?tidalBed:elevationMeters(tile.height[j])
      points.push({distance:traveled+t*length,meters,source:connected?neighbor:-1,connected,marine:tile.waterKind[j]===1,cell,x,y})
    }
    traveled+=length
  }
  return points
}

/** 기준 수면에 가까운 해안의 첫 교차점을 km로 읽는다. */
export function coastlineAt(points:MarineSection,level:(i:number)=>number){
  for(let k=1;k<points.length;k++){
    const a=points[k-1],b=points[k]
    if(!b.connected)continue
    const low=a.meters-level(a.connected?a.source:b.source),high=b.meters-level(b.source)
    if(low>=0&&high<=0)return a.distance+(b.distance-a.distance)*low/Math.max(1e-9,low-high)
  }
  return undefined
}

