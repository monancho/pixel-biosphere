import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {DEFAULTS} from '../src/core/balance.ts'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {coordinate,dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

const [folder='.work/plant-cover',directory='dist']=process.argv.slice(2)
await mkdir(folder,{recursive:true})
// 같은 지도색이었던 해오름의 두 칸은 이전 규칙의 자연 관측이다.
const world=createWorld({...DEFAULTS,seed:'해오름',neighborRule:1})
advance(world,1065)
const {width,height}=world.settings
const colors=['#c2ab83','#b1bd7c','#7d9d5a','#517a50','#295342']
for(const screen of [390,980]){
  const findings=await visitBuild(async page=>{
    const map=page.locator('.planet-map'),layer=page.getByLabel('지도 레이어')
    const button=name=>page.getByRole('button',{name,exact:true})
    async function open(w){
      await button('설정').click()
      await page.locator('input[type=file]').setInputFiles({name:'해오름.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
      await page.waitForFunction(day=>document.querySelector('.world-date').textContent===day,dateLabel(w.tick))
      await button('닫기').click()
    }
    await open(world)
    await layer.selectOption('식생')
    await page.getByLabel('그래프 지표').selectOption('육지 식생')
    const entries=page.locator('.map-legend .legend-item')
    assert.deepEqual(await entries.allTextContents(),['0%','25%','50%','75%','100%'])
    const swatches=await entries.locator('.swatch').evaluateAll(inks=>inks.map(ink=>
      '#'+ink.style.backgroundColor.match(/\d+/g).map(s=>Number(s).toString(16).padStart(2,'0')).join('')))
    assert.deepEqual(swatches,colors)
    const graph=page.locator('#graphs .series-value')
    assert.deepEqual(await graph.allTextContents(),['22.2%','8.7%'])

    const results=[]
    const select=async cell=>{
      await button('전체 지도 보기').click()
      await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='1×')
      const b=await map.boundingBox(),scale=Math.min(b.width/width,b.height/height)
      const pos={
        x:(b.width-width*scale)/2+(cell%width+.5)*scale,
        y:(b.height-height*scale)/2+(Math.floor(cell/width)+.5)*scale,
      }
      await map.click({position:pos})
      await page.waitForFunction(label=>document.querySelector('.coords').textContent===label,coordinate(world,cell))
      return map.evaluate((canvas,{x,y})=>{
        const px=Math.floor(x*canvas.width/canvas.clientWidth),py=Math.floor(y*canvas.height/canvas.clientHeight)
        const rgba=canvas.getContext('2d').getImageData(px,py,1,1).data
        return '#'+Array.from(rgba.slice(0,3),n=>n.toString(16).padStart(2,'0')).join('')
      },pos)
    }
    for(const [cell,cover,canopy,ink] of [[15663,'57.9%','2%','#6f9257'],[7493,'33.0%','19%','#a0b371']]){
      assert.equal(await select(cell),ink)
      assert.equal(await page.locator('.site-cover').textContent(),'식생 피복 '+cover)
      assert.equal(await page.locator('.site-stats div').filter({hasText:'수관 밀도'}).locator('dd').textContent(),canopy)
      results.push({cell,cover,canopy,ink})
      await page.locator('#map-panel').screenshot({path:join(folder,screen+'-'+cell+'-map.png')})
      await page.locator('.inspector').screenshot({path:join(folder,screen+'-'+cell+'-site.png')})
    }
    for(const water of [1,2,3]){
      const cell=world.land.water.findIndex((v,i)=>v===water && i%width>30 && i%width<200 && Math.floor(i/width)>25 && Math.floor(i/width)<90)
      assert.ok(cell>=0)
      await select(cell)
      const l=world.land
      const cover=1-(1-l.forest[cell])*(1-l.shrub[cell])*(1-l.grass[cell])
      assert.equal(await page.locator('.site-cover').textContent(),'식생 피복 '+(water===3?(cover*100).toFixed(1)+'%':'해당 없음'))
    }
    if(screen===390){
      // 같은 값의 두 열 중 홀수 열은 범례 원색, 짝수 열은 위 행과 대비가 클 때 경계 음영을 쓴다.
      const sample=structuredClone(world)
      advance(sample)
      const cells=colors.map((_,i)=>58*width+42+i*20)
      for(const [i,cell] of cells.entries()){
        for(const at of [cell-width,cell-width+1,cell,cell+1]){
          sample.land.water[at]=0
          sample.land.grass[at]=at>=cell?i/4:1-i/4
          sample.land.forest[at]=sample.land.shrub[at]=0
        }
      }
      await open(sample)
      const edges=['#b49d75','#a3af6e',colors[2],'#436c42','#1b4534']
      const pixels=[]
      for(const [i,cell] of cells.entries()){
        const even=await select(cell),odd=await select(cell+1)
        assert.equal(even,edges[i])
        assert.equal(odd,colors[i])
        pixels.push({percent:i*25,even,odd})
      }
      console.log(JSON.stringify({screen,pixels}))
    }
    return results
  },{directory,viewport:{width:screen,height:screen===390?844:900},reducedMotion:'reduce'})
  console.log(JSON.stringify({screen,findings}))
}
