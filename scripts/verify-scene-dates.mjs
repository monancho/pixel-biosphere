import assert from 'node:assert/strict'
import {DEFAULTS} from '../src/core/balance.ts'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {coordinate,dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

// 61일 순록 이동과 구파일의 4일 사냥은 이전 규칙의 실제 목격이다.
const real=createWorld({...DEFAULTS,neighborRule:1})
advance(real,61)
const first=structuredClone(real.ledger.details.find(s=>s.kind==='migration'))
advance(real,10)
const group=real.ledger.details.find(s=>s.kind==='migration'&&s.cause===first.cause)
assert.equal(group.cell,first.cell);assert.equal(group.tick,61);assert.ok(group.amount>first.amount)

function fixture(day,signal){
  const w=createWorld({...DEFAULTS,width:64,height:32,species:Array(6).fill(false)})
  advance(w,day)
  Object.assign(w.climate,{event:'',eventCell:-1,eventUntil:0})
  w.ledger.details=signal?[signal]:[]
  return w
}
const fire={kind:'fire',cell:1042,species:-1,amount:1,cause:'번개'}
const birth={kind:'birth',cell:1063,species:0,amount:2,cause:'출생'}
const ongoing=fixture(360)
Object.assign(ongoing.climate,{event:'홍수',eventCell:1039,eventUntil:380})
// 날짜 저장 전 코어 1d0dfb4에서 기본 솔바람을 4일 실행해 얻은 실제 신호를 v1 파일에 담는다.
const legacy=createWorld({...DEFAULTS,neighborRule:1});advance(legacy,4)
legacy.ledger.details=[{kind:'hunt',cell:28059,species:3,amount:12,cause:'산토끼'}]
const cases=[
  [real,group.cell,'1년 62일 첫 목격 · 55.5°N · 12.0°W · 순록이 계절 이동을 기록한 지점입니다.'],
  [fixture(0,{...birth,tick:0}),birth.cell,'1년 1일 첫 목격 · 2.8°S · 42.2°E · 새끼가 태어난 지점입니다.'],
  [fixture(360,{...fire,tick:359}),fire.cell,'1년 360일 첫 목격 · 2.8°S · 75.9°W · 산불이 기록된 지점입니다.'],
  [fixture(360,{...birth,tick:360}),birth.cell,'2년 1일 첫 목격 · 2.8°S · 42.2°E · 새끼가 태어난 지점입니다.'],
  [legacy,28059,'첫 목격일 미기록 · 64.0°S · 38.7°E · 산토끼에 대한 사냥이 기록된 지점입니다.'],
  [fixture(360,fire),fire.cell,'첫 목격일 미기록 · 2.8°S · 75.9°W · 산불이 기록된 지점입니다.'],
  [ongoing,1039,'2년 1일 관측 당시 진행 중 · 2.8°S · 92.8°W · 홍수 관측 지점을 비춥니다.'],
]

const observed=await visitBuild(async page=>{
  // 날짜 경계를 한 틱씩 고정한다. 재생·배속의 상태 프레임은 실제 Worker와 브리지를 통과한다.
  await page.addInitScript(()=>{
    const make=URL.createObjectURL.bind(URL)
    URL.createObjectURL=blob=>make(blob.type.startsWith('text/javascript')
      ? new Blob(['self.setInterval=()=>0;\n',blob],{type:blob.type}):blob)
  })
  await page.reload()
  await page.locator('.loading-state').waitFor({state:'hidden'})
  const button=name=>page.getByRole('button',{name,exact:true})
  const readings=[]
  for(const [world,cell,expected] of cases){
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(world))})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await page.waitForFunction(t=>document.querySelector('.timeline input').value===String(t)&&
      document.querySelector('.live-pill').textContent==='일시정지',world.tick)
    await button('닫기').click()
    const auto=button('자동 관측')
    if(await auto.getAttribute('aria-pressed')==='true')await auto.click()
    await auto.click()
    await button('재생').click()
    for(const speed of ['2','1','2','1']){
      await page.waitForTimeout(325)
      await page.getByLabel('재생 속도').selectOption(speed)
    }
    const caption=await page.locator('.scene-caption').textContent()
    assert.equal(caption,expected)
    assert.equal(await page.locator('.world-date').textContent(),dateLabel(world.tick))
    await page.locator('.planet-map').click()
    assert.equal(await page.locator('.coords').textContent(),coordinate(world,cell))
    readings.push({tick:world.tick,cell,caption})
  }
  return readings
},{reducedMotion:'reduce'})
console.log(JSON.stringify(observed))
