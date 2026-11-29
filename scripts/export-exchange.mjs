import { mkdirSync,writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { continentalAtlas } from '../src/core/continental.ts'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { observationKey } from '../src/core/annual-sections.ts'
import { exchangeExperiment } from '../src/core/exchange-experiment.ts'

const [seed,file,widthText='256',scenario='storm']=process.argv.slice(2),width=Number(widthText)
if(!seed||!file||!Number.isInteger(width)||width%2||width<32||width>512||!['storm','weather'].includes(scenario))
  throw Error('시드, 새 출력 JSON, 짝수 격자폭 32~512, 선택 사항 storm 또는 weather를 지정하세요.')
const settings={...EARTH_PLANET,seed,width,height:width/2}
const study=exchangeExperiment(continentalAtlas(settings),scenario)
let packet=study.next()
while(!packet.done){
  if(packet.value.step%24===0)console.log(seed,packet.value.step+'/'+packet.value.total)
  packet=study.next()
}
mkdirSync(dirname(file),{recursive:true})
const result=packet.value
// 강우 당일 0시부터 다음 강우 직전까지, 실제로 측정한 구간 안의 첨두를 찾는다.
const periods=result.rainDays.length?result.rainDays:[1]
const windows=periods.map((day,i)=>{
  const startHour=24*(day-1),endHour=24*((periods[i+1]??result.days+1)-1)
  const runs=result.runs.map(run=>{
    const v=run.samples.filter(s=>s.hour>startHour&&s.hour<=endHour)
    const peak=v.reduce((p,s)=>s.receiverM3s>p.receiverM3s?s:p)
    const entry=v.find(s=>s.enteredM3>0)
    const returned=v.find(s=>s.returnedM3>0)
    return {fixed:run.fixed,coupled:run.coupled,firstEntryHour:entry?.hour??null,firstReturnHour:returned?.hour??null,
      downstreamPeakHour:peak.hour,downstreamPeakM3s:peak.receiverM3s,
      peakAtBoundary:peak.hour===v[0].hour||peak.hour===endHour,maxStoredM3:Math.max(...v.map(s=>s.storedM3)),
      enteredM3:v.reduce((sum,s)=>sum+s.enteredM3,0),returnedM3:v.reduce((sum,s)=>sum+s.returnedM3,0),
      downstreamNextDayM3:v.filter(s=>s.hour>startHour+24&&s.hour<=startHour+48).reduce((sum,s)=>sum+s.receiverM3s*10800,0)}
  })
  return {startHour,endHour,runs}
})
writeFileSync(file,JSON.stringify({settings,key:observationKey(settings),result,windows}),{flag:'wx'})
