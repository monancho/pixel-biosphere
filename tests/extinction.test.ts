import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULTS } from '../src/core/balance.ts'
import { recordHistory } from '../src/core/chronicle.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { ReplayArchive } from '../src/core/replay.ts'
import { decodeSnapshot, encodeSnapshot } from '../src/core/snapshot.ts'
import type { World } from '../src/core/types.ts'
import { individual, meadow } from './ecology.fixture.ts'

const worlds = [
  { ...DEFAULTS, seed:'은모래', width:128, height:64, seaRatio:.9, baseTemp:40 },
  { ...DEFAULTS, seed:'솔바람', width:64, height:32, seaRatio:.9, baseTemp:-15 },
]
const at75 = (w: World) => w.chronicle.filter(e => e.tick === 75 && e.kind === 'population')

test('같은 표본에서 멸종한 모든 종의 수·출생·사망 원인·첫 목격 셀이 서로 섞이지 않는다', () => {
  const expected = [
    [['산토끼',5329,3,'고온 2마리, 포식 1마리'],['멧돼지',5326,1,'포식 1마리']],
    [['산토끼',874,1,'포식 1마리'],['순록',685,1,'포식 1마리']],
  ] as const
  for (const [i, cfg] of worlds.entries()) {
    const w = createWorld(cfg)
    advance(w,75)
    recordHistory(w)
    const entries = at75(w)
    assert.equal(entries.length,2)
    expected[i].forEach(([species,cell,old,causes],j) => {
      assert.equal(entries[j].title,species+' 개체 수 멸종')
      assert.equal(entries[j].cell,cell)
      assert.ok(entries[j].text.includes(`15일 동안 ${old}마리에서 0마리로 변했다. 출생은 0마리였다. 사망 원인별 기록은 ${causes}였다.`))
    })
    advance(w,15)
    assert.equal(w.chronicle.filter(e => e.tick===90 && e.title.includes('멸종')).length,0)
  }
})

test('일상적인 동시 증감은 한 종만 선정하고 기존 45일 보고 간격을 유지한다', () => {
  for (const through of [0,90]) {
    const w=meadow()
    w.singleExtinctionThrough=through
    for(let i=0;i<8;i++){individual(w,0,1);individual(w,1,2)}
    recordHistory(w)
    for(const day of [15,30,45,60,75]){
      w.tick=day
      for(let i=0;i<12;i++)individual(w,0,1)
      for(let i=0;i<8;i++)individual(w,1,2)
      w.ledger.births=[12,8,0,0,0,0]
      recordHistory(w)
    }
    assert.deepEqual(w.chronicle.filter(e=>e.kind==='population').map(e=>[e.tick,e.title]),
      [[15,'산토끼 개체 수 증가'],[75,'산토끼 개체 수 증가']])
  }
})

test('구파일의 과거 열람·타임랩스는 원래 연대기를 재현하고 실제 분기 뒤 첫 새 표본부터 모두 기록한다', () => {
  for(const day of [60,74,75,90]){
    const through=day-day%15
    const w=createWorld(worlds[1],0,through)
    advance(w,day)
    const file=encodeSnapshot(w)
    assert.equal(Object.hasOwn(JSON.parse(file).state,'singleExtinctionThrough'),false)
    const restored=decodeSnapshot(file)
    assert.equal(encodeSnapshot(restored),file)
    const archive=new ReplayArchive(restored,{origin:'import'})
    const old=archive.fromSeed()
    advance(old,Math.min(day,74))
    const proof=structuredClone(old)
    advance(proof,day-proof.tick)
    assert.equal(encodeSnapshot(proof),file)
    advance(restored,Math.max(0,75-day))
    assert.equal(at75(restored).length,day<75?2:1)
    if(day<75)continue
    const preview=decodeSnapshot(encodeSnapshot(old))
    assert.equal(preview.singleExtinctionThrough,through)
    const branch=new ReplayArchive(preview,{origin:'import'})
    preview.singleExtinctionThrough=branch.fork(preview.tick)
    assert.equal(branch.baseAt(preview.tick).singleExtinctionThrough,60)
    assert.equal(branch.fromSeed().singleExtinctionThrough,60)
    advance(preview,1)
    assert.equal(at75(preview).length,2)
    const branchedFile=encodeSnapshot(preview)
    const reopened=new ReplayArchive(decodeSnapshot(branchedFile),{origin:'import'})
    const replay=reopened.fromSeed()
    advance(replay,75)
    assert.equal(encodeSnapshot(replay),branchedFile)
  }
})

test('잘못된 과거 표본 경계를 거부하고 과거 열람 중 저장된 미래 경계는 보존한다', () => {
  const file=JSON.parse(encodeSnapshot(createWorld(worlds[1])))
  for(const invalid of [-15,14,15.5,null,'90']){
    file.state.singleExtinctionThrough=invalid
    assert.throws(()=>decodeSnapshot(JSON.stringify(file)),/이전 멸종 기록/)
  }
  file.state.singleExtinctionThrough=90
  assert.equal(decodeSnapshot(JSON.stringify(file)).singleExtinctionThrough,90)
})
