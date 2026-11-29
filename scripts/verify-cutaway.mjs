import assert from 'node:assert/strict'
import {DEFAULTS} from '../src/core/balance.ts'
import {createHash} from 'node:crypto'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {coordinate,dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

// 솔바람 231일의 자연 발화 전후를 같은 과거에서 비교한다.
const before=createWorld({...DEFAULTS,neighborRule:1});advance(before,230)
const fire=structuredClone(before);advance(fire)
const cell=fire.chronicle.find(e=>e.tick===231 && e.kind==='fire').cell
const changed=structuredClone(fire)
for(let dx=-1;dx<=1;dx++) for(let dy=-1;dy<=1;dy++) changed.land.fire[cell+dx+dy*changed.settings.width]=.9
const result=await visitBuild(async page=>{
  const btn=name=>page.getByRole('button',{name,exact:true})
  const map=page.locator('.planet-map'), cut=page.locator('.cutaway')
  const output=[]
  async function load(w){
    await btn('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'행성.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await page.waitForFunction(d=>document.querySelector('.world-date').textContent===d && document.querySelector('.live-pill').textContent==='일시정지',dateLabel(w.tick))
    await btn('닫기').click()
  }
  const hash=async()=>createHash('sha256').update(Buffer.from(await cut.evaluate(el=>el.toDataURL().split(',')[1]),'base64')).digest('hex')
  async function choose(i){
    const position=await map.evaluate((el,{i,width,height})=>{
      const rect=el.getBoundingClientRect(), k=Math.min(rect.width/width,rect.height/height)
      return {x:(rect.width-width*k)/2+(i%width+.5)*k,y:(rect.height-height*k)/2+(Math.floor(i/width)+.5)*k}
    },{i,width:before.settings.width,height:before.settings.height})
    await map.click({position})
    assert.equal(await page.locator('.coords').textContent(),coordinate(before,i))
  }
  async function checkFrame(note){
    const frame=await hash()
    await choose(cell+1);await choose(cell)
    assert.equal(await hash(),frame,note+'의 즉시 단면과 같은 날짜·셀을 다시 고른 단면')
    output.push({note,date:await page.locator('.world-date').textContent(),hash:frame})
    return frame
  }
  await load(before)
  await btn('전체 지도 보기').click()
  await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='1×')
  await choose(cell)
  const prior=await hash()
  await load(fire)
  const atFire=await checkFrame('자연 발화 파일')
  assert.notEqual(prior,atFire)
  await load(changed)
  assert.notEqual(await checkFrame('동일 날짜·위치의 다른 파일'),atFire)
  await load(fire)
  assert.equal(await checkFrame('원래 파일 다시 열기'),atFire)
  await page.getByLabel('재생 속도').selectOption('64')
  await btn('재생').click()
  await page.waitForFunction(()=>Number(document.querySelector('.timeline input').value)>247)
  await btn('일시정지').click()
  await page.waitForFunction(()=>document.querySelector('.live-pill').textContent==='일시정지')
  await checkFrame('64배속 정지')
  await page.getByLabel('관측 시점 되감기').evaluate((el,tick)=>{
    el.value=String(tick);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))
  },fire.tick)
  await page.waitForFunction(d=>document.querySelector('.world-date').textContent===d && document.querySelector('.live-pill').textContent==='일시정지',dateLabel(fire.tick))
  assert.equal(await checkFrame('발화일 되감기'),atFire)
  return {cell,frames:output}
},{reducedMotion:'reduce'})
console.log(JSON.stringify(result))
