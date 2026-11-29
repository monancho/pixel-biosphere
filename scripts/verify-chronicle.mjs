import assert from 'node:assert/strict'
import {DEFAULTS} from '../src/core/balance.ts'
import {mkdir} from 'node:fs/promises'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {coordinate,dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

const out=process.argv[2] || '.work/chronicle'
await mkdir(out,{recursive:true})
// 57건 연대기와 810일 목격·899일 판정은 이전 규칙으로 관측한 기록이다.
const near=createWorld({...DEFAULTS,neighborRule:1})
advance(near,2399)
const world=structuredClone(near)
advance(world,1)
assert.equal(world.chronicle.length,57)
assert.ok(near.chronicle.length<world.chronicle.length)
const cold=world.chronicle.find(e=>e.tick===104)
const route=world.chronicle.find(e=>e.tick===899 && e.witnessTick===810)
assert.ok(cold && route)

const result=await visitBuild(async page=>{
  const btn=name=>page.getByRole('button',{name,exact:true})
  const panel=page.locator('#chronicle'), rows=panel.locator('.log-entry')
  const sort=page.getByRole('combobox',{name:'연대기 정렬'})
  const jumpTo=async e=>{
    const row=rows.filter({has:page.getByText(e.title,{exact:true})}).filter({hasText:dateLabel(e.tick)+' '})
    assert.equal(await row.count(),1)
    await row.click()
    const target=e.witnessTick ?? e.tick
    await page.waitForFunction(d=>document.querySelector('.world-date').textContent===d &&
      document.querySelector('.live-pill').textContent==='일시정지',dateLabel(target))
    await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='4×')
    // 양극에서는 지도의 위·아래 경계 때문에 화면 중심과 선택 셀이 다를 수 있다.
    assert.equal(await page.locator('.coords').textContent(),coordinate(world,e.cell))
    return {tick:target,cell:e.cell}
  }
  const load=async state=>{
    await btn('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'솔바람.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(state))})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await page.waitForFunction(d=>document.querySelector('.world-date').textContent===d &&
      document.querySelector('.live-pill').textContent==='일시정지',dateLabel(state.tick))
    await btn('닫기').click()
    await page.waitForFunction(n=>document.querySelectorAll('.log-entry').length===n,state.chronicle.length)
  }
  await load(world)
  const names=world.chronicle.map(e=>e.title)
  const titles=()=>rows.locator('strong').allTextContents()
  assert.deepEqual(await titles(),[...names].reverse())
  await sort.selectOption('earliest')
  assert.deepEqual(await titles(),names)
  await panel.scrollIntoViewIfNeeded()
  await panel.screenshot({path:out+'/earliest.png'})
  const jumps=[await jumpTo(cold)]
  await load(world); jumps.push(await jumpTo(route))
  for(const width of [320,390]){
    await page.setViewportSize({width,height:844})
    await load(world)
    const rects=await panel.locator('.panel-heading').evaluate(node=>{
      const box=el=>{const a=el.getBoundingClientRect();return [a.left,a.right,a.top,a.bottom]}
      return [...node.children].map(box)
    })
    for(const a of rects) assert.ok(a[0]>=0 && a[1]<=width)
    for(const [i,a] of rects.entries()) for(const b of rects.slice(i+1))
      assert.ok(a[1]<=b[0]+1 || b[1]<=a[0]+1 || a[3]<=b[2]+1 || b[3]<=a[2]+1)
  }
  const live=[]
  for(const order of ['latest','earliest']){
    await load(near)
    await sort.selectOption(order)
    await page.getByLabel('재생 속도').selectOption('1')
    await rows.nth(12).evaluate(el=>{
      el.scrollIntoView({block:'center'});el.focus({preventScroll:true})
      window.chronicleAnchor=el
      window.chronicleY=el.getBoundingClientRect().top
    })
    await btn('재생').evaluate(el=>el.click())
    await page.waitForFunction(n=>document.querySelectorAll('.log-entry').length>n,near.chronicle.length)
    await btn('일시정지').evaluate(el=>el.click())
    const witness=await page.evaluate(()=>({
      sameFocus:document.activeElement===window.chronicleAnchor,
      yDelta:window.chronicleAnchor.getBoundingClientRect().top-window.chronicleY
    }))
    assert.ok(witness.sameFocus);assert.ok(Math.abs(witness.yDelta)<=1,JSON.stringify(witness))
    live.push({order,...witness})
  }
  // 같은 날짜·제목·본문을 가진 두 기록과 만료 경계는 의도적으로 구성한 저장본으로 확인한다.
  const cap=structuredClone(near)
  const template=cap.chronicle[0]
  cap.chronicle=Array.from({length:120},(_,i)=>({...template,tick:i<2?0:i,title:i<2?'같은 기록':'실험 기록 '+i}))
  await load(cap)
  assert.equal(await rows.filter({hasText:'같은 기록'}).count(),2)
  await btn('재생').evaluate(el=>el.click())
  await page.waitForFunction(()=>!document.querySelector('#chronicle .log-list').lastElementChild.textContent.includes('실험 기록 119'))
  await btn('일시정지').evaluate(el=>el.click())
  assert.equal(await rows.count(),120)
  assert.equal(await rows.filter({hasText:'같은 기록'}).count(),1)
  const shuffled=structuredClone(world)
  shuffled.chronicle=[world.chronicle[5],world.chronicle[8],world.chronicle[1],world.chronicle[7]]
  await load(shuffled)
  const expected=[...shuffled.chronicle].sort((a,b)=>a.tick-b.tick).map(e=>e.title)
  assert.deepEqual(await titles(),expected)
  await sort.selectOption('latest');assert.deepEqual(await titles(),[...expected].reverse())
  for(const size of [1,0]){
    const copy=structuredClone(world);copy.chronicle=copy.chronicle.slice(0,size)
    await load(copy);assert.equal(await sort.isDisabled(),true)
    assert.equal(await panel.locator('.empty-small').count(),size===0?1:0)
  }
  const extended=structuredClone(world)
  extended.chronicle=Array.from({length:4096},(_,i)=>({...template,tick:0,title:'외부 기록 '+i}))
  await btn('설정').click()
  await page.locator('input[type=file]').setInputFiles({name:'긴 연대기.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(extended))})
  await page.getByText('관측 파일을 열었습니다.').waitFor()
  await btn('닫기').click()
  const pages=page.getByLabel('연대기 표시 범위')
  await pages.waitFor();assert.equal(await rows.count(),120)
  assert.equal(await pages.locator('option').count(),35)
  await pages.selectOption({index:34})
  assert.equal(await rows.count(),16);assert.equal(await rows.last().locator('strong').textContent(),'외부 기록 0')
  await sort.selectOption('earliest')
  assert.equal(await pages.evaluate(el=>el.selectedIndex),0)
  assert.equal(await rows.first().locator('strong').textContent(),'외부 기록 0')
  await load(world)
  assert.equal(await pages.isVisible(),false)
  return {stored:world.chronicle.length,jumps,live,layouts:[320,390],retention:120,extended:4096}
},{reducedMotion:'reduce'})
console.log(JSON.stringify(result))
