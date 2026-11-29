import { writeFileSync,renameSync } from 'node:fs'
import { continentalAtlas } from '../src/core/continental.ts'
import { EARTH_PLANET,PHYSICAL_PLANET } from '../src/core/balance.ts'
import { PlanetModel } from '../src/core/planet-model.ts'

const [seed='솔바람',widthText='256',daysText='3600',out,version='8']=process.argv.slice(2)
const width=Number(widthText),days=Number(daysText)
const atlas=continentalAtlas({...(version==='9'?EARTH_PLANET:PHYSICAL_PLANET),seed,width,height:width/2}),model=new PlanetModel(atlas)
const sites=seed==='솔바람'&&width===256?[6721,9560,7231,24927,26458]:[atlas.rivers.example].filter(i=>i>=0)
const shoreline=model.state.thermal!.coast.marine.slice(),switches:unknown[]=[]
const start=Date.now(),sample:unknown[]=[],max={water:0,salt:0,sediment:0,energy:0,energyCell:0},initial=model.inventory()
function save(day:number,status:string){
 const report={rule:atlas.settings.terrainVersion,seed,width,height:width/2,day,days,status,seconds:(Date.now()-start)/1000,max,initial,coast:model.state.thermal?.coast.changes,route:model.state.routeEpoch,switches,sample}
 if(out){writeFileSync(out+'.tmp',JSON.stringify(report));renameSync(out+'.tmp',out)}else console.log(JSON.stringify(report))
}
for(let d=1;d<=days;d++){
 const record=d===1||d%360===0||d===days
 const f=model.step(record),p=f.planet!,e=p.energy!
 for(const [key,x] of Object.entries({water:f.budget.waterResidual,salt:f.budget.saltResidual,sediment:p.sedimentResidual,energy:e.residual,energyCell:e.localResidual})){
   if(!Number.isFinite(x)){
     const s=model.state,i=s.salt.findIndex((q,j)=>!Number.isFinite(q+s.channel[j]+s.air[j]+s.temp[j]+s.sst[j]))
     save(d,'비유한값');throw Error(JSON.stringify({seed,d,key,i,marine:s.thermal?.coast.marine[i],opening:s.thermal?.open[i],channel:s.channel[i],salt:s.salt[i],air:s.air[i],temp:s.temp[i],sea:s.sst[i],out:s.route.downstream[i]}))
   }
   const k=key as keyof typeof max;max[k]=Math.max(max[k],Math.abs(x))
 }
 if(max.water/initial.water>1e-8||max.salt/initial.salt>1e-8||max.sediment/initial.sediment>1e-8||max.energyCell>1e-6){save(d,'수지 초과');throw Error(JSON.stringify(max))}
 const coast=model.state.thermal!.coast
 if(coast.changes>switches.length)for(let i=0;i<shoreline.length;i++)if(shoreline[i]!==coast.marine[i]){
   const newClass=coast.marine[i]
   switches.push({day:d,i,sea:newClass,bed:model.terrain.elevation[i]+p.bedChange[i],down:model.state.route.downstream[i],out:model.state.route.outlet[i]})
   shoreline[i]=newClass;if(sites.length<12&&!sites.includes(i))sites.push(i)
 }
 if(record){
   const s=model.state
   for(let i=0;i<s.temp.length;i++)if(!Number.isFinite(s.temp[i]+s.channel[i]+s.bed[i])||s.channel[i]<-1e-6||s.salt[i]<-1e-5)throw Error('저장량 범위 '+d+' '+i)
   sample.push({day:d,points:sites.map(i=>({i,temp:f.temperature[i],bed:p.bedChange[i],hours:p.hours.map((v,k)=>({hour:k*3,tide:v.tide[i],salinity:v.salinity[i],liquid:v.liquid?.[i],depth:p.sections![k].depth[i]}))}))})
 }
 if(d===1||d%30===0||d===days)save(d,d===days?'완료':'실행 중')
}

