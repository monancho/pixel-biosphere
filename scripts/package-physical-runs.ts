import { readFileSync,writeFileSync } from 'node:fs'
import { PHYSICAL_PLANET,EARTH_PLANET } from '../src/core/balance.ts'
import { observationKey } from '../src/core/annual-sections.ts'

type Point={i:number;temp:number;bed:number;hours:{hour:number;tide:number;depth:number;salinity:number}[]}
type Day={day:number;points:Point[]}
const target=new URL('../src/physical-records.json',import.meta.url)
const records:Record<string,unknown>=JSON.parse(readFileSync(target,'utf8'))
for(const path of process.argv.slice(2)){
  const run=JSON.parse(readFileSync(path,'utf8')) as {rule?:number;status:string;day:number;days:number;seed:string;width:number;height:number;coast:number;sample:Day[]}
  if(run.status!=='완료'||run.day!==run.days||run.day<360)throw Error('완료한 연간 실행만 수록합니다. '+path)
  const annual=run.sample.filter(s=>s.day===360||s.day===3600)
  if(!annual.length||annual.at(-1)!.day!==run.days)throw Error('마지막 연간 표본이 없습니다. '+path)
  for(const s of annual)for(const p of s.points)if(p.hours.length!==9||!Number.isFinite(p.bed)||p.hours.some(h=>!Number.isFinite(h.depth+h.salinity+h.tide)))throw Error('단면 표본이 불완전합니다. '+path)
  if(run.rule!==undefined&&run.rule!==8&&run.rule!==9)throw Error('관측 규칙을 확인하세요. '+path)
  const key=observationKey({...(run.rule===9?EARTH_PLANET:PHYSICAL_PLANET),seed:run.seed,width:run.width,height:run.height})
  records[key]={coast:run.coast,annual}
}
writeFileSync(target,JSON.stringify(records)+'\n')

