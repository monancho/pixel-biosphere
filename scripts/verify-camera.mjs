import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createWorld,advance} from '../src/core/engine.ts'
import {DEFAULTS} from '../src/core/balance.ts'
import {encodeSnapshot,decodeSnapshot} from '../src/core/snapshot.ts'
import {coordinate} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'
const result=await visitBuild(async page=>{
  assert.equal(await page.locator('.zoom-factor').textContent(),'1×')
  await page.getByLabel('재생 속도').selectOption('64')
  await page.waitForFunction(()=>/관측 지점|기록|태어난|산불/.test(document.querySelector('.scene-caption')?.textContent ?? ''),{},{timeout:40000})
  const caption=await page.locator('.scene-caption').textContent()
  await page.waitForFunction(()=>document.querySelector('.zoom-factor')?.textContent!=='1×')
  await page.screenshot({path:'.work/director.png'})
  await page.getByRole('button',{name:'전체 지도 보기'}).click()
  await page.waitForTimeout(2000)
  assert.equal(await page.locator('.scene-caption').isVisible(),false)
  await page.locator('.log-entry').first().click()
  await page.waitForFunction(()=>document.querySelector('.live-pill')?.textContent==='일시정지')
  return {caption,afterJump:await page.locator('.world-date').textContent()}
})
console.log(JSON.stringify(result))

// 같은 날짜에 다른 파일을 열어도 현재 홍수의 위치를 비춰야 한다.
const width=64,height=32,from=16*width+15,to=16*width+45
const a=createWorld({...DEFAULTS,width,height,species:Array(6).fill(false)})
advance(a,33)
Object.assign(a.climate,{event:'홍수',eventCell:from,eventUntil:85})
a.ledger.details=[{kind:'fire',cell:16*width+32,species:-1,amount:1,cause:'번개',tick:a.tick}]
const out=await visitBuild(async page=>{
 const btn=name=>page.getByRole('button',{name,exact:true})
 async function load(w){
   await btn('설정').click()
   await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
   await page.getByText('관측 파일을 열었습니다.').waitFor()
   await page.waitForFunction(()=>document.querySelector('.live-pill').textContent==='일시정지')
   await btn('닫기').click()
 }
 const snap=async()=>{
   await btn('설정').click()
   const dl=page.waitForEvent('download')
   await btn('파일로 내보내기').click()
   const text=await readFile(await(await dl).path(),'utf8')
   await btn('닫기').click()
   return decodeSnapshot(text)
 }
 await load(a)
 const auto=btn('자동 관측')
 if((await auto.getAttribute('aria-pressed'))==='true')await auto.click()
 await auto.click()
 await btn('재생').click()
 await page.waitForFunction(()=>document.querySelector('.scene-caption').textContent.includes('산불이 기록'),{},{timeout:6000})
 await btn('일시정지').click()
 const b=await snap(),tick=b.tick
 assert.equal(b.climate.eventCell,from);b.climate.eventCell=to
 await load(b)
 await btn('재생').click()
 await page.waitForFunction(()=>document.querySelector('.scene-caption').textContent.includes('홍수 관측'),{},{timeout:18000})
 await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='2.5×')
 await page.waitForTimeout(1800)
 await btn('일시정지').click()
 const live=await snap()
 const canvas=page.locator('.planet-map')
 await canvas.click()
 const focused=await page.locator('.coords').textContent()
 return {fileDay:tick,liveDay:live.tick,liveClimate:live.climate.event,liveCell:live.climate.eventCell,from,fromCoord:coordinate(a,from),to,toCoord:coordinate(a,to),focused,stale:focused===coordinate(a,from)}
},{reducedMotion:'reduce'})
assert.equal(out.focused,out.toCoord)
console.log(JSON.stringify(out))
