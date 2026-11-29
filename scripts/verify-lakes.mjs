import assert from 'node:assert/strict'
import {mkdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {lakeSurface,shoreline,terrain} from '../art/landscape.mjs'
import {inks,palette} from '../art/grid.mjs'
import {DEFAULTS} from '../src/core/balance.ts'
import {createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {visitBuild} from './browser-lab.mjs'

const [directory='dist',folder]=process.argv.slice(2)
if(folder)await mkdir(folder,{recursive:true})
const world=createWorld({...DEFAULTS,width:32,height:16,species:Array(6).fill(false)})
world.land.water.fill(1);world.land.biome.fill(0);world.land.elevation.fill(0);world.land.downstream.fill(-1)
const lakes=[0,31,480,511,225,226,227,228,229,230,231,232]
for(const i of lakes)world.land.water[i]=2
const water=[...world.land.water]
const result=await visitBuild(async page=>{
  const canvas=page.locator('.planet-map'),button=name=>page.getByRole('button',{name,exact:true})
  const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
  async function open(w){
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'물가.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
    await page.waitForFunction(()=>!document.querySelector('.storage-controls button:last-of-type').disabled&&document.querySelector('.toast').textContent==='관측 파일을 열었습니다.')
    await button('닫기').click();await settle()
  }
  async function size(width,height){
    await canvas.evaluate((c,[w,h])=>{c.style.width=w+'px';c.style.height=h+'px'},[width,height])
    await page.waitForFunction(([w,h])=>{const c=document.querySelector('.planet-map');return c.clientWidth===w&&c.clientHeight===h},[width,height])
    await settle()
  }
  await page.addInitScript(()=>{
    const p=CanvasRenderingContext2D.prototype,fill=p.fillRect,draw=p.drawImage
    window.waterAudit={chunks:new Map(),rect:null}
    p.fillRect=function(...args){
      if(this.canvas.matches('.planet-map')&&this.fillStyle==='#203444')waterAudit.chunks.clear()
      return fill.apply(this,args)
    }
    p.drawImage=function(src,...args){
      if(this.canvas.matches('.planet-map')&&src instanceof HTMLCanvasElement&&args.length===4){
        const [x,y,w,h]=args
        if(src.width===256 && src.height===128 && x<=this.canvas.clientWidth/2&&x+w>=this.canvas.clientWidth/2)waterAudit.rect=args
        if(src.width===128 && src.height===128)waterAudit.chunks.set(Math.round(y/h)*4+Math.round(x/w),src)
      }
      return draw.call(this,src,...args)
    }
  })
  await page.reload();await page.locator('.loading-state').waitFor({state:'hidden'})
  await open(world)
  for(const width of [124,128,284,288]){
    await size(width,width/2)
    const chunks=await page.evaluate(()=>waterAudit.chunks.size)
    assert.equal(chunks,width===288?8:0,'지도 한 칸 '+width/32+'px')
  }
  const sample=()=>page.evaluate(()=>{
    const tiles=[]
    for(let i=0;i<512;i++){
      const x=i%32,y=Math.floor(i/32)
      const c=waterAudit.chunks.get(Math.floor(y/8)*4+Math.floor(x/8))
      if(!c)return []
      tiles.push(btoa(String.fromCharCode(...c.getContext('2d').getImageData((x%8)*16,(y%8)*16,16,16).data)))
    }
    return tiles
  })
  const seasons=[]
  for(let season=0;season<4;season++)for(const night of [false,true]){
    world.climate.season=season;world.climate.night=night;await open(world)
    const lut=inks(season,night)
    const bytes=image=>Buffer.from(Array.from(image.data,i=>[...Buffer.from(palette[lut[i]].slice(1),'hex'),255]).flat()).toString('base64')
    const lake=new Set(Array.from({length:4},(_,v)=>bytes(lakeSurface(v))))
    const sea=new Set(Array.from({length:4},(_,v)=>bytes(terrain(0,v))))
    assert.equal(lake.size,4)
    for(const tile of lake)assert.ok(!sea.has(tile))
    await page.waitForFunction(([ids,expected])=>ids.every(i=>{
      const x=i%32,y=Math.floor(i/32),c=waterAudit.chunks.get(Math.floor(y/8)*4+Math.floor(x/8))
      if(!c)return false
      const data=c.getContext('2d').getImageData(x%8*16,y%8*16,16,16).data
      return expected.includes(btoa(String.fromCharCode(...data)))
    }),[lakes,[...lake]])
    const tiles=await sample()
    assert.equal(tiles.length,512)
    for(const [i,tile] of tiles.entries())assert.ok((water[i]===2?lake:sea).has(tile),'계절 '+season+' / 밤 '+night+' / 셀 '+i)
    assert.equal(new Set(lakes.map(i=>tiles[i])).size,4)
    seasons.push([season,night,lakes.length,tiles.length-lakes.length])
  }
  const quiet=await canvas.evaluate(c=>c.toDataURL())
  await page.waitForTimeout(350)
  assert.equal(await canvas.evaluate(c=>c.toDataURL()),quiet)
  const numeric=page.getByLabel('지도 레이어')
  for(const field of ['기온','강수','개체 밀도']){
    await numeric.selectOption(field);await settle()
    const image=await canvas.evaluate(c=>c.toDataURL())
    assert.equal(await page.evaluate(()=>waterAudit.chunks.size),0)
    world.land.water.fill(1);await open(world)
    assert.equal(await canvas.evaluate(c=>c.toDataURL()),image,field)
    world.land.water.set(water);await open(world)
  }
  await button('설정').click()
  const downloading=page.waitForEvent('download');await button('파일로 내보내기').click()
  const file=await downloading;assert.equal(await readFile(await file.path(),'utf8'),encodeSnapshot(world))
  await button('닫기').click()
  await numeric.selectOption('지형')
  const mixed=structuredClone(world),steps=[-32,1,32,-1]
  mixed.climate.season=0;mixed.climate.night=false;mixed.land.water.fill(0);mixed.land.biome.fill(4)
  for(const key of ['grass','shrub','forest','loss','fire'])mixed.land[key].fill(0)
  // 네 모서리를 양쪽 수면을 바꾸어 보고, 네 면이 모두 물인 섬에서도 확인한다.
  const sites=Array.from({length:12},(_,i)=>{
    const c=(2+Math.floor(i/4)*5)*32+4+(i%4)*8,first=1<<(i%4),next=1<<((i+1)%4)
    const wet=i<8?first|next:15,lake=i<4?first:i<8?next:first|next
    for(let d=0;d<4;d++)if(wet&(1<<d)){
      mixed.land.water[c+steps[d]]=lake&(1<<d)?2:1
      mixed.land.biome[c+steps[d]]=0
    }
    return {c,wet,lake}
  })
  await open(mixed)
  const islands=await sample()
  for(const {c,wet,lake} of sites){
    const tile=Buffer.from(islands[c],'base64'),coast=shoreline(wet)
    for(const [p,ink] of coast.data.entries())if(ink===4){
      const x=p%16,y=Math.floor(p/16),dist=[y,15-x,15-y,x]
      const nearest=mask=>Math.min(...dist.filter((_,d)=>mask&(1<<d)))
      const color=tile.subarray(p*4,p*4+3).toString('hex')
      assert.equal('#'+color,palette[nearest(lake)<=nearest(wet^lake)?5:4],'혼합 물가 '+c+' ('+x+','+y+')')
    }
  }
  await button('재생').click()
  await page.waitForFunction(()=>Number(document.querySelector('.timeline input').value)>=1)
  const still=await canvas.evaluate(async c=>{
    const time=document.querySelector('.timeline input')
    for(let attempt=0;attempt<4;attempt++){
      const day=time.value,image=c.toDataURL()
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      if(day===time.value)return c.toDataURL()===image
    }
    return false
  })
  assert.ok(still,'모션 감소 재생 중 같은 관측일의 지형')
  await button('일시정지').click()
  if(folder){
    await canvas.evaluate(c=>{c.style.removeProperty('width');c.style.removeProperty('height')})
    await open(createWorld())
    for(const [name,width,height,steps] of [['mobile',390,844,5],['wide',1440,900,3]]){
      await page.setViewportSize({width,height});await canvas.focus();await page.keyboard.press('0')
      await page.waitForFunction(()=>{const c=document.querySelector('.planet-map'),s=Math.min(c.clientWidth/256,c.clientHeight/128);return waterAudit.rect?.[2]===Math.ceil(256*s)})
      for(let i=0;i<steps;i++)await button('지도 확대').click()
      await settle();await canvas.scrollIntoViewIfNeeded()
      const b=await canvas.boundingBox()
      for(let k=0;k<12;k++){
        const [x,y,w,h]=await page.evaluate(()=>waterAudit.rect)
        const dx=Math.max(-b.width/3,Math.min(b.width/3,b.width/2-(x+107.5*w/256)))
        const dy=Math.max(-b.height/3,Math.min(b.height/3,b.height/2-(y+81.5*h/128)))
        if(Math.hypot(dx,dy)<6)break
        const cx=b.x+b.width/2,cy=b.y+b.height/2
        await page.mouse.move(cx,cy);await page.mouse.down();await page.mouse.move(cx+dx,cy+dy,{steps:3});await page.mouse.up();await settle()
      }
      await canvas.screenshot({path:join(folder,name+'-lake.png')})
    }
  }
  return {seasons,checkedCells:8*512}
},{directory,viewport:{width:390,height:844},reducedMotion:'reduce'})
console.log(JSON.stringify(result))
