import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createWorld,advance} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
const digest=text=>createHash('sha256').update(text).digest('hex')
import {visitBuild} from './browser-lab.mjs'

console.log(await visitBuild(async page=>{
  const button=name=>page.getByRole('button',{name,exact:true})
  const open=()=>button('설정').click(), close=()=>button('닫기').click()
  await page.getByLabel('재생 속도').selectOption('64')
  await page.waitForFunction(()=>Number(document.querySelector('.timeline input').value)>=190)
  await button('일시정지').click()
  await page.waitForFunction(()=>document.querySelector('.live-pill').textContent==='일시정지')
  const tick=Number(await page.getByLabel('관측 시점 되감기').inputValue())
  const date=await page.locator('.world-date').textContent()
  await open()
  await button('브라우저에 저장').click()
  await page.getByText('현재 관측을 저장했습니다.').waitFor()
  const downloadPromise=page.waitForEvent('download')
  await button('파일로 내보내기').click()
  const dl=await downloadPromise
  const file=await dl.path(), saved=JSON.parse(await readFile(file,'utf8'))
  assert.equal(saved.state.tick,tick)
  const reference=createWorld(saved.state.settings)
  advance(reference,tick)
  const expected=digest(encodeSnapshot(reference))
  assert.equal(digest(await readFile(file)),expected,'Worker와 헤드리스에서 같은 날의 상태가 다릅니다.')
  async function compareCurrent(){
    const pending=page.waitForEvent('download')
    await button('파일로 내보내기').click()
    const item=await pending
    assert.equal(digest(await readFile(await item.path())),expected,'복원한 전체 관측 상태가 달라졌습니다.')
  }
  await close()
  const input=page.getByLabel('관측 시점 되감기')
  await input.evaluate(el=>{el.value='91';el.dispatchEvent(new Event('input',{bubbles:true}))})
  await input.dispatchEvent('change')
  await page.waitForFunction(()=>document.querySelector('.world-date').textContent==='1년 92일')
  await button('타임랩스').click()
  await page.waitForFunction(()=>document.querySelector('.live-pill').textContent==='타임랩스')
  await page.waitForFunction(date=>document.querySelector('.live-pill').textContent==='일시정지' && document.querySelector('.world-date').textContent===date,date)
  await page.reload()
  await page.locator('.loading-state').waitFor({state:'hidden'})
  await open()
  await button('저장한 관측 열기').click()
  await page.getByText('저장한 관측을 열었습니다.').waitFor()
  assert.equal(await page.locator('.world-date').textContent(),date)
  await compareCurrent()
  await page.locator('input[type=file]').setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{}')})
  await page.waitForFunction(()=>document.querySelector('.toast').textContent.includes('확인하세요'))
  assert.equal(await page.locator('.world-date').textContent(),date)
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByText('관측 파일을 열었습니다.').waitFor()
  await compareCurrent()
  await close()
  assert.equal(await input.getAttribute('min'),'0')
  assert.equal(await button('타임랩스').isEnabled(),true)
  const origin=page.locator('.log-entry').filter({hasText:'첫 관측'})
  await origin.click()
  await page.waitForFunction(()=>document.querySelector('.world-date').textContent==='1년 1일')
  await button('재생').click()
  await page.waitForFunction(tick=>{const s=document.querySelector('.timeline input');return Number(s.value)>0&&Number(s.max)<tick},tick)
  return {savedTick:tick,sha256:expected,fileBytes:(await readFile(file)).length,replayedTo:date,forked:true}
},{reducedMotion:'reduce'}))
