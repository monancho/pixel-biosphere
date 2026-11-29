import assert from 'node:assert/strict'
import {DEFAULTS} from '../src/core/balance.ts'
import {createWorld, advance} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {coordinate, dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

// 75일 표본의 동시 멸종과 현장 874번 셀을 관측한 규칙이다.
const settings={...DEFAULTS,seed:'솔바람',width:64,height:32,seaRatio:.9,baseTemp:-15,neighborRule:1}
const source=createWorld(settings)
advance(source,74)
const before=encodeSnapshot(source)
advance(source,1)
const after=encodeSnapshot(source)
const expected=dateLabel(75)+' 표본에서 멸종 확인 · 산토끼·순록 · 산토끼 기록 지점 '+coordinate(source,874)
const onScreen=await visitBuild(async page=>{
  const button=name=>page.getByRole('button',{name,exact:true})
  const caption=page.locator('.scene-caption'), auto=button('자동 관측')
  async function load(bytes) {
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(bytes)})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await button('닫기').click()
  }
  async function start(speed) {
    await page.getByLabel('재생 속도').selectOption(String(speed))
    await button('재생').click()
  }
  async function day(tick) {
    await page.waitForFunction(n=>Number(document.querySelector('.timeline input').value)>=n,tick)
  }
  async function resetAuto() {
    if(await auto.getAttribute('aria-pressed')==='true')await auto.click()
    await auto.click()
  }
  // 축소 동작 환경은 자동 관측이 꺼진 상태로 시작한다.
  assert.equal(await auto.getAttribute('aria-pressed'),'false')
  await load(before)
  await start(64);await day(100)
  assert.doesNotMatch(await caption.textContent(),/멸종 확인/)
  await load(before)
  await resetAuto()
  await start(1);await day(76)
  assert.equal(await caption.textContent(),expected)
  await button('일시정지').click()
  await page.locator('.planet-map').click()
  assert.equal(await page.locator('.coords').textContent(),coordinate(source,874))
  // 수동 관측으로 이동한 직후 새 표본을 통과해도 지도를 빼앗지 않는다.
  await load(before)
  await resetAuto()
  await button('지도 확대').click()
  const selected=await page.locator('.coords').textContent()
  await start(64);await day(110)
  assert.equal(await caption.isVisible(),false)
  assert.equal(await page.locator('.coords').textContent(),selected)
  // 이미 확정된 파일을 직접 열어 재생하는 경우 과거의 같은 사건을 다시 알리지 않는다.
  await load(after)
  await resetAuto()
  await start(1);await day(79)
  assert.doesNotMatch(await caption.textContent(),/멸종 확인/)
  return {tick:75,cell:874,otherCell:685,caption:expected,disabled:true,manual:true,oldFile:true}
},{viewport:{width:390,height:844},reducedMotion:'reduce'})
console.log(JSON.stringify(onScreen))

