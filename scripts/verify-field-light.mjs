import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'

// 오프라인 배포본에서 물·바람의 독립 정지와 움직인 뒤의 이음매를 같은 시각에 검사한다.
const browser=await chromium.launch({channel:'msedge'})
try {
  const page=await browser.newPage({offline:true,reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  await page.goto(pathToFileURL(resolve(process.argv[2]??'dist/field.html')).href)
  const canvas=page.locator('.field-scene')
  const ready=()=>page.waitForFunction(()=>{
    const d=document.querySelector('.field-scene')?.dataset
    return d?.ready==='true'&&d.x===d.renderX&&d.y===d.renderY
  })
  await ready()
  async function pixels(){
    return Buffer.from(await canvas.evaluate(c=>{
      const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data
      let s=''
      for(let i=0;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192))
      return btoa(s)
    }),'base64')
  }
  function compare(a,b,offset=0){
    const w=320,h=232
    let changed=0
    for(let y=0;y<h;y++)for(let x=offset;x<w;x++){
      const i=4*(y*w+x),j=i-offset*4
      if(a[i]!==b[j]||a[i+1]!==b[j+1]||a[i+2]!==b[j+2])changed++
    }
    return changed
  }
  const setLight=(label,value)=>page.getByLabel(label,{exact:true}).evaluate((e,v)=>{
    e.value=String(v);e.dispatchEvent(new Event('input'))
  },value)
  await setLight('빛 방향',0)
  const rear=await pixels()
  await setLight('빛 방향',360)
  assert.equal(compare(rear,await pixels()),0)
  await setLight('직사광',0)
  const dark=await pixels()
  await setLight('빛 방향',180)
  assert.equal(compare(dark,await pixels()),0)
  const angularContrast=(first,second)=>{
    let total=0
    for(let i=0;i<first.length;i+=4)
      for(let ch=0;ch<3;ch++)total+=Math.abs(first[i+ch]-second[i+ch])
    return total
  }
  const contrasts=[]
  for(const power of [1,5,75]){
    await setLight('직사광',power)
    await setLight('빛 방향',0)
    const first=await pixels()
    await setLight('빛 방향',180)
    contrasts.push(angularContrast(first,await pixels()))
  }
  assert.ok(contrasts[0]<contrasts[1]&&contrasts[1]<contrasts[2],'약광에서 방향별 명암 차이가 점진적으로 커진다')
  await setLight('직사광',75)
  await setLight('빛 방향',32)
  // 브라우저 제어 자체는 실제 시간을 사용하고 장면의 재생 콜백만 수동으로 한 프레임씩 진행한다.
  await page.evaluate(()=>{
    const native=window.requestAnimationFrame,cancel=window.cancelAnimationFrame
    const queue=new Map()
    let sequence=900000,clock=1000
    window.requestAnimationFrame=f=>{queue.set(++sequence,f);return sequence}
    window.cancelAnimationFrame=id=>{if(!queue.delete(id))cancel.call(window,id)}
    window.stepField=()=>{clock+=80;const tasks=[...queue.values()];queue.clear();for(const f of tasks)f(clock)}
    window.restoreField=()=>{window.requestAnimationFrame=native;window.cancelAnimationFrame=cancel}
  })
  const toggle=label=>page.getByLabel(label,{exact:true}).evaluate(e=>e.click())
  const button=name=>page.getByRole('button',{name,exact:true}).evaluate(e=>e.click())
  const step=()=>page.evaluate(()=>{for(let n=0;n<18;n++)window.stepField()})
  await toggle('물결 움직임');await toggle('잎바람');await button('움직임 재생')
  const stopped=await pixels();await step()
  assert.equal(compare(stopped,await pixels()),0)
  await toggle('물결 움직임');await step()
  const water=await pixels(),waterChanges=compare(stopped,water)
  await toggle('물결 움직임');await toggle('잎바람');await step()
  const animated=await pixels(),windChanges=compare(water,animated)
  assert.ok(waterChanges>100&&windChanges>100)
  await button('움직임 멈춤');await page.evaluate(()=>window.restoreField())
  await canvas.press('Shift+ArrowRight');await ready()
  const overlap=compare(animated,await pixels(),96)
  await canvas.press('Shift+ArrowLeft');await ready()
  const revisit=compare(animated,await pixels())
  assert.deepEqual({overlap,revisit,errors},{overlap:0,revisit:0,errors:[]})
  console.log(JSON.stringify({'물결만 재생한 변화 픽셀':waterChanges,'잎바람만 재생한 변화 픽셀':windChanges,
    '움직인 뒤 정지한 시각의 인접 불일치':overlap,'원위치 불일치':revisit,'직사광 0%에서 반대 방향 간 차이':0,'오프라인 오류':errors}))
} finally {await browser.close()}
