import assert from 'node:assert/strict'
import { existsSync,mkdirSync,readFileSync,writeFileSync,renameSync } from 'node:fs'
import { join } from 'node:path'
import { deserialize } from 'node:v8'
import { gunzipSync } from 'node:zlib'
import { ALPINE_PLANET,DAYS_PER_YEAR } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { alpineSites } from '../src/core/alpine-sites.ts'
import { PlanetModel } from '../src/core/planet-model.ts'

// 장기 수지 실행 때 보존한 시드와 체크포인트에서 새 극지 육상 관측점만 독립 재집계한다.
const [input,dir,yearText]=process.argv.slice(2),year=Number(yearText)
const survey=JSON.parse(readFileSync(join(input,'검증.json'),'utf8'))
if(!survey.annual.some(v=>v.year===year))throw Error('해당 연차 장기 관측이 마감되지 않았습니다.')
const a=continentalAtlas({...ALPINE_PLANET,seed:survey.seed,width:survey.width,height:survey.height})
const model=new PlanetModel(a,{soilFeedback:true,sandFeedback:true,floodplainFeedback:true})
const current=alpineSites(a,model.terrain),id=current['극지 저지'],seaId=current['극지 해빙']
assert(id>=0&&seaId>=0)
const start=(year-1)*DAYS_PER_YEAR
const checkpoint=join(input,'상태-'+start+'.gz')
if(start>0&&existsSync(checkpoint))Object.assign(model,deserialize(gunzipSync(readFileSync(checkpoint))))
while(model.state.day<start)model.step()
assert.equal(model.state.day,start)
const firstFile=join(dir,'보조관측-1.json')
let slope=year===1?undefined:JSON.parse(readFileSync(firstFile,'utf8')).slope
let minimum=null,maximum=null
for(let doy=1;doy<=DAYS_PER_YEAR;doy++){
  const f=model.step(),s=model.state.alpine,k=4*id
  const mm=f.snow[id]
  if(!minimum||mm<minimum.mm||mm>maximum.mm){
    const row={day:f.day,mm,oldMm:.25*(s.old[k]+s.old[k+1]+s.old[k+2]+s.old[k+3]),
      years:Math.max(...s.years.subarray(k,k+4)),flow:f.flow[id]}
    if(!minimum||mm<minimum.mm)minimum=row
    if(!maximum||mm>maximum.mm)maximum=row
  }
  if(doy===135&&year===1){
    let best=-Infinity
    for(let i=0;i<a.water.length;i++){
      const lat=Math.asin(model.terrain.latSin[i])*180/Math.PI,z=model.terrain.elevation[i]
      if(a.marine[i]||a.water[i]===2||lat<15||lat>65||z<900||s.offsetM[i]<100)continue
      const b=i*4,covered=j=>s.mass[b+j]/(s.mass[b+j]+10)
      const facing=Math.max(covered(1)-covered(0),covered(3)-covered(2))
      const contrast=Math.max(covered(3)-covered(0),0)
      const score=.75*facing+.25*contrast
      if(score>best){best=score;slope=i}
    }
  }
}
assert(slope!==undefined,'북반구 산지 관측점')
const result={seed:survey.seed,width:survey.width,year,id,seaId,slope,minimum,maximum,oldId:survey.sites['극지 저지']}
mkdirSync(dir,{recursive:true})
const target=join(dir,'보조관측-'+year+'.json')
writeFileSync(target+'.tmp',JSON.stringify(result));renameSync(target+'.tmp',target)
console.log(result)
