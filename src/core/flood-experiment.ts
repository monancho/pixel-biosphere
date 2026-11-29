import { PlanetModel } from './planet-model.ts'
import { catchmentSites } from './catchment-sites.ts'
import { transect } from './abiotic-terrain.ts'
import { drainageCourse } from './terrain-transect.ts'
import { reachLengths } from './reach-transport.ts'
import { channelStorage } from './channel-storage.ts'
import { tagErosion,tidalPaths,type SedimentState } from './sediment.ts'
import { cellAngles,direction,dot } from './sphere.ts'
import { sectionAt,type SectionSample } from './section.ts'
import type { ContinentalAtlas } from './continental.ts'
import type { EnvironmentFrame } from './abiotic.ts'

function destinations(a:ContinentalAtlas,g:SedimentState,mouth:number){
  const t=g.trace!,s=t.stores,rows=Array.from({length:6},()=>[0,0,0])
  for(let i=0;i<a.water.length;i++){
    const bucket=i===t.source?0:i===mouth?2:a.marine[i]?3:1
    for(let c=0;c<3;c++){
      rows[bucket][c]+=s.bed[i*3+c];rows[4][c]+=s.mobile[i*3+c]+s.tidal[i*3+c]
    }
  }
  rows[5]=Array.from(s.exported)
  return {released:Array.from(t.released),rows}
}
function sampleRoute(m:PlanetModel,f:EnvironmentFrame,path:number[]){return path.map(i=>sectionAt(m,f,i))}
function fork(m:PlanetModel){
  const copy=new PlanetModel(m.atlas);copy.state=structuredClone(m.state);return copy
}
export interface TideSample{hour:number;stage:number;bed:number;change:number;depth:number;salinity:number;liquid?:number}
function tideStation(m:PlanetModel,f:EnvironmentFrame,mouth:number,atMouth=false){
  const p=f.planet!,g=m.state.grains!,a=m.atlas
  let best=-Infinity,cell=-1,low=0,high=0
  const origin=cellAngles(mouth,a.width,a.height),normal=direction(origin.lon,origin.lat)
  for(const i of atMouth?[]:g.tidalCells){
    let min=0,max=0
    for(let k=1;k<9;k++){if(p.hours[k].tide[i]<p.hours[min].tide[i])min=k;if(p.hours[k].tide[i]>p.hours[max].tide[i])max=k}
    const range=p.hours[max].tide[i]-p.hours[min].tide[i]
    if(range<=0)continue
    const loc=cellAngles(i,a.width,a.height),along=dot(normal,direction(loc.lon,loc.lat))
    const score=(range>.04?20:0)+(a.outlet[i]===mouth?8:0)+(p.hours[min].tide[i]<.002?3:0)+along*2+Math.min(1,range)*.075
    if(score>best){best=score;cell=i;low=min;high=max}
  }
  // 전역에 조간대가 없는 시드에서는 해양의 조위를 그대로 비교한다.
  if(cell<0){cell=mouth;if(cell<0)return null
    for(let k=1;k<9;k++){if(p.hours[k].tide[cell]<p.hours[low].tide[cell])low=k;if(p.hours[k].tide[cell]>p.hours[high].tide[cell])high=k}}
  const samples:TideSample[]=p.hours.map((h,k)=>({hour:k*3,stage:h.tide[cell],change:p.sections![k].deposit[cell],
    bed:m.terrain.elevation[cell]+p.sections![k].deposit[cell],depth:p.sections![k].depth[cell],salinity:h.salinity[cell],liquid:h.liquid?.[cell]}))
  return {cell,rock:g.rock[cell],intertidal:!a.marine[cell],day:f.day,low,high,samples}
}
export type FloodBasin='short'|'course'
function courseSites(a:ContinentalAtlas,m:PlanetModel){
  const named=transect(a,m.terrain),source=named['상류 산지']
  if(source===undefined)return null
  const path=drainageCourse(a,source),mouth=path.at(-1)!
  if(path.length<2||!a.marine[mouth])return null
  const stations:Record<string,number>={}
  for(const name of ['상류 물길','본류 합류점','본류 중간'])if(named[name]!==undefined)stations[name]=named[name]
  const lake=path.find(i=>a.water[i]===2)
  if(lake!==undefined)stations['경로의 첫 호수']=lake
  return {source,mouth,receiver:path[path.length-2],path,stations}
}
export function* floodExperiment(a:ContinentalAtlas,basin:FloodBasin='short'){
  if((a.settings.terrainVersion??0)<6)throw Error('입도별 실험에는 PB6 이후 행성이 필요합니다.')
  const m=new PlanetModel(a),course=basin==='course'?courseSites(a,m):null
  const sites=basin==='course'?course:catchmentSites(a)
  if(!sites)throw Error('이 행성에서 바다로 연결된 육상 유역을 찾지 못했습니다.')
  const g=m.state.grains!,{path,source,mouth}=sites
  if(path.length<2)throw Error('하구까지 이어진 하천이 없습니다.')
  const rain=180,first=7,thermal=m.state.thermal
  const km=thermal?path.reduce((sum,i)=>sum+thermal.length[i]/1000,0):0
  // 우선 홍수파와 퇴적물에 유역을 통과할 시간을 준 뒤 같은 지점에서 두 번째 비를 시작한다.
  const window=thermal?Math.min(125,Math.max(30,Math.ceil(km/20))):0
  const second=first+(thermal?window:Math.min(35,path.length+7)),end=second+(thermal?window:Math.min(36,path.length+8))
  const pulse={rain:{cell:source,mm:rain}}
  tagErosion(g,source,first)
  let before:SectionSample[]=[],after:SectionSample[]=[],stormDay:SectionSample[]=[],tide:ReturnType<typeof tideStation>=null,mouthTide:ReturnType<typeof tideStation>=null
  for(let day=1;day<second;day++){
    const f=m.step(day===second-1,day===first?pulse:undefined)
    if(day===first-1)before=sampleRoute(m,f,path)
    if(day===first&&course)stormDay=sampleRoute(m,f,path)
    if(day===second-1){after=sampleRoute(m,f,path);tide=tideStation(m,f,mouth);mouthTide=tideStation(m,f,mouth,true)}
    yield {day,total:end}
  }
  const ledger=destinations(a,g,mouth)
  let bar=path[1],thickness=-1
  for(const i of path.slice(1,-1)){
    const tagged=g.trace!.stores.bed,k=i*3,depth=(tagged[k]/1800+tagged[k+1]/1600+tagged[k+2]/1250)/g.area[i]
    if(depth>thickness){bar=i;thickness=depth}
  }
  thickness=Math.max(0,thickness)
  const fixed=fork(m),control=fixed.state.grains!
  control.fixed=true
  fixed.state.route={downstream:a.downstream,water:a.water,closed:a.closed,spill:a.spill,order:a.order,outlet:a.outlet,runoff:a.runoff,rivers:a.rivers}
  if(fixed.state.thermal){
    fixed.state.thermal.coast.marine.set(a.marine)
    fixed.state.thermal.length=reachLengths(fixed.terrain,a.downstream)
  }
  if(control.curves)control.curves=channelStorage(a,control.area)
  tidalPaths(control,a,fixed.terrain,fixed.state.route)
  const local=fork(m);local.state.grains!.heldCell=bar;local.state.grains!.heldThickness=thickness
  const series:{day:number;live:number;fixed:number;local:number;mouth:number;fixedMouth:number;actual:number;control:number}[]=[]
  const cells=new Set([bar,mouth,...(course?[source,sites.receiver,...Object.values(course.stations)]:[])])
  const contrasts=Array.from(cells,cell=>({cell,day:second,live:0,fixed:0,local:0}))
  let difference=-1,display:SectionSample[]=[],fixedDisplay:SectionSample[]=[]
  for(let day=second;day<=end;day++){
    const storm=day===second?pulse:undefined
    const collected=[new Map<number,number>(),new Map<number,number>(),new Map<number,number>()]
    const gauge=(k:number)=>thermal?{cells,sample(i:number,_hour:number,q:number){collected[k].set(i,(collected[k].get(i)??0)+q)}}:undefined
    const f=m.step(false,storm,gauge(0)),b=fixed.step(false,storm,gauge(1)),c=local.step(false,storm,gauge(2))
    const through=(k:number,frame:EnvironmentFrame,i:number)=>thermal?(collected[k].get(i)??0):frame.flow[i]
    if(course)for(const v of contrasts){
      const live=through(0,f,v.cell),fixed=through(1,b,v.cell)
      if(day===second||Math.abs(live-fixed)>Math.abs(v.live-v.fixed)){
        v.day=day;v.live=live;v.fixed=fixed;v.local=through(2,c,v.cell)
      }
    }
    series.push({day,live:through(0,f,bar),fixed:through(1,b,bar),local:through(2,c,bar),mouth:through(0,f,mouth),fixedMouth:through(1,b,mouth),
      actual:m.state.route.downstream[bar],control:fixed.state.route.downstream[bar]})
    const diff=Math.abs(through(0,f,bar)-through(1,b,bar))
    if(diff>difference){difference=diff;display=sampleRoute(m,f,path);fixedDisplay=sampleRoute(fixed,b,path)}
    yield {day,total:end}
  }
  return {sites,bar,first,second,rain,before,after,display,fixedDisplay,tide,mouthTide,series,ledger,taggedThickness:thickness,barDifference:difference,
    ...(course?{course:{stations:course.stations,stormDay,contrasts}}:{})}
}
export type FloodResult=ReturnType<typeof floodExperiment> extends Generator<unknown,infer R,unknown>?R:never
