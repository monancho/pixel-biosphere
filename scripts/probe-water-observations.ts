import { mkdirSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { EARTH_PLANET,PHYSICAL_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { skyAt } from '../src/core/planet-clock.ts'
import { cellAngles,mod,TAU } from '../src/core/sphere.ts'
import { channelAnchor,regionCell,regionPatch } from '../src/core/region.ts'
import { riverWater } from '../src/core/river-surface.ts'
import { sectionFootprint,reachBed } from '../src/core/bank-profile.ts'
import { surfaceVelocity } from '../src/core/water-reading.ts'
import { reachStations } from '../src/core/reach-stations.ts'
import { environmentTexture,regionWeather } from '../src/ui/environment-material.ts'

const out=process.argv[2]
if(!out)throw Error('결과를 기록할 디렉터리를 지정하세요.')
mkdirSync(out,{recursive:true})
Object.assign(globalThis,{ImageData:class {
  width:number;height:number;data:Uint8ClampedArray
  constructor(w:number,h:number){this.width=w;this.height=h;this.data=new Uint8ClampedArray(w*h*4)}
}})
const results=[]
for(const settings of [PHYSICAL_PLANET,EARTH_PLANET]){
  const base=continentalAtlas(settings),model=new PlanetModel(base)
  for(let day=1;day<15;day++)model.step()
  const f=model.step(true),a=f.planet?.routing?{...base,...f.planet.routing}:base
  const uniform=(v:number)=>new Float32Array(a.water.length).fill(v)
  const stations=reachStations(a,7231),widthRecords=[]
  for(const [label,site] of Object.entries(stations)){
    const hour=mod(skyAt(15,0).sunLon-cellAngles(site,a.width,a.height).lon,TAU)*22.5/TAU
    const bed=reachBed(a,site).middle
    widthRecords.push({label,site,arms:f.planet?.branches?.[site],sections:[.3,1,4].map(factor=>{
      const stage=riverWater(a,f,hour,factor).section(site,.5).stage
      return {factor,stage,width:sectionFootprint(bed,stage).map(n=>n*128)}
    })})
  }
  writeFileSync(join(out,'PB'+settings.terrainVersion+'-단면.json'),JSON.stringify(widthRecords,null,2))
  for(const site of [7231,6721]){
    const loc=channelAnchor(a,site),w=384,h=224,d=128
    const x=Math.floor(loc.x*d-w/2),y=Math.floor(loc.y*d-h/2)
    const hour=mod(skyAt(15,0).sunLon-cellAngles(site,a.width,a.height).lon,TAU)*22.5/TAU
    const p=regionPatch(a,x,y,w,h,false,d,true),hyd=riverWater(a,f,hour)
    const mask=new Uint8Array(w*h),speed=surfaceVelocity(a,f,hour),velocities:number[]=[]
    for(let n=0;n<mask.length;n++){
      const sample=hyd.pixel(p,n,regionCell(a,(x+n%w+.5)/d,(y+Math.floor(n/w)+.5)/d))
      mask[n]=sample.kind
      if(sample.kind===3)velocities.push(speed(sample.owner,sample.depth))
    }
    velocities.sort((l,r)=>l-r)
    const render=(frame=f,factor=1,plume?:number)=>regionWeather(a,model.terrain,frame,p,x,y,w,d,hour,factor,hour,plume).data
    const prefix='PB'+settings.terrainVersion+'-'+site
    const current=render(),clear=render(f,1,0),muddy=render(f,1,.85)
    writeFileSync(join(out,prefix+'-현재.rgba'),current)
    writeFileSync(join(out,prefix+'-맑음.rgba'),clear)
    writeFileSync(join(out,prefix+'-탁수.rgba'),muddy)
    const [low,high]=[.3,4].map(v=>render(f,v))
    writeFileSync(join(out,prefix+'-갈수.rgba'),low)
    writeFileSync(join(out,prefix+'-증수.rgba'),high)
    const saltFrames=[0,35].map(v=>{
      const salinity=uniform(v)
      return {...f,salinity,planet:{...f.planet!,hours:f.planet!.hours.map(h=>({...h,salinity}))}}
    })
    const [salt0,salt35]=saltFrames.map(frame=>render(frame))
    const neutral={color:new ImageData(1,1),waterKind:new Uint8Array(1),normals:new Int8Array(2)}
    const diagnostic=saltFrames.map(frame=>{
      const im=environmentTexture(a,model.terrain,frame,'salinity',neutral,null,hour)
      const px=Math.floor((site%a.width+.5)*im.width/a.width),py=Math.floor((Math.floor(site/a.width)+.5)*im.height/a.height)
      return Array.from(im.data.slice((py*im.width+px)*4,(py*im.width+px)*4+3))
    })
    assert.notDeepEqual(diagnostic[0],diagnostic[1])
    const kind=site===7231?1:3
    let wet=0,saltChanged=0,plumeChanged=0,stageChanged=0
    for(let n=0;n<mask.length;n++){
      const k=n*4,changed=(a:Uint8ClampedArray,b:Uint8ClampedArray)=>a[k]!==b[k]||a[k+1]!==b[k+1]||a[k+2]!==b[k+2]
      if(changed(low,high))stageChanged++
      if(mask[n]!==kind)continue
      wet++;if(changed(salt0,salt35))saltChanged++;if(changed(clear,muddy))plumeChanged++
    }
    assert.ok(wet>0&&plumeChanged>0);assert.equal(saltChanged,0)
    const cross=a.downstream[site]>=0&&a.rivers.active[site]&&!a.marine[site]?[.3,1,4].map(factor=>{
      const stage=riverWater(a,f,hour,factor).section(site,.5).stage
      return {factor,stage,widthPx:sectionFootprint(reachBed(a,site).middle,stage).map(v=>v*d),speed: speed(site,stage)}
    }):[]
    results.push({rule:settings.terrainVersion,site,hour,kind,wet,saltChanged,plumeChanged,stageChanged,diagnostic,cross,
      medianRiverSpeed:velocities.length?velocities[Math.floor(velocities.length/2)]:null})
  }
}
writeFileSync(join(out,'water-check.json'),JSON.stringify(results,null,2))
