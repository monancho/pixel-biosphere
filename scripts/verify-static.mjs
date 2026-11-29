import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DEFAULTS } from '../src/core/balance.ts'
import { visitBuild } from './browser-lab.mjs'

const artRequired = !process.argv.includes('--pre-art')
const scratch = resolve('.work/static-검사')
await mkdir(scratch, {recursive: true})
const target = await mkdtemp(join(scratch, '단일 파일-'))
const standalone = join(target, '행성 관측소.html')
await copyFile('dist/index.html', standalone)

// 시트에서 합성 캔버스를 거쳐 실제 지도까지 도달한 drawImage 호출도 센다.
function trackSprites() {
  const sources = new WeakSet()
  const counts = window.renderAudit = {mapPaints: 0}
  const original = CanvasRenderingContext2D.prototype.drawImage
  CanvasRenderingContext2D.prototype.drawImage = function(source, ...coords) {
    const fromSheet = (source instanceof HTMLImageElement && /^(data:image\/png|.*\/sprites\/sheet-)/.test(source.currentSrc || source.src)) || sources.has(source)
    if (fromSheet) {
      sources.add(this.canvas)
      if (this.canvas.classList?.contains('planet-map')) counts.mapPaints++
    }
    return original.call(this, source, ...coords)
  }
}

async function checkMode(page, url, mode) {
  const seed = '서리 꽃밭 · ' + mode
  const files = []
  const onRequest = request => {
    if (/^(https?:|file:)/.test(request.url()) && !request.isNavigationRequest()) files.push(request.url())
  }
  page.on('request', onRequest)
  try {
    await page.goto(url)
    await page.waitForFunction(expected => document.querySelector('.seed-name')?.textContent === expected, DEFAULTS.seed)
    await page.waitForFunction(() => Number(document.querySelector('.timeline input')?.value) >= 1)
    assert.equal(page.workers().length, 1, '단일 Worker')
    assert.match(page.workers()[0].url(), /^(blob:|data:)/)
    const button = name => page.getByRole('button', {name, exact: true})
    await button('설정').click()
    await page.getByLabel('시드', {exact: true}).fill(seed)
    await button('이 설정으로 새 행성 열기').click()
    await page.waitForFunction(wanted => document.querySelector('.seed-name')?.textContent === wanted, seed)
    await button('일시정지').click()
    await page.waitForFunction(() => document.querySelector('.live-pill')?.textContent === '일시정지')
    const assets = await page.evaluate(async () => {
      const packed = JSON.parse(document.getElementById('biosphere-assets').textContent)
      const sizes = []
      for (const [name, url] of Object.entries(packed)) {
        if (name.endsWith('.json')) { JSON.parse(await (await fetch(url)).text()); continue }
        const img = new Image(); img.src = url; await img.decode()
        if (!img.naturalWidth || !img.naturalHeight) throw Error('시트가 비었습니다.')
        sizes.push([name, img.naturalWidth, img.naturalHeight])
      }
      return {atlas: Object.hasOwn(packed, 'atlas.json'), sizes}
    })
    const before = await page.evaluate(() => window.renderAudit.mapPaints)
    for (let i = 0; i < 5; i++) await button('지도 확대').click()
    if (artRequired) {
      assert.ok(assets.atlas && assets.sizes.length === 8, '메타데이터와 8개 시트')
      await page.waitForFunction(n => window.renderAudit.mapPaints > n, before, {timeout: 6000})
    }
    const painted = await page.evaluate(() => window.renderAudit.mapPaints)
    await button('설정').click()
    await button('브라우저에 저장').click()
    await page.waitForFunction(() => /저장했습니다|파일로 내보내기를 이용하세요/.test(document.querySelector('.toast')?.textContent || ''))
    const local = await page.locator('.toast').textContent()
    const download = page.waitForEvent('download')
    await button('파일로 내보내기').click()
    const d = await download, file = await d.path()
    const saved = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(saved.state.settings.seed, seed)
    await page.locator('input[type=file]').setInputFiles(file)
    await page.getByText('관측 파일을 열었습니다.', {exact: true}).waitFor()
    await page.evaluate(() => { Object.defineProperty(window, 'indexedDB', {configurable: true, value: undefined}) })
    await button('브라우저에 저장').click()
    await page.getByText('브라우저 보관함에 저장하지 못했습니다. 파일로 내보내기를 이용하세요.', {exact: true}).waitFor()
    assert.equal(await page.locator('#worker-error').isVisible(), false)
    assert.deepEqual(files, [], 'HTML 외부 파일 요청')
    return {mode, seed, workers: 1, decodedSheets: assets.sizes.length, spriteMapDraws: painted - before,
      indexedDB: local, blockedStoreFallback: true, fileRoundTrip: true, externalFiles: files.length}
  } finally {page.off('request', onRequest)}
}

try {
  const modes = await visitBuild(async page => {
    await page.addInitScript(trackSprites)
    const http = await checkMode(page, page.url(), 'HTTP')
    const file = await checkMode(page, pathToFileURL(standalone).href, '파일')
    return [http, file]
  }, {reducedMotion: 'reduce'})
  console.log(JSON.stringify({modes, consoleErrors: 0}, null, 2))
} finally {
  if (target.startsWith(scratch + sep)) await rm(target, {recursive: true, force: true, maxRetries: 4, retryDelay: 150})
}
