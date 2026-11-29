import assert from 'node:assert/strict'
import {DEFAULTS} from '../src/core/balance.ts'
import {readFile} from 'node:fs/promises'
import {advance,createWorld} from '../src/core/engine.ts'
import {decodeSnapshot,encodeSnapshot} from '../src/core/snapshot.ts'
import {SPECIES,coordinate,dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

const [file,directory='dist']=process.argv.slice(2)
// 솔바람 492일 5744번 셀에서 관측한 무리와 개체 번호를 유지한다.
const original=file?decodeSnapshot(await readFile(file,'utf8')):createWorld({...DEFAULTS,neighborRule:1})
if(!file)advance(original,492)
const {width,height}=original.settings,day=original.tick,site=5744
function nearby(w,cell){
  const x=cell%width,y=Math.floor(cell/width)
  function distance(a){
    const dx=a.cell%width-x, dy=Math.floor(a.cell/width)-y
    return Math.hypot(Math.min(Math.abs(dx),width-Math.abs(dx)),dy)
  }
  return w.animals.filter(a=>distance(a)<=3).sort((a,b)=>distance(a)-distance(b)||a.id-b.id)
}
function clock(){
  let now=0,step
  Object.defineProperty(performance,'now',{value:()=>now})
  self.setInterval=fn=>{step=fn;return 1}
  self.probeStep=()=>{now+=125;step()}
}
const result=await visitBuild(async page=>{
  await page.addInitScript(source=>{const create=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>create(blob.type.startsWith('text/javascript')?new Blob([source,blob],{type:blob.type}):blob)},'('+clock.toString()+')();\n')
  await page.reload();await page.locator('.loading-state').waitFor({state:'hidden'})
  await page.evaluate(([cols,rows])=>{
    const draw=CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage=function(src,...args){
      if(this.canvas.matches('.planet-map') && src.width===cols && src.height===rows && args.length===4){
        const [x,,w]=args
        if(x<=this.canvas.clientWidth/2 && x+w>=this.canvas.clientWidth/2)window.mapBox=args
      }
      return draw.call(this,src,...args)
    }
  },[width,height])
  const worker=page.workers()[0],canvas=page.locator('.planet-map'),rows=page.locator('.animal-row'),more=page.locator('.nearby-more')
  const button=name=>page.getByRole('button',{name,exact:true}),row=id=>page.locator('.animal-row[data-id="'+id+'"]')
  const at=(n,state='일시정지')=>page.waitForFunction(([d,s])=>document.querySelector('.world-date').textContent===d&&document.querySelector('.live-pill').textContent===s,[dateLabel(n),state])
  const coords=()=>page.locator('.site-copy .coords').textContent()
  const ids=()=>rows.evaluateAll(elements=>elements.map(e=>Number(e.dataset.id)))
  const focused=()=>page.evaluate(()=>Number(document.activeElement?.dataset.id))
  const open=async w=>{
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'솔바람.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
    await page.waitForFunction(()=>!document.querySelector('.storage-controls button:last-of-type').disabled&&document.querySelector('.toast').textContent==='관측 파일을 열었습니다.')
    await button('닫기').click();await at(w.tick)
  }
  const choose=async cell=>{
    await canvas.scrollIntoViewIfNeeded();await canvas.focus();await page.keyboard.press('0')
    await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='1×')
    await page.waitForFunction(([cols,rows])=>{
      const c=document.querySelector('.planet-map'),s=Math.min(c.clientWidth/cols,c.clientHeight/rows)
      const box=[Math.round((c.clientWidth-cols*s)/2),Math.round((c.clientHeight-rows*s)/2),Math.ceil(cols*s),Math.ceil(rows*s)]
      return window.mapBox?.every((v,i)=>Math.abs(box[i]-v)<.5)
    },[width,height])
    const b=await canvas.boundingBox(),scale=Math.min(b.width/width,b.height/height)
    await canvas.click({position:{x:(b.width-width*scale)/2+(cell%width+.5)*scale,y:(b.height-height*scale)/2+(Math.floor(cell/width)+.5)*scale}})
    assert.equal(await coords(),coordinate(original,cell))
  }
  const seek=async n=>{
    await page.getByLabel('관측 시점 되감기').evaluate((el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input'));el.dispatchEvent(new Event('change'))},n)
    await at(n)
  }
  const follow=page.locator('.tracking-state')
  const all=nearby(original,site), expected=all.map(a=>a.id),pick=all[3]
  assert.ok(all.length>3)
  await open(original);await choose(site)
  assert.deepEqual(await ids(),expected.slice(0,3))
  assert.equal(await more.innerText(),(all.length-3)+'마리 더 보기')
  await more.focus();await page.keyboard.press('Enter')
  assert.deepEqual(await ids(),expected)
  for(let i=0;i<4;i++)await page.keyboard.press('Tab')
  assert.equal(await focused(),pick.id)
  await page.keyboard.press('Space')
  assert.equal(await coords(),coordinate(original,pick.cell))
  assert.match(await follow.innerText(),new RegExp('#'+pick.id))
  await page.getByLabel('재생 속도').selectOption('64');await button('재생').click();await at(day,'관측 중')
  await row(pick.id).focus();await row(pick.id).evaluate(e=>{window.focusedAnimal=e})
  await page.keyboard.down('Space');await worker.evaluate(()=>self.probeStep());await at(day+16,'관측 중')
  const next=structuredClone(original);advance(next,16)
  const moving=next.animals.find(a=>a.id===pick.id)
  assert.ok(moving)
  assert.equal(await coords(),coordinate(next,moving.cell))
  assert.equal(await page.evaluate(()=>window.focusedAnimal===document.activeElement),true)
  await page.keyboard.up('Space')
  assert.equal(await follow.innerText(),'')
  const second=structuredClone(next);advance(second,16)
  const before=nearby(next,moving.cell).map(a=>a.id),after=nearby(second,moving.cell).map(a=>a.id)
  const leaving=before.find(id=>!after.includes(id))
  assert.ok(leaving)
  await row(leaving).focus();await worker.evaluate(()=>self.probeStep());await at(day+32,'관측 중')
  assert.equal(await coords(),coordinate(next,moving.cell))
  assert.equal(await focused(),after[Math.min(before.indexOf(leaving),after.length-1)])
  assert.deepEqual(await ids(),after)
  await button('일시정지').click();await at(day+32)
  await seek(day);await choose(site)
  assert.deepEqual(await ids(),expected)
  // 같은 식별자·날짜·행동과 같은 내림값에서도 종 그림과 반올림 활력이 바뀌어야 한다.
  const changed=structuredClone(original),a=changed.animals.find(a=>a.id===pick.id)
  a.energy=Math.floor(a.energy)+(a.energy%1 < .5 ? .8 : .2)
  await open(changed)
  assert.match(await row(a.id).innerText(),new RegExp('활력 '+Math.round(a.energy)+' '))
  await row(a.id).click();assert.match(await follow.innerText(),new RegExp('#'+a.id))
  a.species=(a.species+1)%SPECIES.length
  await open(changed)
  assert.equal(await follow.innerText(),'')
  assert.ok((await row(a.id).getAttribute('aria-label')).startsWith(SPECIES[a.species]+' #'+a.id))
  assert.equal(await row(a.id).locator('canvas').getAttribute('data-sprite'),'icon/species/'+a.species)
  await open(original)
  const seam=Array.from({length:height},(_,y)=>y*width).find(cell=>nearby(original,cell).some(b=>b.cell%width>=width-3))
  assert.notEqual(seam,undefined)
  await choose(seam)
  assert.deepEqual(await ids(),nearby(original,seam).map(a=>a.id))
  await page.setViewportSize({width:390,height:844});await choose(site)
  if(await more.getAttribute('aria-expanded')==='true')await more.click()
  assert.equal(await rows.count(),3)
  await more.press('Space');assert.deepEqual(await ids(),expected)
  const list=await page.locator('.nearby-list').evaluate(e=>({visible:e.clientHeight,scroll:e.scrollHeight,edge:e.getBoundingClientRect().right}))
  assert.ok(list.visible<list.scroll&&list.edge<=390)
  await rows.last().focus();assert.equal(await focused(),expected.at(-1))
  await more.press('Enter');assert.equal(await rows.count(),3)
  const later=structuredClone(original);advance(later,64)
  const lost=all.find(a=>!later.animals.some(b=>b.id===a.id))
  assert.ok(lost)
  await more.press('Enter');await row(lost.id).click()
  await page.getByLabel('재생 속도').selectOption('64');await button('재생').click();await at(day,'관측 중')
  await row(lost.id).focus()
  for(let i=1;i<=4;i++){await worker.evaluate(()=>self.probeStep());await at(day+i*16,'관측 중')}
  assert.equal(await follow.innerText(),'')
  assert.equal(await row(lost.id).count(),0)
  assert.ok(await page.evaluate(()=>document.activeElement.matches('.animal-row,.sub-heading h3')))
  const range=page.locator('.nearby-pages .muted'),pager=page.getByRole('group',{name:'주변 동물 목록 페이지'})
  const herd=count=>{
    const w=structuredClone(original)
    w.animals=Array.from({length:count},(_,i)=>({...original.animals[0],id:i+1,species:i%6,cell:site}))
    w.meals=[]
    w.nextId=Math.max(w.nextId,count+1)
    return w
  }
  const big=herd(8192)
  await open(big);await choose(site)
  if(await more.getAttribute('aria-expanded')==='true')await more.click()
  assert.equal(await rows.count(),3)
  assert.equal(await more.innerText(),'8,189마리 더 보기')
  await more.press('Enter')
  assert.equal(await rows.count(),32)
  assert.equal(await rows.locator('canvas').count(),32)
  assert.equal(await range.innerText(),'1–32 / 8,192마리')
  assert.equal(await button('이전 페이지').getAttribute('aria-disabled'),'true')
  await button('다음 페이지').press('Enter');assert.equal(await rows.first().getAttribute('data-id'),'33')
  await button('이전 페이지').press('Space');assert.equal(await rows.first().getAttribute('data-id'),'1')
  await button('마지막 페이지').press('Enter');assert.equal(await button('다음 페이지').getAttribute('aria-disabled'),'true')
  assert.equal(await range.innerText(),'8,161–8,192 / 8,192마리')
  await row(8192).press('Space');assert.match(await follow.innerText(),/#8192/)
  await more.press('Enter');assert.equal(await rows.count(),3)
  await more.press('Enter');assert.equal(await rows.last().getAttribute('data-id'),'8192')
  big.animals.at(-1).species=(big.animals.at(-1).species+1)%SPECIES.length
  await open(big)
  assert.equal(await follow.innerText(),'')
  assert.ok((await row(8192).getAttribute('aria-label')).startsWith(SPECIES[big.animals.at(-1).species]))
  await button('처음 페이지').press('Enter');assert.equal(await rows.first().getAttribute('data-id'),'1')
  await open(herd(32));assert.equal(await pager.count(),0);assert.equal(await rows.count(),32)
  await open(herd(33));await button('다음 페이지').press('Enter')
  assert.deepEqual(await ids(),[33]);assert.equal(await range.innerText(),'33–33 / 33마리')
  const crowd=herd(96),evolved=structuredClone(crowd);advance(evolved,16)
  await open(crowd);await button('마지막 페이지').press('Space')
  const last=crowd.animals.at(-1),dest=evolved.animals.find(a=>a.id===last.id)
  const around=nearby(evolved,dest.cell),nextRank=around.findIndex(a=>a.id===last.id)
  assert.ok(around.length>32 && nextRank<32)
  await row(last.id).press('Enter');await page.getByLabel('재생 속도').selectOption('64')
  await button('재생').click();await at(day,'관측 중')
  await row(last.id).focus();await row(last.id).evaluate(e=>{window.focusedAnimal=e})
  await page.keyboard.down('Space');await worker.evaluate(()=>self.probeStep());await at(day+16,'관측 중')
  assert.equal(await coords(),coordinate(evolved,dest.cell))
  assert.deepEqual(await ids(),around.slice(0,32).map(a=>a.id))
  assert.equal(await page.evaluate(()=>window.focusedAnimal===document.activeElement),true)
  await page.keyboard.up('Space');assert.equal(await follow.innerText(),'')
  await open(crowd);await choose(site);await button('마지막 페이지').press('Enter')
  await row(last.id).press('Enter');await button('재생').click();await at(day,'관측 중')
  await worker.evaluate(()=>self.probeStep());await at(day+16,'관측 중')
  assert.deepEqual(await ids(),around.slice(0,32).map(a=>a.id))
  await button('다음 페이지').press('Space');await button('일시정지').click();await at(day+16)
  assert.deepEqual(await ids(),around.slice(32).map(a=>a.id))
  assert.match(await follow.innerText(),new RegExp('#'+last.id))
  return {day,cell:site,default:expected.slice(0,3),additional:all.length-3,picked:pick.id,moved:moving.cell,departed:leaving,dead:lost.id,seam,width:390,list,
    maximum:8192,rowsPerPage:32,focused:{id:last.id,before:last.id,after:nextRank+1,cell:dest.cell}}
},{directory,reducedMotion:'reduce'})
console.log(JSON.stringify(result))
