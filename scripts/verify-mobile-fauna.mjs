import assert from 'node:assert/strict'
import { createWorld } from '../src/core/engine.ts'
import { DEFAULTS } from '../src/core/balance.ts'
import { encodeSnapshot } from '../src/core/snapshot.ts'
import { visitBuild } from './browser-lab.mjs'

const width = 32, height = 16
const world = createWorld({ ...DEFAULTS, width, height })
const animal = (id, species, x, y) => ({ ...world.animals[0], id, species, cell: y * width + x })
const row = Array.from({ length: 6 }, (_, i) => animal(i + 1, i, 12 + i, 8))
const poles = [animal(7, 0, 0, 0), animal(8, 1, 31, 0), animal(9, 2, 0, 15), animal(10, 3, 31, 15)]
const second = animal(11, 4, 12, 8)
world.nextId = 12
world.ledger.details = [{ tick: 0, kind: 'birth', cell: 8 * width + 18, species: 2, amount: 1, cause: '번식' }]

const report = await visitBuild(async page => {
  const button = name => page.getByRole('button', { name, exact: true })
  const map = page.locator('.planet-map'), layer = page.getByLabel('지도 레이어')
  const settle = () => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))))
  async function load(animals) {
    world.animals = animals
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({ name:'관측.json', mimeType:'application/json', buffer:Buffer.from(encodeSnapshot(world)) })
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await button('닫기').click()
    await settle()
  }
  async function dimensions(w, h) {
    await map.evaluate((el, [w,h]) => { el.style.width = w + 'px'; el.style.height = h + 'px' }, [w,h])
    await page.waitForFunction(([w,h]) => { const c = document.querySelector('.planet-map'); return c.width === w && c.height === h }, [w,h])
    await settle()
    assert.deepEqual(await map.evaluate(el => [el.clientWidth,el.clientHeight]), [w,h])
  }
  async function sample() {
    return await map.evaluate(el => ({ marks:window.symbolAudit.marks, detail:window.symbolAudit.detail, png:el.toDataURL() }))
  }
  await page.addInitScript(() => {
    const proto = CanvasRenderingContext2D.prototype, fill = proto.fillRect, draw = proto.drawImage
    const audit = window.symbolAudit = { marks:[], detail:0 }
    proto.fillRect = function(...args) {
      if (this.canvas.matches('.planet-map') && this.fillStyle === '#203444') { audit.marks = []; audit.detail = 0 }
      return fill.apply(this,args)
    }
    proto.drawImage = function(source,...args) {
      if (this.canvas.matches('.planet-map') && args.length === 8) {
        if (source instanceof HTMLCanvasElement && source.width === 48 && source.height === 8) {
          audit.marks.push([args[0] / 8,...args.slice(4)])
        }
        if (source instanceof HTMLImageElement) audit.detail++
      }
      return draw.call(this,source,...args)
    }
  })
  await page.reload()
  await page.locator('.loading-state').waitFor({state:'hidden'})
  await load([...row,...poles])
  await dimensions(160,80)
  assert.equal((await sample()).marks.length, 0, '세계 전체에는 중간 기호를 붙이지 않는다.')
  await button('지도 확대').click() // 1.6배
  await settle()
  const single = await sample()
  assert.deepEqual(single.marks, row.map((a,i) => [a.species,48 + i * 8,40,8,8]))
  await load([second,...poles,...row])
  const crowded = await sample()
  assert.deepEqual(crowded.marks.map(m => m[0]).sort(), [0,1,2,3,4,5])
  assert.notEqual(crowded.png, single.png, '한 셀에 여러 마리가 있으면 겹침 표시가 보인다.')
  await load([...row,...poles,second])
  assert.equal((await sample()).png,crowded.png, '같은 개체 집합의 순서가 달라져도 대표와 겹침 표시가 같다.')
  await page.waitForTimeout(450)
  assert.equal((await sample()).png,crowded.png, '일시정지한 실루엣은 재생 시간에 따라 흔들리지 않는다.')
  await button('재생').click()
  await page.waitForFunction(() => Number(document.querySelector('.timeline input').value) >= 2)
  assert.ok((await sample()).marks.length > 0, '모션 감소 설정으로 재생 중인 개체도 그린다.')
  await load([...row,...poles,second])
  for (const name of ['기온','강수','바이옴','식생','개체 밀도','비옥도']) {
    await layer.selectOption(name); await settle()
    assert.equal((await sample()).marks.length,0,name)
  }
  await layer.selectOption('지형'); await settle()
  assert.equal((await sample()).png,crowded.png)
  await dimensions(78,39)
  assert.equal((await sample()).marks.length,0,'3.9px')
  await dimensions(80,40)
  assert.deepEqual((await sample()).marks.map(m => m[3]),Array(6).fill(4),'4px')
  const cellPixels = () => map.evaluate(el => {
    const ctx = el.getContext('2d')
    return Array.from({length:7}, (_, i) => [...ctx.getImageData(24 + i * 4,20,4,4).data])
  })
  const occupied = await cellPixels()
  await load([])
  const empty = await cellPixels()
  for (let i=0;i<6;i++) assert.notDeepEqual(occupied[i],empty[i],'4px에서 보이는 종 ' + i)
  assert.deepEqual(occupied[6],empty[6],'출생 기록만 있는 칸의 픽셀')
  assert.equal((await sample()).marks.length,0)
  await load([...row,...poles,second])
  await dimensions(178,89)
  assert.deepEqual((await sample()).marks.map(m => m[3]),Array(6).fill(8),'8.9px')
  await dimensions(180,90)
  await page.waitForFunction(() => window.symbolAudit.detail > 0)
  assert.equal((await sample()).marks.length,0,'9px에서 상세 스프라이트로 교체한다.')
  await dimensions(160,80)
  await map.focus()
  for (const key of ['ArrowLeft','ArrowLeft','ArrowUp','ArrowUp']) await page.keyboard.press(key)
  await settle()
  const north = (await sample()).marks.filter(m => m[2] === 0)
  assert.deepEqual(north.map(m => m[0]).sort(), [0,1])
  assert.equal(Math.abs(north[0][1] - north[1][1]),8,'북쪽 경도 이음새')
  for (let i=0;i<3;i++) await page.keyboard.press('ArrowDown')
  await settle()
  const south = (await sample()).marks.filter(m => m[2] === 72)
  assert.deepEqual(south.map(m => m[0]).sort(), [2,3])
  assert.equal(Math.abs(south[0][1] - south[1][1]),8,'남쪽 경도 이음새')
  return {species:row.length, north, south}
},{viewport:{width:390,height:844},reducedMotion:'reduce'})
console.log(JSON.stringify(report))
