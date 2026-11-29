import assert from 'node:assert/strict'
import { mkdirSync,readFileSync,readdirSync,writeFileSync,renameSync } from 'node:fs'
import { basename,join,resolve } from 'node:path'
import { deserialize } from 'node:v8'
import { gunzipSync,deflateSync,crc32 } from 'node:zlib'
import { ALPINE_PLANET,DAYS_PER_YEAR } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { lithologies } from '../src/core/geologic-history.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { regionPatch,DETAIL } from '../src/core/region.ts'
import { cellAngles,direction,dot } from '../src/core/sphere.ts'
import { skyAt } from '../src/core/planet-clock.ts'
import { oceanIceAt } from '../src/core/ocean-column.ts'
import { regionWeather } from '../src/ui/environment-material.ts'
import { polarRegion } from '../src/ui/polar-region.ts'

const [input,output,yearArg]=process.argv.slice(2)
const year=Number(yearArg)
if(!input||!output||!Number.isInteger(year)||year<1)throw Error('검증 폴더·장면 폴더·연차를 입력하세요.')
const dir=resolve(output),survey=JSON.parse(readFileSync(join(input,'검증.json'),'utf8'))
const annual=survey.annual.find(item=>item.year===year)
if(!annual)throw Error(year+'년차 일별 집계가 마감되지 않았습니다.')
mkdirSync(dir,{recursive:true})
const {seed,width,height}=survey
const atlas=continentalAtlas({...ALPINE_PLANET,seed,width,height})
const model=new PlanetModel(atlas,{soilFeedback:true,sandFeedback:true,floodplainFeedback:true})
const checkpoints=readdirSync(input).map(file=>/^상태-(\d+)\.gz$/.exec(file)).filter(Boolean).map(m=>Number(m[1]))
const extra=JSON.parse(readFileSync(join(dir,'보조관측-'+year+'.json'),'utf8'))
assert(extra.seed===seed&&extra.width===width&&extra.year===year)
const sites=['습윤 고산','건조 고산','극지 저지','극지 해빙','깊은 외해','사면별 적설']
const groups=new Map()
for(const [index,name] of sites.entries()){
  const id=name==='극지 저지'?extra.id:name==='극지 해빙'?extra.seaId:name==='사면별 적설'?extra.slope:survey.sites[name]
  if(id===undefined)continue
  const marine=name==='극지 해빙'||name==='깊은 외해',owner=marine?'극지 저지':name
  const pair=owner==='극지 저지'?extra:owner==='사면별 적설'?{winter:{day:(year-1)*360+315},summer:{day:(year-1)*360+135}}:annual.sites[owner]
  if(!pair)continue
  for(const extreme of owner==='사면별 적설'?['winter','summer']:['maximum','minimum']){
    const day=pair[extreme].day
    if(!groups.has(day))groups.set(day,[])
    groups.get(day).push({name,owner,id,index,extreme,day,marine,expected:marine||owner==='사면별 적설'?undefined:pair[extreme]})
  }
}

// 관측소가 사용하는 같은 RGBA 형식을 오프라인 PNG로 포장한다.
globalThis.ImageData=class{
  constructor(width,height){this.width=width;this.height=height;this.data=new Uint8ClampedArray(4*width*height)}
}
function png(image){
  const {width,height,data}=image
  const chunk=(name,payload)=>{
    const bytes=Buffer.alloc(12+payload.length);bytes.writeUInt32BE(payload.length);bytes.write(name,4);payload.copy(bytes,8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4);return bytes
  }
  const head=Buffer.alloc(13);head.writeUInt32BE(width);head.writeUInt32BE(height,4);head[8]=8;head[9]=6
  const raw=Buffer.alloc(height*(width*4+1))
  for(let row=0;row<height;row++)raw.set(data.subarray(4*width*row,4*width*(row+1)),1+row*(width*4+1))
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
}
function solarNoon(day,lon,lat){
  const normal=direction(lon,lat)
  let best=-2,hour=0
  for(let m=0;m<1440;m+=2){
    const cosine=dot(normal,skyAt(day,m/60).sun)
    if(cosine>best){best=cosine;hour=m/60}
  }
  return {hour,altitude:Math.asin(best)*180/Math.PI}
}
function render(a,frame,cell,lat,hour){
  const center={x:cell%width+.5,y:Math.floor(cell/width)+.5}
  if(Math.abs(lat)>=Math.PI/3){
    let image
    const context={createImageData:(w,h)=>new ImageData(w,h),putImageData:value=>{image=value}}
    polarRegion().draw({getContext:()=>context},a,center,DETAIL,model.terrain,frame,hour,false,false,false)
    return {image,projection:'극지 실제 거리'}
  }
  const w=288,h=176,l=Math.floor(center.x*DETAIL-w/2),t=Math.floor(center.y*DETAIL-h/2)
  const patch=regionPatch(a,l,t,w,h,false,DETAIL,true)
  return {image:regionWeather(a,model.terrain,frame,patch,l,t,w,DETAIL,hour,1,hour,undefined,false),projection:'경위도 격자'}
}
const rows=[]
for(const day of [...groups.keys()].sort((a,b)=>a-b)){
  const best=Math.max(0,...checkpoints.filter(d=>d<day))
  if(best>model.state.day){
    Object.assign(model,deserialize(gunzipSync(readFileSync(join(input,'상태-'+best+'.gz')))))
    assert.equal(model.state.day,best)
  }
  while(model.state.day+1<day)model.step()
  const frame=model.step(true)
  assert.equal(frame.day,day)
  const a=frame.planet.routing?{...atlas,...frame.planet.routing}:atlas
  for(const task of groups.get(day)){
    const {id,expected,extreme,index}=task,c=frame.planet.alpineSnow,k=4*id
    if(expected){
      assert(Math.abs(frame.snow[id]-expected.mm)<1e-5,'저장된 적설 재생 '+id+' / '+day)
      assert(Math.abs(c.oldMm[id]-expected.oldMm)<Math.max(.0001,expected.oldMm*1e-6),'이월눈 재생 '+id)
      assert.equal(c.years[id],expected.years)
      assert(Math.abs(frame.flow[id]-expected.flow)<.0001,'유량 재생 '+id)
    }
    const {lon,lat}=cellAngles(id,width,height),{hour,altitude}=solarNoon(day,lon,lat)
    const {image,projection}=render(a,frame,id,lat,hour)
    const file=year+'-'+index+'-'+extreme+'.png'
    writeFileSync(join(dir,file),png(image))
    rows.push({name:task.name,owner:task.owner,marine:task.marine,extreme,id,day,hour,altitude,projection,
      lat:lat*180/Math.PI,lon:lon*180/Math.PI,elevationM:model.terrain.elevation[id],seasonDay:(day-1)%DAYS_PER_YEAR+1,
      rainIndex:atlas.rain[id],rock:lithologies[atlas.geology.lithology[id]].name,coverDepth:atlas.geology.coverDepthM[id],
      depth:model.terrain.depth[id],ice:task.marine?oceanIceAt(frame.planet.oceanHours,hour,frame.ice)[id]:0,mm:frame.snow[id],oldMm:c.oldMm[id],years:c.years[id],cover:c.cover[id],
      bandMm:Array.from(model.state.alpine.mass.slice(k,k+4)),bandYears:Array.from(c.bandYears.slice(k,k+4)),bandOffset:c.bandReliefM[id],
      melt:frame.melt[id],flow:frame.flow[id],image:file})
  }
}
const target=join(dir,'촬영-'+year+'.json')
writeFileSync(target+'.tmp',JSON.stringify({source:basename(resolve(input)),seed,width,height,year,originalPolar:extra.oldId,rows},null,2));renameSync(target+'.tmp',target)
console.log(year+'년 · '+rows.length+'장 · '+target)
