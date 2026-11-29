import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

const [folder='.work/plot-touch',directory='dist']=process.argv.slice(2)
await mkdir(folder,{recursive:true})
const world=createWorld()
advance(world,3600)
const readings=await visitBuild(async(page,browser)=>{
  const cdp=await browser.newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride',{mobile:true,width:390,height:844,screenWidth:390,screenHeight:844,deviceScaleFactor:2})
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  const button=name=>page.getByRole('button',{name,exact:true}), slider=page.locator('.history-plot')
  const load=async w=>{
    await button('설정').evaluate(b=>b.click())
    await page.locator('input[type=file]').setInputFiles({name:'솔바람.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
    await page.waitForFunction(()=>!document.querySelector('.storage-controls button:last-of-type').disabled &&
      document.querySelector('.toast').textContent==='관측 파일을 열었습니다.')
    await button('닫기').evaluate(b=>b.click())
  }
  const box=async()=>{
    await slider.evaluate(el=>scrollBy({top:el.getBoundingClientRect().top-330,behavior:'instant'}))
    return slider.boundingBox()
  }
  const state=()=>page.evaluate(()=>({
    label:document.querySelector('.plot-readout').textContent,value:document.querySelectorAll('.series-value')[1].textContent,
    scroll:scrollY,focus:document.activeElement.getAttribute('aria-label'),dpr:devicePixelRatio,
    date:document.querySelector('.world-date').textContent,site:document.querySelector('.coords').textContent,
    zoom:document.querySelector('.zoom-factor').textContent,pause:document.querySelector('.live-pill').textContent,
  }))
  const mapHash=async()=>createHash('sha256').update(await page.locator('.planet-map').evaluate(c=>c.toDataURL())).digest('hex')
  const dispatch=(type,point)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:point?[point]:[]})
  const at=async()=>{
    const b=await box()
    return {x:b.x+b.width*.45,y:b.y+b.height*.6}
  }
  const move=async(start,dx,dy)=>{
    await dispatch('touchMove',{x:start.x+dx,y:start.y+dy})
    await page.waitForTimeout(25)
  }
  const list=[]
  await load(world)
  const map=await mapHash(),b=await box()
  await dispatch('touchStart',{x:b.x+44+(b.width-52)*3435/3600,y:b.y+50})
  await dispatch('touchEnd')
  for(const pinned of [true,false]){
    if(!pinned)await slider.press('End')
    const start=await at()
    await page.getByLabel('그래프 지표').evaluate(el=>el.focus({preventScroll:true}))
    const before=await state()
    assert.equal(before.dpr,2)
    assert.equal(before.label,pinned?'선택 표본 · '+dateLabel(3435):'최신 표본 · '+dateLabel(3600))
    await slider.evaluate(el=>el.addEventListener('pointercancel',()=>{el.dataset.canceled='yes'},{once:true}))
    await dispatch('touchStart',start)
    await move(start,6,1)
    for(const [dx,dy] of [[7,14],[7,27],[8,56],[7,89],[7,114]])await move(start,dx,dy)
    await dispatch('touchEnd')
    await page.waitForFunction(y=>scrollY<y-50,before.scroll)
    const after=await state()
    list.push({before,after})
    await writeFile(folder+'/scroll.json',JSON.stringify(list,null,2))
    assert.equal(await slider.getAttribute('data-canceled'),'yes')
    await slider.evaluate(el=>delete el.dataset.canceled)
    assert.deepEqual({...after,scroll:before.scroll},before)
    assert.equal(await mapHash(),map)
  }

  // 앞선 세로 제스처의 관성 스크롤이 끝난 뒤 독립적인 가로 제스처를 시작한다.
  const settled=await page.evaluate(()=>new Promise(resolve=>{
    let last=scrollY,still=performance.now()
    const began=still
    function observe(now){
      if(last!==scrollY){last=scrollY;still=now}
      if(now-still>=200)resolve(true)
      else if(now-began>5000)resolve(false)
      else requestAnimationFrame(observe)
    }
    requestAnimationFrame(observe)
  }))
  assert.ok(settled,'세로 관성 스크롤이 끝나야 가로 스크롤 검사를 시작할 수 있습니다.')
  const start=await at(),scroll=await page.evaluate(()=>scrollY)
  await dispatch('touchStart',start)
  await move(start,60,1)
  const preview=await state()
  assert.ok(preview.label.startsWith('선택 표본'))
  await move(start,b.x+b.width+8-start.x,1)
  await dispatch('touchEnd')
  const outside=await state()
  assert.equal(outside.label,'선택 표본 · '+dateLabel(3600))
  assert.equal(outside.scroll,scroll)
  assert.equal(await mapHash(),map)

  // 미리보기가 떠 있는 사이 새 표본이 생기면 취소 뒤에도 최신 날짜를 따라간다.
  await slider.press('End')
  const running=await at()
  await dispatch('touchStart',running);await move(running,30,1)
  await page.getByLabel('재생 속도').selectOption('64')
  await button('재생').evaluate(b=>b.click())
  await page.waitForFunction(()=>Number(document.querySelector('.timeline input').value)>=3645)
  await button('일시정지').evaluate(b=>b.click())
  await page.waitForFunction(()=>document.querySelector('.live-pill').textContent==='일시정지')
  await dispatch('touchCancel')
  const tick=Number(await page.locator('.timeline input').inputValue()),advanced=await state()
  assert.equal(advanced.label,'최신 표본 · '+dateLabel(Math.floor(tick/15)*15))

  // 같은 날짜의 다른 파일을 연 뒤 예전 포인터가 취소되거나 놓여도 새 파일의 표본을 건드리지 않는다.
  const replacement=structuredClone(world)
  replacement.history.at(-1).pop[1]=37
  for(const finish of ['touchCancel','touchEnd']){
    await load(world)
    await slider.press('Home')
    const point=await at()
    await dispatch('touchStart',point);await move(point,35,1)
    await load(replacement)
    await dispatch(finish)
    const swapped=await state()
    assert.equal(swapped.label,'최신 표본 · '+dateLabel(3600))
    assert.equal(swapped.value,'37')
  }
  return {scroll:list,preview:preview.label,outside:outside.label,latestAfterCancel:advanced.label}
},{directory,viewport:{width:390,height:844},reducedMotion:'reduce'})
await writeFile(folder+'/results.json',JSON.stringify(readings,null,2))
console.log(JSON.stringify(readings))
