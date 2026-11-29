import { chromium } from 'playwright-core'
import { mkdirSync,writeFileSync } from 'node:fs'
import { resolve,join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [html,folder,...seeds]=process.argv.slice(2)
if(!html||!folder)throw Error('사용법: node scripts/capture-environments.mjs 관측소.html 새출력폴더 [시드...]')
const target=resolve(folder)
mkdirSync(target)
const browser=await chromium.launch({channel:'msedge'})
const stations=['상류 산지','화산암 지대','퇴적암 사면','해안','같은 위도대 내륙','얕은 연안','깊은 외해','극해','닫힌 호수','본류 합류점','하구']
try{
  for(const [j,seed] of (seeds.length?seeds:['솔바람','은모래']).entries()){
    const dir=join(target,'planet-'+(j+1));mkdirSync(dir)
    const context=await browser.newContext({offline:true,viewport:{width:1180,height:850}})
    try{
      const p=await context.newPage(),errors=[],results=[]
      p.on('pageerror',e=>errors.push(String(e)));p.setDefaultTimeout(150000)
      await p.goto(pathToFileURL(resolve(html)).href)
      const env=p.locator('.env-view'),btn=s=>env.getByRole('button',{name:s,exact:true}).first()
      const ready=()=>p.waitForFunction(()=>document.querySelector('.env-view .formation-side dt')&&!document.querySelector('.env-status').textContent)
      await ready()
      if(seed!=='솔바람'){
        await p.getByRole('textbox',{name:'새 행성 시드'}).fill(seed)
        await p.getByRole('button',{name:'행성 생성',exact:true}).click()
        await p.waitForFunction(s=>[...document.querySelectorAll('dialog[open] header p')].some(e=>e.textContent.includes(s)),seed)
        if(!await env.isVisible())await p.getByRole('button',{name:'대기·물 순환',exact:true}).click()
        await ready()
      }
      const slider=env.getByLabel('환경 관측일')
      await slider.evaluate(s=>{s.value='15';s.dispatchEvent(new Event('input',{bubbles:true}))})
      await ready();await p.waitForFunction(()=>document.querySelector('.env-time output').textContent.includes('15일'))
      const region=env.locator('.river-region .region-map'),globe=env.locator('.formation-scene .formation-map')
      async function capture(canvas,name){
        const data=await canvas.evaluate(c=>c.toDataURL('image/png').split(',')[1])
        writeFileSync(join(dir,name+'.png'),Buffer.from(data,'base64'))
      }
      for(const [k,name] of stations.entries()){
        if(!await btn(name).count()){results.push({name,available:false});continue}
        await env.getByLabel('환경 관측층').selectOption('surface')
        await btn(name).click();await btn('지점 남중').click()
        const image='site-'+(k+1)
        const metrics=await env.locator('.formation-side dl div').evaluateAll(rows=>Object.fromEntries(rows.map(r=>[r.querySelector('dt').textContent,r.querySelector('dd').textContent])))
        const coordinates=await env.locator('.formation-side .formation-meta').innerText()
        const hour=Number(await env.getByLabel('행성 시각').inputValue())
        await capture(globe,image+'-globe')
        await btn('이 지점 지역 확대').click();await capture(region,image+'-region');await btn('행성으로').click()
        results.push({name,available:true,image,hour,coordinates,metrics})
      }
      await p.setViewportSize({width:390,height:844})
      const mobile=await p.evaluate(()=>({width:innerWidth,document:document.documentElement.scrollWidth}))
      if(errors.length||mobile.document>mobile.width)throw Error(JSON.stringify({errors,mobile}))
      writeFileSync(join(dir,'관측.json'),JSON.stringify({seed,day:15,viewport:[1180,850],mobile,results,errors},null,2))
      console.log(seed+' · '+results.filter(r=>r.available).length+'개 지점 · 오프라인 캡처 완료')
    }finally{await context.close()}
  }
}finally{await browser.close()}
