import { mkdirSync,writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { observationKey } from '../src/core/annual-sections.ts'
import { feedbackExperiment } from '../src/core/feedback-experiment.ts'
const [seed,file,widthText='256']=process.argv.slice(2),width=Number(widthText)
if(!seed||!file||!Number.isInteger(width)||width%2||width<32||width>512)throw Error('시드, 출력 JSON 경로, 짝수 폭 32~512를 입력하세요.')
const settings={...EARTH_PLANET,seed,width,height:width/2},study=feedbackExperiment(continentalAtlas(settings))
let item=study.next()
while(!item.done){if(item.value.step%18===0)console.log(seed,item.value);item=study.next()}
mkdirSync(dirname(file),{recursive:true})
writeFileSync(file,JSON.stringify({settings,key:observationKey(settings),result:item.value}),{flag:'wx'})
