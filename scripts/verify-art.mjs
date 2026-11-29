import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { visitBuild } from './browser-lab.mjs'
import { createWorld } from '../src/core/engine.ts'
import { BIOMES, SPECIES } from '../src/core/balance.ts'
import { verifyRiverScene } from './verify-rivers.mjs'

const meta=JSON.parse(await readFile('public/sprites/atlas.json','utf8'))
const files=new Map()
for(const name of meta.variations){
  const digest=createHash('sha256').update(await readFile('public/sprites/'+name)).digest('hex')
  files.set(digest,name)
}
assert.equal(Object.keys(meta.frames).length,867)
for(const kind of ['temperate','taiga','tropical','wetland'])
  assert.deepEqual(meta.frames['plant/'+kind+'/tall']?.slice(2),[25,34])
for(const kind of ['temperate','taiga','tropical'])assert.ok(meta.frames['plant/'+kind+'/crown'])
for(const stage of ['1','2','3','dry','burnt'])assert.ok(meta.frames['plant/reed/'+stage])
for(let variant=0;variant<4;variant++)assert.ok(meta.frames['lake/'+variant])
for(let mask=1;mask<16;mask++)assert.ok(meta.frames['lake-rim/'+mask])
for(let q=0;q<4;q++)for(const h of [0,1])assert.ok(meta.frames['lake-corner/'+q+'/'+h])
assert.equal(Object.keys(meta.frames).filter(key=>key.startsWith('river/')).length,68)
for(const [id,name] of SPECIES.entries()){
  assert.ok(meta.frames['icon/species/'+id],name+'의 아이콘을 찾을 수 없습니다.')
}
for(const [id,name] of BIOMES.entries()){
  for(let variant=0;variant<4;variant++)
    assert.ok(meta.frames['ground/'+id+'/'+variant],name+'의 지형 변형을 찾을 수 없습니다.')
}
for(const [x,y,w,h] of Object.values(meta.frames))assert.ok(x>=0&&y>=0&&x+w<=meta.width&&y+h<=meta.height)

const world=createWorld(),{width,height}=world.settings
let site=world.animals[0],highest=-1
// 같은 초기 행성에서 다양한 동물과 해안 경계를 한 화면에 볼 수 있는 지점을 찾는다.
for(const animal of world.animals){
  const x=animal.cell%width,y=Math.floor(animal.cell/width)
  if(y<18||y>height-18||x<20||x>width-20)continue
  const near=world.animals.filter(b=>Math.abs(b.cell%width-x)<12&&Math.abs(Math.floor(b.cell/width)-y)<6)
  let sea=0
  for(let dy=-6;dy<=6;dy+=2)for(let dx=-12;dx<=12;dx+=2)if(world.land.water[(y+dy)*width+x+dx]===1)sea++
  const score=new Set(near.map(a=>a.species)).size*2+Math.min(near.length,12)*.2+Math.min(15,sea)*.08+world.land.forest[animal.cell]
  if(score>highest){site=animal;highest=score}
}
await visitBuild(async page=>{
  await page.getByRole('button',{name:'일시정지',exact:true}).click()
  await page.evaluate(({width,height,frames})=>{
    const draw=CanvasRenderingContext2D.prototype.drawImage
    const sprites=new Map(Object.entries(frames).map(([key,rect])=>[rect.join(','),key]))
    let seenTree=false,animalInFront=false
    window.treeOnBothSides=false
    window.atlasDrawCount=0
    window.atlasDrawSources=new Set()
    CanvasRenderingContext2D.prototype.drawImage=function(...args){
      const map=this.canvas.classList.contains('planet-map')
      if(map && args[0] instanceof HTMLCanvasElement){seenTree=false;animalInFront=false}
      if(args[0] instanceof HTMLImageElement && args[0].naturalWidth===width && args[0].naturalHeight===height){
        window.atlasDrawCount++;window.atlasDrawSources.add(args[0].src)
        if(map){
          const key=sprites.get(args.slice(1,5).join(','))
          if(key?.startsWith('plant/')){
            if(animalInFront)window.treeOnBothSides=true
            seenTree=true
          }else if(key?.startsWith('animal/') && seenTree)animalInFront=true
        }
      }
      return draw.apply(this,args)
    }
  },{width:meta.width,height:meta.height,frames:meta.frames})
  const canvas=page.locator('.planet-map'),box=await canvas.boundingBox()
  assert.ok(box)
  const sx=box.x+(site.cell%width+.5)/width*box.width,sy=box.y+(Math.floor(site.cell/width)+.5)/height*box.height
  await page.mouse.click(sx,sy)
  for(let step=0;step<5;step++){await page.mouse.wheel(0,-120);await page.waitForTimeout(60)}
  await page.mouse.move(sx,sy);await page.mouse.down()
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:7});await page.mouse.up()
  await page.waitForFunction(()=>window.atlasDrawCount>50)
  await page.waitForFunction(()=>window.treeOnBothSides,undefined,{timeout:10000})
  await page.screenshot({path:'screenshots/closeup.png'})
  const scene={seed:world.settings.seed,cell:site.cell,zoom:await page.locator('.zoom-factor').innerText(),
    draws:await page.evaluate(()=>window.atlasDrawCount),biome:await page.locator('.site-name').innerText()}
  const auto=page.getByRole('button',{name:'자동 관측',exact:true})
  if(await auto.getAttribute('aria-pressed')==='true')await auto.click()
  await page.getByLabel('재생 속도',{exact:true}).selectOption('64')
  await page.getByRole('button',{name:'재생',exact:true}).click()
  await page.waitForFunction(()=>window.atlasDrawSources.size===8,undefined,{timeout:85000})
  await page.getByRole('button',{name:'일시정지',exact:true}).click()
  const observed=await page.evaluate(async()=>{
    const dims=[]
    for(const url of window.atlasDrawSources){
      const bytes=await fetch(url).then(r=>r.arrayBuffer())
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
      const img=new Image();img.src=url;await img.decode()
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height
      const ctx=c.getContext('2d');ctx.drawImage(img,0,0)
      const colors=new Set(new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer)).size
      dims.push([digest,img.width,img.height,colors])
    }
    return dims.sort()
  })
  // 실제 drawImage의 소스를 검사하여 상대 파일과 내장 데이터 URL을 모두 확인한다.
  assert.equal(observed.length,8)
  assert.ok(observed.every(([,w,h,n])=>w===meta.width&&h===meta.height&&n<=32))
  const measured=observed.map(([digest,w,h,n])=>[files.get(digest),w,h,n])
  assert.equal(new Set(measured.map(v=>v[0])).size,8);assert.ok(measured.every(v=>v[0]))
  console.log(JSON.stringify({scene,measured}))
  console.log(JSON.stringify(await verifyRiverScene(page)))
  await page.getByLabel('지도 레이어').selectOption('바이옴')
  assert.deepEqual(await page.locator('.map-legend .legend-item').allTextContents(), [...BIOMES])
  await page.getByRole('button',{name:'설정',exact:true}).click()
  assert.deepEqual(await page.locator('.species-field label').allTextContents(), [...SPECIES])
})
