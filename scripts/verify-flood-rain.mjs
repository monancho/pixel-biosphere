import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {DEFAULTS} from '../src/core/balance.ts'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {coordinate} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

const [folder='.work/flood-rain', directory='dist', baseline]=process.argv.slice(2)
await mkdir(folder,{recursive:true})
// 181일 철새곶 홍수의 실제 관측 지점은 이전 궤적에서 얻었다.
const w=createWorld({...DEFAULTS,seed:'철새곶',neighborRule:1})
advance(w,172)
const before=structuredClone(w)
advance(w,9)
const flood=structuredClone(w), cell=flood.climate.eventCell
assert.equal(flood.tick,181);assert.equal(flood.climate.event,'홍수');assert.equal(cell,8819)
advance(w,18)
assert.notEqual(w.climate.event,'홍수')
const ended=w, unknown=structuredClone(flood)
unknown.climate.eventCell=-1
const wrapped=createWorld({...DEFAULTS,width:32,height:128,species:Array(6).fill(false)})
Object.assign(wrapped.climate,{event:'홍수',eventCell:64*32+31,eventUntil:25})
const atlas=JSON.parse(await readFile('public/sprites/atlas.json','utf8'))
const rain=Object.fromEntries(Object.entries(atlas.frames).filter(([key])=>key.startsWith('fx/rain/')).map(([key,rect])=>[rect.join(','),key]))

async function measure(build,width,tag,reduced) {
  return visitBuild(async(page,browser)=>{
    const cdp=await browser.newCDPSession(page)
    if(width===390)await cdp.send('Emulation.setDeviceMetricsOverride',{mobile:true,width,height:844,screenWidth:width,screenHeight:844,deviceScaleFactor:2})
    await page.addInitScript(rectangles=>{
      // 날짜를 고정한 채 실제 Worker의 전체·상태 프레임을 받고 자동 카메라와 지도를 그대로 실행한다.
      const blobURL=URL.createObjectURL.bind(URL)
      URL.createObjectURL=blob=>blobURL(blob.type.startsWith('text/javascript')?new Blob(['self.setInterval=()=>0;\n',blob],{type:blob.type}):blob)
      const Native=Worker
      window.mapProbe={count:0,full:0,frames:[],dims:[]}
      window.Worker=class extends Native {
        constructor(...args) {
          super(...args)
          this.addEventListener('message',({data})=>{
            if(data.type!=='frame')return
            mapProbe.count++
            if(data.mode==='full'){
              mapProbe.full++
              const {width,height}=data.frame.world.settings
              mapProbe.dims=[width,height]
            }
          })
        }
      }
      const proto=CanvasRenderingContext2D.prototype, fill=proto.fillRect, draw=proto.drawImage
      proto.fillRect=function(x,y,w,h){
        if(this.canvas.matches('.planet-map') && this.fillStyle==='#203444' && x===0 && y===0){
          mapProbe.frames.push({marks:[],maps:[]})
          if(mapProbe.frames.length>160)mapProbe.frames.shift()
        }
        return fill.call(this,x,y,w,h)
      }
      proto.drawImage=function(image,...args){
        const frame=mapProbe.frames.at(-1)
        if(frame && this.canvas.matches('.planet-map')){
          if(args.length===4 && image instanceof HTMLCanvasElement && image.width===mapProbe.dims[0] && image.height===mapProbe.dims[1])frame.maps.push(args)
          const key=args.length===8 && rectangles[args.slice(0,4).join(',')]
          if(key)frame.marks.push({key,x:args[4],y:args[5],size:args[6]})
        }
        return draw.call(this,image,...args)
      }
    },rain)
    await page.reload()
    await page.locator('.loading-state').waitFor({state:'hidden'})
    const btn=name=>page.getByRole('button',{name,exact:true}), speed=page.getByLabel('재생 속도')
    const nextPaint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const state=()=>page.evaluate(()=>structuredClone(mapProbe.frames.at(-1)))
    const load=async world=>{
      const full=await page.evaluate(()=>mapProbe.full)
      await btn('설정').click()
      await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(world))})
      await page.waitForFunction(n=>mapProbe.full>n&&document.querySelector('.live-pill').textContent==='일시정지',full)
      await btn('닫기').click();await nextPaint()
    }
    const signalFrame=async()=>{
      const count=await page.evaluate(()=>mapProbe.count)
      await speed.selectOption((await speed.inputValue())==='1'?'2':'1')
      await page.waitForFunction(n=>mapProbe.count>n,count)
      await nextPaint()
    }
    await load(flood)
    const auto=btn('자동 관측')
    if(await auto.getAttribute('aria-pressed')==='true')await auto.click()
    await auto.click();await btn('재생').click()
    for(let i=0;i<4;i++){await page.waitForTimeout(310);await signalFrame()}
    await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='2.5×' && document.querySelector('.scene-caption').textContent.includes('홍수 관측 지점'))
    await page.waitForFunction(()=>mapProbe.frames.length>0)
    const caption=await page.locator('.scene-caption').textContent()
    assert.ok(caption.includes(coordinate(flood,cell)))
    if(!reduced){
      await page.waitForFunction(()=>new Set(mapProbe.frames.flatMap(frame=>frame.marks.map(m=>m.key))).size===2)
      await cdp.detach()
      return {animationFrames:2}
    }
    await btn('일시정지').click();await nextPaint();await signalFrame()
    const small=await state(), marks=small.marks
    if(tag==='before')assert.equal(marks.length,0)
    else{
      assert.equal(marks.length,1)
      const canvas=await page.locator('.planet-map').boundingBox(),m=marks[0]
      assert.ok(Math.abs(m.x+m.size/2-canvas.width/2)<=1 && Math.abs(m.y+m.size/2-canvas.height/2)<=1)
    }
    const picture=join(folder,tag+'-'+width+'.png')
    await page.locator('.map-stage').screenshot({path:picture})
    if(tag==='after'){
      for(const label of ['기온','강수','바이옴','식생','개체 밀도','비옥도']){
        await page.getByLabel('지도 레이어').selectOption(label);await nextPaint();assert.equal((await state()).marks.length,0,label)
      }
      await page.getByLabel('지도 레이어').selectOption('지형')
      // 정지와 줄어든 동작으로 재생할 때 같은 좌표·프레임을 계속 쓴다.
      for(const control of ['재생','일시정지']){
        await btn(control).click();await page.waitForTimeout(430);await signalFrame()
        assert.deepEqual((await state()).marks,marks)
      }
    }
    for(let i=0;i<3;i++)await btn('지도 확대').click()
    await nextPaint();await signalFrame()
    const high=(await state()).marks
    assert.ok(high.length>1)
    if(tag==='after' && width===390){
      await load(unknown);assert.equal((await state()).marks.length,0)
      await btn('전체 지도 보기').click()
      await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='1×')
      await signalFrame()
      assert.equal((await state()).marks.length,0)
      await load(before);assert.equal((await state()).marks.length,0)
      await load(ended);assert.equal((await state()).marks.length,0)
      await load(wrapped);await signalFrame()
      const seam=await state(),actual=seam.marks.map(m=>m.x+m.size/2)
      const box=await page.locator('.planet-map').boundingBox()
      const projected=seam.maps.map(([x,,w])=>x+(31.5/32)*w).filter(x=>x>1 && x<box.width-1)
      assert.ok(projected.length>1)
      for(const x of projected)assert.ok(actual.some(pos=>Math.abs(pos-x)<2))
      assert.equal(new Set(actual).size,actual.length)
      assert.equal(actual.filter(x=>x>1&&x<box.width-1).length,projected.length)
      // 북극의 기록은 남쪽 가장자리에 복제되지 않는다.
      wrapped.climate.eventCell=31;await load(wrapped);await signalFrame()
      const polar=await state()
      assert.ok(polar.marks.length>0 && polar.marks.every(m=>m.y+m.size/2<box.height/10))
    }
    await cdp.detach()
    return {width,tag,tick:flood.tick,cell,caption,marks,high}
  },{directory:build,viewport:{width,height:width===390?844:900},reducedMotion:reduced?'reduce':'no-preference'})
}
const report=[]
for(const width of [390,980]){
  const after=await measure(directory,width,'after',true)
  report.push(after)
  if(baseline){
    const previous=await measure(baseline,width,'before',true)
    assert.deepEqual(after.high,previous.high)
    assert.equal(after.caption,previous.caption)
    report.push(previous)
  }
}
report.push(await measure(directory,390,'moving',false))
await writeFile(join(folder,'results.json'),JSON.stringify(report,null,2))
console.log(JSON.stringify(report.map(r=>r.marks?{width:r.width,version:r.tag,small:r.marks.length,high:r.high.length}:r)))
