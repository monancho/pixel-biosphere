import {writeFile, mkdir, readFile} from 'node:fs/promises'
import {resolve, join} from 'node:path'
import {parseArgs} from 'node:util'
import {visitBuild} from './browser-lab.mjs'
import {createWorld,advance} from '../src/core/engine.ts'
import {DEFAULTS} from '../src/core/balance.ts'
import {encodeSnapshot} from '../src/core/snapshot.ts'

const {values}=parseArgs({options:{label:{type:'string',default:'observations'},seed:{type:'string',default:DEFAULTS.seed},
  day:{type:'string',default:'180'},build:{type:'string',default:'dist'},mode:{type:'string',default:'all'}}})
if(!/^[A-Za-z0-9_-]{1,64}$/.test(values.label))throw Error('캡처 묶음 이름을 확인하세요.')
const day=Number(values.day)
if(!Number.isSafeInteger(day)||day<0||day>15000)throw Error('캡처 날짜를 확인하세요.')
const dir=resolve('.work/captures',values.label)
await mkdir(dir,{recursive:true})
const world=createWorld({...DEFAULTS,seed:values.seed})
advance(world,day)
const layerNames=['지형','기온','강수','바이옴','식생','개체 밀도','비옥도']
const rows=[]
await visitBuild(async(page,browser)=>{
  const button=name=>page.getByRole('button',{name,exact:true})
  const layer=page.getByLabel('지도 레이어'),atlas=page.locator('.map-stage')
  async function restore(w) {
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'관측.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await button('닫기').click()
    await layer.selectOption('지형')
  }
  async function capture(id,label){
    await page.waitForTimeout(160)
    const file=join(dir,id+'.png')
    await atlas.screenshot({path:file})
    rows.push({id,label,date:await page.locator('.world-date').textContent(),zoom:await page.locator('.zoom-factor').textContent()})
  }
  await restore(world)
  if(values.mode==='all'||values.mode==='layers') {
    for(const [i,name] of layerNames.entries()){await layer.selectOption(name);await capture('l'+i,name)}
    await layer.selectOption('지형')
    for(const n of [1,2,4,8,16,32,64]){
      await page.getByLabel('재생 속도').selectOption(String(n))
      await button('재생').click()
      await page.waitForTimeout(650)
      await button('일시정지').click()
      await page.waitForFunction(()=>document.querySelector('.live-pill').textContent==='일시정지')
      await capture('v'+n,n+'배속')
    }
  }
  if(values.mode==='all'||values.mode==='seasons'){
    const names=['봄','여름','가을','겨울']
    const sequential=createWorld({...DEFAULTS,seed:values.seed})
    for(let s=0;s<4;s++){
      const target=day-day%360+s*90+45
      advance(sequential,target-sequential.tick)
      await restore(sequential)
      await page.locator('.planet-map').focus()
      await page.keyboard.press('0')
      await page.waitForTimeout(2000)
      await capture('s'+s+'-wide',names[s]+' · 전체')
      const a=sequential.animals.find(x=>x.species===1)??sequential.animals[0]
      if(a){
        const {width,height}=sequential.settings
        const canvas=page.locator('.planet-map'), box=await canvas.boundingBox()
        const scale=Math.min(box.width/width,box.height/height)
        const x=(box.width-width*scale)/2+(a.cell%width+.5)*scale
        const y=(box.height-height*scale)/2+(Math.floor(a.cell/width)+.5)*scale
        await canvas.click({position:{x,y}})
        await page.mouse.move(box.x+x,box.y+y)
        for(let z=0;z<3;z++){await page.mouse.wheel(0,-130);await page.waitForTimeout(60)}
        await capture('s'+s+'-herd',names[s]+' · 무리')
        for(let z=0;z<2;z++){await page.mouse.wheel(0,-130);await page.waitForTimeout(60)}
        await capture('s'+s+'-detail',names[s]+' · 근접')
      }
    }
  }
  if(rows.length===0)throw Error('캡처 항목을 선택하세요.')
  const sheet=await browser.newPage()
  const width=332,height=191,cols=3
  await sheet.setViewportSize({width:width*cols,height:height*Math.ceil(rows.length/cols)})
  await sheet.setContent('<style>*{box-sizing:border-box}body{margin:0;background:#1c241d;color:#edf0db;font:14px system-ui}main{display:grid;grid-template-columns:repeat(3,332px)}figure{margin:0;padding:5px;height:191px}img{width:100%;height:156px;object-fit:contain}figcaption{padding:3px}</style><main></main>')
  for(const row of rows){
    const bytes=await readFile(join(dir,row.id+'.png'))
    await sheet.evaluate(async([src,caption])=>{
      const f=document.createElement('figure'),img=new Image(),text=document.createElement('figcaption')
      img.src=src;await img.decode();text.textContent=caption;f.append(img,text);document.querySelector('main').append(f)
    },['data:image/png;base64,'+bytes.toString('base64'),row.label+' · '+row.date+' · '+row.zoom])
  }
  await sheet.screenshot({path:join(dir,'overview.png')})
  await writeFile(join(dir,'conditions.json'),JSON.stringify({seed:values.seed,day,rows},null,2))
},{directory:values.build,reducedMotion:'reduce'})
console.log(JSON.stringify({label:values.label,captures:rows.length,seed:values.seed,day}))
