import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {dateLabel} from '../src/ui/pixels.ts'
import {DEFAULTS} from '../src/core/balance.ts'
import {visitBuild} from './browser-lab.mjs'

const [folder='.work/plant-history',directory='dist']=process.argv.slice(2)
await mkdir(folder,{recursive:true})
// 공개한 930·990·1065일 가뭄 전후 사진은 이전 솔바람의 표본이다.
const world=createWorld({...DEFAULTS,neighborRule:1}),expected=new Map()
for(let day=0;day<=1065;day++){
  if(day)advance(world)
  if(day<915 || day%15)continue
  let cells=0,cover=0,canopy=0
  for(let i=0;i<world.land.water.length;i++){
    if(world.land.water[i]===1 || world.land.water[i]===2)continue
    cells++
    cover+=1-(1-world.land.grass[i])*(1-world.land.shrub[i])*(1-world.land.forest[i])
    canopy+=world.land.forest[i]
  }
  expected.set(day,[cover,canopy].map(v=>(100*v/cells).toFixed(1)+'%'))
}
const current=encodeSnapshot(world)
assert.deepEqual([930,990,1065].map(day=>expected.get(day)),[
  ['18.3%','8.0%'],['14.1%','7.0%'],['17.1%','7.3%'],
])
const report=await visitBuild(async (page,browser)=>{
  const button=n=>page.getByRole('button',{name:n,exact:true})
  const metric=page.getByLabel('그래프 지표'),panel=page.locator('#graphs'),plot=page.locator('.history-plot')
  async function load(bytes){
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'솔바람.json',mimeType:'application/json',buffer:Buffer.from(bytes)})
    await page.waitForFunction(()=>!document.querySelector('.storage-controls button:last-of-type').disabled &&
      document.querySelector('.toast').textContent==='관측 파일을 열었습니다.')
    await button('닫기').click()
  }
  const read=()=>panel.locator('.series-value').allTextContents()
  const date=()=>page.locator('.world-date').textContent()
  const check=async(day)=>{
    assert.deepEqual(await read(),expected.get(day))
    assert.equal(await date(),dateLabel(1065))
    assert.ok((await plot.getAttribute('aria-valuetext')).includes(dateLabel(day)))
    assert.ok((await panel.locator('#plot-description').textContent()).includes(expected.get(day)[0]))
  }
  await load(current)
  await metric.selectOption('육지 식생')
  const readings=[]
  for(let day=1065;day>=915;day-=15){
    await check(day)
    readings.push([day,...await read()])
    if([930,990,1065].includes(day))await panel.screenshot({path:folder+'/'+day+'.png'})
    if(day>915)await plot.press('ArrowLeft')
  }
  await button('식생 피복').click()
  assert.equal(await button('식생 피복').getAttribute('aria-pressed'),'false')
  assert.ok(!(await panel.locator('#plot-description').textContent()).includes('식생 피복'))
  await button('수관 밀도').click()
  assert.deepEqual(await read(),expected.get(915))
  await button('식생 피복').click()
  await button('수관 밀도').click()
  await button('최신으로').click()
  await check(1065)

  const cdp=await browser.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  await plot.scrollIntoViewIfNeeded()
  const box=await plot.boundingBox(),x=box.x+44+(box.width-52)*990/1065
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:box.y+50}]})
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await check(990)
  await cdp.detach()

  // 0개·1개·같은 날짜의 두 표본이 있는 이전 파일도 저장된 순서로 읽는다.
  const file=JSON.parse(current),last=file.state.history.at(-1)
  file.state.history=[]
  await load(JSON.stringify(file))
  assert.equal(await plot.getAttribute('aria-disabled'),'true')
  assert.deepEqual(await read(),['—','—'])
  file.state.history=[{...last,green:.37,forest:0}]
  await load(JSON.stringify(file))
  assert.deepEqual(await read(),['37.0%','0.0%'])
  file.state.history.push({...last,green:1,forest:.61})
  await load(JSON.stringify(file))
  assert.deepEqual(await read(),['100.0%','61.0%'])
  await plot.press('Home')
  assert.deepEqual(await read(),['37.0%','0.0%'])
  assert.ok((await plot.getAttribute('aria-valuetext')).includes('표본 1'))

  await load(current)
  await page.getByLabel('재생 속도').selectOption('64')
  await button('재생').click()
  await page.waitForFunction(()=>Number(document.querySelector('.timeline input').value)>=1095)
  await button('일시정지').click()
  await page.waitForFunction(()=>document.querySelector('.live-pill').textContent==='일시정지')
  const now=Number(await page.locator('.timeline input').inputValue())
  advance(world,now-world.tick)
  const latest=world.history.at(-1)
  assert.deepEqual(await read(),[latest.green,latest.forest].map(v=>(v*100).toFixed(1)+'%'))
  // 저피복 행성의 0~1% 축에서도 각 높이가 다른 수치를 갖는다.
  const ice=createWorld({...DEFAULTS,seed:'빙원8',width:32,height:16,seaRatio:.9,baseTemp:-15})
  advance(ice,12000)
  assert.ok(Math.max(...ice.history.flatMap(s=>[s.green,s.forest]))<.01)
  await plot.evaluate(c=>{
    const ctx=c.getContext('2d'),draw=ctx.fillText.bind(ctx)
    ctx.fillText=(label,...args)=>{
      if(label.endsWith('%')){
        const labels=JSON.parse(c.dataset.axis??'[]').slice(-3)
        labels.push(label)
        c.dataset.axis=JSON.stringify(labels)
      }
      return draw(label,...args)
    }
  })
  await load(encodeSnapshot(ice))
  const axis=JSON.parse(await plot.getAttribute('data-axis'))
  assert.deepEqual(axis,['1.0%','0.7%','0.3%','0.0%'])
  return {readings,latest:latest.tick,iceAxis:axis}
},{directory,viewport:{width:390,height:844},reducedMotion:'reduce'})
console.log(JSON.stringify(report))
