import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULTS } from '../src/core/balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { confirmedExtinctions, selectScene } from '../src/ui/director.ts'

const scene = (kind: string, cell: number, priority: number) => ({
  kind, cell, priority, key: kind + cell, caption: kind, zoom: 4,
})

test('실제 다른 사건이 있을 때 최근 두 종류를 번갈아 비추고, 조용하면 전체 지도로 돌아갈 수 있다', () => {
  const migration = scene('migration', 23, 4), hunt = scene('hunt', 45, 3), birth = scene('birth', 78, 2)
  const all = [migration, hunt, birth]
  assert.equal(selectScene(all, [], 32), migration)
  assert.equal(selectScene(all, [migration], 32), hunt)
  assert.equal(selectScene(all, [hunt, migration], 32), birth)
  assert.equal(selectScene([hunt, migration], [migration, hunt], 32), hunt)
  assert.equal(selectScene([migration], [migration], 32), migration)
  assert.equal(selectScene([], [birth], 32), undefined)
})

test('산불과 홍수는 우선 보여 주고 같은 종류라면 경도 이음새 너머까지 이전 장소를 피한다', () => {
  const fire = scene('fire', 780, 6), flood = scene('climate', 255, 6), birth = scene('birth', 334, 2)
  assert.equal(selectScene([birth, fire], [fire], 256), fire)
  assert.equal(selectScene([birth, fire, flood], [fire], 256), flood)
  const bank = scene('birth', 255, 2), farther = scene('birth', 8, 2)
  assert.equal(selectScene([bank, farther], [scene('hunt', 0, 3)], 256), farther)
})

test('서로 다른 지점에서 같은 표본에 사라진 종은 한 번에 알리고 표본일을 보존한다', () => {
  const w = createWorld({...DEFAULTS,seed:'솔바람',width:64,height:32,seaRatio:.9,baseTemp:-15})
  advance(w,81)
  const notices=confirmedExtinctions(w,68)
  assert.deepEqual(notices,[{tick:75,records:[{species:'산토끼',cell:874},{species:'순록',cell:685}]}])
  assert.deepEqual(confirmedExtinctions(w,75),[])
  const first=w.chronicle.find(e=>e.title==='산토끼 개체 수 멸종')!
  first.cell=-1
  assert.deepEqual(confirmedExtinctions(w,74)[0].records[0],{species:'산토끼',cell:-1})
})

test('확정된 과거를 불러오거나 옛 장부에 종이 빠진 경우 새 사건을 만들지 않는다', () => {
  const w = createWorld({...DEFAULTS,seed:'솔바람',width:64,height:32,seaRatio:.9,baseTemp:-15},0,90)
  advance(w,90)
  assert.deepEqual(confirmedExtinctions(w,90),[])
  assert.deepEqual(confirmedExtinctions(w,74),[{tick:75,records:[{species:'산토끼',cell:874}]}])
  w.chronicle.push({...w.chronicle.at(-1)!,kind:'population',tick:90,title:'순록 개체 수 멸종'})
  assert.deepEqual(confirmedExtinctions(w,75),[])
})
