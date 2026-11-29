import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {visitBuild} from './browser-lab.mjs'
import {DEFAULTS} from '../src/core/balance.ts'
import {createWorld,advance} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'

for (const [width,height] of [[256,128],[127,65]]) {
  const world=createWorld({...DEFAULTS,width,height})
  advance(world,180)
  const report=await visitBuild(async page=>{
    await page.addInitScript(()=>{
      const seen=new WeakSet(), original=CanvasRenderingContext2D.prototype.drawImage
      window.tileAudit={count:0,draws:0}
      CanvasRenderingContext2D.prototype.drawImage=function(source,...args){
        if(this.canvas.matches('.planet-map') && source instanceof HTMLCanvasElement &&
           source.width<=128 && source.height<=128 && source.width%16===0 && source.height%16===0){
          window.tileAudit.draws++
          if(!seen.has(source)){seen.add(source);window.tileAudit.count++}
        }
        return original.call(this,source,...args)
      }
    })
    await page.reload()
    await page.locator('.loading-state').waitFor({state:'hidden'})
    const button=name=>page.getByRole('button',{name,exact:true})
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(world))})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await button('닫기').click()
    const map=page.locator('.planet-map')
    const rect=await map.boundingBox(),cx=rect.x+rect.width/2,cy=rect.y+rect.height/2
    async function center(){
      await map.focus();await page.keyboard.press('0');await page.waitForTimeout(2500)
      await page.mouse.move(cx,cy)
      for(let i=0;i<2;i++){await page.mouse.wheel(0,-130);await page.waitForTimeout(120)}
      await page.waitForFunction(()=>window.tileAudit.draws>0)
      const png=await map.evaluate(canvas=>canvas.toDataURL('image/png').split(',')[1])
      return createHash('sha256').update(Buffer.from(png,'base64')).digest('hex')
    }
    const before=await center()
    for(let i=1;i<=36;i++){
      await page.mouse.move(cx,cy);await page.mouse.down()
      await page.mouse.move(cx-230,cy+(i%12<6?45:-45),{steps:3});await page.mouse.up()
      await page.waitForTimeout(85)
    }
    const after=await center()
    const {count,draws}=await page.evaluate(()=>window.tileAudit)
    assert.ok(draws>300,'여러 지도 조각을 실제로 지나야 합니다.')
    assert.ok(count<=192,'같은 크기 행성에서 지도 조각 캔버스는 192개 이하여야 합니다.')
    assert.equal(after,before,'다른 경도로 이동한 뒤 같은 지점의 픽셀이 달라졌습니다.')
    return {width,height,surfaces:count,draws,pixelSha256:after}
  },{reducedMotion:'reduce'})
  console.log(JSON.stringify(report))
}
