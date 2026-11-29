import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { DEFAULTS } from '../src/core/balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { encodeSettings } from '../src/core/share.ts'
import { encodeSnapshot } from '../src/core/snapshot.ts'
import { visitBuild } from './browser-lab.mjs'

const hash = text => createHash('sha256').update(text).digest('hex')
// 02bdbaa에서 독립적으로 얻은 식사 기록 포함 v1 파일이다.
const original = '79264d21381b3ee130300f31e41ea4b5abc9f925e32e98e05559378bdef4bf23'
const summary = await visitBuild(async page => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker
    window.fullCount = 0
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', ({data}) => {
          if (data.type === 'frame' && data.mode === 'full') window.fullCount++
        })
      }
    }
  })
  await page.reload()
  await page.locator('.loading-state').waitFor({state:'hidden'})
  const button = name => page.getByRole('button',{name,exact:true})
  const code = page.getByLabel('시드와 설정 공유 문자열')
  const range = page.getByLabel('관측 시점 되감기')

  async function applyAndReadBack(settings) {
    const text = encodeSettings(settings)
    await button('설정').click()
    await code.fill(text)
    await button('설정 읽기').click()
    const old = await page.evaluate(() => window.fullCount)
    await button('이 설정으로 새 행성 열기').click()
    await page.waitForFunction(count => window.fullCount > count,old)
    await button('설정').click()
    assert.equal(await code.inputValue(),text)
    await button('닫기').click()
  }
  async function readFileFromUI() {
    await button('설정').click()
    const download = page.waitForEvent('download')
    await button('파일로 내보내기').click()
    const text = await readFile(await (await download).path(),'utf8')
    await button('닫기').click()
    return text
  }
  async function loadFile(text) {
    await button('설정').click()
    const old = await page.evaluate(() => window.fullCount)
    await page.locator('input[type=file]').setInputFiles({
      name:'행성.biosphere.json',mimeType:'application/json',buffer:Buffer.from(text)
    })
    await page.waitForFunction(count => window.fullCount > count,old)
    await button('닫기').click()
  }
  async function seek(day) {
    await range.evaluate((el,tick) => {
      el.value = String(tick)
      el.dispatchEvent(new Event('input',{bubbles:true}))
      el.dispatchEvent(new Event('change',{bubbles:true}))
    },day)
  }
  const results = []
  for (const neighborRule of [1,2]) {
    const settings = {...DEFAULTS,width:64,height:32,neighborRule}
    const at = day => {const w=createWorld(settings);advance(w,day);return encodeSnapshot(w)}
    await applyAndReadBack(settings)
    await page.getByLabel('재생 속도').selectOption('64')
    await page.waitForFunction(() => Number(document.querySelector('.timeline input').value) >= 140)
    await button('일시정지').click()
    await seek(120)
    await page.waitForFunction(() => document.querySelector('.world-date').textContent === '1년 121일')
    const fromShare = await readFileFromUI()
    assert.equal(hash(fromShare),hash(at(120)))
    if (neighborRule === 1) assert.equal(hash(fromShare),original)

    const origin = at(180)
    await loadFile(origin)
    assert.equal(await readFileFromUI(),origin)
    await button('설정').click()
    assert.equal(await code.inputValue(),encodeSettings(settings))
    await button('닫기').click()
    await seek(120)
    await page.waitForFunction(() => document.querySelector('.world-date').textContent === '1년 121일')
    assert.equal(await readFileFromUI(),fromShare)
    await button('재생').click()
    await page.waitForFunction(() => Number(document.querySelector('.timeline input').value) > 185)
    await button('일시정지').click()
    const branched = await readFileFromUI()
    const tick = JSON.parse(branched).state.tick
    assert.equal(hash(branched),hash(at(tick)))
    const altered = JSON.parse(origin)
    altered.state.animals[0].energy += 0.25
    const modified = JSON.stringify(altered)
    await loadFile(modified)
    await seek(120)
    await page.locator('#worker-error').filter({hasText:'과거가 달라'}).waitFor({state:'visible'})
    assert.equal(await readFileFromUI(),modified)
    results.push({neighborRule,tick,fileHash:hash(fromShare),changedOriginRefused:true})
  }
  const legacy = {...DEFAULTS,width:64,height:32,neighborRule:1}
  const beforeMeals = (day,start) => {
    const world = createWorld(legacy,0,0,start)
    advance(world,day)
    return encodeSnapshot(world)
  }
  const oldFile = beforeMeals(180,180)
  assert.equal(hash(oldFile),'aa9473be4735dadc5c9f48c6b45db2876dc03000c7665962ce914047977dde03')
  await loadFile(oldFile)
  assert.equal(await readFileFromUI(),oldFile)
  await seek(120)
  await page.waitForFunction(() => document.querySelector('.world-date').textContent === '1년 121일')
  assert.equal(await readFileFromUI(),beforeMeals(120,180))
  await button('재생').click()
  await page.waitForFunction(() => Number(document.querySelector('.timeline input').value) > 185)
  await button('일시정지').click()
  const oldBranch = await readFileFromUI()
  assert.equal(oldBranch,beforeMeals(JSON.parse(oldBranch).state.tick,120))

  // 허용된 공백과 바다 비율의 원값도 설정 폼을 거쳐 그대로 돌아와야 한다.
  await applyAndReadBack({...DEFAULTS,seed:' 북녘 🌿 ',seaRatio:0.100001,neighborRule:1})
  return results
},{reducedMotion:'reduce'})
console.log(summary)
