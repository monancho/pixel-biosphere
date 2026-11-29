import type { ContinentalAtlas } from './continental.ts'
import type { EnvironmentFrame } from './abiotic.ts'
import { clamp,elevationMeters } from './abiotic-terrain.ts'
import { edgeNeighbors,waterDomain } from './connected-habitats.ts'
import { cellAngles } from './sphere.ts'

// 한 관측일의 조건을 고정한 하천변 초본 분산 실험. 단계는 실측 시간 단위와 별개다.
export const maxSpreadStep=32
export function riparianSuitability(a:ContinentalAtlas,f:EnvironmentFrame,i:number){
  if(waterDomain(a,i)!==0)return 0
  const moisture=Math.max(clamp(f.soil[i]/65,0,1),a.rivers.active[i]&&f.flow[i]>0?.85:0)
  const warmth=clamp((f.temperature[i]+2)/13,0,1)
  const snow=1/(1+Math.max(0,f.snow[i])/20)
  const salt=a.rivers.active[i]&&f.stored[i]>0?1/(1+Math.max(0,f.salinity[i])/5):1
  return moisture*warmth*snow*salt
}

// 수로를 따르는 종자와 둑 밖으로 퍼지는 종자는 같은 거리에서도 운반 비용이 다르다.
// 격자 수 대신 구면 거리를 사용해 서로 다른 위도·행성 해상도를 비교한다.
export function dispersalCost(a:ContinentalAtlas,from:number,to:number,downriver:boolean){
  const p=cellAngles(from,a.width,a.height),q=cellAngles(to,a.width,a.height)
  const chord=Math.sin((q.lat-p.lat)/2)**2+Math.cos(p.lat)*Math.cos(q.lat)*Math.sin((q.lon-p.lon)/2)**2
  const km=12742*Math.asin(Math.sqrt(Math.min(1,chord)))
  if(downriver)return Math.max(1,Math.ceil(km/180))
  const rise=Math.max(0,elevationMeters(a.elevation[to])-elevationMeters(a.elevation[from]))
  const divide=a.outlet[from]!==a.outlet[to]
  return Math.max(1,Math.ceil(km/65+rise/300+(divide?2:0)))
}

export function riparianSource(a:ContinentalAtlas,f:EnvironmentFrame){
  let best=-1,score=-Infinity
  for(let i=0;i<a.water.length;i++){
    const outlet=a.downstream[i]
    if(!a.rivers.active[i]||outlet<0||waterDomain(a,outlet)!==0||f.flow[i]<=0)continue
    const possible=riparianSuitability(a,f,i)
    if(possible<.35)continue
    const divide=adjacentDivide(a,i)
    const rank=possible+.15*Math.min(3,a.rivers.rank[i])+(divide>=0?.8:0)
      -.35*Number(a.downstream[outlet]<0||!!a.marine[a.downstream[outlet]])
    if(rank>score){score=rank;best=i}
  }
  return best
}

export function adjacentDivide(a:ContinentalAtlas,i:number){
  let nearest=-1,cost=Infinity
  edgeNeighbors(i,a.width,a.height,j=>{
    if(waterDomain(a,j)!==0||a.outlet[i]===a.outlet[j])return
    const c=dispersalCost(a,i,j,false)
    if(c<cost){nearest=j;cost=c}
  })
  return nearest
}

export function riparianSpread(a:ContinentalAtlas,f:EnvironmentFrame,source:number){
  const n=a.water.length,arrival=new Int16Array(n).fill(-1),established=new Int16Array(n).fill(-1)
  const predecessor=new Int32Array(n).fill(-1)
  if(!Number.isInteger(source)||source<0||source>=n||!a.rivers.active[source]||riparianSuitability(a,f,source)<.35)
    return {source:-1,arrival,established,predecessor}
  const queue:number[][]=Array.from({length:maxSpreadStep+1},()=>[])
  queue[0].push(source);arrival[source]=0
  for(let step=0;step<=maxSpreadStep;step++)for(const i of queue[step]){
    if(arrival[i]!==step)continue
    const germinates=riparianSuitability(a,f,i)>=.35
    if(germinates)established[i]=i===source?0:step+1
    function visit(j:number,river:boolean){
      if(j<0||j===i||waterDomain(a,j)!==0)return
      // 물길은 발아하기 전에도 종자를 운반한다. 육로로는 정착한 뒤에만 퍼진다.
      if(!river&&!germinates)return
      const depart=river?step:established[i]
      const next=depart+dispersalCost(a,i,j,river)
      if(next>maxSpreadStep||(arrival[j]>=0&&arrival[j]<=next))return
      arrival[j]=next;predecessor[j]=i;queue[next].push(j)
    }
    if(a.rivers.active[i]&&f.flow[i]>0)visit(a.downstream[i],true)
    edgeNeighbors(i,a.width,a.height,j=>visit(j,false))
  }
  return {source,arrival,established,predecessor}
}
