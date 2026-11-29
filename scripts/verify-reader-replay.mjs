import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {visitBuild} from './browser-lab.mjs'

const folder=process.argv[2] || '.work/replay-reader'
await mkdir(folder,{recursive:true})
const readme=await readFile(new URL('../README.md',import.meta.url),'utf8')
const guide=readme.split('<summary>솔바람의 순록 멸종을 직접 재현하기</summary>')[1]?.split('</details>')[0]
assert.ok(guide,'README의 재현 안내를 찾을 수 없습니다.')
const codes=[...guide.matchAll(/^```text\r?\n(PB[12]\.[A-Za-z0-9_-]+)\r?\n```/gm)].map(match=>match[1])
assert.deepEqual(codes.map(text=>text.slice(0,4)),['PB1.','PB2.'])
const cases=[...guide.matchAll(/^\| [^|]*?(PB[12]) \| (\d+년 \d+일) \(경과 ([\d,]+)일\) \| ([^|]+?) \| ([^|]+?) \|/gm)]
assert.equal(cases.length,2)
const steps=[...guide.matchAll(/^\d+\. (.+)$/gm)].map(match=>match[1])
assert.equal(steps.length,3)
const labels=steps.map(step=>[...step.matchAll(/\*\*(.+?)\*\*/g)].map(match=>match[1]))
const [[settings],[read,create,speed,value,pause],[chronicle,event,sitePanel]]=labels
const fieldName=steps[0].match(/‘([^’]+)’/)?.[1]
assert.ok(fieldName)
assert.equal(value,'64×')
const records=[]
for(const [,rule,date,dayText,site,cause] of cases){
  const text=codes.find(value=>value.startsWith(rule+'.'))
  assert.ok(text)
  const tick=Number(dayText.replaceAll(',',''))
  records.push(await visitBuild(async(page,browser)=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    const range=page.getByLabel('관측 시점 되감기')
    await button(settings).click()
    const field=page.getByLabel(fieldName)
    await browser.grantPermissions(['clipboard-read','clipboard-write'],{origin:new URL(page.url()).origin})
    await page.evaluate(value=>navigator.clipboard.writeText(value),text)
    await field.focus()
    await field.press('ControlOrMeta+a')
    await field.press('ControlOrMeta+v')
    assert.equal(await field.inputValue(),text)
    await button(read).click()
    await page.getByText('공유 문자열에서 설정을 읽었습니다.').waitFor()
    await button(create).click()
    await page.getByText('새 행성을 생성합니다.').waitFor()

    const entry=page.locator('.log-entry').filter({has:page.getByText(event,{exact:true})})
    await page.getByRole('heading',{name:chronicle}).waitFor()
    await page.getByRole('heading',{name:sitePanel,exact:true}).waitFor()
    const startTick=Number(await range.inputValue()), started=Date.now()
    await page.getByRole('combobox',{name:'재생 '+speed}).selectOption({label:value})
    await entry.waitFor({state:'attached',timeout:120_000})
    const detected=Date.now(), renderTick=Number(await range.inputValue())
    assert.ok(renderTick>=tick)
    assert.equal(await entry.locator('.log-time').innerText(),date+' · '+site)
    assert.ok((await entry.locator('.log-detail').innerText()).includes(cause))
    // 확인 날짜를 지났을 때 눌러 실제로 시계가 뒤로 이동했는지도 검사한다.
    await page.waitForFunction(at=>Number(document.querySelector('.timeline input').value)>at,tick)
    await button(pause).click()
    await page.waitForFunction(()=>document.querySelector('.live-pill').textContent==='일시정지')
    const stoppedTick=Number(await range.inputValue())
    assert.ok(stoppedTick>tick)
    await entry.scrollIntoViewIfNeeded()
    await page.locator('#chronicle').screenshot({path:join(folder,rule+'-연대기.png'),animations:'disabled'})
    await entry.click()
    await page.waitForFunction(({date,site})=>document.querySelector('.world-date').textContent===date &&
      document.querySelector('.coords').textContent===site &&
      document.querySelector('.zoom-factor').textContent==='4×' &&
      document.querySelector('.live-pill').textContent==='일시정지',{date,site})
    assert.equal(Number(await range.inputValue()),tick)
    await page.locator('.map-stage').scrollIntoViewIfNeeded()
    // 4배 표시가 먼저 바뀌므로 카메라 이동이 끝난 뒤 지도 한가운데의 실제 셀도 확인한다.
    await page.waitForTimeout(1500)
    await page.locator('.planet-map').click()
    assert.equal(await page.locator('.coords').innerText(),site)
    await page.screenshot({path:join(folder,rule+'-되감기.png'),animations:'disabled'})
    const arrived=Date.now()
    await button(settings).click()
    assert.equal(await field.inputValue(),text)
    return {rule,date,site,cause,tick,startTick,renderTick,stoppedTick,zoom:'4×',browser:browser.browser().version(),
      started:new Date(started).toISOString(),sampleSeen:new Date(detected).toISOString(),arrivalCaptured:new Date(arrived).toISOString(),
      elapsedSeconds:(detected-started)/1000}
  },{reducedMotion:'reduce'}))
  console.log(JSON.stringify(records.at(-1)))
}
await writeFile(join(folder,'measurements.json'),JSON.stringify(records,null,2)+'\n')
