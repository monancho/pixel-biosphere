import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { observationKey } from '../src/core/annual-sections.ts'
import { SEDIMENT_PLANET } from '../src/core/balance.ts'

const dir=process.argv[2]
if(!dir)throw Error('검증 JSON이 있는 디렉터리를 지정하세요.')
const version=Number(process.argv[3]??6)
if(version!==6&&version!==7&&version!==8&&version!==9)throw Error('PB6부터 PB9까지의 검증 자료를 지정하세요.')
const target=new URL('../src/observations.json',import.meta.url)
const records:Record<string,Record<string,unknown>>=JSON.parse(readFileSync(target,'utf8'))
for(const file of readdirSync(dir).sort()){
  const annual=/^(.+)-(256|512)\.json$/.exec(file),flood=/^flood-(256|512)-(.+)\.json$/.exec(file)
  if(!annual&&!flood)continue
  const seed=annual?annual[1]:flood![2],width=Number(annual?annual[2]:flood![1])
  const key=observationKey({...SEDIMENT_PLANET,terrainVersion:version,seed,width,height:width/2})
  const record=records[key]??={},data=JSON.parse(readFileSync(join(dir,file),'utf8'))
  if(annual){if(data.seed!==seed||data.width!==width)throw Error(file);record.annual=data.annual.filter((x:{year:number})=>x.year===1||x.year===10)}
  else record.flood=data
}
writeFileSync(target,JSON.stringify(records)+'\n')
