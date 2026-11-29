import type { ContinentalAtlas } from './continental.ts'
import { abioticTerrain, clamp, type AbioticTerrain } from './abiotic-terrain.ts'
import { TAU } from './sphere.ts'

const brine=35
const saturationTable=Float64Array.from({length:141},(_,k)=>4.5*Math.exp(.057*(k-60)))
export function saturation(t:number){
  const v=clamp(t+60,0,139.999),k=Math.floor(v)
  return saturationTable[k]+(saturationTable[k+1]-saturationTable[k])*(v-k)
}
export function terrainLift(east:number,north:number,gx:number,gy:number){
  return clamp((east*gx+north*gy)/20,-2,3)
}
export function dailySun(sinLat:number,cosLat:number,declination:number){
  const s=sinLat*Math.sin(declination),c=cosLat*Math.cos(declination)
  const angle=Math.acos(clamp(-s/Math.max(1e-9,c),-1,1))
  return (angle*s+c*Math.sin(angle))/Math.PI
}
export function abioticState(a:ContinentalAtlas,t:AbioticTerrain){
  const arr=()=>new Float64Array(a.water.length)
  const temp=Float64Array.from(a.temperature),air=arr(),snow=arr(),soil=arr(),ground=arr()
  const channel=arr(),salt=arr(),ice=arr(),suspended=arr(),snowDays=new Uint32Array(a.water.length)
  for(let i=0;i<air.length;i++){
    const area=t.area[i]
    air[i]=saturation(temp[i])*(.53+.32*a.rain[i])*area
    if(a.marine[i]){channel[i]=t.seaVolume[i];salt[i]=brine*channel[i];ice[i]=clamp((-1.8-temp[i])*.024,0,1);continue}
    if(a.water[i]!==2){soil[i]=t.capacity[i]*(.20+.50*a.rain[i])*area;ground[i]=soil[i]*.80}
    snow[i]=Math.max(0,-temp[i])*1.4*area
    channel[i]=a.water[i]===2?lakeCapacity(a,t,i)*.85:2*a.runoff[i]
    salt[i]=channel[i]*(a.closed[i]?2:.08)
  }
  return {day:0,temp,air,snow,soil,ground,channel,salt,ice,suspended,snowDays}
}
export type AbioticState=ReturnType<typeof abioticState>
function lakeCapacity(a:ContinentalAtlas,t:AbioticTerrain,i:number){
  return t.area[i]*(20+Math.min(1100,t.depth[i]*8))
}
export function waterSalt(s:AbioticState){
  let water=0,salt=0
  for(let i=0;i<s.air.length;i++){
    water+=s.air[i]+s.snow[i]+s.soil[i]+s.ground[i]+s.channel[i];salt+=s.salt[i]
  }
  return {water,salt}
}
export function frameBuffers(n:number){
  const arr=()=>new Float32Array(n)
  return {temperature:arr(),humidity:arr(),east:arr(),north:arr(),pressure:arr(),lift:arr(),buoyancy:arr(),
    rain:arr(),snowfall:arr(),melt:arr(),snow:arr(),snowDays:arr(),soil:arr(),ground:arr(),flow:arr(),salinity:arr(),ice:arr(),stored:arr(),sediment:arr()}
}
export type FloodplainReading={storedMm:Float32Array;isolatedMm:Float32Array;enteredMm:Float32Array;returnedMm:Float32Array}
export type EnvironmentFrame=ReturnType<typeof frameBuffers>&{day:number;budget:Budget;planet?:import('./planet-model.ts').PlanetObservation;floodplain?:FloodplainReading}
export interface Budget{waterIn:number;waterOut:number;saltIn:number;saltOut:number;waterResidual:number;saltResidual:number}
export interface WeatherForcing{precipitationScale?:number;wind?:{east:number;north:number};rain?:{cell:number;mm:number}}
export function environmentAt(frame:EnvironmentFrame,cell:number){
  const {day,budget:_budget,planet:_planet,floodplain:_floodplain,...layers}=frame
  if(!Number.isInteger(cell)||cell<0||cell>=frame.temperature.length)throw RangeError('행성 좌표 범위를 벗어났습니다.')
  const values={} as Record<keyof typeof layers,number>
  for(const k of Object.keys(layers) as (keyof typeof layers)[])values[k]=layers[k][cell]
  return {day,...values}
}

export class AbioticModel {
  readonly atlas:ContinentalAtlas
  readonly terrain:AbioticTerrain
  state:AbioticState
  private readonly pressure:Float64Array
  private readonly nextTemp:Float64Array
  private readonly airDelta:Float64Array
  private readonly moistureX:Float64Array
  private readonly moistureY:Float64Array
  private readonly waterDelta:Float64Array
  private readonly saltDelta:Float64Array
  private readonly sedimentDelta:Float64Array
  private readonly snowDelta:Float64Array
  private readonly season:Float64Array
  private readonly pattern:Float32Array[]
  private readonly phase:number
  constructor(a:ContinentalAtlas){
    this.atlas=a;this.terrain=abioticTerrain(a);this.state=abioticState(a,this.terrain)
    const n=a.water.length,buf=()=>new Float64Array(n)
    this.pressure=buf();this.nextTemp=buf();this.airDelta=buf();this.waterDelta=buf();this.saltDelta=buf()
    this.moistureX=buf();this.moistureY=buf()
    this.sedimentDelta=buf();this.snowDelta=buf()
    this.season=new Float64Array(a.height)
    this.phase=a.detailSeed/4294967296*TAU
    const {wx,wz,latSin}=this.terrain
    this.pattern=Array.from({length:6},()=>new Float32Array(n))
    for(let i=0;i<n;i++){
      for(let k=0;k<3;k++){
        const theta=this.phase+k*2.13
        const wave=(wx[i]*Math.cos(theta)+wz[i]*Math.sin(theta))*(3.4+2.7*k)+latSin[i]*(4.3-3.8*k)+theta
        this.pattern[2*k][i]=Math.cos(wave);this.pattern[2*k+1][i]=Math.sin(wave)
      }
    }
  }
  step(buffers?:ReturnType<typeof frameBuffers>,forcing?:WeatherForcing):EnvironmentFrame{
    const a=this.atlas,t=this.terrain,s=this.state,n=a.water.length,day=s.day+1
    const f=buffers??frameBuffers(n),before=waterSalt(s),decl=.4091*Math.sin(TAU*day/360)
    if(buffers){f.flow.fill(0);f.melt.fill(0)}
    const sin=[],cos=[]
    for(const period of [23,15,37]){
      const phase=this.phase+TAU*day/period
      sin.push(Math.sin(phase));cos.push(Math.cos(phase))
    }
    for(let y=0;y<a.height;y++){
      const i=y*a.width
      this.season[y]=dailySun(t.latSin[i],t.latCos[i],decl)-t.latCos[i]/Math.PI
    }
    for(let i=0;i<n;i++){
      let storm=0
      for(let k=0;k<3;k++)storm+=(6-k)*(this.pattern[2*k][i]*cos[k]+this.pattern[2*k+1][i]*sin[k])
      this.pressure[i]=1013+storm-.42*(s.temp[i]-a.temperature[i])+4*Math.cos(6*Math.asin(t.latSin[i]))
      f.pressure[i]=this.pressure[i]
    }
    const {airDelta,waterDelta,saltDelta,nextTemp,sedimentDelta,snowDelta}=this
    airDelta.fill(0);waterDelta.fill(0);saltDelta.fill(0);sedimentDelta.fill(0);snowDelta.fill(0)
    const substeps=Math.max(1,Math.ceil(a.height/48)),travel=.31*(a.height/128)/substeps
    for(let i=0;i<n;i++){
      const y=Math.floor(i/a.width),lat=t.latSin[i],sea=!!a.marine[i]
      const east=t.east[i],west=t.west[i],north=t.north[i],south=t.south[i]
      const dpX=(this.pressure[west]-this.pressure[east])*a.width/(90*Math.max(.12,t.latCos[i]))
      const dpY=(this.pressure[south]-this.pressure[north])*a.height/45
      const belt=-3.1*Math.cos(6*Math.asin(lat))*t.latCos[i]
      const u=clamp(forcing?.wind?.east??(belt+dpX+lat*dpY),-19,19),v=clamp(forcing?.wind?.north??(-1.4*lat+dpY-lat*dpX),-19,19)
      f.east[i]=u;f.north[i]=v
      // 공기는 하루에 이웃 칸으로 이동한다. 극지의 작은 칸으로 향하는 질량 유량을 면적에 맞춘다.
      const destX=u>=0?east:west,destY=v>=0?north:south
      const rawX=Math.abs(u)*travel/Math.max(.16,t.latCos[i]),rawY=Math.abs(v)*travel
      const limiter=Math.min(1,.90/Math.max(.001,rawX+rawY))
      const fracX=rawX*limiter*Math.min(1,t.area[destX]/t.area[i]),fracY=rawY*limiter*Math.min(1,t.area[destY]/t.area[i])
      this.moistureX[i]=fracX;this.moistureY[i]=fracY
      const seasonal=this.season[y]*(sea?35:57)
      const sunSlope=clamp(-t.gy[i]*lat*.15,-3,3)
      const target=a.temperature[i]+seasonal+sunSlope+(1013-this.pressure[i])*.24
      const upX=u>=0?west:east,upY=v>=0?south:north
      const advected=(s.temp[upX]-s.temp[i])*fracX+(s.temp[upY]-s.temp[i])*fracY
      nextTemp[i]=s.temp[i]+(target-s.temp[i])*t.landHeat[i]+advected*(sea?.035:.16)
      f.temperature[i]=nextTemp[i]
      f.lift[i]=terrainLift(u,v,t.gx[i],t.gy[i])
      f.buoyancy[i]=clamp((target-s.temp[i])*.13+(sea?.12:.40)*t.latCos[i],0,2.5)
      const lee=Math.abs(u)>Math.abs(v)?destX:destY
      if(s.snow[i]>0&&nextTemp[i]<1&&!a.marine[lee]&&t.elevation[i]>t.elevation[lee]){
        const drift=s.snow[i]*Math.min(.14,(Math.abs(u)+Math.abs(v))*.005)*(1-t.regolith[i])
        snowDelta[i]-=drift;snowDelta[lee]+=drift
      }
    }
    for(let pass=0;pass<substeps;pass++){
      airDelta.fill(0)
      for(let i=0;i<n;i++){
        const mx=s.air[i]*this.moistureX[i],my=s.air[i]*this.moistureY[i]
        airDelta[i]-=mx+my
        airDelta[f.east[i]>=0?t.east[i]:t.west[i]]+=mx
        airDelta[f.north[i]>=0?t.north[i]:t.south[i]]+=my
      }
      for(let i=0;i<n;i++)s.air[i]+=airDelta[i]
    }
    let waterIn=0,waterOut=0,saltIn=0,saltOut=0
    for(let i=0;i<n;i++){
      const area=t.area[i],temp=nextTemp[i],sea=!!a.marine[i],lake=a.water[i]===2
      const cap=saturation(temp)*area,wind=Math.hypot(f.east[i],f.north[i])
      s.temp[i]=temp
      const demand=clamp((.55+Math.max(0,temp+3)*.13)*(1+.04*wind)*Math.max(.08,1-s.air[i]/cap),0,8)*area
      let evap=0
      if(sea||lake){evap=Math.min(s.channel[i],demand*(1-.86*s.ice[i]));s.channel[i]-=evap}
      else {evap=Math.min(s.soil[i],demand*Math.min(1,s.soil[i]/(area*t.capacity[i]*.55)));s.soil[i]-=evap}
      s.air[i]+=evap
      const onset=clamp(.87-.14*f.lift[i]-.08*f.buoyancy[i]+.012*(f.pressure[i]-1013),.42,1.05)
      const precip=Math.min(s.air[i],Math.max(0,s.air[i]-cap*onset)*.65)
      s.air[i]-=precip;f.humidity[i]=clamp(100*s.air[i]/cap,0,100)
      const frozen=precip*clamp((1.4-temp)/2.8,0,1)
      const added=forcing?.rain?.cell===i?Math.max(0,forcing.rain.mm)*area:0
      waterIn+=added
      f.rain[i]=(precip-frozen+added)/area;f.snowfall[i]=frozen/area
      if(sea){s.channel[i]+=precip+added;s.ice[i]=clamp(s.ice[i]+(-1.8-temp)*(temp< -1.8?.006:.015),0,1)}
      else {
        s.snow[i]+=frozen+snowDelta[i]
        const melt=Math.min(s.snow[i],area*Math.max(0,temp)*.72)
        s.snow[i]-=melt;f.melt[i]=melt/area
        const liquid=precip-frozen+melt+added
        if(lake)s.channel[i]+=liquid
        else{
          const infiltration=Math.min(Math.max(0,t.capacity[i]*area-s.soil[i]),liquid*(.23+.73*t.regolith[i]))
          s.soil[i]+=infiltration
          const recharge=s.soil[i]*(.008+.025*t.regolith[i]);s.soil[i]-=recharge;s.ground[i]+=recharge
          const base=s.ground[i]*.035;s.ground[i]-=base;s.channel[i]+=liquid-infiltration+base
          s.suspended[i]+=(liquid-infiltration)*t.regolith[i]*(.25+Math.min(5,t.slope[i]*2))
        }
        const j=a.downstream[i]
        if(j>=0){
          const discharge=lake?Math.max(0,s.channel[i]-lakeCapacity(a,t,i))*.65:s.channel[i]*.72
          const exported=s.channel[i]>0?s.salt[i]*discharge/s.channel[i]:0
          const carried=s.channel[i]>0?s.suspended[i]*discharge/s.channel[i]:0
          sedimentDelta[i]-=carried;sedimentDelta[j]+=carried
          waterDelta[i]-=discharge;waterDelta[j]+=discharge;saltDelta[i]-=exported;saltDelta[j]+=exported
          f.flow[i]=discharge
        }
      }
      if(sea){
        // 바람을 따라 표층수가 이동하고 염분도 같은 비율로 이동한다.
        const u=f.east[i],v=f.north[i],dest=Math.abs(u)>Math.abs(v)?(u>0?t.east[i]:t.west[i]):(v>0?t.north[i]:t.south[i])
        if(a.marine[dest]&&dest!==i){
          const fraction=clamp(.015+wind*.009,0,.16)*(1-s.ice[i])*Math.min(1,t.seaVolume[dest]/t.seaVolume[i])
          const vol=s.channel[i]*fraction,salt=s.salt[i]*fraction
          const particles=s.suspended[i]*fraction;sedimentDelta[i]-=particles;sedimentDelta[dest]+=particles
          waterDelta[i]-=vol;waterDelta[dest]+=vol;saltDelta[i]-=salt;saltDelta[dest]+=salt
        }
      }
    }
    for(let i=0;i<n;i++){
      const area=t.area[i];s.channel[i]+=waterDelta[i];s.salt[i]+=saltDelta[i]
      s.suspended[i]=(s.suspended[i]+sedimentDelta[i])*(a.water[i]===2?.78:.95)
      if(a.marine[i]){
        const target=t.seaVolume[i],mix=target*(.023+.035*(1-s.ice[i]))
        const input=Math.max(0,target-s.channel[i])+mix,output=s.channel[i]+input-target
        const outSalt=(s.salt[i]+input*brine)*output/(s.channel[i]+input)
        s.suspended[i]*=1-output/(s.channel[i]+input)
        s.salt[i]+=input*brine-outSalt;s.channel[i]=target
        waterIn+=input;waterOut+=output;saltIn+=input*brine;saltOut+=outSalt
      }
      f.salinity[i]=s.channel[i]>1e-8?s.salt[i]/s.channel[i]:0
      f.sediment[i]=clamp(s.suspended[i]/Math.max(1e-6,s.channel[i])*(a.marine[i]?25:1.8),0,1)
      f.snow[i]=s.snow[i]/area;f.soil[i]=100*s.soil[i]/(t.capacity[i]*area);f.ground[i]=s.ground[i]/area
      s.snowDays[i]=f.snow[i]>=1?s.snowDays[i]+1:0;f.snowDays[i]=s.snowDays[i]
      f.ice[i]=s.ice[i];f.stored[i]=s.channel[i]/area
    }
    // 배수 유량은 평균 셀 면적 × mm/일 단위. 하구에는 실제 도착한 담수량을 표시한다.
    for(let i=0;i<n;i++){const j=a.downstream[i];if(!a.marine[i]&&j>=0&&a.marine[j])f.flow[j]+=f.flow[i]}
    s.day=day
    const after=waterSalt(s)
    return {...f,day,budget:{waterIn,waterOut,saltIn,saltOut,waterResidual:after.water-before.water-waterIn+waterOut,saltResidual:after.salt-before.salt-saltIn+saltOut}}
  }
}

