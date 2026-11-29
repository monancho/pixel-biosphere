import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { continentalAtlas } from '../src/core/continental.ts'
import { BANK_PLANET } from '../src/core/balance.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { advanceTide,GrainFlux } from '../src/core/sediment.ts'
import { elevationMeters } from '../src/core/abiotic-terrain.ts'
import { lakeSillVolume,stageAt,volumeAt } from '../src/core/channel-storage.ts'
import { reachBed,sectionFootprint } from '../src/core/bank-profile.ts'
import { channelAnchor,regionPatch,regionCell } from '../src/core/region.ts'
import { riverWater } from '../src/core/river-surface.ts'
import { cellAngles,mod,TAU } from '../src/core/sphere.ts'
import { skyAt } from '../src/core/planet-clock.ts'

const atlas=continentalAtlas(BANK_PLANET),lake=6465,last=6976,mouth=7231
function lakeTrial(offset:number){
  const model=new PlanetModel(atlas),s=model.state,g=s.grains!,area=g.area[lake]
  const floor=model.terrain.elevation[lake],sill=elevationMeters(atlas.spill[lake])
  const capacity=lakeSillVolume(area,floor,sill)
  s.channel[lake]=Math.max(0,capacity+offset*area*1000);s.salt[lake]=0
  const level=floor+s.channel[lake]/(1000*area)
  const f=model.step(false,{precipitationScale:0,wind:{east:0,north:0}})
  return {level,sill,flow:f.flow[lake]}
}
const lakeTrials=[lakeTrial(-2),lakeTrial(2)]
assert.equal(lakeTrials[0].flow,0);assert(lakeTrials[1].flow>0)

function tideTrial(){
  const model=new PlanetModel(atlas),s=model.state,g=s.grains!,flux=new GrainFlux(g,[new Float64Array(s.channel.length*3)])
  const fresh=s.channel.slice(),ponds=Array.from(atlas.water.keys()).filter(i=>!atlas.marine[i]&&atlas.closed[atlas.outlet[i]])
  const total=(v:Float64Array)=>v.reduce((a,b)=>a+b,0)
  function stock(){const v=g.minerals;return [total(s.channel)+total(s.tidalStore),total(s.salt)+total(s.tidalSalt),...[0,1,2].map(c=>{
    let x=0;for(let j=c;j<v.bed.length;j+=3)x+=v.bed[j]+v.mobile[j]+v.tidal[j];return x
  })]}
  const before=stock(),relative=[0,0,0,0,0]
  const cycle=[-1.2,1.2,-1.2].map(level=>{
    for(let k=0;k<8;k++){
      s.tide.fill(level);advanceTide(atlas,model.terrain,s,flux)
      const after=stock();after.forEach((x,i)=>{relative[i]=Math.max(relative[i],Math.abs(x-before[i])/before[i])})
      for(const i of ponds){assert.equal(g.parent[i],-1);assert.equal(s.tidalStore[i],0)}
    }
    for(let i=0;i<fresh.length;i++)if(!atlas.marine[i])assert.equal(s.channel[i],fresh[i])
    return {seaLevel:level,tidalVolume:total(s.tidalStore),flooded:g.tidalCells.reduce((n,i)=>n+Number(s.tidalStore[i]>1e-9),0)}
  })
  assert(ponds.length>0);assert(cycle[1].tidalVolume>cycle[0].tidalVolume&&cycle[1].tidalVolume>cycle[2].tidalVolume)
  assert(relative.every(r=>r<1e-9))
  return {cycle,isolatedCells:ponds.length,relative}
}
function inverseTrial(seed:string){
  const a=continentalAtlas({...BANK_PLANET,seed}),m=new PlanetModel(a),g=m.state.grains!
  let curves=0,worst=0
  for(let i=0;i<a.water.length;i++)if(g.curves!.slots[i]>=0){
    curves++
    for(const z of [0,.002,.052,.2,.93,7.5,613]){
      const storage=volumeAt(g.curves,g.area[i],i,z)
      worst=Math.max(worst,Math.abs(stageAt(g.curves,g.area[i],i,storage)-z)/Math.max(1,z))
    }
  }
  assert(curves>0&&worst<1e-9);return {seed,curves,worst}
}
function photoTrial(){
  const model=new PlanetModel(atlas)
  for(let day=1;day<15;day++)model.step()
  const f=model.step(true),a=f.planet!.routing?{...atlas,...f.planet!.routing}:atlas
  const hour=mod(skyAt(15,0).sunLon-cellAngles(mouth,a.width,a.height).lon,TAU)*22.5/TAU
  const hours=f.planet!.hours,tides=hours.map(h=>h.tide[mouth])
  const low=tides.indexOf(Math.min(...tides)),high=tides.indexOf(Math.max(...tides))
  const d=80,w=320,h=182,center=channelAnchor(a,last),x=Math.floor(center.x*d-w/2),y=Math.floor(center.y*d-h/2)
  const p=regionPatch(a,x,y,w,h,false,d,true)
  const stages=[.3,1,4].map(r=>riverWater(a,f,hour,r))
  const [ebb,flood]=[low,high].map(k=>riverWater(a,f,hour,1,k*3))
  let newlyWet=0,tideExposed=0,unchangedLake=0
  const channelPixels=[0,0,0]
  for(let j=0;j<w*h;j++){
    const cell=regionCell(a,(x+j%w+.5)/d,(y+Math.floor(j/w)+.5)/d)
    const water=stages.map(s=>s.pixel(p,j,cell))
    water.forEach((v,k)=>{channelPixels[k]+=Number(v.kind===3);if(v.depth>0)assert(Math.abs(v.level-v.bed-v.depth)<1e-8)})
    assert.equal(water[0].bed,water[2].bed)
    assert(water[2].depth+1e-8>=water[0].depth)
    if(!water[0].kind&&water[2].kind)newlyWet++
    const lo=ebb.pixel(p,j,cell),hi=flood.pixel(p,j,cell)
    assert.equal(lo.bed,hi.bed)
    if(!lo.kind&&hi.kind)tideExposed++
    if(water[1].kind===2&&lo.kind===2&&hi.kind===2){assert.equal(lo.level,hi.level);unchangedLake++}
  }
  assert(newlyWet>0&&tideExposed>0)
  assert.equal(ebb.node(lake).level,flood.node(lake).level)
  const stations=[[6721,.5],[last,0],[last,.5]].map(([i,k])=>{
    const b=reachBed(a,i),section=k?b.middle:b.start
    const widths=stages.map(s=>sectionFootprint(section,s.section(i,k).stage).map(n=>n*d))
    assert(widths[0].every((n,j)=>n<widths[1][j]&&widths[1][j]<widths[2][j]))
    return {cell:i,along:k,widths}
  })
  return {day:f.day,hour,low:low*3,high:high*3,tides:[tides[low],tides[high]],channelPixels,newlyWet,tideExposed,unchangedLake,stations}
}
const report={photo:photoTrial(),lake:lakeTrials,tide:tideTrial(),storage:['솔바람','은모래','빙해'].map(inverseTrial)}
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(report,null,2))
console.log(JSON.stringify(report))
