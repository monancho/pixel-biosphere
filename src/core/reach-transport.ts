import { clamp,type AbioticTerrain } from './abiotic-terrain.ts'
import type { ContinentalAtlas } from './continental.ts'
import { channelDepth,hydraulicChange,type SedimentState } from './sediment.ts'

export function reachLengths(t:AbioticTerrain,down:Int32Array){
  return Float64Array.from(down,(j,i)=>{
    if(j<0)return 0
    const chord=Math.hypot(t.wx[i]-t.wx[j],t.latSin[i]-t.latSin[j],t.wz[i]-t.wz[j])
    return Math.max(1,12742000*Math.asin(Math.min(1,chord*.5)))
  })
}
// 수리반경은 넓고 얕은 구간의 평균수심으로 근사한다. 속도는 m/s, 구간 길이는 m다.
export function reachSpeed(depth:number,fall:number,length:number,roughness:number){
  return clamp(Math.max(.01,depth)**(2/3)*Math.sqrt(clamp(fall/length,.000025,.12))/roughness,.03,4)
}
export function routedFraction(speed:number,length:number,seconds:number){return Math.min(1,speed*seconds/length)}
export function reachDischarge(a:ContinentalAtlas,g:SedimentState,length:number,i:number,j:number,volume:number,head:Float32Array){
  const floor=g.curves!.datum
  const drop=Math.max(0,floor[i]-floor[j]+(hydraulicChange(g,i)-hydraulicChange(g,j)),(head[i]-head[j])*4800)
  const k=i*3,stock=g.minerals.bed,total=stock[k]+stock[k+1]+stock[k+2]
  const depth=channelDepth(g,i,volume),roughness=.026+.034*stock[k]/Math.max(1,total)+(a.rivers.active[i]?0:.021)
  const speed=reachSpeed(depth,drop,length,roughness)
  return volume*routedFraction(speed,length,10800)
}

