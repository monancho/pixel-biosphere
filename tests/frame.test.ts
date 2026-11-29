import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULTS } from '../src/core/balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { encodeSnapshot } from '../src/core/snapshot.ts'
import { framePublisher, restoreFrame, type Frame } from '../src/frame.ts'

test('일반 프레임은 정적 격자와 그대로인 연대기를 재사용하고 이전 화면의 동적 상태를 보존한다', () => {
  const world = createWorld({...DEFAULTS,width:64,height:32})
  const make = framePublisher()
  const header = {paused:false,speed:1,oldestTick:0,latestTick:0,timelapse:false,restoring:false}
  const packet = () => structuredClone(make({...header,latestTick:world.tick,world}))
  const firstMessage = packet()
  assert.equal(firstMessage.mode,'full')
  const first = restoreFrame(null, firstMessage)
  const original = encodeSnapshot(first.world)
  advance(world)
  const step = packet()
  assert.equal(step.mode,'step')
  if (step.mode !== 'step') assert.fail('일반 재생 프레임이 필요합니다.')
  assert.equal('elevation' in step.frame.world.land,false)
  assert.equal('history' in step.frame.world,false)
  const second = restoreFrame(first,step)
  assert.equal(second.world.land.elevation,first.world.land.elevation)
  assert.notEqual(second.world.land.grass,first.world.land.grass)
  assert.equal(second.world.history,first.world.history)
  assert.equal(encodeSnapshot(second.world),encodeSnapshot(world))
  assert.equal(encodeSnapshot(first.world),original)
  header.paused=true
  const status=packet()
  assert.equal(status.mode,'status')
  assert.equal(restoreFrame(second,status).world,second.world)
  advance(world,14)
  const next=restoreFrame(second,packet())
  assert.notEqual(next.world.history,second.world.history)
  assert.equal(encodeSnapshot(next.world),encodeSnapshot(world))
})

test('동일 시드·시점의 다른 파일과 복원된 지도도 새 전체 프레임으로 교체한다', () => {
  const original = createWorld({...DEFAULTS,width:64,height:32})
  const imported = structuredClone(original)
  imported.land.rain[3]=0.9375
  const make = framePublisher()
  const frame: Frame = {world:original,paused:false,speed:64,oldestTick:0,latestTick:0,timelapse:false,restoring:false}
  let received=restoreFrame(null,structuredClone(make(frame)))
  for (const world of [imported, original]) {
    const packet=structuredClone(make({...frame,world}))
    assert.equal(packet.mode,'full')
    received=restoreFrame(received,packet)
    assert.equal(encodeSnapshot(received.world),encodeSnapshot(world))
  }
})

test('과거에서 재생한 직후 내보내기는 첫날이 흐르기 전에 새 분기의 표본 경계를 받는다', () => {
  const world = createWorld({...DEFAULTS,width:64,height:32},0,90)
  advance(world,74)
  const make = framePublisher()
  const frame: Frame = {world,paused:true,speed:1,oldestTick:0,latestTick:90,timelapse:false,restoring:false}
  const preview = restoreFrame(null,structuredClone(make(frame)))
  world.singleExtinctionThrough = 60
  const branch = restoreFrame(preview,structuredClone(make({...frame,paused:false,latestTick:74})))
  assert.equal(preview.world.singleExtinctionThrough,90)
  assert.equal(encodeSnapshot(branch.world),encodeSnapshot(world))
})
