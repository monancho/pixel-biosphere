import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {DEFAULTS} from '../src/core/balance.ts'
import {createWorld,advance} from '../src/core/engine.ts'
import {encodeSnapshot,decodeSnapshot} from '../src/core/snapshot.ts'
import {visitBuild} from './browser-lab.mjs'

const [directory='dist',version='after',file]=process.argv.slice(2)
assert.ok(['before','after'].includes(version))
const folder='.work/scene-caption/'+version
await mkdir(folder,{recursive:true})
const w=file?decodeSnapshot(await readFile(file,'utf8')):createWorld({...DEFAULTS,seed:'솔바람',neighborRule:2})
if(!file)advance(w,3590)
assert.equal(w.tick,3590)
const hunt=w.ledger.details.find(s=>s.kind==='hunt'&&s.tick===3587&&s.cause==='산토끼')
assert.equal(hunt.cell,31388)
const title='10년 348일 첫 목격 · 82.3°S · 40.1°E · 산토끼에 대한 사냥이 기록된 지점입니다.'

const result=await visitBuild(async page=>{
  // 코어의 날만 고정한다. 실제 Worker 상태 프레임으로 자동 관측기가 장면을 고른다.
  await page.addInitScript(()=>{
    const make=URL.createObjectURL.bind(URL), draw=CanvasRenderingContext2D.prototype.drawImage
    URL.createObjectURL=b=>make(b.type.startsWith('text/javascript')?new Blob(['self.setInterval=()=>0;\n',b],{type:b.type}):b)
    CanvasRenderingContext2D.prototype.drawImage=function(source,...a){
      if(this.canvas.matches('.planet-map') && source instanceof HTMLCanvasElement && [32,256].includes(source.width) &&
        source.height===source.width/2 && a.length===4 && a[0]<=this.canvas.clientWidth/2 && a[0]+a[2]>this.canvas.clientWidth/2)window.mapDraw=a
      return draw.call(this,source,...a)
    }
  })
  await page.reload()
  await page.locator('.loading-state').waitFor({state:'hidden'})
  const btn=name=>page.getByRole('button',{name,exact:true}), caption=page.locator('.scene-caption')
  assert.match(await caption.textContent(),/지도를 눌러/)
  assert.equal(await caption.evaluate(e=>e.classList.contains('above')),false)
  async function open(world){
    await btn('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(world))})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await btn('닫기').click()
    if(await btn('자동 관측').getAttribute('aria-pressed')==='true')await btn('자동 관측').click()
    await btn('자동 관측').click()
    await btn('재생').click()
    await page.evaluate(()=>{window.pulse=setInterval(()=>document.querySelector('.speed-select').dispatchEvent(new Event('change')),150)})
  }
  async function measure(cell,cols,rows){
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    return page.evaluate(({cell,cols,rows})=>{
      const q=s=>document.querySelector(s), canvas=q('.planet-map'),stage=canvas.getBoundingClientRect()
      const cap=q('.scene-caption'), bounds=cap.getBoundingClientRect(),[left,top,pw,ph]=window.mapDraw
      const sx=stage.width/canvas.clientWidth,sy=stage.height/canvas.clientHeight
      const x=stage.left+(left+pw*(cell%cols)/cols)*sx,y=stage.top+(top+ph*Math.floor(cell/cols)/rows)*sy
      const cw=pw*sx/cols,ch=ph*sy/rows
      const overlap=(a,b)=>Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top))
      const target=new DOMRect(x,y,cw,ch)
      return {width:innerWidth,tick:q('.timeline input').value,caption:cap.textContent,zoom:q('.zoom-factor').textContent,
        canvas:stage.toJSON(),draw:[left,top,pw,ph],cell:target.toJSON(),captionBounds:bounds.toJSON(),above:cap.classList.contains('above'),
        covered:overlap(target,bounds)/(cw*ch),controls:overlap(target,q('.zoom-bar').getBoundingClientRect()),compass:overlap(bounds,q('.compass').getBoundingClientRect())}
    },{cell,cols,rows})
  }
  await open(w)
  await page.waitForFunction(()=>document.querySelector('.scene-caption').textContent.includes('순록이 계절 이동'))
  assert.equal(await caption.evaluate(e=>e.classList.contains('above')),false)
  await page.waitForFunction(t=>document.querySelector('.scene-caption').textContent===t,title)
  await page.evaluate(()=>clearInterval(window.pulse))
  const rows=[]
  for(const width of [390,980,1440,320,390]){
    await page.setViewportSize({width,height:width<=390?844:900})
    const row=await measure(hunt.cell,256,128)
    assert.equal(row.tick,'3590');assert.equal(row.caption,title);assert.equal(row.zoom,'5.4×')
    assert.equal(row.above,version==='after' && width<=390)
    if(version==='before' && width<=390)assert.ok(row.covered>.5)
    else assert.equal(row.covered,0)
    assert.equal(row.controls,0);assert.equal(row.compass,0)
    if(!rows.some(r=>r.width===width))await page.screenshot({path:folder+'/'+width+'.png'})
    rows.push(row)
  }
  await btn('전체 지도 보기').click()
  assert.equal(await caption.isVisible(),false)
  assert.equal(await caption.evaluate(e=>e.classList.contains('above')),false)
  await btn('자동 관측').click();await btn('자동 관측').click()
  assert.match(await caption.textContent(),/움직임을 찾는 중/)
  assert.equal(await caption.evaluate(e=>e.classList.contains('above')),false)
  // 최소 행성은 화면 가운데의 한 칸도 약 50px여서 자막을 조금만 올리면 다시 가린다.
  const small=createWorld({...DEFAULTS,width:32,height:16,species:Array(6).fill(false)})
  const cell=8*32+16
  small.ledger.details=[{kind:'hunt',cell,species:3,amount:1,cause:'산토끼',tick:0}]
  await page.setViewportSize({width:320,height:844});await open(small)
  await page.waitForFunction(()=>document.querySelector('.scene-caption').textContent.includes('산토끼에 대한 사냥'))
  await page.evaluate(()=>clearInterval(window.pulse))
  const large=await measure(cell,32,16)
  assert.ok(large.cell.width>49)
  if(version==='before')assert.ok(large.covered>0)
  else assert.equal(large.covered,0)
  assert.equal(large.controls,0);assert.equal(large.compass,0)
  assert.ok(large.captionBounds.right<=large.canvas.right)
  await page.screenshot({path:folder+'/320-minimum.png'})
  rows.push(large)
  return rows
},{directory,viewport:{width:390,height:844},reducedMotion:'reduce'})
await writeFile(folder+'/measurements.json',JSON.stringify(result,null,2))
console.log(result.map(r=>[r.width,r.above,r.covered]))
