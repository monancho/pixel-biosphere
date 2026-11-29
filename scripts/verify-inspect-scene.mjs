import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {DEFAULTS} from '../src/core/balance.ts'
import {createWorld,advance} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {coordinate} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

const solar=createWorld({...DEFAULTS,seed:'솔바람',neighborRule:2}), small=createWorld({...DEFAULTS,width:32,height:16,neighborRule:2})
advance(solar,3590);advance(small,3)
const hunt=solar.ledger.details.find(s=>s.kind==='hunt'&&s.tick===3587&&s.cause==='산토끼')
const route=small.ledger.details.find(s=>s.kind==='migration')
assert.equal(hunt.cell,31388);assert.equal(route.cell,68)
const out='.work/inspect-scene'
await mkdir(out,{recursive:true})

await visitBuild(async page=>{
  // 장부를 같은 날에 보관하고, 앱의 재생 상태 프레임은 그대로 자동 관측기에 전달한다.
  await page.addInitScript(()=>{
    const make=URL.createObjectURL.bind(URL), ctx=CanvasRenderingContext2D.prototype
    URL.createObjectURL=b=>make(b.type.startsWith('text/javascript')?new Blob(['self.setInterval=()=>0;\n',b],{type:b.type}):b)
    const draw=ctx.drawImage, begin=ctx.beginPath, move=ctx.moveTo, stroke=ctx.stroke
    ctx.drawImage=function(source,...a){
      if(this.canvas.matches('.planet-map') && source instanceof HTMLCanvasElement && [32,256].includes(source.width) &&
        source.height===source.width/2 && a.length===4 && a[0]<=this.canvas.clientWidth/2 && a[0]+a[2]>this.canvas.clientWidth/2)window.raster=a
      return draw.call(this,source,...a)
    }
    ctx.beginPath=function(){if(this.canvas.matches('.planet-map')&&this.strokeStyle==='#f4df8f')window.corners=[];return begin.call(this)}
    ctx.moveTo=function(x,y){if(this.canvas.matches('.planet-map')&&this.strokeStyle==='#f4df8f')window.corners?.push([x,y]);return move.call(this,x,y)}
    ctx.stroke=function(){
      if(this.canvas.matches('.planet-map')&&this.strokeStyle==='#f4df8f'&&window.corners?.length===4)
        window.marker=[0,1].map(axis=>window.corners.reduce((sum,pt)=>sum+pt[axis],0)/4)
      return stroke.call(this)
    }
  })
  await page.reload();await page.locator('.loading-state').waitFor({state:'hidden'})
  const btn=name=>page.getByRole('button',{name,exact:true}),scene=btn('장면 지점 보기'),auto=btn('자동 관측'),coords=page.locator('.coords')
  assert.equal(await scene.count(),0)
  async function load(world){
    await btn('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(world))})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await page.waitForFunction(t=>document.querySelector('.timeline input').value===String(t)&&document.querySelector('.live-pill').textContent==='일시정지',world.tick)
    await btn('닫기').click()
    assert.equal(await scene.count(),0)
  }
  async function start(){
    if(await auto.getAttribute('aria-pressed')==='true')await auto.click()
    await auto.click();assert.equal(await scene.count(),0)
    await btn('재생').click()
    await page.evaluate(()=>{clearInterval(window.pulse);window.pulse=setInterval(()=>document.querySelector('.speed-select').dispatchEvent(new Event('change')),150)})
  }
  async function waitScene(word){
    await page.waitForFunction(word=>document.querySelector('.scene-caption').textContent.includes(word),word)
    await scene.waitFor()
  }
  async function inspect(world,cell,key){
    const {width,height}=world.settings
    const expected=coordinate(world,cell)
    assert.notEqual(await coords.textContent(),expected)
    await page.locator('.timeline input').focus()
    for(let i=0;i<3 && !(await scene.evaluate(b=>b===document.activeElement));i++)await page.keyboard.press('Tab')
    assert.equal(await scene.evaluate(b=>b===document.activeElement),true)
    const head=page.locator('.inspector .panel-heading'),oldHeight=(await head.boundingBox()).height
    await page.keyboard.press(key)
    await page.waitForFunction(text=>document.querySelector('.coords').textContent===text&&document.activeElement===document.querySelector('.site-name'),expected)
    assert.equal(await scene.count(),0);assert.equal(await auto.getAttribute('aria-pressed'),'true')
    assert.equal((await head.boundingBox()).height,oldHeight)
    await page.waitForFunction(()=>getComputedStyle(document.activeElement).outlineColor==='rgb(212, 231, 171)')
    assert.equal(await page.locator('.scene-caption').isVisible(),false)
    const field=await page.locator('.site-stats dd').first().textContent()
    assert.equal(field,(world.land.temperature[cell]+world.climate.tempDelta).toFixed(1)+' °C')
    const residents=world.animals.map(a=>{
      const dx=Math.abs(a.cell%width-cell%width),dy=Math.floor(a.cell/width)-Math.floor(cell/width)
      return {id:a.id,d:Math.min(dx,width-dx)**2+dy**2}
    }).filter(a=>a.d<=9).sort((a,b)=>a.d-b.d||a.id-b.id).slice(0,3).map(a=>a.id)
    assert.deepEqual(await page.locator('.animal-row').evaluateAll(rows=>rows.map(r=>Number(r.dataset.id))),residents)
    // 선택 사각형의 네 모서리와 지도 래스터에서 독립적으로 실제 칸을 읽는다.
    await page.waitForFunction(({width,height,cell})=>{
      const [left,top,pw,ph]=window.raster,[x,y]=window.marker
      const col=(Math.floor((x-left)/pw*width)%width+width)%width
      const canvas=document.querySelector('.planet-map')
      return x>=0&&y>=0&&x<canvas.clientWidth&&y<canvas.clientHeight&&Math.floor((y-top)/ph*height)*width+col===cell
    },{width,height,cell})
    console.log(JSON.stringify({tick:world.tick,cell,expected,field,residents,key}))
  }

  await load(solar);await start()
  const old=await coords.textContent()
  await waitScene('산토끼에 대한 사냥')
  assert.equal(await coords.textContent(),old)
  for(const width of [320,390,980,1440,390]){
    await page.setViewportSize({width,height:width<500?844:900})
    const head=await page.locator('.inspector .panel-heading').boundingBox(),b=await scene.boundingBox()
    assert.ok(b.width>=24&&b.height>=24&&b.x>=head.x&&b.x+b.width<=head.x+head.width+1)
  }
  await page.screenshot({path:out+'/hunt-before.png'})
  await inspect(solar,hunt.cell,'Enter')
  await page.screenshot({path:out+'/hunt-after.png'})
  await page.waitForTimeout(1200)
  assert.equal(await scene.count(),0);assert.equal(await coords.textContent(),coordinate(solar,hunt.cell))

  await page.setViewportSize({width:320,height:844})
  await load(small)
  await page.locator('.planet-map').click({position:{x:43,y:54}})
  const manualSite=await coords.textContent()
  await start();await waitScene('순록이 계절 이동')
  assert.equal(await coords.textContent(),manualSite)
  await inspect(small,route.cell,'Space')
  await load(small);await start();await waitScene('순록이 계절 이동')
  await page.waitForFunction(()=>document.querySelector('.scene-caption').textContent.includes('행성 전체'))
  assert.equal(await scene.count(),0)
  await load(small);await start();await waitScene('순록이 계절 이동')
  await page.locator('.timeline input').evaluate(e=>{e.value='2';e.dispatchEvent(new Event('change'))})
  await page.waitForFunction(()=>document.querySelector('.timeline input').value==='2'&&document.querySelector('.live-pill').textContent==='일시정지')
  assert.equal(await scene.count(),0)
  await load(small);await start();await waitScene('순록이 계절 이동')
  const noSignal=structuredClone(small);noSignal.ledger.details=[]
  await load(noSignal)
  assert.equal(await page.locator('.scene-caption').textContent(),'')
},{directory:process.argv[2]||'dist',viewport:{width:390,height:844},reducedMotion:'reduce'})
