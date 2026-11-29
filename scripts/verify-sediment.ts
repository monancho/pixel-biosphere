import { strict as assert } from 'node:assert'
import { writeFileSync } from 'node:fs'
import { BANK_PLANET,SEDIMENT_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { catchmentSites } from '../src/core/catchment-sites.ts'
import { annualSection,type AnnualSection } from '../src/core/annual-sections.ts'

const [seed,widthText,yearsText,destination,rule]=process.argv.slice(2)
const width=Number(widthText),years=Number(yearsText)
assert(destination&&Number.isInteger(years)&&years>0)
const atlas=continentalAtlas({...(rule==='7'?BANK_PLANET:SEDIMENT_PLANET),seed,width,height:width/2}),model=new PlanetModel(atlas),start=model.inventory()
const sites=catchmentSites(atlas)!,annual:AnnualSection[]=[]
const max={water:0,salt:0,solid:0,cumulative:0,classes:0},net={water:0,salt:0,sediment:0}
function grains(){
  const state=model.state.grains!.minerals,sum=Array.from(state.exported)
  for(let i=0;i<state.bed.length;i++)sum[i%3]+=state.bed[i]+state.mobile[i]+state.tidal[i]
  return sum
}
const initialGrains=grains(),began=performance.now()
for(let day=1;day<=years*360;day++){
  const f=model.step(),p=f.planet!
  for(const [name,value] of [['water',f.budget.waterResidual/start.water],['salt',f.budget.saltResidual/start.salt],['solid',p.sedimentResidual/start.sediment]] as const){
    assert(Number.isFinite(value)&&Math.abs(value)<1e-9,seed+' '+day+' '+name+' '+value);max[name]=Math.max(max[name],Math.abs(value))
  }
  net.water+=f.budget.waterIn-f.budget.waterOut;net.salt+=f.budget.saltIn-f.budget.saltOut;net.sediment-=p.sedimentExport
  if(day%90===0){
    const s=model.state,g=s.grains!
    for(const field of [s.air,s.upper,s.cloud,s.channel,s.salt,s.snow,s.ground,s.soil,s.iceWater,s.tidalStore,s.tidalSalt,g.minerals.bed,g.minerals.mobile,g.minerals.tidal])assert(field.every(v=>Number.isFinite(v)&&v>=-1e-7))
    for(let i=0;i<atlas.water.length;i++)if(s.route.closed[s.route.outlet[i]])assert(s.tidalStore[i]<1e-7)
    const inv=model.inventory()
    for(const k of ['water','salt','sediment'] as const){const r=Math.abs(inv[k]-start[k]-net[k])/start[k];assert(r<1e-9);max.cumulative=Math.max(max.cumulative,r)}
    for(const [k,v] of grains().entries()){const r=Math.abs(v-initialGrains[k])/initialGrains[k];assert(r<1e-9);max.classes=Math.max(max.classes,r)}
  }
  if(day%360===0){
    const s=model.state
    for(let i=0;i<atlas.water.length;i++)if(s.route.closed[i])assert.equal(s.route.downstream[i],-1)
    annual.push(annualSection(model,f,sites))
    console.log(seed,day,'일 · 배수망 갱신',s.routeEpoch,'회')
  }
}
writeFileSync(destination,JSON.stringify({seed,width,height:width/2,years,sites,max,annual,seconds:(performance.now()-began)/1000}))
