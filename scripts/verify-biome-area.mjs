import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {DEFAULTS} from '../src/core/balance.ts'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

const [folder='.work/biome-area', directory='dist']=process.argv.slice(2)
await mkdir(folder,{recursive:true})
const seeds=['솔바람','달여울','은모래','해오름','철새곶']
const rows=[]
const cases=seeds.map(seed=>{
  const w=createWorld({...DEFAULTS,seed}), totals=[0,0,0,0]
  for(const [cell,water] of w.land.water.entries()){
    totals[water]++
    assert.equal(w.land.biome[cell]===0,water===1 || water===2,seed+' '+cell)
  }
  const [,sea,lake,river]=totals,group=w.history[0].biomes[0]
  assert.equal(group,sea+lake)
  assert.ok(lake>0 && river>0)
  rows.push({seed,sea,lake,river,group})
  return w
})

const results=await visitBuild(async(page,browser)=>{
  const cdp=await browser.newCDPSession(page)
  const metric=page.getByLabel('그래프 지표'), layer=page.getByLabel('지도 레이어')
  const graph=page.locator('#graphs'), series=graph.locator('.series-value'), summary=graph.locator('#plot-description')
  const button=name=>page.getByRole('button',{name,exact:true})
  const short='바다·호수',group=button(short)
  await metric.selectOption('바이옴 면적')
  await layer.selectOption('바이옴')
  assert.equal(await metric.inputValue(),'바이옴 면적')
  assert.equal(await metric.locator('option:checked').innerText(),'바이옴 면적 (칸)')
  assert.equal(await page.locator('.map-legend .legend-item').first().innerText(),short)
  async function load(w){
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
    await page.waitForFunction(()=>!document.querySelector('.storage-controls button:last-of-type').disabled &&
      document.querySelector('.toast').textContent==='관측 파일을 열었습니다.')
    await button('닫기').click()
    await page.waitForFunction(t=>document.querySelector('.timeline input').value===String(t) &&
      document.querySelector('.live-pill').textContent==='일시정지',w.tick)
  }
  async function verify(sample){
    const expected=sample.biomes.map(v=>v.toLocaleString('ko')+'칸')
    assert.deepEqual(await series.allTextContents(),expected)
    assert.ok((await summary.textContent()).includes(short+' '+expected[0]))
    const tree=await cdp.send('Accessibility.getFullAXTree')
    const chip=tree.nodes.find(n=>n.role?.value==='button' && n.name?.value===short)
    assert.equal(chip?.description?.value,expected[0])
    const slider=tree.nodes.find(n=>n.role?.value==='slider' && n.name?.value==='바이옴 면적 그래프 표본')
    assert.ok(slider?.description?.value.includes(short+' '+expected[0]))
    assert.ok(slider.description.value.includes(dateLabel(sample.tick)+' 기준'))
    return {tick:sample.tick,value:expected[0],description:chip.description.value}
  }
  for(const w of cases){await load(w);await verify(w.history[0])}
  const world=cases[0]
  advance(world,180)
  const present=world.history.at(-1),past=world.history.find(s=>s.biomes.some((n,i)=>n!==present.biomes[i]))
  assert.ok(past)
  await load(world);await verify(present)
  const slider=graph.locator('.history-plot')
  await slider.press('Home')
  for(let i=0;i<world.history.indexOf(past);i++)await slider.press('ArrowRight')
  const reading=await verify(past)
  await metric.selectOption('육지 식생')
  assert.deepEqual(await series.allTextContents(),[past.green,past.forest].map(v=>(100*v).toFixed(1)+'%'))
  assert.ok((await summary.textContent()).includes('식생 피복 '+(100*past.green).toFixed(1)+'%'))
  await metric.selectOption('바이옴 면적');await verify(past)
  await group.press('Space');assert.equal(await group.getAttribute('aria-pressed'),'false')
  assert.ok(!(await summary.textContent()).includes(short))
  await group.press('Space');await verify(past)
  for(const width of [390,980]){
    await page.setViewportSize({width,height:width===390?844:900})
    const visible=await graph.locator('.series-chip').evaluateAll(nodes=>nodes.every(n=>{
      const r=n.getBoundingClientRect()
      return r.left>=0 && r.right<=innerWidth && n.scrollWidth<=n.clientWidth+1
    }))
    assert.ok(visible)
    await graph.screenshot({path:join(folder,'그래프-'+width+'.png')})
  }
  await page.setViewportSize({width:390,height:844})
  await page.locator('.map-legend').screenshot({path:join(folder,'지도-범례.png')})
  // 가져온 기록의 과거 집계 한 칸을 바꿔, 현재 지도에서 과거 수치를 새로 계산하지 않는지 확인한다.
  const imported=structuredClone(world),first=imported.history[0]
  first.biomes[0]--;first.biomes[1]++
  await load(imported);await slider.press('Home')
  const archived=await verify(first)
  assert.equal(archived.value,'15,986칸')
  await cdp.detach()
  return {readings:rows,past:reading,imported:archived}
},{directory,viewport:{width:390,height:844},reducedMotion:'reduce'})
await writeFile(join(folder,'results.json'),JSON.stringify(results,null,2))
console.log(JSON.stringify(results))
