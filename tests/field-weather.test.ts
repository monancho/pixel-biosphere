import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {frameBuffers} from '../src/core/abiotic.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {PlanetArchive} from '../src/core/planet-replay.ts'
import {fieldAddress,fieldSeason,observedLight} from '../src/core/field-weather.ts'
import {FIELD_CELL,fieldWorld,woodlandReach} from '../src/core/field-world.ts'
import {skyAt} from '../src/core/planet-clock.ts'
import {direction,dot} from '../src/core/sphere.ts'
import {hourValue} from '../src/core/planet-model.ts'

const atlas=continentalAtlas({...ALPINE_PLANET,width:48,height:24})
const frame=new PlanetArchive(atlas,'floodplain-v1').advance(true)
const width=atlas.width*FIELD_CELL,height=atlas.height*FIELD_CELL
const where=woodlandReach(atlas)

test('근경의 태양 고도와 일몰은 구면 관측소의 날짜·시각·경위도를 그대로 따른다',()=>{
  const geo=fieldAddress(where.x,where.y,width,height,atlas)
  assert.deepEqual(geo,fieldAddress(where.x+width,where.y,width,height,atlas))
  const samples=[0,3,6,9,12,15,18,21].map(hour=>{
    const v=observedLight({atlas,frame,hour},geo.lon,geo.lat,geo.cell)
    const up=dot(direction(geo.lon,geo.lat),skyAt(frame.day,hour).sun)
    assert(Math.abs(v.y-up)<1e-12)
    assert(Math.abs(Math.hypot(v.x,v.y,v.z)-1)<1e-12)
    if(up<=0)assert.equal(v.power,0)
    return v
  })
  assert(samples.some(s=>s.power>.1)&&samples.some(s=>!s.power))
  assert(Math.max(...samples.map(s=>s.ambient!))-Math.min(...samples.map(s=>s.ambient!))>.4)
  assert(samples.every(s=>s.atmosphere!==undefined))
  // 새벽·저녁(저각)의 직달 틴트는 한낮보다 따뜻하고(R/B 높음), 그늘 하늘광은 더 푸르다.
  const fine=Array.from({length:48},(_,k)=>observedLight({atlas,frame,hour:k*.5},geo.lon,geo.lat,geo.cell))
  const sunlit=fine.filter(s=>s.y>.04&&s.y<.25),peak=fine.reduce((a,b)=>b.y>a.y?b:a)
  assert(sunlit.length>0)
  const low=sunlit[0]!,high=peak
  assert(low.atmosphere!.warmth>high.atmosphere!.warmth)
  assert(low.atmosphere!.sunTint[0]/low.atmosphere!.sunTint[2]>high.atmosphere!.sunTint[0]/high.atmosphere!.sunTint[2])
  assert(low.atmosphere!.ambientTint[2]/low.atmosphere!.ambientTint[0]>high.atmosphere!.ambientTint[2]/high.atmosphere!.ambientTint[0])
  // 흐린 날에는 직달광 비중이 줄고 직달·산란 색 차가 좁혀진다.
  const clearFrame=structuredClone(frame),overcastFrame=structuredClone(frame)
  for(const h of clearFrame.planet!.hours)h.cloud[geo.cell]=.05
  for(const h of overcastFrame.planet!.hours)h.cloud[geo.cell]=.88
  const noonHour=Array.from({length:48},(_,k)=>k*.5).reduce((best,h)=>
    dot(direction(geo.lon,geo.lat),skyAt(frame.day,h).sun)>dot(direction(geo.lon,geo.lat),skyAt(frame.day,best).sun)?h:best,0)
  const clearNoon=observedLight({atlas,frame:clearFrame,hour:noonHour},geo.lon,geo.lat,geo.cell)
  const cloudyNoon=observedLight({atlas,frame:overcastFrame,hour:noonHour},geo.lon,geo.lat,geo.cell)
  assert(cloudyNoon.power<clearNoon.power)
  const gap=(t:[number,number,number],u:[number,number,number])=>Math.abs(t[0]-u[0])+Math.abs(t[2]-u[2])
  assert(gap(cloudyNoon.atmosphere!.sunTint,cloudyNoon.atmosphere!.ambientTint)<gap(clearNoon.atmosphere!.sunTint,clearNoon.atmosphere!.ambientTint))
})

test('계절은 양 반구에서 반년 차이가 나고 같은 반구의 토양 건조와 위도에 연속 반응한다',()=>{
  const {site}=fieldWorld(atlas).sample(where.x,where.y)
  const north=fieldSeason(91,.9,site,12),south=fieldSeason(91,-.9,site,12)
  assert.equal(north.phase,.25);assert.equal(south.phase,.75)
  assert.equal(north.phase,fieldSeason(451,.9,site,60).phase)
  assert(north.strength>fieldSeason(91,0,site,12).strength)
  assert(north.dryness>fieldSeason(91,.9,site,75).dryness)
})

test('근경 지면은 이웃 육지 칸의 관측 적설과 강수를 연속해서 받고 바다 칸은 보간에서 뺀다',()=>{
  const left=atlas.marine.findIndex((water,i)=>!water&&i%atlas.width>0&&i%atlas.width<atlas.width-2&&
    !atlas.marine[i+1]&&atlas.marine[i+2]!==0&&i>atlas.width&&i<atlas.marine.length-atlas.width)
  assert(left>=0)
  const data=frameBuffers(atlas.water.length),right=left+1
  data.snow[left]=8;data.snow[right]=24;data.snow[right+1]=100
  data.rain[left]=3;data.rain[right]=9;data.rain[right+1]=100
  data.east[left]=2;data.east[right]=4;data.east[right+1]=100
  const sample=fieldWorld(atlas,{observation:{atlas,frame:{...data,day:1,budget:frame.budget},hour:12}}).sample
  const x=(right%atlas.width)*FIELD_CELL-8,y=(Math.floor(left/atlas.width)+.5)*FIELD_CELL-8
  const middle=sample(x,y),shore=sample(x+FIELD_CELL,y)
  for(const [point,snow,rain,wind] of [[middle,16,6,3],[shore,24,9,4]] as const){
    assert(Math.abs(point.snowMm!-snow)<.3)
    assert(Math.abs(point.rainMm!-rain)<.1)
    assert(Math.abs(point.windEast!-wind)<.05)
  }
  assert(sample(x-16,y).snowMm!<middle.snowMm!&&sample(x+16,y).snowMm!>middle.snowMm!)
  assert((middle.snowCover??0)>0&&(middle.snowCover??0)<(shore.snowCover??0))
  assert.equal(fieldWorld(atlas).sample(x,y).snowCover,undefined)
})

test('같은 해저의 바닥은 두 시각에 유지되고 수심은 실제 조위 차이를 따른다',()=>{
  const cell=atlas.marine.findIndex((water,i)=>!!water&&atlas.elevation[i]<-.1&&i>atlas.width)
  assert(cell>=0)
  const x=(cell%atlas.width+.5)*FIELD_CELL,y=(Math.floor(cell/atlas.width)+.5)*FIELD_CELL
  const snapshot=(hour:number)=>fieldWorld(atlas,{observation:{atlas,frame,hour}}).sample(x,y)
  const lo=snapshot(0),hi=snapshot(6)
  assert.equal(lo.water,'sea');assert.equal(hi.water,'sea')
  const expected=hourValue(frame.planet!.hours,'tide',cell,6)-hourValue(frame.planet!.hours,'tide',cell,0)
  assert(Math.abs(expected)>.005)
  assert(Math.abs(hi.site.depthM-lo.site.depthM-expected)<.001)
  assert.equal(lo.referenceDepth,hi.referenceDepth)
  assert.equal(lo.turbidity,frame.sediment[cell])
  assert((lo.salinity??0)>0)
})

test('관측 하구의 해수 비율과 광학 수심은 범람수·하천·해수 사이에서 연속으로 바뀐다',()=>{
  const base=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})
  const frame=new PlanetArchive(base,'floodplain-v1').advance(true)
  const atlas={...base,...frame.planet!.routing},observation={atlas,frame,hour:3.6}
  const {sample}=fieldWorld(atlas,{observation})
  const share=(b:ReturnType<typeof sample>)=>b.estuarySeaShare??Number(b.water==='sea')
  let mixed=0
  for(let y=28806;y<28956;y++)for(let x=64960;x<65208;x++){
    const point=sample(x,y)
    if(point.depth<=.05)continue
    const sea=share(point)
    if(sea>.1&&sea<.9)mixed++
    for(const neighbor of [sample(x+1,y),sample(x,y+1)])if(neighbor.depth>.05){
      assert(Math.abs(share(neighbor)-sea)<.13,`해수 비율 경계 (${x}, ${y})`)
      assert(Math.abs(neighbor.depth-point.depth)<.07,`광학 수심 경계 (${x}, ${y})`)
    }
  }
  assert(mixed>1000)
})

test('관측 근경에서 물선용 단면 표본을 먼저 읽어도 같은 칸의 표본은 같은 관측 수주를 쓴다',()=>{
  const base=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})
  const frame=new PlanetArchive(base,'floodplain-v1').advance(true)
  const atlas={...base,...frame.planet!.routing},observation={atlas,frame,hour:3.6}
  const clean=fieldWorld(atlas,{observation}).sample
  const mixed=fieldWorld(atlas,{observation}).sample as typeof clean&{bankSection:(x:number,y:number)=>unknown}
  let sections=0
  for(let y=28806;y<28956;y+=7)for(let x=64960;x<65208;x+=7){
    // 먼 칸을 한 번 읽어 마지막 칸 상태를 바꾼 뒤, 단면 표본과 같은 지점의 표본을 번갈아 읽는다.
    mixed(x+400,y+300)
    if(mixed.bankSection(x,y))sections++
    const point=mixed(x,y),expected=clean(x,y)
    assert.equal(point.water,expected.water,`물 종류 (${x}, ${y})`)
    assert.equal(point.depth,expected.depth,`광학 수심 (${x}, ${y})`)
    assert.equal(point.site.depthM,expected.site.depthM,`실수심 (${x}, ${y})`)
  }
  assert(sections>200)
})
