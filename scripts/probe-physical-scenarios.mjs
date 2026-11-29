import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {continentalAtlas} from '../src/core/continental.ts'
import {PlanetModel} from '../src/core/planet-model.ts'
import {PHYSICAL_PLANET} from '../src/core/balance.ts'
import {catchmentSites} from '../src/core/catchment-sites.ts'
import {transect} from '../src/core/abiotic-terrain.ts'
import {tagErosion} from '../src/core/sediment.ts'
import {reachBed} from '../src/core/bank-profile.ts'
import {cellAngles} from '../src/core/sphere.ts'
const [mode,seed,widthText,destination]=process.argv.slice(2),width=Number(widthText)
if(!destination||!['column','salt','flood','bars'].includes(mode))throw Error('실험 종류·시드·해상도·결과 파일을 지정하세요.')
const a=continentalAtlas({...PHYSICAL_PLANET,seed,width,height:width/2}),base=new PlanetModel(a),t=base.terrain,n=a.water.length,points=transect(a,t)
const record={mode,seed,width};const ids=Array.from(a.water.keys())
function out(){writeFileSync(destination,JSON.stringify(record))}
if(mode==='column'){
 const hill=points['상류 산지'],water=ids.find(i=>a.marine[i]&&Math.abs(t.latSin[i])<.03)
 const bare=new PlanetModel(a),snowy=new PlanetModel(a),warm=new PlanetModel(a)
 bare.state.snow[hill]=0;snowy.state.snow[hill]=100*t.area[hill];warm.state.sst[water]+=4
 const wind={wind:{east:0,north:0}}
 const b=bare.step(true,wind),s=snowy.step(true,wind),c=base.step(true,wind),h=warm.step(true,wind)
 const series=f=>f.planet.energy.hours.map(e=>({skin:e.skin[hill],incident:e.incident[hill],absorbed:e.incident[hill]-e.reflected[hill]}))
 record.hill=hill;record.sea=water;record.bare=series(b);record.snow=series(s);record.air=h.temperature[water]-c.temperature[water];record.rain=h.rain[water]-c.rain[water];record.snowRadiation=b.planet.energy.columns.absorbed[hill]-s.planet.energy.columns.absorbed[hill];record.melt=s.melt[hill]
 const east=new PlanetModel(a).step(false,{wind:{east:8,north:0}}),west=new PlanetModel(a).step(false,{wind:{east:-8,north:0}})
 let largest=0
 for(const i of ids)if(!a.marine[i]&&t.elevation[i]>500&&east.lift[i]>largest){largest=east.lift[i];record.flank={i,up:east.lift[i],reverse:west.lift[i],rainA:east.rain[i],rainB:west.rain[i]}}
 assert(record.snowRadiation>0&&record.air>0&&record.flank.up>0&&record.flank.reverse<0);out()
}else if(mode==='salt'){
 const near=ids.filter(i=>a.marine[i]&&Math.abs(t.latSin[i])<.7)
 const gulf=near.filter(i=>t.depth[i]<200).sort((i,j)=>base.state.thermal.open[i]-base.state.thermal.open[j])[0]
 const ocean=near.filter(i=>Math.abs(t.latSin[i])<.04).sort((i,j)=>t.depth[j]-t.depth[i])[0]
 const sites=[gulf,ocean,points['하구']],labels=['얕은 만','적도 외해','하구']
 record.sites=sites
 record.winds=[]
 for(const east of [0,8,-8]){
   const control=new PlanetModel(a),fresh=new PlanetModel(a)
   for(const i of sites)fresh.state.salt[i]-=fresh.state.channel[i]
   const data=[]
   for(let d=1;d<=7;d++){
     const force={wind:{east,north:0}},c=control.step(true,force),f=fresh.step(true,force)
     const series=sites.map((i,k)=>({name:labels[k],i,open:fresh.state.thermal.open[i],diff:f.planet.hours.map((r,j)=>r.salinity[i]-c.planet.hours[j].salinity[i]),concentration:Object.fromEntries(Object.keys(f.planet.saltConcentration).map(key=>[key,f.planet.saltConcentration[key][i]-c.planet.saltConcentration[key][i]])),budget:Object.fromEntries(Object.keys(f.planet.saltLedger).map(key=>[key,f.planet.saltLedger[key][i]-c.planet.saltLedger[key][i]]))}))
     data.push(series)
   }
   record.winds.push({east,data})
 }
 out()
}else if(mode==='flood'){
 const reference=catchmentSites(continentalAtlas(PHYSICAL_PLANET)),geo=i=>cellAngles(i,256,128)
 let path
 if(width===256)path=reference.path
 else {
 const source=geo(reference.source),mouth=geo(reference.mouth)
 const separation=(p,q)=>Math.acos(Math.min(1,Math.max(-1,Math.sin(p.lat)*Math.sin(q.lat)+Math.cos(p.lat)*Math.cos(q.lat)*Math.cos(p.lon-q.lon))))
 let best=Infinity
 for(const i of ids){if(a.marine[i]||!a.marine[a.outlet[i]]||a.water[i]===2)continue
 const dist=separation(source,cellAngles(i,width,width/2))+separation(mouth,cellAngles(a.outlet[i],width,width/2))
 if(dist<best){best=dist;record.source=i}}
 path=[];for(let i=record.source;i>=0;i=a.downstream[i])path.push(i)
 record.sourceOffsetKm=6371*separation(source,cellAngles(path[0],width,width/2));record.mouthOffsetKm=6371*separation(mouth,cellAngles(path.at(-1),width,width/2))
 }
 const source=path[0],pulse=new PlanetModel(a);tagErosion(pulse.state.grains,source,1)
 const cells=new Set(path),index=new Map(path.map((cell,i)=>[cell,i]))
 const gaugeValues=()=>Array.from({length:path.length},()=>Array(8).fill(0))
 const gauge=rows=>({cells,sample(i,h,water){rows[index.get(i)][h/3-1]+=water}})
 const records=path.map(i=>({i,length:base.state.thermal.length[i],flow:[],pulse:[],front:null,peak:0,peakDay:0}))
 for(let day=1;day<=75;day++){
  const low=gaugeValues(),high=gaugeValues()
  const c=base.step(false,undefined,gauge(low)),f=pulse.step(false,day===1?{rain:{cell:source,mm:180}}:undefined,gauge(high))
  for(const r of records){const j=index.get(r.i),delta=f.flow[r.i]-c.flow[r.i];r.pulse.push(...high[j].map((q,k)=>q-low[j][k]));r.flow.push(delta);if(delta>.001&&!r.front)r.front=day;if(delta>r.peak){r.peak=delta;r.peakDay=day}}
 }
 for(const r of records){
   const peak=Math.max(...r.pulse),idx=r.pulse.indexOf(peak),first=r.pulse.findIndex(v=>v>Math.max(.001,peak*.01))
   r.frontHour=first<0?null:(first+1)*3;r.peakHour=(idx+1)*3;r.peakVolume=peak
   const half=r.pulse.findIndex((v,k)=>k>idx&&v<=peak*.5)
   r.halfAfterPeakHours=half<0?null:(half-idx)*3
 }
 record.threshold='구간 정점의 1%와 0.001 L/기준 m² 중 큰 값';record.path=records;record.trace=Array.from(pulse.state.grains.trace.released);out()
}else if(mode==='bars'){
 const wet=(s,h)=>{let count=0,on=false;for(let j=0;j<s.floor.length;j++){if(h>s.access[j]){if(!on)count++;on=true}else on=false}return count}
 const stage=.14;let joined=0;record.single=0
 for(const i of ids){if(!a.rivers.active[i]||a.marine[i]||a.water[i]===2||a.downstream[i]<0)continue
 const r=reachBed(a,i),lanes=[wet(r.start,stage),wet(r.middle,stage),wet(r.end,stage)]
 if(lanes.join()==='1,2,1'){joined++;if(!record.bar)record.bar={i,lanes,floor:Array.from(r.middle.floor)}}
 if(lanes.join()==='1,1,1'){record.single++;if(!record.canyon&&t.slope[i]>.4)record.canyon={i,lanes}}
 }
 record.joined=joined;assert(joined>0&&record.single>0);out()
}

