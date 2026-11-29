import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {advance,createWorld} from '../src/core/engine.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'
import {BIOMES,SPECIES,dateLabel} from '../src/ui/pixels.ts'
import {visitBuild} from './browser-lab.mjs'

// 실제 Canvas 호출에서 범례·그래프의 선과 끝표식, 표본 좌표를 읽는다.
function observeCanvas(){
  const prototype=CanvasRenderingContext2D.prototype,paths=new WeakMap(),painted=new WeakMap()
  function watch(method,record){
    const original=prototype[method]
    prototype[method]=function(...args){
      if(this.canvas.matches('.history-plot,.series-key'))record(this,args)
      return original.apply(this,args)
    }
  }
  watch('setTransform',ctx=>painted.set(ctx.canvas,[]))
  watch('beginPath',ctx=>paths.set(ctx,[]))
  for(const method of ['moveTo','lineTo','arc','rect'])
    watch(method,(ctx,args)=>paths.get(ctx)?.push([method,...args]))
  watch('stroke',ctx=>{
    if(!painted.has(ctx.canvas))painted.set(ctx.canvas,[])
    painted.get(ctx.canvas).push({ink:ctx.strokeStyle,dash:ctx.getLineDash(),width:ctx.lineWidth,alpha:ctx.globalAlpha,path:paths.get(ctx)})
  })
  watch('fill',ctx=>{
    const entry=painted.get(ctx.canvas)?.at(-1)
    if(entry){entry.marks??=[];entry.marks.push(paths.get(ctx))}
  })
  window.plotRead=()=>{
    const buttons=[...document.querySelectorAll('.series-chip')]
    return {keys:buttons.map(b=>({
      name:b.getAttribute('aria-label'),value:b.querySelector('.series-value').textContent,on:b.getAttribute('aria-pressed')==='true',
      shape:painted.get(b.querySelector('.series-key'))?.[0],
    })),lines:painted.get(document.querySelector('.history-plot'))}
  }
}

const [file,directory='dist']=process.argv.slice(2)
let raw
if(file)raw=await readFile(file,'utf8')
else{
  const w=createWorld();advance(w,492);raw=encodeSnapshot(w)
}
const hist=JSON.parse(raw).state.history,last=hist.at(-1)
const result=await visitBuild(async page=>{
  await page.addInitScript(observeCanvas);await page.reload()
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('설정').click()
  await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(raw)})
  await page.getByText('관측 파일을 열었습니다.').waitFor();await button('닫기').click()
  const select=page.getByLabel('그래프 지표')
  const read=()=>page.evaluate(()=>window.plotRead())
  function mark(p){
    if(p[0][0]==='arc')return '원'
    if(p[0][0]==='rect')return '네모'
    assert.deepEqual(p.map(v=>v[0]),['moveTo','lineTo','lineTo']);return '세모'
  }
  const signature=s=>[s.ink,s.dash,mark(s.marks.at(-1))]
  function center(p){
    const [cmd,x,y]=p[0]
    return cmd==='arc'?[x,y]:cmd==='rect'?[x+3,y+3]:[x,y+4]
  }
  function inspect(data,names,values,unit=''){
    const {keys,lines}=data
    assert.deepEqual(keys.map(k=>k.name),names)
    const visible=keys.filter(k=>k.on)
    const grids=lines.filter(l=>l.width===1),series=lines.filter(l=>l.width>1)
    assert.equal(series.length,visible.length)
    assert.equal(new Set(keys.map(k=>JSON.stringify(signature(k.shape).slice(1)))).size,keys.length)
    for(const [i,key] of keys.entries())assert.equal(key.value,values(last)[i].toLocaleString('ko')+unit)
    if(!visible.length)return
    const ys=grids.map(l=>l.path[0][2]),top=Math.min(...ys),bottom=Math.max(...ys)
    const left=grids[0].path[0][1],right=grids[0].path.at(-1)[1]
    const cells=hist.flatMap(s=>values(s).filter((_,i)=>keys[i].on))
    const hi=Math.max(1,...cells),lo=Math.min(0,...cells)
    for(const [i,key] of keys.entries()){
      if(!key.on)continue
      const line=series.find(l=>l.ink===key.shape.ink)
      assert.deepEqual(signature(line),signature(key.shape),key.name)
      assert.deepEqual(center(line.marks.at(-1)),line.path.at(-1).slice(1))
      assert.deepEqual(center(key.shape.marks.at(-1)),key.shape.path.at(-1).slice(1))
      if(hist.length>=keys.length+2){
        assert.equal(line.marks.length,2)
        assert.equal(mark(line.marks[0]),mark(line.marks[1]))
        const middle=center(line.marks[0])
        assert.ok(line.path.slice(1,-1).some(([,x,y])=>Math.abs(middle[0]-x)<.001 && Math.abs(middle[1]-y)<.001))
      }
      assert.equal(line.path.length,hist.length)
      for(const [j,sample] of hist.entries()){
        const x=left+(right-left)*(sample.tick-hist[0].tick)/Math.max(1,last.tick-hist[0].tick)
        const y=bottom-(bottom-top)*(values(sample)[i]-lo)/(hi-lo)
        assert.ok(Math.abs(line.path[j][1]-x)<.001 && Math.abs(line.path[j][2]-y)<.001,key.name)
      }
    }
  }
  const pop=s=>s.pop,biome=s=>s.biomes
  const all=await read();inspect(all,SPECIES,pop)
  await select.focus();await page.keyboard.press('Tab')
  assert.equal(await button('산토끼').evaluate(b=>b===document.activeElement),true)
  await page.keyboard.press('Space')
  const fewer=await read();inspect(fewer,SPECIES,pop)
  assert.equal(fewer.keys[0].on,false)
  assert.deepEqual(fewer.keys.map(k=>signature(k.shape)),all.keys.map(k=>signature(k.shape)))
  await page.keyboard.press('Enter')
  const restored=await read();inspect(restored,SPECIES,pop)
  assert.equal(restored.keys[0].on,true)
  await button('늑대').focus()
  const wolf=await read()
  assert.equal(wolf.lines.at(-1).ink,wolf.keys[4].shape.ink)
  assert.equal(wolf.lines.at(-1).alpha,1)
  assert.ok(wolf.lines.filter(s=>s.width>1).slice(0,-1).every(s=>s.alpha<1))
  await select.selectOption('바이옴 면적')
  await page.setViewportSize({width:390,height:844})
  await page.waitForFunction(()=>document.querySelector('.history-plot').clientWidth<390)
  await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
  const nine=await read();inspect(nine,BIOMES,biome,'칸')
  assert.ok(await page.locator('.series-chip').evaluateAll(list=>list.every(el=>{
    const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height>=24
  })))
  for(const name of BIOMES)await button(name).press('Space')
  inspect(await read(),BIOMES,biome,'칸')
  await button('타이가').press('Enter');inspect(await read(),BIOMES,biome,'칸')
  for(const [metric,value] of [['평균 기온',last.temp.toFixed(1)+'°'],['평균 강수',(last.rain*100).toFixed(1)+'%']]){
    await select.selectOption(metric);assert.equal((await read()).keys[0].value,value)
  }
  await select.selectOption('종별 개체 수')
  const again=await read();inspect(again,SPECIES,pop)
  assert.deepEqual(again.keys.map(k=>signature(k.shape)),all.keys.map(k=>signature(k.shape)))
  assert.ok((await page.locator('.plot-span').innerText()).includes(dateLabel(last.tick)))
  return {tick:JSON.parse(raw).state.tick,sample:last.tick,samples:hist.length,species:SPECIES.length,biomes:BIOMES.length,width:390}
},{directory,reducedMotion:'reduce'})
console.log(JSON.stringify(result))
