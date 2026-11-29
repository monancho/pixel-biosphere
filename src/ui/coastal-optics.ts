import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { regionCell } from '../core/region.ts'

const clamp=(x:number)=>Math.min(1,Math.max(0,x))
/** 부유물의 하루 끝 관측값과 구간 유량으로 착색 범위를 추정한다. 저장되는 토사 질량에는 관여하지 않는다. */
export function mouthTint(a:ContinentalAtlas,f:EnvironmentFrame,hourIndex:number){
  const n=a.marine.length,field=new Float32Array(n),p=f.planet
  if(!p)return field
  let front=new Map<number,number>()
  for(let i=0;i<n;i++){
    const out=a.downstream[i]
    if(a.marine[i]||!a.rivers.active[i]||out<0||!a.marine[out])continue
    const q=Math.max(0,p.sections?.[hourIndex]?.flow?.[i]??f.flow[i])
    const amount=clamp(f.sediment[i])*(1-Math.exp(-Math.sqrt(q)*.60))
    if(amount>.0001)front.set(out,Math.max(front.get(out)??0,amount))
  }
  const dx=[-1,1,0,0],dy=[0,0,-1,1]
  for(let step=0;step<4&&front.size;step++){
    const next=new Map<number,number>()
    for(const [i,value] of front){
      if(value<=field[i])continue
      field[i]=value
      const x=i%a.width,y=Math.floor(i/a.width),u=p.currentEast[i],v=p.currentNorth[i],speed=Math.hypot(u,v)
      for(let k=0;k<4;k++){
        const j=regionCell(a,x+dx[k],y+dy[k])
        if(!a.marine[j])continue
        const down=(dx[k]*u-dy[k]*v)/Math.max(.12,speed)
        const carried=value*(.41+.32*down)
        if(carried>field[j]&&carried>(next.get(j)??.0001))next.set(j,carried)
      }
    }
    front=next
  }
  return field
}
const frames=new WeakMap<EnvironmentFrame,{a:ContinentalAtlas;samples:Map<number,Float32Array>}>()
export function coastalOptics(a:ContinentalAtlas,f:EnvironmentFrame,hour:number){
  let frame=frames.get(f)
  if(!frame||frame.a!==a){frame={a,samples:new Map()};frames.set(f,frame)}
  const t=Math.min(8,Math.max(0,hour/3)),i=Math.floor(t),j=Math.min(8,i+1)
  const sample=(k:number)=>{
    let value=frame.samples.get(k)
    if(!value){value=mouthTint(a,f,k);frame.samples.set(k,value)}
    return value
  }
  const lo=sample(i),hi=sample(j),blend=t-i
  return (id:number)=>lo[id]+blend*(hi[id]-lo[id])
}
/** 동서·남북으로 연결된 바다만 섞어서 모서리 너머의 별도 만으로 색이 번지지 않게 한다. */
export function coastalSample(a:ContinentalAtlas,tint:(id:number)=>number,home:number,ids:ArrayLike<number>,weights:ArrayLike<number>){
  const origin=home<0?-1:ids[0]===home?0:ids[1]===home?1:ids[2]===home?2:ids[3]===home?3:-1
  if(origin<0)return home>=0&&a.marine[home]?tint(home):0
  let sum=0,mass=0
  for(let k=0;k<4;k++){
    if(!a.marine[ids[k]]||(k===(origin^3)&&!a.marine[ids[origin^1]]&&!a.marine[ids[origin^2]]))continue
    mass+=weights[k];sum+=weights[k]*tint(ids[k])
  }
  return mass>0?sum/mass:tint(home)
}
export function bedTransmission(depthM:number,turbidity:number){
  return Math.exp(-Math.max(0,depthM)*(.55+3.1*clamp(turbidity)))
}
/** 맑은 연안의 투과 거리와 토사가 많은 하구의 짧은 투과 거리를 잇는다. */
export function marineTransmission(depthM:number,turbidity:number){
  return Math.exp(-Math.max(0,depthM)*(.11+1.9*clamp(turbidity)))
}
