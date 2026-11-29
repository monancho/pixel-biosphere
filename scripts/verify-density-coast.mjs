import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {visitBuild} from './browser-lab.mjs'
import {DEFAULTS} from '../src/core/balance.ts'
import {createWorld,advance} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'

const [build='dist', output='.work/density-coast', baseline]=process.argv.slice(2)
await mkdir(output,{recursive:true})
const waterColor=0x465565, landColor=0x536556
const palette=[landColor,0x90a26b,0xe2c46b,0xe2c46b,0xe68c54,0xd94f49]
const layers=['지형','기온','강수','바이옴','식생','비옥도']
const solar=createWorld();advance(solar,45)
const legacy=createWorld({...DEFAULTS,neighborRule:1});advance(legacy,45)
const coast=11125, neighbor=10868
const ocean=createWorld({...DEFAULTS,seed:'먼바다',seaRatio:.9})
const bothWater=(world,i)=>world.land.water[i]===1 || world.land.water[i]===2

// 표시 칸에서 동물까지의 최단 경도 거리를 계산한다. 렌더러가 각 동물 주위에 더하는 방식과 독립적이다.
function count(world) {
  const {width,height}=world.settings
  const near=new Uint16Array(width*height), occupied=new Uint16Array(near.length)
  for(const animal of world.animals)occupied[animal.cell]++
  for(let i=0;i<near.length;i++){
    const x=i%width,y=Math.floor(i/width)
    for(const {cell} of world.animals){
      const dx=Math.abs(cell%width-x),dy=Math.floor(cell/width)-y
      if(Math.min(dx,width-dx)**2+dy*dy<=4)near[i]++
    }
  }
  return {near,occupied}
}
const solarCounts=count(solar),legacyCounts=count(legacy),oceanCounts=count(ocean)
assert.equal(solar.settings.neighborRule,2)
assert.equal(legacyCounts.near[coast],0)
assert.equal(solarCounts.occupied[coast],0)
assert.equal(solarCounts.near[coast],1)
assert.ok(solar.animals.some(a=>a.cell===neighbor && a.id===409 && a.species===0))
assert.equal(solar.land.water[coast],1)
assert.equal(solar.land.water[neighbor],0)
// 물 위 개체를 포함한 관측 파일도 읽을 수 있다. 서북쪽 한 마리로 경도·극 경계를 확인한다.
const edge=structuredClone(ocean)
edge.animals=[{...edge.animals[0],cell:0}]
assert.equal(edge.land.water[0],1)
const edgeCounts=count(edge)
assert.equal(edgeCounts.occupied[0],1)
assert.equal(edgeCounts.near[255],1)
assert.equal(edgeCounts.near[127*256],0)

function checkPixels(world,near,rgb,after) {
  const width=world.settings.width
  const shade=(color)=>((color>>16)-14)<<16 | ((color>>8&255)-14)<<8 | ((color&255)-14)
  const base=(i)=>after && !near[i] && bothWater(world,i)?waterColor:palette[Math.min(near[i],5)]
  let waterPositive=0,waterZero=0
  for(let i=0;i<near.length;i++){
    let expected=base(i)
    if(i>=width && !(i%2) && Math.abs((expected>>16)-(base(i-width)>>16))>13)expected=shade(expected)
    assert.equal(rgb[i],expected,'밀도 칸 '+i)
    if(bothWater(world,i)){if(near[i])waterPositive++;else waterZero++}
  }
  return {cells:near.length,waterPositive,waterZero}
}

async function capture(directory,after){
  const label=after?'이후':'이전'
  return visitBuild(async page=>{
    await page.addInitScript(()=>{
      const put=CanvasRenderingContext2D.prototype.putImageData
      CanvasRenderingContext2D.prototype.putImageData=function(image,...args){
        if(image.width===256 && image.height===128){
          const bytes=image.data,colors=[]
          for(let i=0;i<bytes.length;i+=4)colors.push((bytes[i]<<16)|(bytes[i+1]<<8)|bytes[i+2])
          window.densityRaster={layer:document.querySelector('.layer-select')?.value,colors}
        }
        return put.call(this,image,...args)
      }
    })
    await page.reload()
    await page.locator('.loading-state').waitFor({state:'hidden'})
    const btn=name=>page.getByRole('button',{name,exact:true})
    const selector=page.getByLabel('지도 레이어')
    async function restore(world){
      const bytes=Buffer.from(encodeSnapshot(world))
      await btn('설정').click()
      await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:bytes})
      await page.getByText('관측 파일을 열었습니다.').waitFor()
      await btn('닫기').click()
      await page.waitForFunction(seed=>document.querySelector('.seed-name')?.textContent===seed &&
        document.querySelector('.play-toggle')?.dataset.paused==='true',world.settings.seed)
    }
    async function raster(layer) {
      await page.evaluate(()=>{window.densityRaster=null})
      const prior=await selector.inputValue()
      if(prior===layer)await selector.selectOption(layer==='지형'?'강수':'지형')
      await selector.selectOption(layer)
      await page.waitForFunction(value=>window.densityRaster?.layer===value,layer)
      return page.evaluate(()=>window.densityRaster.colors)
    }
    await restore(solar)
    const solarPixels=await raster('개체 밀도'),solarCheck=checkPixels(solar,solarCounts.near,solarPixels,after)
    assert.equal(solarPixels[coast],palette[1])
    assert.equal(solarPixels[11129],landColor)
    assert.equal(solarPixels[11381],after?waterColor:landColor)
    const panel=page.locator('.map-panel');await panel.scrollIntoViewIfNeeded()
    const legend=page.locator('.map-legend')
    const labels=await legend.innerText()
    if(after){for(const s of ['반경 2칸','바다·호수 0마리','육지·강 0마리'])assert.ok(labels.includes(s))}
    const map=page.locator('.planet-map'),box=await map.boundingBox()
    const scale=Math.min(box.width/256,box.height/128)
    await map.click({position:{x:(box.width-256*scale)/2+(coast%256+.5)*scale,y:(box.height-128*scale)/2+(Math.floor(coast/256)+.5)*scale}})
    await page.locator('.inspector .coords').getByText('28.8°N · 14.8°W').waitFor()
    await panel.screenshot({path:join(output,'솔바람-'+label+'.png')})
    const layout=[]
    for(const width of [320,390,980]){
      await page.setViewportSize({width,height:844})
      const result=await legend.evaluate(el=>{
        const box=el.getBoundingClientRect()
        const positions=[...el.querySelectorAll('.legend-item')].map(item=>{
          const b=item.getBoundingClientRect()
          return {text:item.textContent,y:Math.round(b.y-box.y),fits:b.left>=box.left&&b.right<=box.right}
        })
        return {width:innerWidth,positions}
      })
      assert.ok(result.positions.every(p=>p.fits))
      if(after){
        const group=result.positions.map(p=>p.y)
        assert.equal(new Set(group).size,width<980?2:1)
        assert.equal(new Set(group.slice(3)).size,1)
      }
      layout.push(result)
    }
    await page.setViewportSize({width:390,height:844})
    const other={}
    for(const layer of layers){
      const pixels=await raster(layer)
      other[layer]={raster:createHash('sha256').update(Buffer.from(new Uint32Array(pixels).buffer)).digest('hex'),legend:await legend.innerText()}
    }
    await restore(legacy)
    const legacyPixels=await raster('개체 밀도'),legacyCheck=checkPixels(legacy,legacyCounts.near,legacyPixels,after)
    assert.equal(legacyPixels[coast],after?waterColor:landColor)
    await restore(ocean)
    const oceanPixels=await raster('개체 밀도'),oceanCheck=checkPixels(ocean,oceanCounts.near,oceanPixels,after)
    assert.ok(oceanCheck.waterZero>oceanPixels.length*.8)
    await panel.screenshot({path:join(output,'먼바다-'+label+'.png')})
    await restore(edge)
    const edgePixels=await raster('개체 밀도'),edgeCheck=checkPixels(edge,edgeCounts.near,edgePixels,after)
    assert.equal(edgePixels[0],palette[1])
    assert.equal(edgePixels[255],palette[1])
    return {solarCheck,legacyCheck,oceanCheck,edgeCheck,other,labels,layout}
  },{directory,viewport:{width:390,height:844},reducedMotion:'reduce'})
}
const after=await capture(build,true)
if(baseline){
  const before=await capture(baseline,false)
  assert.deepEqual(before.other,after.other)
  assert.deepEqual(before.solarCheck,after.solarCheck)
  assert.deepEqual(before.legacyCheck,after.legacyCheck)
  assert.deepEqual(before.oceanCheck,after.oceanCheck)
  assert.deepEqual(before.edgeCheck,after.edgeCheck)
}
await writeFile(join(output,'측정.json'),JSON.stringify(after,null,2))
console.log(JSON.stringify({solar:after.solarCheck,legacy:after.legacyCheck,ocean:after.oceanCheck,edge:after.edgeCheck,otherLayers:baseline?layers.length:0}))
