import type { PlanetModel } from './planet-model.ts'
import type { EnvironmentFrame } from './abiotic.ts'
import { channelDepth } from './sediment.ts'

/** 기간 통계는 격자 전체를 물 한 장으로 취급하지 않는다. 강에서는 하도와 둑 밖을 구분한다. */
export class AnnualRegimes {
  readonly wetHours:Uint16Array
  readonly bankHours:Uint16Array
  readonly exposedRun:Uint16Array
  readonly longestExposedHours:Uint16Array
  readonly longestDryDays:Uint16Array
  readonly snowDays:Uint16Array
  readonly freezeDay:Int16Array
  readonly thawDay:Int16Array
  readonly seaDays:Uint16Array
  readonly seaIceDays:Uint16Array
  readonly seaIceOn:Int16Array
  readonly seaIceOff:Int16Array
  private readonly lastSeaIce:Int8Array
  private readonly dryRun:Uint16Array
  private readonly lastFrozen:Int8Array
  days=0

  constructor(size:number){
    this.wetHours=new Uint16Array(size)
    this.bankHours=new Uint16Array(size)
    this.exposedRun=new Uint16Array(size)
    this.longestExposedHours=new Uint16Array(size)
    this.longestDryDays=new Uint16Array(size)
    this.snowDays=new Uint16Array(size)
    this.freezeDay=new Int16Array(size)
    this.thawDay=new Int16Array(size)
    this.seaDays=new Uint16Array(size);this.seaIceDays=new Uint16Array(size)
    this.seaIceOn=new Int16Array(size);this.seaIceOff=new Int16Array(size)
    this.lastSeaIce=new Int8Array(size).fill(-1)
    this.dryRun=new Uint16Array(size)
    this.lastFrozen=new Int8Array(size).fill(-1)
  }

  startYear(){
    this.days=0
    for(const values of [this.wetHours,this.bankHours,this.exposedRun,this.longestExposedHours,
      this.longestDryDays,this.snowDays,this.freezeDay,this.thawDay,this.dryRun,this.seaDays,
      this.seaIceDays,this.seaIceOn,this.seaIceOff])values.fill(0)
    // 작년 마지막 날의 동결 상태를 이어서 새해 첫날의 실제 전이를 찾는다.
  }

  observeInterval(model:PlanetModel){
    const {state:s,terrain}=model
    const g=s.grains!,marine=s.thermal!.coast.marine
    for(let i=0;i<marine.length;i++){
      const channel=!!s.route.rivers.active[i]&&!marine[i]&&s.route.water[i]!==2
      // 사면을 다음 칸으로 통과하는 유출 재고는 고여 있는 물이 아니다.
      const stored=channel||s.route.water[i]===2?s.channel[i]+s.tidalStore[i]:s.tidalStore[i]
      const depth=marine[i]?Math.max(0,-terrain.elevation[i]+s.tide[i]-g.change[i]):channelDepth(g,i,stored)
      const wet=depth>=.01
      if(wet)this.wetHours[i]+=3
      if(channel&&depth>=g.bank[i]+.01)this.bankHours[i]+=3
      this.exposedRun[i]=wet?0:this.exposedRun[i]+3
      if(this.exposedRun[i]>this.longestExposedHours[i])this.longestExposedHours[i]=this.exposedRun[i]
    }
  }

  closeDay(frame:EnvironmentFrame,marine:Uint8Array){
    const day=++this.days
    for(let i=0;i<marine.length;i++){
      this.dryRun[i]=frame.rain[i]+frame.snowfall[i]<1?this.dryRun[i]+1:0
      this.longestDryDays[i]=Math.max(this.longestDryDays[i],this.dryRun[i])
      if(!marine[i]&&frame.snow[i]>=1)this.snowDays[i]++
      if(marine[i]){
        this.seaDays[i]++
        const ice=Number(frame.ice[i]>=.15)
        this.seaIceDays[i]+=ice
        if(this.lastSeaIce[i]===0&&ice&&!this.seaIceOn[i])this.seaIceOn[i]=day
        if(this.lastSeaIce[i]===1&&!ice&&!this.seaIceOff[i])this.seaIceOff[i]=day
        this.lastSeaIce[i]=ice
      }else this.lastSeaIce[i]=-1
      const frozen=Number(frame.temperature[i]<0)
      if(this.lastFrozen[i]===0&&frozen&&!this.freezeDay[i])this.freezeDay[i]=day
      if(this.lastFrozen[i]===1&&!frozen&&!this.thawDay[i])this.thawDay[i]=day
      this.lastFrozen[i]=frozen
    }
  }
}
