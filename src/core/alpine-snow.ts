import type { ContinentalAtlas } from './continental.ts'
import { clamp,type AbioticTerrain } from './abiotic-terrain.ts'
import { DAYS_PER_YEAR } from './balance.ts'
import { fusionHeat,periodMJ } from './column-energy.ts'

// 한 칸 안의 저지/고지 × 적도향/극향 사면. 같은 면적 네 구획의 SWE는 각각 mm다.
// 외부 물 장부에는 항상 네 구획 평균 × 칸 면적 한 번만 들어간다.
const bands=4, measurableMm=1
export function makeAlpineSnow(a:ContinentalAtlas,t:AbioticTerrain,snow:Float64Array){
  const n=snow.length
  const offsetM=new Float32Array(n),tiltSin=new Float32Array(n)
  const mass=new Float64Array(n*bands),loose=new Float64Array(n*bands),previous=new Float64Array(n*bands),old=new Float64Array(n*bands)
  const temperatureOffset=new Float64Array(n*bands),years=new Uint16Array(n*bands)
  const minimum=new Float64Array(n).fill(Infinity),maximum=new Float64Array(n).fill(-Infinity)
  const minimumDay=new Uint32Array(n),maximumDay=new Uint32Array(n),lastMinimumDay=new Uint32Array(n),lastMaximumDay=new Uint32Array(n)
  for(let i=0;i<n;i++){
    const z=t.elevation[i],adjacent=[t.east[i],t.west[i],t.north[i],t.south[i]]
    let low=z,high=z
    for(const j of adjacent){
      const h=Math.max(0,t.elevation[j])
      low=Math.min(low,h);high=Math.max(high,h)
    }
    if(!a.marine[i]&&a.water[i]!==2){
      offsetM[i]=Math.min(850,.4*(high-low),Math.max(0,z))
      tiltSin[i]=.55*offsetM[i]/(170+offsetM[i])
    }
    for(let b=0;b<bands;b++)mass[i*bands+b]=previous[i*bands+b]=snow[i]/t.area[i]
  }
  return {offsetM,tiltSin,mass,loose,previous,old,years,temperatureOffset,minimum,maximum,minimumDay,maximumDay,lastMinimumDay,lastMaximumDay}
}
export type AlpineSnow=ReturnType<typeof makeAlpineSnow>
const snowFraction=(mm:number)=>mm/(mm+10)
export function alpineCover(s:AlpineSnow,i:number){
  const k=i*bands
  return .25*(snowFraction(s.mass[k])+snowFraction(s.mass[k+1])+snowFraction(s.mass[k+2])+snowFraction(s.mass[k+3]))
}

/** 칸 기온에서 두 고도대의 기온을 추정하고 각각 비와 눈으로 나눈다. */
export function addAlpinePrecipitation(s:AlpineSnow,i:number,mm:number,temperature:number){
  if(mm<=0)return 0
  const k=i*bands,lapse=s.offsetM[i]*.0065
  const lower=mm*clamp((1.2-temperature-lapse)/2.6,0,1)
  const higher=mm*clamp((1.2-temperature+lapse)/2.6,0,1)
  s.mass[k]+=lower;s.mass[k+1]+=lower;s.mass[k+2]+=higher;s.mass[k+3]+=higher
  s.loose[k]+=lower;s.loose[k+1]+=lower;s.loose[k+2]+=higher;s.loose[k+3]+=higher
  return (lower+higher)*.5
}

/** 같은 칸의 지표열을 사면에 재분배한다. 네 구획의 평균 열입력은 칸 장부와 같다. */
export function meltAlpineSnow(s:AlpineSnow,i:number,meanBeforeMelt:number,capacity:number,equatorwardBeam:number){
  const k=i*bands,reliefK=s.offsetM[i]*.0065,absorbed=1-(.24+.54*alpineCover(s,i))
  const aspectK=equatorwardBeam*s.tiltSin[i]*absorbed*periodMJ/capacity
  let meanMelt=0,meanAfter=0
  for(let b=0;b<bands;b++){
    const j=k+b
    // 이웃 사면 간 열교환으로 편차를 감쇠시킨다. 높이·방위 항은 쌍의 합이 0이다.
    const heightK=b<2?reliefK:-reliefK
    const local=meanBeforeMelt+.90*s.temperatureOffset[j]+.10*heightK+(b%2===0?aspectK:-aspectK)
    const melted=Math.min(s.mass[j],Math.max(0,local)*capacity/fusionHeat)
    s.mass[j]-=melted
    s.loose[j]=Math.max(0,s.loose[j]-melted)
    s.previous[j]=Math.min(s.previous[j],s.mass[j]);s.old[j]=Math.min(s.old[j],s.mass[j])
    if(s.old[j]<measurableMm)s.years[j]=0
    s.temperatureOffset[j]=local-melted*fusionHeat/capacity
    meanAfter+=.25*s.temperatureOffset[j];meanMelt+=.25*melted
  }
  for(let b=0;b<bands;b++)s.temperatureOffset[k+b]-=meanAfter
  return meanMelt
}

// 바람에 뜰 수 있는 눈은 최근 쌓여 아직 다져지지 않은 표층으로 한정한다.
export function removeWindSnow(s:AlpineSnow,i:number,fraction:number){
  const k=i*bands
  let mean=0
  for(let b=0;b<bands;b++){
    const j=k+b,amount=fraction*Math.min(s.loose[j],Math.max(0,s.mass[j]-s.previous[j]))
    s.mass[j]-=amount;s.loose[j]-=amount;mean+=.25*amount
  }
  return mean
}
export function depositWindSnow(s:AlpineSnow,i:number,mm:number,polewardWind:number){
  const k=i*bands
  const shelter=clamp(polewardWind/10,-1,1)*s.tiltSin[i]
  for(let b=0;b<bands;b++){
    const deposited=mm*(b%2===0?1-shelter:1+shelter)
    s.mass[k+b]+=deposited;s.loose[k+b]+=deposited
  }
}
export function settleWindSnow(s:AlpineSnow,i:number,temperature:number){
  // 차가운 신설의 이동가능 표층은 약 3일, 융점 가까운 젖은 눈은 약 하루 만에 절반으로 줄어든다.
  const retained=.80-.35*clamp((temperature+5)/6,0,1)
  for(let j=4*i;j<4*i+4;j++)s.loose[j]*=retained
}
export function resetAlpineCell(s:AlpineSnow,i:number,mm:number){
  const k=i*bands
  s.minimum[i]=Infinity;s.maximum[i]=-Infinity;s.minimumDay[i]=s.maximumDay[i]=s.lastMinimumDay[i]=s.lastMaximumDay[i]=0
  for(let b=0;b<bands;b++){
    s.mass[k+b]=mm;s.loose[k+b]=0;s.previous[k+b]=0;s.old[k+b]=0;s.years[k+b]=0;s.temperatureOffset[k+b]=0
  }
}
/** 두 반구의 따뜻한 반년이 끝날 때 직전 지역 연도의 눈이 남았는지 확인한다. */
export function finishAlpineYear(s:AlpineSnow,i:number,day:number,latitudeSin:number,meanMm:number){
  const end=latitudeSin>=0?DAYS_PER_YEAR/2:0
  // 실제 날짜는 이력에서 찾는다. 같은 최소값이 이어지면 따뜻한 반년 말에 가까운 마지막 날을 쓴다.
  if(meanMm<=s.minimum[i]){s.minimum[i]=meanMm;s.minimumDay[i]=day}
  if(meanMm>s.maximum[i]){s.maximum[i]=meanMm;s.maximumDay[i]=day}
  if(day%DAYS_PER_YEAR!==end)return
  if(day>=DAYS_PER_YEAR){
    s.lastMinimumDay[i]=s.minimumDay[i];s.lastMaximumDay[i]=s.maximumDay[i]
  }
  s.minimum[i]=Infinity;s.maximum[i]=-Infinity
  for(let b=0;b<bands;b++){
    const j=i*bands+b
    const survivor=day>=DAYS_PER_YEAR?s.previous[j]:0
    s.years[j]=survivor>=measurableMm?Math.min(65535,s.years[j]+1):0
    s.old[j]=survivor;s.previous[j]=s.mass[j]
  }
}
export function observeAlpineSnow(s:AlpineSnow,marine:Uint8Array,water:Uint8Array){
  const n=marine.length,cover=new Float32Array(n),oldMm=new Float32Array(n),years=new Uint16Array(n)
  const bandCover=new Float32Array(n*bands),bandOldMm=Float32Array.from(s.old),bandYears=Uint16Array.from(s.years)
  for(let i=0;i<n;i++){
    const land=!marine[i]&&water[i]!==2
    for(let b=0;b<bands;b++){
      const j=i*bands+b
      if(!land){bandOldMm[j]=0;bandYears[j]=0;continue}
      bandCover[j]=snowFraction(s.mass[j])
      cover[i]+=.25*bandCover[j];oldMm[i]+=.25*bandOldMm[j];years[i]=Math.max(years[i],bandYears[j])
    }
  }
  return {cover,oldMm,years,bandCover,bandOldMm,bandYears,bandReliefM:s.offsetM,
    lastMinimumDay:s.lastMinimumDay.slice(),lastMaximumDay:s.lastMaximumDay.slice()}
}
