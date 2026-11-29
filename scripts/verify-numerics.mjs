import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { build } from 'vite'
import { DEFAULTS, DAYS_PER_YEAR } from '../src/core/balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { encodeSnapshot } from '../src/core/snapshot.ts'
import { visitBuild } from './browser-lab.mjs'

// 빌드한 Worker에 제어 가능한 시계만 주입한다. 입력 명령·계산·프레임은 배포 코드에서 처리한다.
function controlledClock() {
  let now = 0, interval
  Object.defineProperty(performance, 'now', { value: () => now })
  self.setInterval = callback => { interval = callback; return 1 }
  const publish = self.postMessage.bind(self)
  self.postMessage = message => {
    if (!self.quietProbe) { publish(message); return }
    if (message.type === 'frame') self.observedFrame = self.restoreObservedFrame(self.observedFrame ?? null, structuredClone(message))
  }
  self.advanceClock = () => { now += 125; interval() }
}

function findDifference(actual, expected, path = 'state') {
  if (actual === expected) return
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object') {
    return { path, worker: actual, node: expected }
  }
  for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)])) {
    const diff = findDifference(actual[key], expected[key], path + '.' + key)
    if (diff) return diff
  }
}

async function bundleProbe(entry, name) {
  const built = await build({ configFile: false, logLevel: 'silent', build: {
    write: false, target: 'es2022', lib: { entry: resolve(entry), name, formats: ['iife'] },
  } })
  return built[0].output.find(item => item.type === 'chunk').code
}
const modules = await Promise.all([bundleProbe('src/core/snapshot.ts', 'SnapshotProbe'), bundleProbe('src/frame.ts', 'FrameProbe')])

console.log(await visitBuild(async page => {
  await page.addInitScript(clock => {
    const create = URL.createObjectURL.bind(URL)
    URL.createObjectURL = blob => create(blob.type.startsWith('text/javascript')
      ? new Blob([clock, blob], { type: blob.type }) : blob)
  }, '(' + controlledClock.toString() + ')();\n')
  await page.reload()
  await page.locator('.loading-state').waitFor({ state: 'hidden' })
  assert.equal(page.workers().length, 1)
  const worker = page.workers()[0]
  await worker.evaluate(([snapshotSource, frameSource]) => {
    self.restoreObservedFrame = Function(frameSource + ';return FrameProbe.restoreFrame')()
    const encode = Function(snapshotSource + ';return SnapshotProbe.encodeSnapshot')()
    self.quietProbe = true
    self.snapshotText = () => encode(self.observedFrame.world)
  }, modules)
  const summary = []
  for (const settings of [DEFAULTS, { ...DEFAULTS, seed: '달여울', width: 64, height: 32 }]) {
    await worker.evaluate(settings => {
      self.onmessage({ data: { type: 'reset', settings } })
      self.onmessage({ data: { type: 'speed', speed: 4 } })
    }, settings)
    const world = createWorld(settings)
    const days = 3 * DAYS_PER_YEAR
    for (let start = 0; start <= days; start += 30) {
      const expected = []
      for (let day = start; day <= Math.min(days, start + 29); day++) {
        if (day) advance(world)
        expected.push(createHash('sha256').update(encodeSnapshot(world)).digest('hex'))
      }
      const result = await worker.evaluate(async ({ start, expected }) => {
        for (let i = 0; i < expected.length; i++) {
          const day = start + i
          if (day) self.advanceClock()
          if (self.observedFrame.world.tick !== day) throw Error('Worker가 요청한 날짜에 도달하지 않았습니다.')
          const text = self.snapshotText()
          const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
          const hash = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('')
          if (hash !== expected[i]) {
            const { state, check } = JSON.parse(text)
            return { day, state, check, hash }
          }
        }
      }, { start, expected })
      if (result) {
        const reference = createWorld(settings)
        advance(reference, result.day)
        const { state, check } = JSON.parse(encodeSnapshot(reference))
        assert.fail(JSON.stringify({ seed: settings.seed, day: result.day, nodeTiles: check, workerTiles: result.check,
          firstDifference: findDifference(result.state, state), workerHash: result.hash, nodeHash: expected[result.day - start] }))
      }
    }
    summary.push({ seed: settings.seed, width: settings.width, days, snapshots: days + 1 })
  }
  return summary
}, { reducedMotion: 'reduce' }))
