import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {visitBuild} from './browser-lab.mjs'
import {DEFAULTS} from '../src/core/balance.ts'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'

const [directory='dist',output='.work/scale',mode='verify']=process.argv.slice(2)
assert.ok(mode==='verify'||mode==='baseline')
await mkdir(output,{recursive:true})
const rows=[]
await visitBuild(async page=>{
  await page.addInitScript(()=>{
    const draw=CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage=function(source,...args) {
      if(this.canvas.matches('.planet-map') && source instanceof HTMLCanvasElement && args.length===4 &&
        source.width===window.worldRaster?.width && source.height===window.worldRaster.height){
        window.rasterMeasure={cells:source.width,mapPixels:args[2]}
      }
      return draw.call(this,source,...args)
    }
  })
  await page.reload()
  const button=name=>page.getByRole('button',{name,exact:true})
  await page.locator('.loading-state').waitFor({state:'hidden'})
  if(await page.locator('.auto-toggle').getAttribute('aria-pressed')==='true')await page.locator('.auto-toggle').click()
  async function restore(width,height) {
    await page.evaluate(size=>{window.worldRaster=size;window.rasterMeasure=null},{width,height})
    const w=createWorld({...DEFAULTS,width,height})
    advance(w,45)
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'축척.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await button('닫기').click()
    await page.locator('.planet-map').focus()
    await page.keyboard.press('0')
    await page.waitForFunction(width=>window.rasterMeasure?.cells===width,width)
    await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='1×')
  }
  async function measure(name){
    // 창과 전체화면이 바뀐 뒤 지도와 CSS 막대가 같은 프레임에 정착한 구간을 읽는다.
    await page.waitForTimeout(280)
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const row=await page.evaluate(()=>{
      const scale=document.querySelector('.map-scale'),bar=scale.querySelector('i').getBoundingClientRect()
      const label=scale.querySelector('span').textContent, cells=Number.parseFloat(label)
      const raster=window.rasterMeasure, box=document.querySelector('.zoom-bar').getBoundingClientRect()
      const stage=document.querySelector('.map-stage').getBoundingClientRect()
      return {width:innerWidth,canvas:[stage.width,stage.height],zoom:document.querySelector('.zoom-factor').textContent,label,cells,
        pixels:bar.width,raster,expected:cells*raster.mapPixels/raster.cells,clear:bar.right<box.left && bar.left>=stage.left}
    })
    // 래스터 한 장의 끝을 올림하므로 칸 경계까지의 오차도 막대 길이에 비례한다.
    const tolerance=row.cells/row.raster.cells+.03
    row.accurate=Math.abs(row.pixels-row.expected)<=tolerance
    if(mode==='verify') {
      assert.ok(row.accurate,`${name} 표시 ${row.pixels}, 지도 ${row.expected}`)
      assert.ok(row.pixels>0 && row.pixels<=80.02 && row.clear,name+' 축척 폭')
    }
    rows.push({name,...row})
    await page.locator('.map-stage').screenshot({path:output+'/'+name+'.png'})
  }
  await restore(256,128)
  await measure('처음')
  for(const width of [980,390,320,1440]){
    await page.setViewportSize({width,height:840})
    await measure('창-'+width)
  }
  await button('지도 확대').click()
  await measure('확대')
  await page.setViewportSize({width:390,height:844});await measure('확대-세로')
  await button('지도 전체 화면').click()
  await page.waitForFunction(()=>Boolean(document.fullscreenElement || document.querySelector('.map-panel.expanded')))
  await measure('전체화면')
  await button('지도 전체 화면').click()
  await page.waitForFunction(()=>!document.fullscreenElement && !document.querySelector('.map-panel.expanded'))
  await measure('전체화면-복귀')
  await page.getByLabel('지도 레이어').selectOption('기온')
  await measure('기온')
  await restore(512,256)
  await measure('큰-행성')
  await restore(32,16)
  await page.setViewportSize({width:1440,height:900})
  for(let i=0;i<8;i++)await button('지도 확대').click()
  await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='32×')
  await measure('작은-행성-최대확대')
  if(mode==='verify')assert.ok(rows.at(-1).cells<1)
},{directory,reducedMotion:'reduce'})
await writeFile(output+'/rows.json',JSON.stringify(rows,null,2))
console.log(JSON.stringify({rows:rows.length,accurate:rows.filter(r=>r.accurate).length,clear:rows.filter(r=>r.clear).length,last:rows.at(-1)}))
