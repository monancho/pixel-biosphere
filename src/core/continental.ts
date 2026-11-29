import type { Settings } from './types.ts'
import { buildCrust } from './tectonics.ts'
import { gridNeighbors,rowWeights,TAU } from './sphere.ts'
import { drainage,regionalClimate,populateLand } from './terrain.ts'
import { randomSource,seedHash } from './random.ts'
import { landBalance } from './balance.ts'
import { riverNetwork } from './rivers.ts'
import { buildContinentalMargin } from './continental-margin.ts'

function coastDistance(w:number,h:number,water:Uint8Array,sphere:boolean){
  const n=w*h,dist=new Uint16Array(n).fill(65535),queue=new Int32Array(n)
  let end=0
  for(let i=0;i<n;i++)if(water[i]===1){dist[i]=0;queue[end++]=i}
  for(let p=0;p<end;p++){
    const i=queue[p];gridNeighbors(i,w,h,j=>{if(dist[j]===65535){dist[j]=dist[i]+1;queue[end++]=j}},sphere)
  }
  return dist
}
// 같은 호수 안의 모든 물을 한 넘침점으로 모은다. 마른 호수는 최저점에서 끝난다.
function lakeTree(group:Int32Array,id:number,root:number,w:number,h:number,down:Int32Array,seen:Uint8Array,sphere:boolean){
  const queue=[root];seen[root]=1
  for(let p=0;p<queue.length;p++)gridNeighbors(queue[p],w,h,j=>{
    if(group[j]===id&&!seen[j]){seen[j]=1;down[j]=queue[p];queue.push(j)}
  },sphere)
}
function flowOrder(down:Int32Array){
  const n=down.length,degree=new Int32Array(n),order=new Int32Array(n)
  for(const j of down)if(j>=0)degree[j]++
  let count=0
  for(let i=0;i<n;i++)if(!degree[i])order[count++]=i
  for(let k=0;k<count;k++){const j=down[order[k]];if(j>=0&&!--degree[j])order[count++]=j}
  if(count!==n)throw Error('하천망에 순환이 생겼습니다.')
  return order
}
export function seasonAt(latitude:number,latitudeAbs:number,coast:number,width:number,temperature:number,rain:number,northernSummer:boolean){
  const sign=(latitude>=0?1:-1)*(northernSummer?1:-1)
  const amplitude=2+latitudeAbs*(6+13*Math.min(1,coast/(width*.15)))
  return {temperature:temperature+sign*amplitude,rain:Math.max(0,Math.min(1,rain+sign*.17*(1-latitudeAbs)*(1-rain)))}
}
export function buildDrainage(cfg:Settings,elevation:Float32Array,marine:Uint8Array){
  const {width:w,height:h}=cfg,n=w*h,water=new Uint8Array(n)
  const sphere=(cfg.terrainVersion??0)>=4,weights=rowWeights(h)
  const cosLat=Float64Array.from({length:h},(_,y)=>Math.sin((y+.5)*Math.PI/h))
  const sinHalfLon=Float64Array.from({length:w},(_,dx)=>Math.sin(dx*TAU/(2*w))**2)
  const spill=elevation.slice()
  const {downstream:down,order:initialOrder}=drainage(spill,w,h,water,marine,undefined,sphere)
  for(let i=0;i<n;i++){
    if(water[i])continue
    let grade=0
    gridNeighbors(i,w,h,j=>{
      const diagonal=i%w!==j%w&&Math.floor(i/w)!==Math.floor(j/w)
      let inverseLength=diagonal?Math.SQRT1_2:1
      if(sphere){
        const y=Math.floor(i/w),other=Math.floor(j/w)
        const chord=2*Math.sqrt(Math.sin((y-other)*Math.PI/(2*h))**2+cosLat[y]*cosLat[other]*sinHalfLon[Math.abs(i%w-j%w)])
        inverseLength=1/chord
      }
      const fall=(spill[i]-spill[j])*inverseLength
      if(fall>grade){grade=fall;down[i]=j}
    },sphere)
  }
  const coast=coastDistance(w,h,water,sphere)
  const rng=randomSource({rngState:seedHash('기후/'+cfg.seed)})
  const {temperature,rain}=regionalClimate(cfg,elevation,water,rng,coast)
  const local=new Float32Array(n),evapDemand=new Float32Array(n)
  for(let i=0;i<n;i++){
    if(water[i]===1)continue
    const lat=1-2*(Math.floor(i/w)+.5)/h,amp=seasonAt(lat,Math.abs(lat),coast[i],w,temperature[i],rain[i],lat>=0).temperature-temperature[i]
    // 겨울 강수 중 눈으로 저장된 몫은 여름 기온에 따라 일부만 녹는다.
    const snow=Math.min(1,Math.max(0,(amp-temperature[i])/10))*.5
    const melt=Math.min(1,Math.max(0,(temperature[i]+amp)/8))
    local[i]=rain[i]*((1-snow)*(.48+.25*rain[i])+snow*melt*.90)
    evapDemand[i]=Math.max(0,(temperature[i]+8)/30)*(1-rain[i])*2.7
    if(sphere){const weight=weights[Math.floor(i/w)];local[i]*=weight;evapDemand[i]*=weight}
  }
  const group=new Int32Array(n).fill(-1),seen=new Uint8Array(n)
  const lakes:{cells:number[];exit:number;low:number;demand:number}[]=[]
  for(const start of initialOrder){
    if(water[start]!==2||group[start]>=0)continue
    const id=lakes.length,cells=[start]
    let low=start,demand=0;group[start]=id
    for(let k=0;k<cells.length;k++){
      const i=cells[k];if(elevation[i]<elevation[low])low=i
      demand+=evapDemand[i]
      gridNeighbors(i,w,h,j=>{if(water[j]===2&&group[j]<0&&Math.abs(spill[i]-spill[j])<landBalance.drainageGrade*2.1){group[j]=id;cells.push(j)}},sphere)
    }
    lakeTree(group,id,start,w,h,down,seen,sphere);lakes.push({cells,exit:start,low,demand})
  }
  const toLake=new Map(lakes.map((l,k)=>[l.exit,k])),inflow=Float64Array.from(local)
  const loss=new Float32Array(n),closed=new Uint8Array(n)
  for(const i of flowOrder(down)){
    const id=toLake.get(i)
    if(id!==undefined){
      const lake=lakes[id]
      if(inflow[i]<=lake.demand){closed[lake.low]=1;continue}
      loss[i]=lake.demand
    }
    if(down[i]>=0)inflow[down[i]]+=inflow[i]-loss[i]
  }
  for(let id=0;id<lakes.length;id++){
    const l=lakes[id];if(!closed[l.low])continue
    for(const i of l.cells)seen[i]=0
    down[l.low]=-1;lakeTree(group,id,l.low,w,h,down,seen,sphere)
  }
  const order=flowOrder(down),runoff=Float64Array.from(local),outlet=new Int32Array(n)
  for(const i of order){
    if(closed[i])loss[i]=runoff[i]
    if(down[i]>=0)runoff[down[i]]+=Math.max(0,runoff[i]-loss[i])
    if(water[i]===0&&runoff[i]>=landBalance.riverCatchment*Math.sqrt(n/32768)*.65)water[i]=3
  }
  for(let k=n-1;k>=0;k--){const i=order[k];outlet[i]=down[i]<0?i:outlet[down[i]]}
  return {elevation,water,downstream:down,coast,temperature,rain,runoff,local,loss,closed,outlet,order,spill}
}
function generate(cfg:Settings){
  const crust=buildCrust(cfg),initial=buildDrainage(cfg,crust.elevation,crust.marine)
  const margin=(cfg.terrainVersion??0)>=10?buildContinentalMargin(cfg,crust,initial.runoff):undefined
  const hydro=margin?buildDrainage(cfg,crust.elevation,crust.marine):initial
  return {...crust,...hydro,margin,settings:cfg,orbital:(cfg.terrainVersion??0)>=5,rivers:riverNetwork(hydro),detailSeed:seedHash('지역/'+cfg.seed),spherical:(cfg.terrainVersion??0)>=4,width:cfg.width,height:cfg.height}
}
export type ContinentalAtlas=ReturnType<typeof generate>
export function atlasKey(s:Settings){return JSON.stringify([s.terrainVersion,s.seed,s.width,s.height,s.seaRatio,s.baseTemp])}
let cache:{key:string;data:ContinentalAtlas}|undefined
export function continentalAtlas(s:Settings){
  const key=atlasKey(s)
  if(cache?.key!==key)cache={key,data:generate(s)}
  return cache.data
}
export function continentalLand(s:Settings,rng:()=>number){
  const a=continentalAtlas(s)
  return populateLand(s,{elevation:a.elevation.slice(),water:a.water.slice(),temperature:a.temperature.slice(),rain:a.rain.slice(),downstream:a.downstream.slice(),biome:new Uint8Array(a.water.length)},rng)
}
