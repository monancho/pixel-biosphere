import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULTS } from '../src/core/balance.ts'
import { buildDrainage,continentalAtlas,seasonAt } from '../src/core/continental.ts'
import { buildCrust } from '../src/core/tectonics.ts'
import { advance,createWorld } from '../src/core/engine.ts'
import { encodeSnapshot,decodeSnapshot } from '../src/core/snapshot.ts'
import { encodeSettings,decodeSettings } from '../src/core/share.ts'
import { ReplayArchive } from '../src/core/replay.ts'
import { watershedAt } from '../src/ui/continent-map.ts'

const PB3={...DEFAULTS,terrainVersion:3 as const}

test('판 이력 아홉 시점은 재현되고, 수렴대가 융기하며 지질 경계에 혼합 구간이 생긴다',()=>{
  const cfg={...PB3,width:128,height:64}
  const a=buildCrust(cfg),b=buildCrust(cfg),other=buildCrust({...cfg,seed:'바람섬'})
  assert.deepEqual(a.steps,b.steps);assert.notDeepEqual(a.marine,other.marine)
  assert.equal(a.steps.length,9)
  assert.deepEqual(a.steps[8].marine,a.marine)
  for(const frame of a.steps)assert(frame.elevation.every((z,i)=>!frame.marine[i]||z<=0))
  for(let k=1;k<9;k++){
    assert.notDeepEqual(a.steps[k].owner,a.steps[k-1].owner)
    assert.notDeepEqual(a.steps[k].elevation,a.steps[k-1].elevation)
  }
  let strong=0,strongGain=0,quiet=0,quietGain=0,contact=0
  for(let i=0;i<a.elevation.length;i++){
    const rise=a.elevation[i]-a.steps[0].elevation[i]
    if(a.uplift[i]>1){strong++;strongGain+=rise}
    if(a.uplift[i]<.05){quiet++;quietGain+=rise}
    if(a.contact[i]>.2&&a.secondProvince[i]!==a.province[i])contact++
    assert(a.sediment[i]>=0&&a.lava[i]>=0)
  }
  assert(strong>0&&quiet>0&&strongGain/strong>quietGain/quiet+.08)
  assert.equal(new Set(a.province).size,4);assert(contact>0)
  assert(a.sediment.some(v=>v===0)&&a.sediment.some(v=>v>.05&&v<.25)&&a.sediment.some(v=>v>1))
})

test('산지의 바람받이와 비그늘, 차가운 해와 더운 해의 호수 넘침과 증발을 구분한다',()=>{
  const width=64,height=32,mid=15*width,cfg={...PB3,width,height}
  const z=new Float32Array(width*height),marine=new Uint8Array(z.length)
  for(let i=0;i<z.length;i++){
    const x=i%width,y=Math.floor(i/width);marine[i]=Number(x<5||x>58)
    z[i]=marine[i]?-.4:.18+.6*Math.exp(-((x-29)**2)/24)-.31*Math.exp(-((x-40)**2+(y-16)**2)/28)
  }
  const original=z.slice(),cold=buildDrainage({...cfg,baseTemp:-15},z,marine),hot=buildDrainage({...cfg,baseTemp:40},z,marine)
  assert.deepEqual(z,original);assert(hot.rain[mid+32]>hot.rain[mid+25]+.10)
  assert(hot.temperature[mid+29]<hot.temperature[mid+10])
  const bottom=16*width+40
  assert.equal(cold.water[bottom],2);assert.equal(cold.water[cold.outlet[bottom]],1)
  assert.equal(hot.closed[hot.outlet[bottom]],1);assert.equal(hot.water[hot.outlet[bottom]],2)
  assert.equal(cold.coast[bottom],19)
  assert(seasonAt(.5,.5,10,width,10,.4,true).temperature>seasonAt(.5,.5,10,width,10,.4,false).temperature)
  assert(seasonAt(-.5,.5,10,width,10,.4,true).temperature<seasonAt(-.5,.5,10,width,10,.4,false).temperature)
})
test('여섯 시드와 크기·바다 비율의 양 끝에서 합류·최종 출구·경도 경계 수지를 닫는다',()=>{
  const seeds=['솔바람','은모래','해류','분수령','큰바다','해오름']
  for(const seed of seeds)for(const [width,height,seaRatio] of [[32,16,.10],[256,128,.48],[512,256,.90],[32,16,.9],[512,256,.1]]){
    const a=continentalAtlas({...PB3,seed,width,height,seaRatio}),n=width*height
    assert.equal(a.water.filter(v=>v===1).length,Math.round(n*seaRatio))
    const received=Float64Array.from(a.local),count=new Int32Array(n).fill(1)
    let source=0,terminal=0,evap=0,seam=0
    for(const i of a.order){
      const j=a.downstream[i]
      assert(Number.isFinite(a.elevation[i]+a.spill[i]+a.runoff[i]+a.temperature[i]+a.rain[i]))
      assert(a.spill[i]>=a.elevation[i]&&Math.abs(a.runoff[i]-received[i])<1e-6)
      source+=a.local[i];evap+=a.loss[i]
      if(j<0){assert(a.water[i]===1||a.closed[i]);assert.equal(a.outlet[i],i);terminal+=a.runoff[i]-a.loss[i]}
      else{
        assert.equal(a.outlet[i],a.outlet[j]);assert(Math.abs(Math.floor(i/width)-Math.floor(j/width))<=1)
        const dx=Math.abs(i%width-j%width);assert(dx<=1||dx===width-1);if(dx===width-1)seam++
        received[j]+=a.runoff[i]-a.loss[i];count[j]+=count[i]
      }
    }
    assert(Math.abs(source-terminal-evap)<1e-4)
    if(width===256){
      assert(seam>0);const i=a.water.findIndex(v=>v===3);assert(i>=0)
      const mask=watershedAt(a,i);assert.equal(mask.filter(v=>v===1).length+1,count[i]);assert.equal(mask[a.outlet[i]],2)
    }
  }
})
test('PB3 공유와 저장·되감기가 같은 대륙 및 생태 시계를 재현한다',()=>{
  const cfg={...PB3,width:64,height:32}
  const code=encodeSettings(cfg);assert(code.startsWith('PB3.'));assert.equal(encodeSettings(decodeSettings(code)),code)
  const w=createWorld(decodeSettings(code)),archive=new ReplayArchive(w)
  assert.deepEqual(w.land.elevation,continentalAtlas(cfg).steps[8].elevation)
  const origin=encodeSnapshot(w);advance(w,120);archive.capture(w)
  const saved=encodeSnapshot(w),reopened=decodeSnapshot(saved)
  assert.equal(JSON.parse(saved).version,3);assert.equal(encodeSnapshot(reopened),saved);assert.equal(encodeSnapshot(archive.fromSeed()),origin)
  const replay=archive.at(120);assert.equal(encodeSnapshot(replay),saved)
  advance(reopened,10);advance(w,10);assert.equal(encodeSnapshot(reopened),encodeSnapshot(w))
})
