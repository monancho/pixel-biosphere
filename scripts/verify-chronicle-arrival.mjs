import assert from 'node:assert/strict'
import {DEFAULTS} from '../src/core/balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { decodeSnapshot, encodeSnapshot } from '../src/core/snapshot.ts'
import { coordinate, dateLabel } from '../src/ui/pixels.ts'
import { visitBuild } from './browser-lab.mjs'

// 1000일 가뭄 종료와 개체 #269의 당시 위치를 재현한다.
const world = createWorld({...DEFAULTS,neighborRule:1})
advance(world, 1000)
const formerCell = world.animals.find(a => a.id === 269).cell
advance(world, 150)
const canonical = encodeSnapshot(world)
const subject = world.animals.find(a => a.id === 269)
assert.ok(subject && subject.cell !== formerCell)
const drought = world.chronicle.find(entry => entry.tick === 1000 && entry.title === '가뭄 종료')
const other = world.chronicle.findLast(entry => entry.tick < 1000 && entry.cell >= 0 && entry.cell !== drought.cell)
assert.ok(drought && other)
world.animals[0].energy -= 0.25
const different = encodeSnapshot(world)
assert.equal(decodeSnapshot(different).tick, world.tick)

console.log(await visitBuild(async page => {
  const button = name => page.getByRole('button', { name, exact:true })
  const event = e => page.locator('.log-entry').filter({hasText:e.title}).filter({hasText:dateLabel(e.tick)}).first()
  const value = () => page.evaluate(() => ({
    day: document.querySelector('.world-date').textContent,
    site: document.querySelector('.coords').textContent,
    zoom: document.querySelector('.zoom-factor').textContent,
  }))
  const tracking = page.locator('.tracking-state')
  const trackedRow = page.locator('.animal-row[data-id="269"]')
  const waitAt = tick => page.waitForFunction(date =>
    document.querySelector('.world-date').textContent === date &&
    document.querySelector('.live-pill').textContent === '일시정지', dateLabel(tick))
  async function open(file) {
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({
      name:'관측.json', mimeType:'application/json', buffer:Buffer.from(file),
    })
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await button('닫기').click()
    await waitAt(world.tick)
    await button('전체 지도 보기').click()
    await page.waitForFunction(() => document.querySelector('.zoom-factor').textContent === '1×')
    await button('지도 확대').click()
    await page.locator('.planet-map').click({position:{x:210,y:155}})
    return value()
  }
  async function begin(e) {
    await event(e).click()
    await page.waitForFunction(() => document.querySelector('.live-pill').textContent === '복원 중')
  }

  // 시드가 다른 허용 파일은 날짜·선택·배율을 모두 지킨다.
  const before = await open(different)
  await begin(drought)
  assert.deepEqual(await value(), before)
  await page.locator('#worker-error').waitFor()
  assert.match(await page.locator('#worker-error').textContent(), /파일과 시드의 과거가 달라/)
  await waitAt(world.tick)
  assert.deepEqual(await value(), before)
  await event(drought).press('Enter')
  await page.waitForFunction(() => document.querySelector('#worker-error').textContent.includes('가장 이른 날'))
  assert.deepEqual(await value(), before)

  // 원점을 확인할 수 없는 두 번째 요청이 이미 시작한 유효한 복원도 취소한다.
  await page.getByLabel('재생 속도').selectOption('64')
  await button('재생').click()
  await page.waitForFunction(() => Number(document.querySelector('.timeline input').value) >= 1280)
  await button('일시정지').click()
  await page.waitForFunction(() => document.querySelector('.live-pill').textContent === '일시정지')
  const atPause = await value()
  await page.evaluate(([first, second]) => {
    const rows = [...document.querySelectorAll('.log-entry')]
    for (const date of [first,second]) rows.find(row => row.textContent.includes('가뭄 종료') && row.textContent.includes(date)).click()
  }, [dateLabel(1225),dateLabel(1000)])
  await page.waitForFunction(() => document.querySelector('#worker-error').textContent.includes('가장 이른 날') &&
    document.querySelector('.live-pill').textContent === '일시정지')
  assert.deepEqual(await value(), atPause)

  // 복원이 끝나기 전에 지도에서 직접 고른 칸을 과거 사건이 덮지 않는다.
  await open(canonical)
  await begin(drought)
  await page.locator('.planet-map').click({position:{x:300,y:185}})
  const manual = await value()
  assert.notEqual(manual.site, coordinate(world,drought.cell))
  await waitAt(drought.tick)
  assert.deepEqual(await value(), {...manual,day:dateLabel(drought.tick)})

  // 두 연대기 항목을 빠르게 누르면 나중 요청의 날짜와 장소가 함께 열린다.
  await open(canonical)
  await begin(drought)
  await event(other).press('Enter')
  const target = other.witnessTick ?? other.tick
  await waitAt(target)
  await page.waitForFunction(site => document.querySelector('.coords').textContent === site &&
    document.querySelector('.zoom-factor').textContent === '4×', coordinate(world,other.cell))
  const arrived = await value()

  // 진행 중 같은 설정의 파일로 교체해도 이전 요청의 장소를 가져오지 않는다.
  const prior = await open(canonical)
  await begin(drought)
  await button('설정').click()
  await page.locator('input[type=file]').setInputFiles({
    name:'다른 관측.json', mimeType:'application/json', buffer:Buffer.from(different),
  })
  await page.getByText('관측 파일을 열었습니다.').waitFor()
  await button('닫기').click()
  await waitAt(world.tick)
  assert.deepEqual(await value(), prior)
  // 같은 세계로 이동하는 동안 새로 추적한 ID만 도착일의 실제 위치로 이어진다.
  async function pickAnimal(file) {
    await open(file)
    const map = page.locator('.planet-map')
    // 투영 좌표는 지형 캔버스에 실제 그린 세계 래스터에서 얻는다.
    await map.evaluate(canvas => {
      if (canvas.dataset.probed) return
      canvas.dataset.probed='yes'
      const ctx=canvas.getContext('2d'), draw=ctx.drawImage.bind(ctx)
      ctx.drawImage=(source,...args)=>{
        if(source instanceof HTMLCanvasElement && source.width===256 && source.height===128 && args.length===4){
          const [x,y,width,height]=args
          if(x<canvas.clientWidth/2 && x+width>=canvas.clientWidth/2)
            canvas.dataset.raster=JSON.stringify([x,y,width,height])
        }
        draw(source,...args)
      }
    })
    await button('전체 지도 보기').click()
    await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='1×' &&
      document.querySelector('.planet-map').dataset.raster)
    await map.press('ArrowRight')
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    const [x,y,width,height]=JSON.parse(await map.getAttribute('data-raster'))
    await map.click({position:{x:x+(subject.cell%256+.5)*width/256, y:y+(Math.floor(subject.cell/256)+.5)*height/128}})
    await trackedRow.waitFor()
  }
  await pickAnimal(canonical)
  await begin(drought)
  await trackedRow.click()
  await waitAt(drought.tick)
  assert.match(await tracking.textContent(),/#269/)
  assert.equal((await value()).site,coordinate(world,formerCell))

  await pickAnimal(different)
  await trackedRow.click()
  await begin(drought)
  await page.locator('#worker-error').waitFor()
  await waitAt(world.tick)
  assert.match(await tracking.textContent(),/#269/)
  assert.equal((await value()).site,coordinate(world,subject.cell))
  return {refused:before, manual, arrived, replacement:prior, tracked:[formerCell,subject.cell]}
}, {reducedMotion:'reduce'}))
