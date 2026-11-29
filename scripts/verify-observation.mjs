import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { decodeSnapshot, encodeSnapshot } from '../src/core/snapshot.ts'
import { colorAt } from '../src/ui/atlas.ts'
import { visitBuild } from './browser-lab.mjs'

const observed = await visitBuild(async page => {
  const button = name => page.getByRole('button', { name, exact: true })
  const range = page.getByLabel('관측 시점 되감기')
  const layer = page.getByLabel('지도 레이어')
  const canvas = page.locator('.planet-map')
  const settlePaint = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const pixelHash = () => canvas.evaluate(el => {
    const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data
    let sum = 0
    for (let p = 0; p < data.length; p += 4) sum = (Math.imul(sum, 31) + data[p]) | 0
    return sum
  })
  const seek = async tick => {
    await range.evaluate((el, day) => {
      el.value = String(day)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }, tick)
    await page.waitForFunction(day => Number(document.querySelector('.timeline input').value) === day &&
      document.querySelector('.live-pill').textContent === '일시정지', tick)
  }

  await page.getByLabel('재생 속도').selectOption('64')
  await page.waitForFunction(() => Number(document.querySelector('.timeline input').value) > 100)
  await button('일시정지').click()
  await page.waitForFunction(() => document.querySelector('.live-pill').textContent === '일시정지')
  await seek(91)
  await button('설정').click()
  const download = page.waitForEvent('download')
  await button('파일로 내보내기').click()
  const world = decodeSnapshot(await readFile(await (await download).path(), 'utf8'))
  assert.equal(world.tick, 91)
  await button('닫기').click()

  // 화면에 합성하기 전, 실제로 그린 밀도 격자를 한 번만 가져온다.
  await page.evaluate(({width, height}) => {
    const original = CanvasRenderingContext2D.prototype.putImageData
    CanvasRenderingContext2D.prototype.putImageData = function(pixels, ...args) {
      if (pixels.width === width && pixels.height === height) {
        window.densityRed = Array.from({length:width * height}, (_, i) => pixels.data[4 * i])
        CanvasRenderingContext2D.prototype.putImageData = original
      }
      return original.call(this, pixels, ...args)
    }
  }, world.settings)
  await layer.selectOption('개체 밀도')
  await settlePaint()
  const { width, height } = world.settings
  const counts = new Uint16Array(width * height)
  for (const animal of world.animals) {
    const x = animal.cell % width, y = Math.floor(animal.cell / width)
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (dx * dx + dy * dy <= 4 && y + dy >= 0 && y + dy < height)
        counts[(y + dy) * width + (x + dx + width) % width]++
    }
  }
  const raster = await page.evaluate(() => window.densityRed)
  const base = Array.from(counts, (n, i) => colorAt(world, i, '개체 밀도', n) >> 16)
  for (let i = 0; i < base.length; i++) {
    const mark = i >= width && (i % width) % 2 === 0 && Math.abs(base[i] - base[i-width]) > 13
    assert.equal(raster[i], mark ? Math.max(0, base[i]-14) : base[i], '밀도 경계 셀 ' + i)
  }
  // 음영과 선택 테두리가 없는 셀의 내부 색을 실제 범례와 대조한다.
  const cells = [0, 1, 2, 3, 4, 5].map(count => counts.findIndex((n, i) =>
    n === count && i > width * 5 && (i % width) % 2 === 1 && world.land.water[i] === 0))
  cells.push(counts.findIndex((n, i) => n === 0 && i > width * 5 &&
    (i % width) % 2 === 1 && world.land.water[i] === 1))
  assert.ok(cells.every(i => i >= 0))
  const colors = await canvas.evaluate((el, { cells, width, height }) => {
    const scale = Math.min(el.width / width, el.height / height)
    const left = (el.width - width * scale) / 2, top = (el.height - height * scale) / 2
    const ctx = el.getContext('2d')
    return cells.map(i => {
      const x = Math.floor(left + (i % width + .5) * scale)
      const y = Math.floor(top + (Math.floor(i / width) + .5) * scale)
      return 'rgb(' + [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3).join(', ') + ')'
    })
  }, { cells, width, height })
  const swatches = await page.locator('.map-legend .swatch').evaluateAll(nodes =>
    Object.fromEntries(nodes.map(n => [n.parentElement.textContent, n.style.backgroundColor])))
  const labels = ['육지·강 0마리','1마리','2~3마리','2~3마리','4마리','5마리 이상','바다·호수 0마리']
  assert.deepEqual(colors, labels.map(label => swatches[label]))

  const bounds = await canvas.boundingBox(), scale = Math.min(bounds.width / width, bounds.height / height)
  const animal = world.animals[0]
  await canvas.click({ position: {
    x: (bounds.width - width * scale) / 2 + (animal.cell % width + .5) * scale,
    y: (bounds.height - height * scale) / 2 + (Math.floor(animal.cell / width) + .5) * scale,
  } })
  await page.locator('.animal-row').first().click()
  const tracking = page.locator('.tracking-state')
  const beforeTracking = await tracking.textContent()
  assert.match(beforeTracking, /따라가는 중/)
  await layer.selectOption('기온')
  assert.equal(await tracking.textContent(), '')
  assert.equal(await page.getByRole('button', { name: /개체 추적 해제/ }).count(), 0)

  await button('전체 지도 보기').click()
  await page.waitForTimeout(2000)
  // 직전 래스터의 150ms 갱신 제한 안에 과거 프레임이 도착하도록 같은 레이어를 다시 그린다.
  await layer.dispatchEvent('change')
  await settlePaint()
  const before = await pixelHash()
  await seek(0)
  await page.waitForTimeout(350)
  const rewound = await pixelHash()
  await layer.dispatchEvent('change')
  await settlePaint()
  const refreshed = await pixelHash()
  assert.notEqual(rewound, before)
  assert.equal(rewound, refreshed)

  await seek(91)
  const entry = page.locator('.log-entry').filter({ hasText: '첫 관측' })
  const location = (await entry.locator('.log-time').textContent()).split(' · ').slice(1).join(' · ')
  await entry.click()
  await page.waitForFunction(() => document.querySelector('.world-date').textContent === '1년 1일' &&
    document.querySelector('.zoom-factor').textContent === '4×')
  await page.waitForTimeout(650)
  await canvas.click()
  assert.equal(await page.locator('.coords').textContent(), location)
  // 같은 시드·날짜·기록 수의 파일도 실제 표본과 사건 본문은 달라질 수 있다.
  const loadWorld=async state=>{
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(state))})
    await page.waitForFunction(t=>document.querySelector('.world-date').textContent===t,'1년 92일')
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await button('닫기').click()
  }
  await loadWorld(world)
  const replacement=structuredClone(world)
  replacement.history.at(-1).pop[0]+=77
  replacement.chronicle[0].text+=' (다른 관측 파일)'
  replacement.chronicle[0].cell=(replacement.chronicle[0].cell+3)%world.land.water.length
  await loadWorld(replacement)
  const rabbits=replacement.history.at(-1).pop[0]
  await page.waitForFunction(n=>document.querySelector('#plot-description').textContent.includes('산토끼 '+n+'.0'),rabbits)
  assert.equal(await entry.locator('.log-detail').textContent(),replacement.chronicle[0].text)
  assert.notEqual((await entry.locator('.log-time').textContent()).split(' · ').slice(1).join(' · '),location)
  return { importedRabbitCount:rabbits, colors, beforeTracking, afterTracking: '', map: { before, rewound, refreshed }, jump: { zoom: '4×', location } }
}, { reducedMotion: 'reduce' })
console.log(JSON.stringify(observed))
