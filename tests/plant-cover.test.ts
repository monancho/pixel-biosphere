import test from 'node:test'
import assert from 'node:assert/strict'
import {recordHistory} from '../src/core/chronicle.ts'
import {plantCover} from '../src/core/flora.ts'
import {colorAt} from '../src/ui/atlas.ts'
import {meadow} from './ecology.fixture.ts'

test('피복은 기존 표본의 연산 순서를 보존하고 강을 육지 평균에 포함한다', () => {
  const w=meadow(4,1),{land}=w
  land.water.set([0,3,1,2])
  land.forest.set([0.28258198499679565,0,1,1])
  land.shrub.set([0.008831477724015713,0,1,1])
  land.grass.set([0.45152655243873596,.25,1,1])
  const cover=0.6099903196143093
  assert.equal(plantCover(land,0),cover)
  recordHistory(w)
  assert.equal(w.history[0].green,(cover+.25)/2)
  assert.equal(w.history[0].forest,land.forest[0]/2)
})

test('풀만 자라도 각 피복률에서 지도색이 다섯 범례 견본에 도달한다', () => {
  const w=meadow(5,1)
  w.land.shrub.fill(0)
  w.land.forest.fill(0)
  w.land.grass.set([0,.25,.5,.75,1])
  const colors=[0xc2ab83,0xb1bd7c,0x7d9d5a,0x517a50,0x295342]
  for(const [i,color] of colors.entries())assert.equal(colorAt(w,i,'식생'),color)
})
