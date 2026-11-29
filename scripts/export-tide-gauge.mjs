import { mkdirSync,writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { PlanetModel } from '../src/core/planet-model.ts'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { transect } from '../src/core/abiotic-terrain.ts'
import { coordinate } from '../src/core/catchment-sites.ts'

const [seed,file,widthText='64']=process.argv.slice(2),width=Number(widthText)
if(!seed||!file||!Number.isInteger(width)||width%2||width<32||width>512)throw Error('시드, 새 출력 파일, 짝수 격자폭 32~512가 필요합니다.')
const settings={...EARTH_PLANET,seed,width,height:width/2},a=continentalAtlas(settings),m=new PlanetModel(a)
const cell=transect(a,m.terrain)['얕은 연안']
if(cell===undefined)throw Error('얕은 연안 관측 지점을 찾지 못했습니다.')
const waterLevelM=[],thresholdsM=[-.49,.01,.51]
for(let day=1;day<=360;day++){
  m.step(false,undefined,undefined,()=>waterLevelM.push(m.state.thermal.coast.marine[cell]?m.state.tide[cell]:null))
}
const valid=waterLevelM.filter(v=>v!==null&&Number.isFinite(v))
const hours=thresholdsM.map(z=>3*valid.filter(v=>v>=z).length)
const result={settings,cell,coordinate:coordinate(cell,a),days:360,intervalHours:3,validHours:3*valid.length,
  thresholdsM,hours,waterLevelM,datum:'모형 평균해면 0 m',rule:'기준면보다 수면이 1 cm 이상 높은 3시간 표본의 합'}
mkdirSync(dirname(file),{recursive:true});writeFileSync(file,JSON.stringify(result),{flag:'wx'})
console.log(JSON.stringify({seed,cell,thresholdsM,hours,validHours:result.validHours}))
