import type {ContinentalAtlas} from './continental.ts'
import type {Routing} from './planet-model.ts'

/** 하구에서 상류로 연결된 수로만 수위가 도달한다. 기준지형과 퇴적 후 지형이 같은 판정을 쓴다. */
export function traceTidalRoutes(a:ContinentalAtlas,r:Routing,floorAt:(i:number)=>number,parent:Int32Array){
  parent.fill(-1)
  const cells:number[]=[]
  for(let k=r.order.length-1;k>=0;k--){
    const i=r.order[k],j=r.downstream[i]
    if(a.marine[i]||r.closed[r.outlet[i]]||j<0||(!a.marine[j]&&parent[j]<0))continue
    if(floorAt(i)>2.3||(r.water[i]===2&&r.spill[i]*4800>2.3))continue
    parent[i]=j;cells.push(i)
  }
  return Int32Array.from(cells)
}
