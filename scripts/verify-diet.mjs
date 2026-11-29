import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {visitBuild} from './browser-lab.mjs'
import {dietDays} from './diet-days.mjs'

// 361~2,400일 섭식 분기에서 직접 센 사냥·사체 섭취·당일 이중 식사. 앞 열은 규칙 1, 뒤는 새 기본이다.
const expected = [
  ['솔바람', [897,5891,33], [758,6603,17]],
  ['달여울', [876,7701,32], [895,6601,27]],
  ['은모래', [791,8360,28], [794,7828,18]],
  ['해오름', [847,7768,21], [858,8053,20]],
  ['철새곶', [812,8481,26], [840,7508,32]],
]
const days = 2400
const work = resolve('.work')
await mkdir(work,{recursive:true})
const temporary = await mkdtemp(join(work,'diet-days-'))
try{
  const entry = fileURLToPath(new URL('./diet-days.mjs',import.meta.url))
  await build({
    configFile:false,publicDir:false,logLevel:'error',
    build:{outDir:temporary,emptyOutDir:false,lib:{entry,name:'dietCheck',formats:['iife'],fileName:()=>'core.js'}},
  })
  await writeFile(join(temporary,'index.html'),'<!doctype html><meta charset="utf-8"><script src="core.js"></script>')
  await visitBuild(async(page,browser)=>{
    const cdp=await browser.newCDPSession(page)
    const {product}=await cdp.send('Browser.getVersion')
    await cdp.detach()
    async function verify(seed,neighborRule,counts){
      const rule=neighborRule??2
      const [node,chrome]=await Promise.all([
        dietDays(seed,days,neighborRule),
        page.evaluate(({seed,days,neighborRule})=>window.dietCheck.dietDays(seed,days,neighborRule),{seed,days,neighborRule}),
      ])
      assert.equal(node.neighborRule,rule)
      assert.equal(chrome.neighborRule,rule)
      assert.deepEqual(node.meals,counts,seed+' 독립 식사 원장')
      assert.deepEqual(chrome.meals,counts,seed+' Chrome 식사 원장')
      assert.equal(node.hashes.length,days+1)
      assert.equal(chrome.hashes.length,days+1)
      for(const [day,hash] of node.hashes.entries()){
        assert.equal(chrome.hashes[day],hash,seed+' 경과 '+day+'일')
      }
      const sha256=createHash('sha256').update(node.hashes.join('\n')).digest('hex')
      console.log(JSON.stringify({seed,neighborRule:rule,days,states:node.hashes.length,node:process.version,chrome:product,meals:counts,sha256}))
    }
    for(const [seed,legacy,current] of expected){
      await verify(seed,1,legacy)
      await verify(seed,undefined,current)
    }
  },{directory:temporary,channel:'chrome'})
}finally{
  await rm(temporary,{recursive:true,force:true})
}
