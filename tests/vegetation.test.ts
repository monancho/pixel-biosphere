import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorld } from '../src/core/engine.ts'
import { DEFAULTS } from '../src/core/balance.ts'
import { vegetationCode, vegetationInChunk } from '../src/ui/vegetation.ts'

test('식생 세 층을 함께 그리고 피복이 사라지면 같은 장소가 빈다', () => {
  const w = createWorld({...DEFAULTS,width:32,height:16})
  const l = w.land, i = 8*32+8
  l.water.fill(0)
  l.biome.fill(3)
  for (const layer of [l.grass,l.shrub,l.forest]) layer.fill(0)
  l.grass[i]=1
  l.shrub[i]=1
  l.forest[i]=1
  const keys = () => vegetationInChunk(w,8,8,1,1).map(plant=>plant.key)
  const original = keys()
  for (const kind of ['grass','shrub','temperate']) assert.ok(original.some(key=>key.startsWith('plant/'+kind+'/')))
  l.water[i]=2
  assert.deepEqual(keys(),[])
  l.water[i]=0
  assert.deepEqual(keys(),original)
  for (const layer of [l.grass,l.shrub,l.forest]) layer[i]=0
  assert.equal(vegetationCode(w,i),0)
  assert.deepEqual(keys(),[])
})

test('동서 경계의 같은 나무를 어느 쪽 지도 조각에서도 같은 위치와 크기로 그린다', () => {
  const w = createWorld({...DEFAULTS,width:33,height:17})
  const l = w.land
  l.water.fill(0)
  l.biome.fill(2)
  l.forest.fill(1)
  function edge(x0: number) {
    return vegetationInChunk(w,x0,7,1,2)
      .map(p=>({...p,x:p.x+x0*16}))
      .filter(p=>p.x>=0 && p.x<16 && p.key.startsWith('plant/taiga/'))
  }
  const west = edge(0), east = edge(-1)
  assert.ok(west.length>0)
  assert.deepEqual(east,west)
  assert.deepEqual(vegetationInChunk(w,32,7,1,2),vegetationInChunk(w,-1,7,1,2))
})
