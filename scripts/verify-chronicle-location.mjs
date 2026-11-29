import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { advance, createWorld } from '../src/core/engine.ts'
import { decodeSnapshot, encodeSnapshot } from '../src/core/snapshot.ts'
import { coordinate, dateLabel } from '../src/ui/pixels.ts'
import { visitBuild } from './browser-lab.mjs'

const out = process.argv[2] || '.work/chronicle-location'
await mkdir(out, { recursive: true })
const world = createWorld()
advance(world, 30)
const template = world.chronicle.find(entry => entry.tick === world.tick)
const entries = [
  { ...template, cell: -1, title: '위치 없는 관측' },
  { ...template, cell: -1, tick: 10, title: '원점보다 이른 관측' },
  { ...template, cell: 0, title: '북서쪽 끝 관측' },
  { ...template, cell: world.land.water.length - 1, title: '남동쪽 끝 관측' },
]
world.chronicle = entries
// 이주 경로 집계를 저장하기 전의 파일 형식도 읽힌다.
const legacy = JSON.parse(encodeSnapshot(world))
delete legacy.state.routes
const file = JSON.stringify(legacy)
assert.deepEqual(decodeSnapshot(file).chronicle, entries)

const result = await visitBuild(async page => {
  const button = name => page.getByRole('button', { name, exact: true })
  const row = entry => page.getByRole('button', { name: new RegExp(entry.title) })
  const map = page.locator('.planet-map')
  const coords = page.locator('.coords')
  const waitAt = tick => page.waitForFunction(label =>
    document.querySelector('.world-date').textContent === label &&
    document.querySelector('.live-pill').textContent === '일시정지', dateLabel(tick))
  await button('설정').click()
  await page.locator('input[type=file]').setInputFiles({
    name: '위치가 없는 이전 관측.json', mimeType: 'application/json', buffer: Buffer.from(file),
  })
  await page.getByText('관측 파일을 열었습니다.').waitFor()
  await button('닫기').click()
  await waitAt(30)

  // 지도 캔버스에 실제 그린 세계 래스터의 위치와 크기를 기록한다.
  await map.evaluate((canvas, [width, height]) => {
    const ctx = canvas.getContext('2d')
    const draw = ctx.drawImage.bind(ctx)
    ctx.drawImage = (source, ...args) => {
      if (source instanceof HTMLCanvasElement && source.width === width && source.height === height && args.length === 4)
        canvas.dataset.projection = JSON.stringify(args)
      draw(source, ...args)
    }
  }, [world.settings.width, world.settings.height])
  const view = async () => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    return { site: await coords.textContent(), zoom: await page.locator('.zoom-factor').textContent(),
      map: JSON.parse(await map.getAttribute('data-projection')) }
  }

  await page.getByLabel('재생 속도').selectOption('8')
  await button('재생').click()
  await page.waitForFunction(() => Number(document.querySelector('.timeline input').value) > 30)
  await button('일시정지').click()
  const from = Number(await page.locator('.timeline input').inputValue())
  assert.ok(from > 30)
  await button('지도 확대').click()
  await map.click({ position: { x: 210, y: 155 } })
  await map.press('ArrowRight')
  const before = await view()
  assert.equal(before.zoom, '1.6×')
  assert.ok(Array.isArray(before.map) && before.map.length === 4)
  const current = row(entries[0])
  assert.equal(await current.locator('.log-time').textContent(), dateLabel(30) + ' · 위치 미기록 · 날짜만 이동')
  assert.equal(await page.getByRole('button', { name: /위치 미기록.*위치 없는 관측/ }).count(), 1)
  await current.focus()
  await current.screenshot({ path: out + '/record.png' })
  await current.press('Enter')
  await waitAt(30)
  assert.deepEqual(await view(), before)
  assert.ok(await current.evaluate(el => el === document.activeElement))
  assert.ok(await page.locator('#worker-error').isHidden())
  await page.locator('.map-stage').screenshot({ path: out + '/map.png' })

  const past = row(entries[1])
  assert.equal(await past.locator('.log-time').textContent(), dateLabel(10) + ' · 위치 미기록 · 날짜만 이동')
  await past.click()
  const error = page.locator('#worker-error')
  await error.waitFor()
  assert.match(await error.textContent(), /파일과 시드의 과거가 달라/)
  await waitAt(30)
  assert.deepEqual(await view(), before)
  await past.press('Space')
  await page.waitForFunction(() => document.querySelector('#worker-error').textContent.includes('가장 이른 날'))
  assert.deepEqual(await view(), before)

  for (const entry of entries.slice(2)) {
    const event = row(entry)
    assert.equal(await event.locator('.log-time').textContent(), dateLabel(30) + ' · ' + coordinate(world, entry.cell))
    await event.press('Enter')
    await waitAt(30)
    await page.waitForFunction(site => document.querySelector('.coords').textContent === site, coordinate(world, entry.cell))
    await page.waitForFunction(() => document.querySelector('.zoom-factor').textContent === '4×')
  }
  return { from, to: 30, before, unverifiedDay: 10, checkedCells: entries.slice(2).map(e => e.cell) }
}, { reducedMotion: 'reduce' })
console.log(JSON.stringify(result))
