import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ambientGains,ambientTracks,type AmbientScene} from '../src/engine/audio-mix.ts'
import {ambientTerrain} from '../src/engine/audio-terrain.ts'
import {FIELD_LAYERS,FIELD_PLANE_BYTES,MIP_ROWS,MIP_SIDE} from '../src/engine/field-material.ts'
import {GLOBE_LEVEL,TILE,tileKey} from '../src/engine/grid.ts'

const ford={level:0,local:12,water:.40,vegetation:.56,rain:0,snow:0,fog:0} satisfies AmbientScene

test('배율, 수역, 식생, 현지 태양시와 날씨로 배경 소리를 섞는다',()=>{
  const day=ambientGains(ford),night=ambientGains({...ford,local:0})
  const globe=ambientGains({...ford,level:GLOBE_LEVEL,rain:1})
  const region=ambientGains({...ford,level:4})
  const rain=ambientGains({...ford,rain:.85}),snow=ambientGains({...ford,snow:.85}),fog=ambientGains({...ford,fog:.85})
  assert.ok(globe.wind>region.wind&&region.wind>day.wind)
  assert.ok(day.river>region.river&&region.river>globe.river)
  assert.ok(day.birds>0&&day.night===0&&night.birds===0&&night.night>0)
  assert.deepEqual(ambientGains({...ford,local:6}),ambientGains({...ford,local:18}))
  assert.equal(ambientGains({...ford,vegetation:0}).birds,0)
  assert.equal(ambientGains({...ford,water:0}).river,0)
  assert.ok(rain.rain>rain.river&&rain.birds<day.birds)
  assert.ok(snow.wind>fog.wind&&fog.wind>day.wind&&snow.rain===0&&fog.rain===0)
  assert.deepEqual(ambientTracks.filter(track=>globe[track]>0),['wind'])
  for(const mix of [day,night,globe,region,rain,snow,fog]){
    assert.ok(Object.values(mix).every(gain=>gain>=0&&gain<=.10))
  }
})

test('근경 수심과 식생 평면을 읽고 다른 시드의 조각을 섞지 않는다',()=>{
  const terrain=ambientTerrain()
  const material=new Uint8Array(FIELD_LAYERS*FIELD_PLANE_BYTES)
  material.fill(255,4*FIELD_PLANE_BYTES,5*FIELD_PLANE_BYTES)
  const mips=new ArrayBuffer(MIP_SIDE*MIP_ROWS*4)
  const key=tileKey('솔바람',0,19,8),camera={x:(19.5)*TILE,y:(8.5)*TILE,level:0}
  const remember=()=>terrain.remember(key,{pixels:{width:TILE,height:TILE,field:{material:material.buffer,mips}},bakeMs:0,setupMs:0})
  remember()
  assert.deepEqual(terrain.read(key.seed,camera),{water:0,vegetation:1})
  material.fill(255,8*FIELD_PLANE_BYTES,9*FIELD_PLANE_BYTES)
  remember()
  assert.deepEqual(terrain.read(key.seed,camera),{water:1,vegetation:0})
  assert.deepEqual(terrain.read('은모래',camera),{water:0,vegetation:0})
})

test('근경에서 만든 L1·L2 축소본의 위치와 수심을 우선한다',()=>{
  const terrain=ambientTerrain(),mips=new Uint8Array(MIP_SIDE*MIP_ROWS*4)
  const x=19,y=8,seed='솔바람'
  const key=tileKey(seed,0,x,y)
  for(let row=0;row<MIP_ROWS;row++){
    const width=row<TILE/2?TILE/2:TILE/4
    for(let col=width;col<2*width;col++)mips[(row*MIP_SIDE+col)*4]=70
  }
  terrain.remember(key,{pixels:{mips:mips.buffer},bakeMs:0,setupMs:0})
  for(const level of [1,2]){
    const rgba=new ArrayBuffer(TILE*TILE*4)
    const detail=tileKey(seed,level,x>>level,y>>level)
    const camera={x:(x+.5)*TILE,y:(y+.5)*TILE,level}
    const fine=terrain.read(seed,camera)
    terrain.remember(detail,{pixels:{width:TILE,height:TILE,rgba},bakeMs:0,setupMs:0})
    const mixed=terrain.read(seed,camera)
    assert.equal(fine.water,1)
    assert.ok(mixed.water>0&&mixed.water<1)
  }
})
