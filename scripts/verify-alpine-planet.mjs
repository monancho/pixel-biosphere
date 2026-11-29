import { mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { serialize } from 'node:v8'
import { gzipSync } from 'node:zlib'
import { resolve,join } from 'node:path'
import { ALPINE_PLANET,DAYS_PER_YEAR } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { transect } from '../src/core/abiotic-terrain.ts'
import { alpineSites } from '../src/core/alpine-sites.ts'
import { cellAngles } from '../src/core/sphere.ts'

const [seed,widthArg,yearsArg,directory]=process.argv.slice(2)
const width=Number(widthArg),years=Number(yearsArg),days=years*DAYS_PER_YEAR
if(!seed||![32,64,128,256,512].includes(width)||!Number.isInteger(years)||years<1||!directory)throw Error('시드·격자 폭·연수·출력 폴더를 입력하세요.')
const dir=resolve(directory)
mkdirSync(dir,{recursive:true})
const begin=Date.now()
const atlas=continentalAtlas({...ALPINE_PLANET,seed,width,height:width/2})
const model=new PlanetModel(atlas,{soilFeedback:true,sandFeedback:true,floodplainFeedback:true})
const t=model.terrain,sites={...alpineSites(atlas,t),...transect(atlas,t)},base=model.inventory()
const maxima={water:0,salt:0,sediment:0,energyCell:0,bandWaterMm:0}
const samples=[],annual=[]
let yearSites={},yearCells=0,day=0
function save(status){
  const path=join(dir,'검증.json')
  const doc={seed,width,height:width/2,years,day,status,elapsedSeconds:(Date.now()-begin)/1000,base,maxima,sites,samples,annual}
  writeFileSync(path+'.tmp',JSON.stringify(doc));renameSync(path+'.tmp',path)
}
try{
  for(day=1;day<=days;day++){
    const s=model.state,record=day===1||day%90===0,frame=model.step(record),p=frame.planet
    const cryo=s.alpine
    if(!cryo)throw Error('적설 구획 없음')
    for(const [key,value] of Object.entries({water:frame.budget.waterResidual,salt:frame.budget.saltResidual,sediment:p.sedimentResidual,energyCell:p.energy.localResidual})){
      if(!Number.isFinite(value))throw Error('비유한 수지 '+key+' '+day)
      maxima[key]=Math.max(maxima[key],Math.abs(value))
    }
    const points={}
    for(const [name,i] of Object.entries(sites)){
      if(i<0)continue
      const mm=frame.snow[i],k=i*4
      const values=Array.from(cryo.mass.subarray(k,k+4))
      const row={day,mm,oldMm:(cryo.old[k]+cryo.old[k+1]+cryo.old[k+2]+cryo.old[k+3])/4,bandMm:values,years:Math.max(...cryo.years.subarray(k,k+4)),meltMm:frame.melt[i],flow:frame.flow[i],seaIce:frame.ice[i],hourlyTide:record&&atlas.margin&&['모래 해변','암벽 해안','조간대 갯벌'].includes(name)?p.hours.map(h=>h.tide[i]):undefined}
      if(row.hourlyTide?.some(value=>!Number.isFinite(value)))throw Error('조위 표본 누락 '+i)
      if(!Number.isFinite(mm+row.flow+row.meltMm))throw Error('관측 비유한값 '+i)
      if(!s.thermal.coast.marine[i]&&s.route.water[i]!==2)maxima.bandWaterMm=Math.max(maxima.bandWaterMm,Math.abs(values.reduce((a,b)=>a+b,0)/4-s.snow[i]/t.area[i]))
      if(record){const {lon,lat}=cellAngles(i,width,width/2);points[name]={i,elevationM:t.elevation[i],lat:lat*180/Math.PI,lon:lon*180/Math.PI,...row}}
      const range=yearSites[name]??={minimum:row,maximum:row}
      if(mm<range.minimum.mm)range.minimum=row
      if(mm>range.maximum.mm)range.maximum=row
    }
    if(record){
      yearCells=0
      for(let i=0;i<atlas.water.length;i++){
        if(!Number.isFinite(s.temp[i]+s.channel[i]+s.snow[i])||s.channel[i]<-1e-6)throw Error('저장량 이상 '+i)
        if(s.thermal.coast.marine[i]||s.route.water[i]===2)continue
        const k=i*4,total=(cryo.mass[k]+cryo.mass[k+1]+cryo.mass[k+2]+cryo.mass[k+3])/4
        maxima.bandWaterMm=Math.max(maxima.bandWaterMm,Math.abs(s.snow[i]/t.area[i]-total))
        if(p.alpineSnow.years[i]>=3)yearCells++
      }
      samples.push({day,perennialCells:yearCells,points})
    }
    if(process.argv.includes('--장면') && (day<=360||day>=days-360) && day%60===0){
      const checkpoint={state:model.state,soilFeedback:model.soilFeedback,sandFeedback:model.sandFeedback}
      writeFileSync(join(dir,'상태-'+day+'.gz'),gzipSync(serialize(checkpoint),{level:1}))
    }
    if(day%360===0){annual.push({year:day/360,sites:yearSites});yearSites={}}
    if(maxima.water/base.water>1e-8||maxima.salt/base.salt>1e-8||maxima.sediment/base.sediment>1e-8||maxima.energyCell>1e-6||maxima.bandWaterMm>1e-6)throw Error('허용 오차 초과 '+JSON.stringify(maxima))
    if(record||day%20===0)save(day===days?'완료':'실행 중')
  }
}catch(err){save(String(err));throw err}
