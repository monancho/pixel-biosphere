import { abioticState,frameBuffers,saturation,terrainLift,waterSalt,type EnvironmentFrame,type WeatherForcing } from './abiotic.ts'
import { abioticTerrain,clamp,elevationMeters } from './abiotic-terrain.ts'
import { buildDrainage,type ContinentalAtlas } from './continental.ts'
import { riverNetwork } from './rivers.ts'
import { skyAt,equilibriumTide,tidalGain } from './planet-clock.ts'
import { sedimentState,GrainFlux,tidalPaths,advanceTide,driftSnow,hydraulicChange,channelDepth,bedThickness,type SedimentState } from './sediment.ts'
import { channelStorage,lakeSillVolume } from './channel-storage.ts'
import { reachBed,sideShare } from './bank-profile.ts'
import { coastDecision,coastHistory,crossedTidalBand } from './coast-history.ts'
import { reachLengths,reachDischarge } from './reach-transport.ts'
import { albedo,airCapacity,upperCapacity,surfaceCapacity,energyState,heatFlux,phaseChange,solarFlux,periodMJ,vaporHeat,fusionHeat } from './column-energy.ts'
import { makeOcean,floodColumn,exposeColumn,waterHeat,oceanHour,oceanLedger,verticalExchange,waveBuffers,advanceSwell,readOceanHour,type OceanHour,type OceanLedger } from './ocean-column.ts'
import { shortwave as surfaceRadiation,columnVisibility } from './atmosphere-optics.ts'
import { makeAquifer,advanceGroundwater,aquiferObservation } from './groundwater.ts'
import { coupledSoil,beginSoilDay,soilIntake,soilEvaporation,closeSoilCell,type CoupledSoil } from './coupled-soil.ts'
import { TAU } from './sphere.ts'
import { makeWindBedFeedback,advanceWindBed,type WindBedFeedback } from './wind-bed-feedback.ts'
import { makeRiverFloodplain,configureFloodplain,beginFloodplainDay,exchangeFloodplain } from './river-floodplain.ts'
import { floodObservation,recordFloodHour,type FloodObservation } from './floodplain-observation.ts'
import { makeAlpineSnow,alpineCover,addAlpinePrecipitation,meltAlpineSnow,settleWindSnow,resetAlpineCell,finishAlpineYear,observeAlpineSnow } from './alpine-snow.ts'
import { beginHabitatDay,recordCoastalInterval,recordHabitatDay,observeHabitatHistory,type HabitatHistory } from './seasonal-habitats.ts'

const steps=8,dt=1/steps
const unit=(v:number)=>clamp(v,0,1)
const array=(n:number)=>new Float64Array(n)
function hourly(n:number,physical=false){
  const field=()=>new Float32Array(n)
  return {...(physical?{liquid:field()}:{}),cloud:field(),tide:field(),surfaceAir:field(),seaTemp:field(),upperAir:field(),sunlight:field(),salinity:field()}
}
export type HourFields=ReturnType<typeof hourly>
function atmosphereHour(n:number){
  const f=()=>new Float32Array(n)
  return {directHorizontal:f(),diffuseHorizontal:f(),fog:f(),visibilityM:f(),extinctionPerM:f()}
}
export type Routing={marine?:ContinentalAtlas['marine']}&Pick<ContinentalAtlas,'downstream'|'outlet'|'order'|'closed'|'spill'|'water'|'rivers'|'runoff'>
type EnergyHour={skin:Float32Array;incident:Float32Array;reflected:Float32Array;bare:Float32Array;snowy:Float32Array;bareAbsorbed:Float32Array;snowAbsorbed:Float32Array;bareMelt:Float32Array;snowMelt:Float32Array}
function energyHour(n:number):EnergyHour{
  const make=()=>new Float32Array(n)
  return {skin:make(),incident:make(),reflected:make(),bare:make(),snowy:make(),bareAbsorbed:make(),snowAbsorbed:make(),bareMelt:make(),snowMelt:make()}
}
function columnLedger(n:number){
  const f=()=>new Float32Array(n)
  return {absorbed:f(),sensible:f(),evaporation:f(),condensation:f(),fusion:f(),external:f(),transport:f(),storage:f()}
}
function saltLedger(n:number,withFloodplain=false){
  const f=()=>new Float64Array(n)
  return {river:f(),current:f(),tide:f(),external:f(),residual:f(),...(withFloodplain?{floodplain:f()}:{})}
}
type ChannelSplit={water:number;salt:number;grains:number[]}
export type ReachGauge={cells:ReadonlySet<number>;sample:(cell:number,hour:number,water:number,salt:number,gravel:number,sand:number,silt:number)=>void}
export interface PlanetObservation {
  seasonalHabitats?:ReturnType<typeof observeHabitatHistory>
  alpineSnow?:ReturnType<typeof observeAlpineSnow>
  floodplainHours?:FloodObservation
  oceanHours?:OceanHour[];oceanLedger?:OceanLedger;atmosphereHours?:ReturnType<typeof atmosphereHour>[]
  groundwater?:ReturnType<typeof aquiferObservation>
  branches?:Record<number,{main:ChannelSplit;side:ChannelSplit}>
  saltLedger?:ReturnType<typeof saltLedger>
  saltConcentration?:{river:Float32Array;current:Float32Array;tide:Float32Array;external:Float32Array;local:Float32Array;floodplain?:Float32Array}
  coastShift?:Int8Array;wetStage?:Float32Array;coastChanges?:number
  energy?:{hours:EnergyHour[];columns?:ReturnType<typeof columnLedger>;absorbed:number;external:number;start:number;end:number;residual:number;localResidual:number}
  sections?:{deposit:Float32Array;depth:Float32Array;flow?:Float32Array}[];grains?:{bedrock:Float32Array;thickness:Float32Array;mobile:Float32Array;waterDepth:Float32Array;tidalConnected:Uint8Array};hours:HourFields[];currentEast:Float32Array;currentNorth:Float32Array;upperEast:Float32Array;upperNorth:Float32Array
  front:Float32Array;bedChange:Float32Array;routeEpoch:number;routing?:Routing;sedimentResidual:number;sedimentExport:number
}
export function hourValue(hours:HourFields[],key:keyof HourFields,i:number,h:number){
  if(!hours.length)return 0
  const pos=clamp(h/3,0,8),k=Math.floor(pos),f=pos-k
  return (hours[k][key]?.[i]??0)*(1-f)+(hours[Math.min(8,k+1)][key]?.[i]??0)*f
}
type Terrain=ReturnType<typeof abioticTerrain>
function initial(a:ContinentalAtlas,t:Terrain,withFloodplain=false){
  const s=abioticState(a,t),n=a.water.length,buf=()=>array(n)
  const upper=buf(),cloud=buf(),upperT=buf(),sst=buf(),iceWater=buf(),bed=buf(),substrate=buf()
  for(let i=0;i<n;i++){
    upperT[i]=s.temp[i]-14;upper[i]=saturation(upperT[i])*.64*t.area[i]
    cloud[i]=t.area[i]*Math.max(0,a.rain[i]-.34)*2
    sst[i]=a.marine[i]?Math.max(-1.8,s.temp[i]):0
    iceWater[i]=a.marine[i]?s.ice[i]*130*t.area[i]:0
    s.channel[i]-=iceWater[i];bed[i]=substrate[i]=(45+1900*t.regolith[i])*t.area[i]
  }
  const route:Routing={downstream:a.downstream,outlet:a.outlet,order:a.order,closed:a.closed,spill:a.spill,water:a.water,rivers:a.rivers,runoff:a.runoff}
  const grains=(a.settings.terrainVersion??0)>=6?sedimentState(a,t,bed):null
  if(grains)tidalPaths(grains,a,t,route)
  if(grains?.curves)for(let i=0;i<n;i++)if(a.water[i]===2){
    const old=s.channel[i],salinity=old>0?s.salt[i]/old:0
    const capacity=lakeSillVolume(grains.area[i],t.elevation[i],elevationMeters(a.spill[i]))
    s.channel[i]=Math.max(0,capacity-old*.15);s.salt[i]=s.channel[i]*salinity
  }
  const detailed=(a.settings.terrainVersion??0)>=9
  const thermal=(a.settings.terrainVersion??0)>=8?{
    coast:coastHistory(a,t),open:Float64Array.from(t.depth,(d,i)=>{
      if(!a.marine[i])return 0
      const neighbors=[t.east[i],t.west[i],t.north[i],t.south[i]].filter(j=>a.marine[j]).length
      return (.008+.14*d/(d+180))*(neighbors/4)**2
    }),length:reachLengths(t,a.downstream),skin:Float64Array.from(s.temp),capacity:Float64Array.from(t.area,(area,i)=>surfaceCapacity(!!a.marine[i],t.regolith[i],t.seaVolume[i]/area))
  }:null
  const ocean=detailed&&thermal?makeOcean(a,t,s.channel,s.salt,sst,thermal.coast.volume,thermal.capacity):null
  const aquifer=detailed?makeAquifer(a,t):null
  const alpine=(a.settings.terrainVersion??0)>=10?makeAlpineSnow(a,t,s.snow):undefined
  return {...s,...(alpine?{alpine,habitatHistory:[] as HabitatHistory}:{}),...(ocean&&aquifer?{ocean,aquifer}:{}),...(withFloodplain&&grains?{floodplain:makeRiverFloodplain(a,grains)}:{}),
    thermal,grains,upper,cloud,upperT,sst,iceWater,bed,substrate,tide:buf(),currentE:buf(),currentN:buf(),tidalStore:buf(),tidalSalt:buf(),route,routeEpoch:0}
}

function grainObservation(a:ContinentalAtlas,t:Terrain,s:ReturnType<typeof initial>,g:SedimentState){
  const thickness=Float32Array.from(g.minerals.bed,(v,k)=>v/([1800,1600,1250][k%3]*g.area[Math.floor(k/3)]))
  const waterDepth=Float32Array.from(s.channel,(v,i)=>a.marine[i]?Math.max(0,(s.thermal?-t.elevation[i]:t.depth[i])+s.tide[i]-hydraulicChange(g,i)):
    channelDepth(g,i,v+s.tidalStore[i]))
  return {bedrock:Float32Array.from(g.rock),thickness,mobile:Float32Array.from(g.minerals.mobile),waterDepth,tidalConnected:Uint8Array.from(g.parent,j=>Number(j>=0))}
}
export type PlanetFeedbackOptions={soilFeedback?:boolean;sandFeedback?:boolean;floodplainFeedback?:boolean}
export class PlanetModel {
  readonly options:Readonly<PlanetFeedbackOptions>
  soilFeedback?:CoupledSoil
  sandFeedback?:WindBedFeedback
  get floodplainFeedback(){return this.state.floodplain}
  readonly atlas:ContinentalAtlas
  readonly terrain:Terrain
  state:ReturnType<typeof initial>
  private readonly frame:ReturnType<typeof frameBuffers>
  private readonly grainScratch:Float64Array[]
  private readonly oceanScratch?:{deepHeat:Float64Array;deepSalt:Float64Array;waves:ReturnType<typeof waveBuffers>}
  private readonly relief:Float32Array
  private readonly heat:Float64Array
  private readonly oceanStart:Float64Array
  private readonly nextT:Float64Array
  private readonly upperE:Float32Array
  private readonly upperN:Float32Array
  private readonly seedCos:Float32Array
  private readonly seedSin:Float32Array
  private readonly latitude:Float32Array
  private readonly airSlopeE:Float32Array
  private readonly airSlopeN:Float32Array
  private readonly coastNeighbor:Int32Array
  private readonly tideGain:Float32Array
  private readonly tideLag:Float32Array
  private readonly scratch:Float64Array[]
  constructor(a:ContinentalAtlas,options:PlanetFeedbackOptions={}){
    if((options.soilFeedback||options.sandFeedback||options.floodplainFeedback)&&(a.settings.terrainVersion??0)<9)throw RangeError('지표 상호작용 실험에는 PB9 이후 행성이 필요합니다.')
    this.options=Object.freeze({...options})
    this.atlas=a;const t=this.terrain=abioticTerrain(a),n=a.water.length
    this.state=initial(a,t,this.options.floodplainFeedback);this.frame=frameBuffers(n);this.heat=array(n);this.nextT=array(n);this.oceanStart=array(n)
    if(this.options.soilFeedback)this.soilFeedback=coupledSoil(a,t,this.state)
    if(this.options.sandFeedback)this.sandFeedback=makeWindBedFeedback(a,t,this.state.grains!)
    this.grainScratch=(a.settings.terrainVersion??0)>=6?[array(n*3)]:[]
    this.upperE=new Float32Array(n);this.upperN=new Float32Array(n)
    this.seedCos=new Float32Array(n*3);this.seedSin=new Float32Array(n*3);this.latitude=new Float32Array(n)
    this.relief=new Float32Array(this.state.ocean?n:0)
    if(this.state.ocean)this.oceanScratch={deepHeat:array(n),deepSalt:array(n),waves:waveBuffers(n)}
    this.scratch=Array.from({length:8},()=>array(n))
    this.coastNeighbor=new Int32Array(n).fill(-1);this.tideGain=new Float32Array(n);this.tideLag=new Float32Array(n)
    this.airSlopeE=new Float32Array(n);this.airSlopeN=new Float32Array(n)
    const surfaceHeight=(j:number)=>a.marine[j]?0:a.water[j]===2?elevationMeters(a.spill[j]):t.elevation[j]
    const dy=6371*Math.PI/a.height
    for(let i=0;i<n;i++){
      if(this.state.ocean)this.relief[i]=(surfaceHeight(t.east[i])+surfaceHeight(t.west[i])+surfaceHeight(t.north[i])+surfaceHeight(t.south[i]))/4-surfaceHeight(i)
      const dx=6371*TAU/a.width*Math.max(.015,t.latCos[i])
      this.airSlopeE[i]=(surfaceHeight(t.east[i])-surfaceHeight(t.west[i]))/(2*dx)
      this.airSlopeN[i]=(surfaceHeight(t.north[i])-surfaceHeight(t.south[i]))/(2*dy)
    }
    const distance=new Int32Array(n).fill(-1),queue:number[]=[]
    for(let i=0;i<n;i++){
      if(a.marine[i]&&t.depth[i]>180){distance[i]=0;queue.push(i)}
      this.latitude[i]=Math.asin(t.latSin[i])
      for(let k=0;k<3;k++){
        const angle=a.detailSeed/4294967296*TAU+k*2.15
        const wave=(t.wx[i]*Math.cos(angle)+t.wz[i]*Math.sin(angle))*(4+k*3.1)+(5-k*3.7)*t.latSin[i]+angle
        this.seedCos[3*i+k]=Math.cos(wave);this.seedSin[3*i+k]=Math.sin(wave)
      }
    }
    for(let k=0;k<queue.length;k++){const i=queue[k];for(const j of [t.east[i],t.west[i],t.north[i],t.south[i]])if(a.marine[j]&&distance[j]<0){distance[j]=distance[i]+1;queue.push(j)}}
    for(let i=0;i<n;i++){
      const neighbors=[t.east[i],t.west[i],t.north[i],t.south[i]]
      this.coastNeighbor[i]=neighbors.find(j=>a.marine[j])??-1
      const inlet=neighbors.filter(j=>!a.marine[j]).length/4
      this.tideGain[i]=tidalGain(t.depth[i],inlet);this.tideLag[i]=Math.min(2.8,Math.max(0,distance[i])*.19+inlet*.7)
    }
  }
  reset(){
    this.state=initial(this.atlas,this.terrain,this.options.floodplainFeedback)
    if(this.options.soilFeedback)this.soilFeedback=coupledSoil(this.atlas,this.terrain,this.state)
    if(this.options.sandFeedback)this.sandFeedback=makeWindBedFeedback(this.atlas,this.terrain,this.state.grains!)
  }
  inventory(){
    const s=this.state,base=waterSalt(s);let sediment=0
    for(let i=0;i<s.air.length;i++){base.water+=s.upper[i]+s.cloud[i]+s.iceWater[i]+s.tidalStore[i];base.salt+=s.tidalSalt[i];sediment+=s.bed[i]+s.suspended[i]}
    if(s.ocean)for(let i=0;i<s.air.length;i++){base.water+=s.ocean.deepWater[i];base.salt+=s.ocean.deepSalt[i]}
    if(s.grains?.solid)for(const mass of s.grains.solid)sediment+=mass
    if(s.grains){for(const mass of s.grains.minerals.tidal)sediment+=mass}
    if(s.floodplain){
      for(let i=0;i<s.channel.length;i++){base.water+=s.floodplain.water[i];base.salt+=s.floodplain.salt[i]}
      for(const mass of s.floodplain.mobile)sediment+=mass
    }
    return {...base,sediment}
  }
  /** 유역의 물과 퇴적물은 제자리에 보존하고 새 하류 주소와 호수 넘침점만 교체한다. */
  rebuildDrainage(){
    const s=this.state,t=this.terrain,a=s.thermal?{...this.atlas,...s.route,marine:s.thermal.coast.marine}:this.atlas
    const z=Float32Array.from(t.elevation,(v,i)=>{const m=v+(s.grains?hydraulicChange(s.grains,i):(s.bed[i]-s.substrate[i])/(1600*t.area[i]));return m/(m<0?5500:4800)})
    const g=buildDrainage(a.settings,z,a.marine)
    s.route={...(s.thermal?{marine:s.thermal.coast.marine}:{}),downstream:g.downstream,outlet:g.outlet,order:g.order,water:g.water,closed:g.closed,spill:g.spill,runoff:g.runoff,rivers:riverNetwork(g)}
    if(s.grains){
      const grains=s.grains
      if(grains.curves){
        // 갱신한 배수 높이에는 오늘까지의 퇴적이 이미 들어 있다. 단면에서는 이후 변화만 더한다.
        s.route.rivers.bankReferenceM=Float64Array.from(s.route.rivers.head,(z,i)=>elevationMeters(z)-hydraulicChange(grains,i))
        grains.curves=channelStorage({...a,...s.route},grains.area)
      }
      tidalPaths(grains,a,t,s.route);grains.routedChange.set(grains.change)
      if(s.floodplain)configureFloodplain(s.floodplain,{...a,...s.route},grains)
    }
    for(let i=0;i<s.channel.length;i++)if(s.grains?s.grains.parent[i]<0&&s.tidalStore[i]>0:s.tidalStore[i]&&s.route.closed[s.route.outlet[i]]){
      if(s.grains){
        s.grains.signal[i]=0
        for(const ledger of [s.grains.minerals,s.grains.trace?.stores])if(ledger)for(let c=0;c<3;c++){
          const k=i*3+c;ledger.mobile[k]+=ledger.tidal[k];ledger.tidal[k]=0
        }
        s.suspended[i]=s.grains.minerals.mobile[3*i]+s.grains.minerals.mobile[3*i+1]+s.grains.minerals.mobile[3*i+2]
      }
      s.channel[i]+=s.tidalStore[i];s.salt[i]+=s.tidalSalt[i];s.tidalStore[i]=s.tidalSalt[i]=0
    }
    if(s.thermal)s.thermal.length=reachLengths(t,s.route.downstream)
    s.routeEpoch++
  }
  step(record=false,forcing?:WeatherForcing,gauge?:ReachGauge,observeInterval?:(hour:number)=>void):EnvironmentFrame {
    const s=this.state,t=this.terrain,f=this.frame,day=s.day+1
    // 관측일 마감의 재배수는 다음 날 0시부터 적용된다. 그 전 아홉 표본은 같은 지도에서 읽는다.
    const dayMarine=s.thermal&&record?s.thermal.coast.marine.slice():s.thermal?.coast.marine
    const a=dayMarine?{...this.atlas,...s.route,marine:dayMarine}:this.atlas,n=a.water.length,observedEpoch=s.routeEpoch
    const g=s.grains,thermal=s.thermal,ocean=s.ocean,deep=this.oceanScratch
    const habitat=s.habitatHistory?beginHabitatDay(s.habitatHistory,n,day):undefined
    const oceanHours:OceanHour[]=[],atmosphereHours:ReturnType<typeof atmosphereHour>[]=[]
    const oceanBook=ocean?oceanLedger():null
    const seaVolume=thermal?.coast.volume??t.seaVolume
    const tideLow=thermal?array(n).fill(Infinity):null,tideHigh=thermal?array(n).fill(-Infinity):null
    const cellEnergy=(i:number)=>energyState(a.marine[i]?s.sst[i]:thermal!.skin[i],s.temp[i],s.upperT[i],thermal!.capacity[i],t.area[i],s.air[i]+s.upper[i],s.snow[i]+s.iceWater[i])+(ocean?.deepHeat[i]??0)
    if(ocean&&thermal)for(let i=0;i<n;i++)if(a.marine[i]&&ocean.deepWater[i]===0)floodColumn(ocean,i,t.area[i],s.channel,s.salt,s.sst[i],thermal.coast.volume,thermal.capacity)
    const energyStart=thermal?Float64Array.from(t.area,(_,i)=>cellEnergy(i)):null
    const energyNet=thermal?array(n):null,energyHours:EnergyHour[]=[]
    const trials=thermal&&record?{bare:thermal.skin.slice(),snowy:thermal.skin.slice(),bareSnow:array(n),snow:array(n).fill(100),bareMelt:array(n),snowMelt:array(n)}:null
    const columns=record&&thermal?columnLedger(n):undefined
    const priorWet=record&&thermal?Float32Array.from(thermal.coast.wetStage):undefined
    const branchBook:PlanetObservation['branches']=record&&thermal?{}:undefined
    const branchProfiles=new Map<number,ReturnType<typeof reachBed>['middle']>()
    if(branchBook)for(let i=0;i<n;i++)if(a.rivers.active[i]&&!a.marine[i]&&a.water[i]!==2&&a.downstream[i]>=0){
      const middle=reachBed(a,i).middle;if(middle.sideChannel)branchProfiles.set(i,middle)
    }
    const flood=s.floodplain
    if(flood)beginFloodplainDay(flood)
    const floodplainHours=flood?floodObservation(flood,record):undefined
    const saltBook=record&&thermal?saltLedger(n,!!flood):undefined
    const saltStart=saltBook?Float64Array.from(s.salt,(v,i)=>v+s.tidalSalt[i]):null
    const saltVolumes=saltBook?saltLedger(n,!!flood):null
    const verticalSalt=ocean&&saltBook?array(n):null
    const startVolume=saltBook?Float64Array.from(s.channel,(v,i)=>v+s.tidalStore[i]):null
    const beforeTideVolume=saltBook?array(n):null
    const beforeTide=saltBook?array(n):null
    let shortwave=0,boundaryHeat=0
    if(g?.trace&&this.grainScratch.length===1)this.grainScratch.push(array(n*3))
    const grains=g?new GrainFlux(g,this.grainScratch):null
    const sections:NonNullable<PlanetObservation['sections']>=[]
    const before=this.inventory(),hours:HourFields[]=[],route=s.route
    const soil=this.soilFeedback
    if(soil)beginSoilDay(soil,a,t,s,route.water,day)
    const [dAir,dUpper,dCloud,dWater,dSalt,dSed,dHeat,dIce]=this.scratch
    const dec=skyAt(day,12).declination,season=Math.sin(dec),tilt=.4091
    const waveCos=[23,15,37].map(p=>Math.cos(TAU*day/p)),waveSin=[23,15,37].map(p=>Math.sin(TAU*day/p))
    let rebuild=false
    let waterIn=0,waterOut=0,saltIn=0,saltOut=0,sedExport=0
    f.rain.fill(0);f.snowfall.fill(0);f.flow.fill(0);f.melt.fill(0)
    for(let i=0;i<n;i++){
      let storm=0
      for(let k=0;k<3;k++)storm+=(6-k)*(this.seedCos[i*3+k]*waveCos[k]+this.seedSin[i*3+k]*waveSin[k])
      const lat=this.latitude[i],axis=lat-dec*.55
      f.pressure[i]=1012+storm-4*Math.cos(6*axis)-.65*(s.temp[i]-a.temperature[i])+.24*(s.upperT[i]-a.temperature[i]+14)
      this.heat[i]=a.temperature[i]+season/tilt*t.latSin[i]*(a.marine[i]?9:17)
    }
    for(let i=0;i<n;i++){
      const lat=t.latSin[i],axis=this.latitude[i]-dec*.55,dpX=(f.pressure[t.west[i]]-f.pressure[t.east[i]])*a.width/(90*Math.max(.18,t.latCos[i]))
      const dpY=(f.pressure[t.south[i]]-f.pressure[t.north[i]])*a.height/45
      const e=clamp(forcing?.wind?.east??(-3.4*Math.cos(6*axis)*t.latCos[i]+dpX*.68+lat*dpY),-18,18)
      const v=clamp(forcing?.wind?.north??(-3.2*Math.sin(4*axis)*t.latCos[i]+dpY*.7-lat*dpX),-18,18)
      f.east[i]=e;f.north[i]=v;f.lift[i]=terrainLift(e,v,this.airSlopeE[i],this.airSlopeN[i])
      this.upperE[i]=clamp(e*.46+8*Math.sin(2*axis)**2,-18,20)
      this.upperN[i]=clamp(-v*.44+3.3*Math.sin(4*axis),-13,13)
      if(a.marine[i]){
        const u=s.currentE[i]*.82+.18*(e*.055+v*lat*.028),v2=s.currentN[i]*.82+.18*(v*.055-e*lat*.028)
        const blockX=!a.marine[u>=0?t.east[i]:t.west[i]],blockY=!a.marine[v2>=0?t.north[i]:t.south[i]]
        s.currentE[i]=blockX?0:u+(blockY?.28*v2*lat:0);s.currentN[i]=blockY?0:v2+(blockX?-.28*u*lat:0)
      }
    }
    for(let phase=0;phase<=steps;phase++){
      if(floodplainHours&&flood)recordFloodHour(floodplainHours,flood,phase)
      const hour=phase*3,sky=skyAt(day,hour),{sun,moon}=sky
      // 3~24시의 마감 상태만 읽으면 날짜 경계 0시를 두 번 집계하지 않는다.
      if(phase>0){
        if(habitat&&g)recordCoastalInterval(habitat,a,g,s)
        observeInterval?.(hour)
      }
      if(thermal)this.oceanStart.set(s.sst)
      const sample=record?hourly(n,!!thermal):null
      const seaSample=record&&ocean?oceanHour(n):null,airSample=record&&ocean?atmosphereHour(n):null
      if(seaSample)oceanHours.push(seaSample)
      if(airSample)atmosphereHours.push(airSample)
      if(deep&&phase<steps){deep.deepHeat.fill(0);deep.deepSalt.fill(0)}
      const eh=sample&&thermal?energyHour(n):null
      if(eh)energyHours.push(eh)
      const section=sample&&g?{deposit:new Float32Array(n),depth:new Float32Array(n),...(thermal?{flow:Float32Array.from(f.flow)}:{})}:null
      if(section)sections.push(section)
      if(sample)hours.push(sample)
      if(phase<steps){grains?.begin();dAir.fill(0);dUpper.fill(0);dCloud.fill(0);dWater.fill(0);dSalt.fill(0);dSed.fill(0);dHeat.fill(0);dIce.fill(0)}
      for(let i=0;i<n;i++){
        const x=t.wx[i],y=t.latSin[i],z=t.wz[i],area=t.area[i],sea=!!a.marine[i]
        const altitude=x*sun[0]+y*sun[1]+z*sun[2],direct=Math.max(0,altitude),cloudCover=s.cloud[i]/(s.cloud[i]+1.25*area)
        const solar=ocean?surfaceRadiation(altitude,cloudCover):null
        const light=solar?solar.total/solarFlux:direct*(1-.77*cloudCover)
        const skin=thermal?(sea?s.sst[i]:thermal.skin[i]):0
        let reflectance=thermal?albedo(sea,t.regolith[i],s.snow[i]/area,s.ice[i]):0
        if(s.alpine&&!sea){
          const bare=.18+.10*(1-t.regolith[i])
          reflectance=bare+(.78-bare)*alpineCover(s.alpine,i)
        }
        if(eh&&trials){
          eh.skin[i]=skin;eh.incident[i]=light*solarFlux;eh.reflected[i]=eh.incident[i]*reflectance
          eh.bare[i]=trials.bare[i];eh.snowy[i]=trials.snowy[i]
          eh.bareAbsorbed[i]=eh.incident[i]*(1-albedo(false,t.regolith[i],trials.bareSnow[i],0))
          eh.snowAbsorbed[i]=eh.incident[i]*(1-albedo(false,t.regolith[i],trials.snow[i],0))
          eh.bareMelt[i]=trials.bareMelt[i];eh.snowMelt[i]=trials.snowMelt[i]
        }
        if(airSample&&solar){
          const optical=columnVisibility(s.air[i]/(area*saturation(s.temp[i])),skin-s.temp[i],this.relief[i],Math.hypot(f.east[i],f.north[i]),altitude,cloudCover,sea)
          airSample.directHorizontal[i]=solar.directHorizontal;airSample.diffuseHorizontal[i]=solar.diffuseHorizontal
          airSample.fog[i]=optical.fog;airSample.visibilityM[i]=optical.visibilityM;airSample.extinctionPerM[i]=optical.extinctionPerM
        }
        if(seaSample&&ocean&&sea)readOceanHour(seaSample,i,ocean,area,s.channel[i],Math.max(0,-t.elevation[i]+s.tide[i]-(g?g.change[i]:0)),s.currentE[i],s.currentN[i],s.ice[i])
        if(sample){
          if(sample.liquid)sample.liquid[i]=(s.channel[i]+s.tidalStore[i])/area
          sample.cloud[i]=cloudCover;sample.sunlight[i]=light;sample.tide[i]=sea?s.tide[i]:s.tidalStore[i]/((g?.area[i]??area)*1000)
          sample.surfaceAir[i]=s.temp[i];sample.upperAir[i]=s.upperT[i];sample.seaTemp[i]=s.sst[i]
          sample.salinity[i]=s.channel[i]>1e-8?s.salt[i]/s.channel[i]:0
          if(g&&section){
            if(g.curves&&!sea)sample.tide[i]=channelDepth(g,i,s.channel[i]+s.tidalStore[i])-channelDepth(g,i,s.channel[i])
            const col=bedThickness(g,i),change=g.rock[i]+col-t.elevation[i]
            section.deposit[i]=change
            section.depth[i]=sea?Math.max(0,(thermal?-t.elevation[i]:t.depth[i])+s.tide[i]-change):channelDepth(g,i,s.channel[i]+s.tidalStore[i])
            const v=s.channel[i]+s.tidalStore[i];sample.salinity[i]=v>1e-8?(s.salt[i]+s.tidalSalt[i])/v:0
          }
        }
        if(phase===steps)continue
        if(soil)soil.availableMm[i]=soil.rateMm[i]*dt
        const u=f.east[i],v=f.north[i],ue=this.upperE[i],vn=this.upperN[i]
        const meanSun=Math.max(.04,t.latCos[i]/Math.PI+season*y*.44)
        const insolation=light-meanSun,upX=u>=0?t.west[i]:t.east[i],upY=v>=0?t.south[i]:t.north[i]
        const landTarget=this.heat[i]+insolation*23-clamp(this.airSlopeN[i]*y*.15,-3,3)
        const surface=thermal?skin:sea?s.sst[i]:landTarget
        const adv=(s.temp[upX]-s.temp[i])*Math.min(.12,Math.abs(u)*.012)+(s.temp[upY]-s.temp[i])*Math.min(.12,Math.abs(v)*.012)
        this.nextT[i]=s.temp[i]+dt*((surface-s.temp[i])*(sea?.48:.67)+adv+insolation*(sea?1.1:2.2))
        const axis=this.latitude[i]-dec*.55
        const strat=s.temp[i]-s.upperT[i]-13
        const up=clamp(.22+.40*Math.cos(6*axis)+.064*strat+.055*(surface-s.temp[i])+.22*f.lift[i],-.90,1.5)
        f.buoyancy[i]=g?up-.22*f.lift[i]:up
        const cooling=this.heat[i]-14-s.upperT[i]
        if(!thermal)s.upperT[i]+=dt*(cooling*.13+Math.max(0,up)*(s.temp[i]-13-s.upperT[i])*.18)
        const cap=saturation(s.temp[i])*area,upperCap=saturation(s.upperT[i])*area*.80
        const demand=Math.max(.012,1-s.air[i]/cap)*(.13+Math.max(0,s.temp[i]+4)*.095)*(1+light*.9)*area*dt
        const lake=route.water[i]===2
        if(thermal&&phase===0&&!sea&&forcing?.rain?.cell===i){
          const amount=Math.max(0,forcing.rain.mm)*area
          const intake=lake?0:soil?soilIntake(soil,i,area,amount):Math.min(amount,Math.max(0,t.capacity[i]*area-s.soil[i]))*t.regolith[i]
          waterIn+=amount;f.rain[i]+=amount/area;s.channel[i]+=amount-intake;s.soil[i]+=intake
        }
        const evap=sea||lake?Math.min(s.channel[i],demand*(1-s.ice[i]*.9)):soil?
          soilEvaporation(soil,i,area,demand,s.snow[i]/area):Math.min(s.soil[i],demand*unit(s.soil[i]/(area*t.capacity[i]*.5)))
        if(sea||lake)s.channel[i]-=evap;else s.soil[i]-=evap
        s.air[i]+=evap
        const rising=Math.min(s.air[i],s.air[i]*(.055+Math.max(0,up)*.42)*dt)
        const falling=s.upper[i]*(.065+Math.max(0,-up)*.44)*dt
        s.air[i]+=falling-rising;s.upper[i]+=rising-falling
        const condensate=Math.min(s.upper[i],Math.max(0,s.upper[i]-upperCap*(.77-.15*up))*.61)
        const dissipate=Math.min(s.cloud[i],Math.max(0,.75*upperCap-s.upper[i])*.18)
        s.upper[i]+=dissipate-condensate;s.cloud[i]+=condensate-dissipate
        const upperSnow=s.upperT[i]<-2
        const precip=(g?clamp(forcing?.precipitationScale??1,0,1):1)*Math.min(s.cloud[i],Math.max(0,s.cloud[i]-area*(upperSnow?.43:.64))*(.18+.12*Math.max(0,up)))
        s.cloud[i]-=precip
        const frozen=s.alpine&&!sea&&!lake?area*addAlpinePrecipitation(s.alpine,i,precip/area,s.temp[i]):precip*unit((1.2-s.temp[i])/2.6)
        f.rain[i]+=(precip-frozen)/area;f.snowfall[i]+=frozen/area
        // 누적 강수는 표시용 단정도, 저장소 사이의 질량 이동은 배정도로 보존한다.
        if(sea||lake)s.channel[i]+=precip
        else {
          s.snow[i]+=frozen;s.channel[i]+=precip-frozen
          const intake=soil?soilIntake(soil,i,area,precip-frozen):Math.min(precip-frozen,Math.max(0,t.capacity[i]*area-s.soil[i]))*(.25+.65*t.regolith[i])
          s.channel[i]-=intake;s.soil[i]+=intake
        }
        if(thermal&&energyNet){
          const capacity=thermal.capacity[i],speed=Math.hypot(u,v)
          const q=heatFlux(light,reflectance,skin,s.temp[i],speed,this.heat[i],meanSun)
          const airBoundary=(this.heat[i]-s.temp[i])*1.8+adv*4
          const upperBoundary=cooling*1.2
          const vertical=Math.max(0,up)*(s.temp[i]-13-s.upperT[i])*2
          const latent=evap/area*vaporHeat,freezeHeat=sea||lake?0:frozen/area*fusionHeat
          const groundEnergy=(q.absorbed+q.longwave-q.exchange)*periodMJ-latent+freezeHeat
          if(columns){
            columns.absorbed[i]+=q.absorbed*periodMJ;columns.sensible[i]+=q.exchange*periodMJ
            columns.evaporation[i]+=latent;columns.condensation[i]+=(condensate-dissipate)/area*vaporHeat
            columns.fusion[i]+=freezeHeat;columns.external[i]+=(q.longwave+airBoundary+upperBoundary)*periodMJ
          }
          let next=skin+groundEnergy/capacity
          if(sea)s.sst[i]=next
          else {
            // 북향 태양 성분을 해당 반구의 적도 방향 직달광으로 바꾼다.
            const beam=s.alpine&&solar&&altitude>0?solar.directHorizontal/altitude*(sun[1]-y*altitude)/Math.max(.001,t.latCos[i])*(y<0?1:-1):0
            const melted=s.alpine?meltAlpineSnow(s.alpine,i,next,capacity,beam):Math.min(s.snow[i]/area,Math.max(0,next)*capacity/fusionHeat)
            if(columns)columns.fusion[i]-=melted*fusionHeat
            next-=melted*fusionHeat/capacity;s.snow[i]-=melted*area;f.melt[i]+=melted
            const soaked=lake?0:soil?soilIntake(soil,i,area,melted*area):Math.min(melted*area,Math.max(0,t.capacity[i]*area-s.soil[i]))*t.regolith[i]
            s.channel[i]+=melted*area-soaked;s.soil[i]+=soaked;thermal.skin[i]=next
            if(trials){
              for(let variant=0;variant<2;variant++){
                const top=variant?trials.snowy:trials.bare,pack=variant?trials.snow:trials.bareSnow
                const flux=heatFlux(light,albedo(false,t.regolith[i],pack[i],0),top[i],s.temp[i],speed,this.heat[i],meanSun)
                top[i]+=((flux.absorbed+flux.longwave-flux.exchange)*periodMJ-latent+freezeHeat)/capacity
                if(!lake)pack[i]+=frozen/area
                const m=Math.min(pack[i],Math.max(0,top[i])*capacity/fusionHeat)
                pack[i]-=m;top[i]-=m*fusionHeat/capacity
                ;(variant?trials.snowMelt:trials.bareMelt)[i]+=m
              }
            }
          }
          this.nextT[i]=s.temp[i]+(q.exchange+airBoundary-vertical)*periodMJ/airCapacity
          s.upperT[i]+=((vertical+upperBoundary)*periodMJ+(condensate-dissipate)/area*vaporHeat)/upperCapacity
          const sw=q.absorbed*periodMJ*area,external=(q.longwave+airBoundary+upperBoundary)*periodMJ*area
          shortwave+=sw;boundaryHeat+=external;energyNet[i]+=sw+external
        }
        // 면적 가중 질량 플럭스. 각 층은 서로 다른 바람장을 사용한다.
        const travel=dt*.30*a.height/128
        const airX=u>=0?t.east[i]:t.west[i],airY=v>=0?t.north[i]:t.south[i]
        const ax=Math.min(.39,Math.abs(u)*travel/Math.max(.2,t.latCos[i]))*Math.min(1,t.area[airX]/area)
        const ay=Math.min(.39,Math.abs(v)*travel)*Math.min(1,t.area[airY]/area)
        const mx=s.air[i]*ax,my=s.air[i]*ay
        dAir[i]-=mx+my;dAir[airX]+=mx;dAir[airY]+=my
        const ux=ue>=0?t.east[i]:t.west[i],uy=vn>=0?t.north[i]:t.south[i]
        const fx=Math.min(.39,Math.abs(ue)*travel/Math.max(.2,t.latCos[i]))*Math.min(1,t.area[ux]/area)
        const fy=Math.min(.39,Math.abs(vn)*travel)*Math.min(1,t.area[uy]/area)
        const vx=s.upper[i]*fx,vy=s.upper[i]*fy,cx=s.cloud[i]*fx,cy=s.cloud[i]*fy
        dUpper[i]-=vx+vy;dUpper[ux]+=vx;dUpper[uy]+=vy;dCloud[i]-=cx+cy;dCloud[ux]+=cx;dCloud[uy]+=cy
        if(!sea){
          const j=route.downstream[i]
          if(thermal&&g&&grains&&j>=0&&s.channel[i]>0){
            const sill=lake?lakeSillVolume(g.area[i],t.elevation[i]+hydraulicChange(g,i),elevationMeters(route.spill[i])):0
            const flow=reachDischarge(a,g,thermal.length[i],i,j,Math.max(0,s.channel[i]-sill),route.rivers.head)
            const fraction=flow/s.channel[i],salt=s.salt[i]*fraction
            dWater[i]-=flow;dWater[j]+=flow;dSalt[i]-=salt;dSalt[j]+=salt
            if(gauge){
              const stock=g.minerals.mobile,k=i*3
              if(gauge.cells.has(i))gauge.sample(i,hour+3,flow,salt,stock[k]*fraction,stock[k+1]*fraction,stock[k+2]*fraction)
              if(a.marine[j]&&gauge.cells.has(j))gauge.sample(j,hour+3,flow,salt,stock[k]*fraction,stock[k+1]*fraction,stock[k+2]*fraction)
            }
            const middle=branchBook&&branchProfiles.get(i)
            if(middle&&branchBook){
              const side=sideShare(middle,channelDepth(g,i,s.channel[i]))
              const channel=()=>({water:0,salt:0,grains:[0,0,0]})
              const split=branchBook[i]??={main:channel(),side:channel()}
              split.side.water+=side*flow;split.main.water+=flow-side*flow
              split.side.salt+=side*salt;split.main.salt+=salt-side*salt
              for(let c=0;c<3;c++){
                const total=g.minerals.mobile[i*3+c]*fraction,branch=total*side
                split.side.grains[c]+=branch;split.main.grains[c]+=total-branch
              }
            }
            grains.carry(i,j,fraction);f.flow[i]+=flow
            if(saltBook&&saltVolumes){saltBook.river[i]-=salt;saltBook.river[j]+=salt;saltVolumes.river[i]-=flow;saltVolumes.river[j]+=flow}
          }
          continue
        }
        const tide=equilibriumTide(x,y,z,sun,moon)*this.tideGain[i]
        s.tide[i]+=(tide-s.tide[i])/(1+this.tideLag[i]/3)
        if(tideLow&&tideHigh){tideLow[i]=Math.min(tideLow[i],s.tide[i]);tideHigh[i]=Math.max(tideHigh[i],s.tide[i])}
        const warming=(this.heat[i]+insolation*17-s.sst[i])*(.019+.048/(1+t.depth[i]/180))+(s.temp[i]-s.sst[i])*.034
        if(!thermal)s.sst[i]+=dt*warming
        // 염분에 따른 결빙점과 혼합층의 현열을 이용해 얼거나 녹는 양을 제한한다.
        const freezing=-.054*clamp(s.salt[i]/Math.max(.001,s.channel[i]),0,44)
        const equivalent=Math.max(.001,s.channel[i]*.0123)
        const freeze=thermal?phaseChange(s.sst[i],freezing,thermal.capacity[i]*area,s.iceWater[i],s.channel[i]*.08):clamp((freezing-s.sst[i])*equivalent,-s.iceWater[i],s.channel[i]*.08)
        if(columns)columns.fusion[i]+=freeze*fusionHeat/area
        s.iceWater[i]+=freeze;s.channel[i]-=freeze;s.sst[i]+=thermal?freeze*fusionHeat/(thermal.capacity[i]*area):freeze/equivalent;s.ice[i]=unit(s.iceWater[i]/(area*130))
        const currentX=s.currentE[i],currentY=s.currentN[i]
        for(let k=0;k<2;k++){
          const vel=k?currentY:currentX,j=k?(vel>=0?t.north[i]:t.south[i]):(vel>=0?t.east[i]:t.west[i])
          if(!a.marine[j]||j===i)continue
          const fraction=Math.min(.085,Math.abs(vel)*dt*.34)*(1-.8*s.ice[i])*Math.min(1,seaVolume[j]/seaVolume[i])
          if(ocean&&deep&&thermal){
            // 표층 i→j, 하강 j, 하층 j→i, 상승 i의 네 실제 저장소를 같은 양으로 순환시킨다.
            const transfer=Math.min(s.channel[i]*fraction,s.channel[j]*.08,ocean.deepWater[i]*.08,ocean.deepWater[j]*.08,
              thermal.capacity[i]*area*.08/waterHeat,thermal.capacity[j]*t.area[j]*.08/waterHeat)
            if(transfer<=1e-12)continue
            const ui=s.salt[i]/s.channel[i],uj=s.salt[j]/s.channel[j],di=ocean.deepSalt[i]/ocean.deepWater[i],dj=ocean.deepSalt[j]/ocean.deepWater[j]
            const ti=this.oceanStart[i],tj=this.oceanStart[j],bi=ocean.deepHeat[i]/(waterHeat*ocean.deepWater[i]),bj=ocean.deepHeat[j]/(waterHeat*ocean.deepWater[j])
            dSalt[i]+=transfer*(di-ui);dSalt[j]+=transfer*(ui-uj)
            deep.deepSalt[i]+=transfer*(dj-di);deep.deepSalt[j]+=transfer*(uj-dj)
            const heatCapacity=transfer*waterHeat
            dHeat[i]+=heatCapacity*(bi-ti);dHeat[j]+=heatCapacity*(ti-tj)
            deep.deepHeat[i]+=heatCapacity*(bj-bi);deep.deepHeat[j]+=heatCapacity*(tj-bj)
            if(saltBook){saltBook.current[i]+=transfer*(di-ui);saltBook.current[j]+=transfer*(ui-uj)}
            grains?.carry(i,j,transfer/s.channel[i])
            const ice=s.iceWater[i]*Math.min(.04,Math.abs(vel)*dt*.14);dIce[i]-=ice;dIce[j]+=ice
            continue
          }
          const vol=s.channel[i]*fraction,salt=s.salt[i]*fraction,sed=s.suspended[i]*fraction
          dWater[i]-=vol;dWater[j]+=vol;dSalt[i]-=salt;dSalt[j]+=salt
          if(saltBook&&saltVolumes){saltBook.current[i]-=salt;saltBook.current[j]+=salt;saltVolumes.current[i]-=vol;saltVolumes.current[j]+=vol}
          if(grains)grains.carry(i,j,fraction);else{dSed[i]-=sed;dSed[j]+=sed}
          if(thermal){
            // 고정 두께 혼합층에서 나간 몫은 심층수가 채우고 도착지의 같은 몫은 아래로 빠진다.
            const transported=fraction*Math.min(thermal.capacity[i]*area,thermal.capacity[j]*t.area[j])
            const advected=transported*this.oceanStart[i],upwelling=transported*this.heat[i],sinking=transported*this.oceanStart[j]
            dHeat[i]+=upwelling-advected;dHeat[j]+=advected-sinking
            boundaryHeat+=upwelling-sinking
            if(columns){columns.external[i]+=upwelling/area;columns.external[j]-=sinking/t.area[j]}
          }else{
            const enthalpy=vol*s.sst[i];dHeat[i]-=enthalpy;dHeat[j]+=enthalpy
          }
          const ice=s.iceWater[i]*Math.min(.04,Math.abs(vel)*dt*.14)
          dIce[i]-=ice;dIce[j]+=ice
        }
      }
      if(phase===steps)break
      grains?.commit()
      for(let i=0;i<n;i++){
        if(ocean&&deep){ocean.deepHeat[i]+=deep.deepHeat[i];ocean.deepSalt[i]+=deep.deepSalt[i];if(energyNet)energyNet[i]+=deep.deepHeat[i]}
        if(energyNet)energyNet[i]+=vaporHeat*(dAir[i]+dUpper[i])+dHeat[i]-fusionHeat*dIce[i]
        s.temp[i]=this.nextT[i];s.air[i]+=dAir[i];s.upper[i]+=dUpper[i];s.cloud[i]+=dCloud[i]
        if(thermal&&!a.marine[i]){s.channel[i]+=dWater[i];s.salt[i]+=dSalt[i]}
        if(a.marine[i]){
          const enthalpy=s.sst[i]*s.channel[i]+dHeat[i]
          s.channel[i]+=dWater[i];s.salt[i]+=dSalt[i];s.suspended[i]+=dSed[i];s.sst[i]=thermal?s.sst[i]+dHeat[i]/(thermal.capacity[i]*t.area[i]):enthalpy/Math.max(1e-8,s.channel[i])
          s.iceWater[i]+=dIce[i];s.ice[i]=unit(s.iceWater[i]/(t.area[i]*130))
          const area=t.area[i],nominal=seaVolume[i],target=Math.max(.18*nominal,nominal+area*s.tide[i]*1000-s.iceWater[i])
          const renewal=thermal?thermal.open[i]:1
          const mixed=nominal*(thermal?.open[i]??1)*.0035
          const input=Math.max(0,target-s.channel[i])*renewal+mixed
          const output=thermal?Math.max(0,s.channel[i]-target)*renewal+mixed:s.channel[i]+input-target
          // 고립된 혼합층이 모두 얼거나 증발한 시각은 물과 소금을 외해로 내보내지 않는다.
          const ratio=thermal&&s.channel[i]+input===0?0:output/(s.channel[i]+input),exported=(s.salt[i]+35*input)*ratio,particles=grains?grains.offshore(i,ratio):s.suspended[i]*ratio
          if(thermal&&energyNet){
            const mix=input/Math.max(.001,s.channel[i]+input),deepExchange=(this.heat[i]-s.sst[i])*mix
            const heat=deepExchange*thermal.capacity[i]*area
            if(columns)columns.external[i]+=heat/area
            s.sst[i]+=deepExchange;energyNet[i]+=heat;boundaryHeat+=heat
          }
          waterIn+=input;waterOut+=output;saltIn+=35*input;saltOut+=exported;sedExport+=particles
          if(!g)s.suspended[i]-=particles
          s.salt[i]+=35*input-exported;s.channel[i]=thermal?s.channel[i]+input-output:target
          if(saltBook&&saltVolumes){saltBook.external[i]+=35*input-exported;saltVolumes.external[i]+=input-output}
          if(ocean&&oceanBook&&thermal){
            const net=verticalExchange(ocean,i,s.channel[i],s.salt,s.sst,thermal.capacity[i]*area,Math.hypot(f.east[i],f.north[i]),Math.abs(s.tide[i]),oceanBook)
            if(verticalSalt)verticalSalt[i]+=net
          }
        }
      }
      if(ocean&&deep)advanceSwell(ocean,t,a.marine,f.east,f.north,s.ice,a.width,a.height,deep.waves)
      if(beforeTide&&beforeTideVolume)for(let i=0;i<n;i++){beforeTide[i]=s.salt[i]+s.tidalSalt[i];beforeTideVolume[i]=s.channel[i]+s.tidalStore[i]}
      if(grains)advanceTide(a,t,s,grains)
      else for(let i=0;i<n;i++)if(!a.marine[i]&&this.coastNeighbor[i]>=0){
        // 해안에 붙어 있어도 분수계 너머의 닫힌 유역에는 조석이 들지 않는다.
        if(route.closed[route.outlet[i]])continue
        const j=this.coastNeighbor[i],sill=Math.max(0,t.elevation[i]+(s.bed[i]-s.substrate[i])/(1600*t.area[i]))
        const target=Math.max(0,s.tide[j]-sill)*1000*t.area[i],diff=target-s.tidalStore[i]
        if(diff>0){
          const vol=Math.min(diff,s.channel[j]*.12),salt=vol*s.salt[j]/Math.max(1e-8,s.channel[j])
          s.channel[j]-=vol;s.salt[j]-=salt;s.tidalStore[i]+=vol;s.tidalSalt[i]+=salt
        }else if(diff<0){
          const salt=s.tidalSalt[i]*(-diff)/s.tidalStore[i];s.channel[j]-=diff;s.salt[j]+=salt;s.tidalStore[i]+=diff;s.tidalSalt[i]-=salt
        }
      }
      if(beforeTide&&saltBook&&saltVolumes&&beforeTideVolume)for(let i=0;i<n;i++){
        saltBook.tide[i]+=s.salt[i]+s.tidalSalt[i]-beforeTide[i]
        saltVolumes.tide[i]+=s.channel[i]+s.tidalStore[i]-beforeTideVolume[i]
      }
      if(flood&&g)exchangeFloodplain(flood,a,g,s)
    }
    if(flood&&floodplainHours){
      const {cells,connectedM3,isolatedM3}=floodplainHours
      flood.history={cells,connectedM3,isolatedM3}
    }
    if(flood&&saltBook?.floodplain&&saltVolumes?.floodplain)for(const i of flood.cells){
      saltBook.floodplain[i]=flood.saltOut[i]-flood.saltIn[i]
      saltVolumes.floodplain[i]=flood.returned[i]-flood.entered[i]
    }
    if(saltBook&&saltStart)for(let i=0;i<n;i++)saltBook.residual[i]=s.salt[i]+s.tidalSalt[i]-saltStart[i]-saltBook.external[i]-saltBook.river[i]-saltBook.tide[i]-saltBook.current[i]-(verticalSalt?.[i]??0)-(saltBook.floodplain?.[i]??0)
    dWater.fill(0);dSed.fill(0);dSalt.fill(0);grains?.begin()
    s.aquifer?.recharge.fill(0)
    if(g)driftSnow(a,t,s.snow,s.channel,f.east,f.north,s.temp,dAir,thermal?s.iceWater:undefined,energyNet??undefined,s.alpine?{bands:s.alpine,arrivals:dIce}:undefined)
    for(let i=0;i<n;i++){
      const area=t.area[i],lake=route.water[i]===2
      if(soil){
        closeSoilCell(soil,a,t,s,i)
        if(s.aquifer)s.aquifer.recharge[i]=(soil.rechargeMm[i]-soil.capillaryMm[i])*area
      }
      if(!a.marine[i]){
        if(!soil){
          const added=!thermal&&forcing?.rain?.cell===i?Math.max(0,forcing.rain.mm)*area:0
          waterIn+=added;f.rain[i]+=added/area
          const melt=thermal?0:Math.min(s.snow[i],Math.max(0,s.temp[i])*.78*area*(g?clamp(1+this.airSlopeN[i]*t.latSin[i]*.05,.65,1.35):1));s.snow[i]-=melt;if(!thermal)f.melt[i]=melt/area
          const intake=lake?0:Math.min(melt+added,Math.max(0,t.capacity[i]*area-s.soil[i]))*t.regolith[i]
          const recharge=s.soil[i]*(s.aquifer?s.aquifer.rechargeRate[i]:(.009+.021*t.regolith[i])),base=s.aquifer?0:s.ground[i]*.032
          if(s.aquifer)s.aquifer.recharge[i]=recharge
          s.soil[i]+=intake-recharge;s.ground[i]+=recharge-base;s.channel[i]+=melt+added-intake+base
        }
        const erosion=lake?0:Math.min(s.bed[i],area*(f.rain[i]+f.melt[i])*(.09+.6*t.regolith[i])*Math.min(5,.35+t.slope[i]))
        const capacity=soil?Math.max(1e-8,soil.upperCapacityMm[i]+soil.lowerCapacityMm[i]):t.capacity[i]
        if(thermal&&grains)grains.weather(i,a.province[i],f.rain[i]+f.melt[i]+s.soil[i]/(area*capacity),s.temp[i])
        if(grains){grains.erode(i,erosion,f.rain[i]+f.melt[i]+Math.min(10,f.lift[i]*2),day)}
        else{s.bed[i]-=erosion;s.suspended[i]+=erosion}
        const bedChange=g?hydraulicChange(g,i):(s.bed[i]-s.substrate[i])/(1600*area)
        const lakeStorage=g?.curves&&lake?lakeSillVolume(g.area[i],t.elevation[i]+bedChange,elevationMeters(route.spill[i])):area*(20+Math.min(1100,Math.max(0,elevationMeters(route.spill[i])-t.elevation[i]-bedChange)*8))
        const conveyance=g?clamp((g.bank[i]-bedChange)/g.bank[i],.15,1.8):1
        const j=route.downstream[i],flow=thermal||j<0?0:lake?Math.max(0,s.channel[i]-lakeStorage)*.65:s.channel[i]*(g?1-Math.exp(-1.204*conveyance**1.67):.70)
        if(j>=0&&flow>0){
          const ratio=flow/s.channel[i],salt=s.salt[i]*ratio,particles=s.suspended[i]*ratio
          dWater[i]-=flow;dWater[j]+=flow;dSalt[i]-=salt;dSalt[j]+=salt
          if(grains)grains.carry(i,j,ratio);else{dSed[i]-=particles;dSed[j]+=particles}
          f.flow[i]=flow
        }
      }
    }
    if(s.aquifer)advanceGroundwater(a,t,s.aquifer,s.ground,s.channel)
    grains?.commit()
    for(let i=0;i<n;i++){
      const area=t.area[i];s.salt[i]+=dSalt[i];s.channel[i]+=dWater[i];s.suspended[i]+=dSed[i]
      const settled=s.suspended[i]*(route.water[i]===2?.23:a.marine[i]?.13:.045)
      if(grains&&g){
        const quiet=route.water[i]===2?1.65:a.marine[i]?1.12:clamp(.82/(1+.018*f.flow[i]/area),.17,.82)
        grains.settle(i,quiet)
        g.change[i]=g.rock[i]+grains.sync(i,s.bed,s.suspended)-t.elevation[i]
        if(!a.marine[i]&&Math.abs(g.change[i]-g.routedChange[i])>.35)rebuild=true
      }else{s.suspended[i]-=settled;s.bed[i]+=settled}
      f.temperature[i]=s.temp[i];f.snow[i]=s.snow[i]/area;s.snowDays[i]=f.snow[i]>=1?s.snowDays[i]+1:0
      f.snowDays[i]=s.snowDays[i];f.ice[i]=s.ice[i];f.stored[i]=s.channel[i]/area
      if(s.alpine&&!a.marine[i]){
        settleWindSnow(s.alpine,i,s.temp[i])
        if(route.water[i]!==2)finishAlpineYear(s.alpine,i,day,t.latSin[i],s.snow[i]/area)
      }
      f.humidity[i]=100*unit(s.air[i]/(saturation(s.temp[i])*area))
      f.salinity[i]=s.channel[i]>1e-8?s.salt[i]/s.channel[i]:0
      const soilCapacity=soil?Math.max(1e-8,soil.upperCapacityMm[i]+soil.lowerCapacityMm[i]):t.capacity[i]
      f.soil[i]=100*s.soil[i]/(soilCapacity*area);f.ground[i]=s.ground[i]/area
      if(habitat&&g&&s.alpine&&thermal)recordHabitatDay(habitat,a,t,g,s.alpine,i,f.soil[i],thermal.skin[i])
      f.sediment[i]=unit(s.suspended[i]/Math.max(1e-8,s.channel[i])*(a.marine[i]?65:2))
    }
    for(let i=0;i<n;i++){const j=route.downstream[i];if(!a.marine[i]&&j>=0&&a.marine[j])f.flow[j]+=f.flow[i]}
    if(this.sandFeedback&&advanceWindBed(this.sandFeedback,a,t,s,f))rebuild=true
    if(thermal&&g&&tideLow&&tideHigh){
      const c=thermal.coast,changed:number[]=[]
      for(let i=0;i<n;i++){
        const sea=!!c.marine[i],wet=channelDepth(g,i,s.channel[i]+s.tidalStore[i])
        c.wetStage[i]=sea?0:Math.max(wet,c.wetStage[i]*.86)
        const floor=t.elevation[i]+g.change[i]
        if(g.fixed||Math.abs(floor-c.reference[i])<.015||(sea?floor< -3:floor>3)){c.days[i]=0;continue}
        const adjacent=[t.east[i],t.west[i],t.north[i],t.south[i]]
        if(!adjacent.some(j=>!!c.marine[j]!==sea)){c.days[i]=0;continue}
        const j=sea?i:adjacent.find(j=>c.marine[j])!
        if(!crossedTidalBand(sea,c.reference[i],floor,tideLow[j],tideHigh[j])){c.days[i]=0;continue}
        const decision=coastDecision(sea,floor,tideLow[j],tideHigh[j],c.days[i])
        c.days[i]=decision.count;if(decision.change)changed.push(i)
      }
      for(const i of changed){
        const sea=!!c.marine[i];c.marine[i]=sea?0:1;c.days[i]=0;c.changes++;c.reference[i]=t.elevation[i]+g.change[i]
        if(sea&&ocean)exposeColumn(ocean,i,t.area[i],s.channel,s.salt,s.sst,thermal.coast.volume,thermal.capacity)
        if(sea){thermal.skin[i]=s.sst[i];s.snow[i]+=s.iceWater[i];s.iceWater[i]=0;s.ice[i]=0}
        else {s.sst[i]=thermal.skin[i];s.iceWater[i]+=s.snow[i];s.snow[i]=0;s.ice[i]=unit(s.iceWater[i]/(130*t.area[i]));thermal.open[i]=.008}
        if(s.alpine)resetAlpineCell(s.alpine,i,s.snow[i]/t.area[i])
        rebuild=true
      }
    }
    if(!g?.fixed&&(day%360===0||rebuild))this.rebuildDrainage()
    s.day=day;const after=this.inventory()
    // 인접 공기 덩어리의 기온·습도 차이와 저층 수렴을 함께 보는 전선 진단값.
    const front=new Float32Array(record?n:0)
    if(record)for(let i=0;i<n;i++){
      const e=t.east[i],w=t.west[i],north=t.north[i],south=t.south[i]
      const airMass=(j:number)=>f.temperature[j]+.045*f.humidity[j]+.006*Math.max(0,t.elevation[j])
      const scaleEW=Math.max(.20,t.latCos[i])
      const gradient=Math.hypot((airMass(e)-airMass(w))/scaleEW,airMass(north)-airMass(south))*a.height/128
      const convergence=Math.max(0,(f.east[w]-f.east[e])/scaleEW+f.north[south]-f.north[north])
      front[i]=unit(gradient*.085)*unit(.18+convergence*.40)
    }
    let energy:PlanetObservation['energy']
    if(energyStart&&energyNet){
      let start=0,end=0,localResidual=0
      for(let i=0;i<n;i++){
        const stored=cellEnergy(i);start+=energyStart[i];end+=stored
        if(columns){
          columns.storage[i]=(stored-energyStart[i])/t.area[i]
          columns.transport[i]=energyNet[i]/t.area[i]-columns.absorbed[i]-columns.external[i]
        }
        localResidual=Math.max(localResidual,Math.abs(stored-energyStart[i]-energyNet[i])/t.area[i])
      }
      energy={columns,hours:energyHours,absorbed:shortwave,external:boundaryHeat,start,end,residual:end-start-shortwave-boundaryHeat,localResidual}
    }
    let saltConcentration:PlanetObservation['saltConcentration']
    if(saltBook&&saltStart&&saltVolumes&&startVolume){
      const field=()=>new Float32Array(n)
      saltConcentration={river:field(),current:field(),tide:field(),external:field(),local:field(),...(flood?{floodplain:field()}:{})}
      for(let i=0;i<n;i++){
        const volume=s.channel[i]+s.tidalStore[i]
        if(volume<=1e-10)continue
        const initial=startVolume[i]>1e-10?saltStart[i]/startVolume[i]:0
        let localVolume=volume-startVolume[i]
        for(const k of ['river','current','tide','external'] as const){
          localVolume-=saltVolumes[k][i]
          saltConcentration[k][i]=(saltBook[k][i]-initial*saltVolumes[k][i])/volume
        }
        if(saltConcentration.floodplain&&saltBook.floodplain&&saltVolumes.floodplain){
          localVolume-=saltVolumes.floodplain[i]
          saltConcentration.floodplain[i]=(saltBook.floodplain[i]-initial*saltVolumes.floodplain[i])/volume
        }
        saltConcentration.local[i]=((verticalSalt?.[i]??0)-initial*localVolume)/volume
      }
    }
    const coastShift=record&&thermal?.coast.changes?Int8Array.from(a.marine,(v,i)=>v-this.atlas.marine[i]):undefined
    const planet:PlanetObservation={...(ocean&&record?{oceanHours,oceanLedger:oceanBook!,atmosphereHours,groundwater:s.aquifer?aquiferObservation(s.aquifer):undefined}:{}),...(thermal?{coastShift,saltConcentration,branches:branchBook,wetStage:priorWet,coastChanges:thermal.coast.changes,energy,saltLedger:saltBook}:{}),front,hours,currentEast:Float32Array.from(s.currentE),currentNorth:Float32Array.from(s.currentN),
      upperEast:this.upperE,upperNorth:this.upperN,bedChange:g?Float32Array.from(g.change):Float32Array.from(s.bed,(v,i)=>(v-s.substrate[i])/(1600*t.area[i])),
      ...(record&&g?{grains:grainObservation(a,t,s,g),sections}:{}),...(record&&floodplainHours?{floodplainHours}:{}),
      routeEpoch:thermal&&record?observedEpoch:s.routeEpoch,
      routing:record?(thermal?(observedEpoch?{...route,marine:a.marine}:undefined):(s.routeEpoch?s.route:undefined)):undefined,
      sedimentResidual:after.sediment-before.sediment+sedExport,sedimentExport:sedExport}
    if(record&&s.alpine)planet.alpineSnow=observeAlpineSnow(s.alpine,a.marine,route.water)
    if(record&&s.habitatHistory)planet.seasonalHabitats=observeHabitatHistory(s.habitatHistory)
    return {...f,planet,day,budget:{waterIn,waterOut,saltIn,saltOut,waterResidual:after.water-before.water-waterIn+waterOut,saltResidual:after.salt-before.salt-saltIn+saltOut}}
  }
}

