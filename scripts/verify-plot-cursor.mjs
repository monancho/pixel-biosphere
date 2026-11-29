import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {DEFAULTS,STORY} from '../src/core/balance.ts'
import {dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

const folder=process.argv[2] || '.work/plot-cursor'
await mkdir(folder,{recursive:true})
// 3439일 마지막 순록과 이를 담은 3450일 표본의 원본 궤적이다.
const first=createWorld({...DEFAULTS,neighborRule:1})
advance(first,3438)
assert.deepEqual(first.animals.filter(a=>a.species===1).map(a=>[a.id,a.cell]),[[4278,7110]])
advance(first)
assert.equal(first.animals.some(a=>a.species===1),false)
assert.ok(first.ledger.details.some(s=>s.tick===3439 && s.kind==='death' && s.species===1 && s.cell===7110 && s.cause==='포식'))
advance(first,3480-first.tick)
const world=structuredClone(first)
advance(world,120)
const days=[3420,3435,3450]
const sparse=structuredClone(world)
sparse.history=sparse.history.filter(s=>[0,30,150,...days,3585,3600].includes(s.tick))
const legacy=JSON.parse(encodeSnapshot(sparse))
delete legacy.state.routes
legacy.state.chronicle=legacy.state.chronicle.filter(e=>e.kind!=='migration-route')

const readings=await visitBuild(async(page,browser)=>{
  const graph=page.locator('#graphs'), slider=graph.getByRole('slider'), values=graph.locator('.series-value')
  const caption=graph.locator('.plot-readout'), metric=page.getByLabel('그래프 지표')
  const button=name=>page.getByRole('button',{name,exact:true})
  const touch=await browser.newCDPSession(page)
  await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true})
  const load=async(file)=>{
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'솔바람.json',mimeType:'application/json',buffer:Buffer.from(file)})
    await page.waitForFunction(()=>!document.querySelector('.storage-controls button:last-of-type').disabled &&
      document.querySelector('.toast').textContent==='관측 파일을 열었습니다.')
    await button('닫기').click()
  }
  const daysRead=[]
  const dimensions=async()=>{await slider.scrollIntoViewIfNeeded();return slider.boundingBox()}
  const touchX=async x=>{
    const box=await dimensions(),point={x:box.x+x,y:box.y+box.height*.6}
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]})
    await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  const tickX=async(day,hist)=>{
    const box=await dimensions()
    return 44+(box.width-52)*(day-hist[0].tick)/Math.max(1,hist.at(-1).tick-hist[0].tick)
  }
  const assertSample=async(s,selected=true)=>{
    assert.match(await caption.innerText(),new RegExp((selected?'선택':'최신')+' 표본 · '+dateLabel(s.tick)))
    const expected=s.pop.map(v=>v.toLocaleString('ko'))
    assert.deepEqual(await values.allTextContents(),expected)
    assert.ok((await slider.getAttribute('aria-valuetext')).includes(dateLabel(s.tick)))
  }
  const worldView=async()=>({
    date:await page.locator('.world-date').textContent(),coords:await page.locator('.coords').textContent(),
    zoom:await page.locator('.zoom-factor').textContent(),map:createHash('sha256').update(
      await page.locator('.planet-map').evaluate(c=>c.toDataURL())).digest('hex'),
  })
  for(const [w,file] of [[first,encodeSnapshot(first)],[world,encodeSnapshot(world)],[sparse,JSON.stringify(legacy)]]){
    await load(file);await metric.selectOption('종별 개체 수')
    await assertSample(w.history.at(-1),false)
    const before=await worldView()
    await touchX(await tickX(3420,w.history))
    for(const [i,day] of days.entries()){
      if(i===1)await button('다음 표본').click()
      if(i===2)await slider.press('ArrowRight')
      const s=w.history.find(sample=>sample.tick===day)
      await assertSample(s)
      assert.equal(s.pop[1],2-i)
      daysRead.push([w.tick,w.history.length,day,s.pop[1]])
      if(w===world){
        await graph.screenshot({path:folder+'/선택-'+day+'.png'})
        if(i===1)await slider.evaluate(c=>{window.cursorPixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data})
      }
    }
    await slider.press('ArrowLeft')
    const sample=w.history.find(s=>s.tick===3435)
    await assertSample(sample)
    for(const [mode,expected] of [['바이옴 면적',sample.biomes.map(v=>v.toLocaleString('ko')+'칸')],['평균 기온',[sample.temp.toFixed(1)+'°']],['평균 강수',[(sample.rain*100).toFixed(1)+'%']]]){
      await metric.selectOption(mode);assert.deepEqual(await values.allTextContents(),expected)
    }
    await metric.selectOption('종별 개체 수');await assertSample(sample)
    const hide=button('순록')
    await hide.press('Space');assert.equal(await hide.getAttribute('aria-pressed'),'false')
    await hide.press('Space');await assertSample(sample)
    await slider.press('Home');await assertSample(w.history[0])
    await slider.press('End');await assertSample(w.history.at(-1),false)
    assert.deepEqual(await worldView(),before)
    if(w===world){
      await graph.screenshot({path:folder+'/최신.png'})
      const columns=await slider.evaluate(c=>{
        const a=window.cursorPixels,b=c.getContext('2d').getImageData(0,0,c.width,c.height).data
        const changed=[]
        for(let x=0;x<c.width;x++){
          let count=0
          for(let y=0;y<c.height;y++){
            const i=(y*c.width+x)*4
            if(b[i+3]===0 && a[i+3]>25 && Math.abs(a[i]-220)<5 && Math.abs(a[i+1]-233)<5 && Math.abs(a[i+2]-201)<5)count++
          }
          if(count)changed.push([x,count])
        }
        return changed
      })
      const x=await tickX(3435,w.history)
      assert.ok(columns.length && columns.every(([col])=>Math.abs(x-col)<2) && columns.some(([,n])=>n>30),JSON.stringify(columns))
      await writeFile(folder+'/cursor-pixels.json',JSON.stringify({x,columns}))
    }
  }
  // 150·3420일 사이에 실제 표본이 없는 파일. 양 끝의 시간 거리로 고른다.
  for(const [day,pick] of [[1700,150],[1900,3420]]){
    await touchX(await tickX(day,sparse.history));await assertSample(sparse.history.find(s=>s.tick===pick))
  }
  const duplicate=structuredClone(sparse)
  const twin=structuredClone(duplicate.history[4])
  twin.pop[1]=17;duplicate.history.splice(5,0,twin)
  await load(encodeSnapshot(duplicate));await assertSample(duplicate.history.at(-1),false)
  await touchX(await tickX(3435,duplicate.history))
  await assertSample(duplicate.history[4]);await slider.press('ArrowRight');await assertSample(twin)
  assert.match(await caption.innerText(),/표본 6$/)
  for(const width of [320,390,1440]){
    await page.setViewportSize({width,height:844})
    const bounds=await graph.locator('.plot-controls').evaluate(el=>[...el.children].map(node=>{const b=node.getBoundingClientRect();return [b.left,b.right,b.height]}))
    for(const [i,[left,right,height]] of bounds.entries()){
      assert.ok(left>=0 && right<=width && (i===0 || (height>=24 && left>=bounds[i-1][1])))
    }
    await graph.screenshot({path:folder+'/레이아웃-'+width+'.png'})
  }
  await page.setViewportSize({width:390,height:844})
  const empty=structuredClone(sparse)
  empty.history=[]
  await load(encodeSnapshot(empty));assert.equal(await slider.getAttribute('aria-disabled'),'true')
  assert.ok(await caption.isHidden());assert.deepEqual(await values.allTextContents(),Array(6).fill('—'))
  empty.history=[twin];await load(encodeSnapshot(empty));await assertSample(twin,false)
  assert.ok(await button('이전 표본').isDisabled());assert.ok(await button('다음 표본').isDisabled())
  await slider.press('Home');await assertSample(twin);await button('최신으로').click();await assertSample(twin,false)

  const retained=structuredClone(world)
  retained.history=Array.from({length:STORY.maxHistory},(_,i)=>({...structuredClone(twin),tick:i<8?10:30+i,pop:[100+i,20+i,0,0,0,0]}))
  await load(encodeSnapshot(retained))
  await slider.press('Home')
  for(let i=0;i<5;i++)await slider.press('ArrowRight')
  await assertSample(retained.history[5])
  // 64배속에서 앞의 동날짜 표본만 빠지는 순간과 선택 표본까지 만료되는 순간을 기록한다.
  await graph.evaluate(el=>{
    window.expiration=[]
    new MutationObserver(()=>window.expiration.push([Number(document.querySelector('.timeline input').value),
      el.querySelector('.plot-readout').textContent,el.querySelectorAll('.series-value')[1].textContent]))
      .observe(el.querySelector('.plot-readout'),{subtree:true,childList:true})
  })
  await page.getByLabel('재생 속도').selectOption('64')
  await button('재생').click()
  await page.waitForFunction(()=>document.querySelector('.plot-span').textContent.includes('보관 기간이 끝났습니다.'))
  await button('일시정지').click()
  const trace=await page.evaluate(()=>window.expiration)
  assert.ok(trace.some(([tick,label,n])=>tick>=3615 && tick<3690 && label.includes(dateLabel(10)) && n==='25'),JSON.stringify(trace))
  assert.ok(trace.some(([tick,label])=>tick>=3690 && label.includes('최신 표본')),JSON.stringify(trace))
  await slider.press('Home')
  const range=page.getByLabel('관측 시점 되감기')
  await range.evaluate(el=>{el.value='3600';el.dispatchEvent(new Event('change',{bubbles:true}))})
  await page.waitForFunction(()=>document.querySelector('.world-date').textContent==='11년 1일' &&
    document.querySelector('.live-pill').textContent==='일시정지')
  await assertSample(retained.history.at(-1),false)
  return {daysRead,trace}
},{viewport:{width:390,height:844},reducedMotion:'reduce'})
await writeFile(folder+'/results.json',JSON.stringify(readings,null,2))
console.log(JSON.stringify(readings))
