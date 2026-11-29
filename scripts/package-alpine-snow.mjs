import { readFileSync,readdirSync,writeFileSync,renameSync,mkdirSync } from 'node:fs'
import { basename,join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const [source,output]=process.argv.slice(2)
if(!source||!output)throw Error('적설 장면·결과 폴더를 입력하세요.')
const books=readdirSync(source).filter(name=>/^촬영-\d+\.json$/.test(name)).map(name=>JSON.parse(readFileSync(join(source,name),'utf8'))).sort((a,b)=>a.year-b.year)
if(!books.length)throw Error('집계한 촬영 연차가 없습니다.')
const first=books[0],years=books.map(b=>b.year)
for(const book of books)assert(book.seed===first.seed&&book.width===first.width&&book.height===first.height)
const number=(value,places=0)=>(Math.abs(value)<.5*10**(-places)?0:value).toLocaleString('ko-KR',{minimumFractionDigits:places,maximumFractionDigits:places})
const html=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const city=(lat,lon)=>number(Math.abs(lat),1)+'°'+(lat<0?'S':'N')+' · '+number(Math.abs(lon),1)+'°'+(lon<0?'W':'E')
const sites=['사면별 적설','습윤 고산','건조 고산','극지 저지','극지 해빙','깊은 외해']
function card(row,book){
  const bytes=readFileSync(join(source,row.image)),pic='data:image/png;base64,'+bytes.toString('base64')
  const label={winter:'겨울 표본',summer:'늦여름 표본',maximum:'최대 적설',minimum:'최소 적설'}[row.extreme]
  const observed=row.marine?'저지 '+label+'일':label
  const metric=row.marine?'해빙 '+number(row.ice*100,1)+'%':number(row.mm,1)+' <small>mm SWE</small>'
  const snowInfo=row.marine?'수심 '+number(row.depth)+' m · 해수면':'이월 '+number(row.oldMm,1)+' mm · 최장 '+row.years+'년 잔존'
  const bands=row.bandMm.map(v=>number(v,1))
  const yearDay=book.year+'년 '+row.seasonDay+'일'
  const surface=row.marine?'':'<div class="bands"><span>저지 '+bands[0]+' / '+bands[1]+'</span><span>고지 '+bands[2]+' / '+bands[3]+'</span></div>'
  const timeAndCover = '태양 '+number(row.altitude)+'° · '+row.day+'일째'+(row.marine?'':' · 눈 피복 '+number(100*row.cover)+'%')
  return `<figure>
    <figcaption><b>${observed}</b><span>${yearDay}</span></figcaption>
    <img src="${pic}" alt="${html(row.name+' '+yearDay+' '+observed)}">
    <div class="values">
      <strong>${metric}</strong><span>${snowInfo}</span>${surface}
      <small>${timeAndCover}</small>
    </div>
  </figure>`
}
function section(name){
  const col={winter:0,summer:1,maximum:0,minimum:1}
  const frames=books.map(book=>({book,rows:book.rows.filter(r=>r.name===name).sort((a,b)=>col[a.extreme]-col[b.extreme])})).filter(v=>v.rows.length)
  if(!frames.length)return ''
  const r=frames[0].rows[0],loc=city(r.lat,r.lon)
  const terrain=r.marine?'수심 '+number(r.depth)+' m':'해발 '+number(r.elevationM)+' m · '+html(r.rock)+' · 표층 '+number(r.coverDepth,2)+' m'
  const type=r.marine?'해수 관측':'육상 관측'
  let note=''
  if(name==='사면별 적설')note='<p class="reading">첫해 늦여름에 사면별 눈 피복 차가 큰 북반구 산지를 골랐습니다. 매년 같은 격자에서 겨울 315일과 늦여름 135일을 봅니다.</p>'
  if(name==='극지 저지'&&first.originalPolar!==undefined&&first.originalPolar!==r.id)note='<p class="reading">초기 관측점 '+first.originalPolar+'은 지역 확대에서 수면으로 보였습니다. 육지가 확인된 '+r.id+'에서 각 연도를 하루씩 다시 재생해 최대·최소를 측정했습니다.</p>'
  const galleries=[],details=[]
  for(const {book,rows} of frames){
    assert.equal(rows.length,2,'연차별 한 쌍의 장면')
    assert(rows.every(row=>row.id===r.id),'비교할 세계 좌표')
    galleries.push(`<div class="year"><h3>${book.year}년차</h3>
      <div class="pair">${rows.map(row=>card(row,book)).join('')}</div></div>`)
    for(const v of rows){
      const observedCover=number(100*(v.marine?v.ice:v.cover),1)+'%'
      const melt=v.marine?'해수면':number(v.melt,2)+' mm'
      const ages=v.marine?'해수면':v.bandYears.join(' / ')
      details.push(`<tr><th>${book.year}년 ${v.seasonDay}일</th>
        <td>${observedCover}</td><td>${melt}</td><td>${ages}</td>
        <td>${number(v.hour,2)} h</td><td>${v.projection}</td></tr>`)
    }
  }
  return `<section>
    <header><h2>${name}</h2><p>${type} · 격자 ${r.id} · ${loc} · ${terrain}</p></header>
    ${note}<div class="book" style="--books:${frames.length}">${galleries.join('')}</div>
    <details><summary>${name} 관측값 자세히 보기</summary>
      <div class="scroll"><table><thead><tr><th>연차·표본</th><th>지표 피복</th><th>당일 융설</th>
        <th>사면별 잔존 연수¹</th><th>현지 남중 시각²</th><th>투영</th>
      </tr></thead><tbody>${details.join('')}</tbody></table></div>
    </details>
  </section>`
}
const markup=`<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PB10 · 고산 적설 비교</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#111e23;color:#edf0e8;font-family:"Malgun Gothic","맑은 고딕",sans-serif}
  main{max-width:1340px;padding:46px 44px 28px;margin:auto}
  h1,h2,h3,p,figure{margin:0}
  .intro{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:end;border-bottom:2px solid #bbccad;padding:8px 0 24px}
  h1{font-size:clamp(30px,3.4vw,54px);line-height:1.16;letter-spacing:-.065em}
  .meta{margin-bottom:8px;color:#c3d5c8;font-size:14px}
  .intro p{line-height:1.7;font-size:14px;color:#cedbd5}
  .reading{padding:15px 0;color:#b2c6c6;line-height:1.65;font-size:13px}
  section{border-top:1px solid #50636a;padding:18px 0 15px}
  section header{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 16px;margin-bottom:10px}
  h2{font-size:23px;font-weight:650;letter-spacing:-.06em}
  header p{font-size:13px;color:#b4c8c9}
  .book{display:grid;grid-template-columns:repeat(var(--books),minmax(0,1fr));gap:16px}
  .year{min-width:0}
  h3{font-size:13px;letter-spacing:.04em;color:#cddfc0;border-bottom:1px solid #657969;padding:0 0 5px;margin-bottom:5px}
  .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
  figure{min-width:0;background:#1c2d32;border:1px solid #34484e}
  figcaption{display:flex;justify-content:space-between;gap:3px;padding:6px 8px;color:#dce5d8;font-size:12px}
  figcaption span{color:#bfcfcf}
  figure img{display:block;width:100%;aspect-ratio:18/11;image-rendering:pixelated;object-fit:cover}
  .values{padding:7px 9px;color:#d1dfdc;font-size:11px;line-height:1.55}
  .values strong{font-size:19px;font-weight:650;color:#f4f1df;margin-right:8px;white-space:nowrap}
  .values small{font-size:10px;color:#acc1bf}
  .values strong small{font-size:11px}
  .values>small,.values>span{display:block}
  .bands{display:flex;flex-wrap:wrap;gap:0 10px}
  .scroll{overflow-x:auto}
  details{font-size:12px;color:#becdca;margin:8px 0 0}
  summary{cursor:pointer;width:max-content}
  th,td{padding:5px 9px;text-align:left;white-space:nowrap}
  footer{padding:14px 0;font-size:12px;color:#bbc9c7;line-height:1.7;border-top:1px solid #516469}
  @media(max-width:760px){main{padding:23px 13px}
  .intro{display:block}
  .intro p{margin-top:12px}
  .book{grid-template-columns:1fr}
  .values strong{font-size:16px}
  .values{padding:5px;font-size:10px}
  figcaption{padding:5px;font-size:10px}
  section header{display:block}
  h2{margin-bottom:4px}
  }
</style>
<main>
  <div class="intro">
    <div><div class="meta">PB10 · ${html(first.seed)} · ${first.width} × ${first.height} · ${years.join('년차 / ')}년차</div>
      <h1>고산에서 극해까지</h1></div>
    <p>겨울과 늦여름에 같은 산비탈을 다시 보고, 습윤·건조 고산의 연중 최대·최소 적설을 비교합니다.
       극지 저지와 두 해역은 같은 날짜를 공유합니다. 모든 장면은 관측소의 지역 렌더러에서 구름을 끄고 현지 남중 시각으로 촬영했습니다.</p>
  </div>
  <p class="reading">SWE는 눈을 녹인 물의 깊이입니다. 저지·고지의 두 값은 각각 적도향 / 극향 사면의 SWE(mm)입니다.
    눈 피복은 격자 평균이며 눈이 걷힌 자리는 토양이나 기반암이 드러납니다.
    이월량은 이전 지역 연도를 지낸 눈, 잔존 연수는 가장 오래 남은 사면의 기록입니다.</p>
  ${sites.map(section).join('')}
  <footer>¹ 저지 적도향, 저지 극향, 고지 적도향, 고지 극향 순서입니다. 3년 이상 잔존한 구획을 다년설로 집계합니다. 해빙은 바다 위 얼음 비율입니다.<br>
    ² 남중은 각 날짜에 태양이 가장 높아진 모형 시각입니다. 계절에 따라 남중 고도가 바뀌며 극야에는 해가 수평선 아래에 머뭅니다. 모형 1년은 360일입니다.</footer>
</main></html>`
const directory=resolve(output);mkdirSync(directory,{recursive:true})
const target=join(directory,'PB10-고산-적설-비교.html'),shot=join(directory,'PB10-고산-적설-비교.png')
const temp=resolve(source,'미리보기.html'),previewPng=resolve(source,'미리보기.png')
writeFileSync(temp,markup)
const browser=await chromium.launch({channel:'msedge'})
try{
  const page=await browser.newPage({offline:true,viewport:{width:years.length<2?940:1440,height:950},deviceScaleFactor:1})
  const network=[],errors=[]
  page.on('request',req=>{if(/^https?:/.test(req.url()))network.push(req.url())})
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(pathToFileURL(temp).href)
  const valid=await page.locator('figure img').evaluateAll(images=>images.length&&images.every(img=>img.complete&&img.naturalWidth>0))
  assert(valid);assert.equal(await page.locator('h2').count(),sites.filter(n=>first.rows.some(r=>r.name===n)).length)
  await page.screenshot({path:previewPng,fullPage:true})
  await page.setViewportSize({width:390,height:844})
  const fits=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);assert(fits)
  await page.locator('summary').first().click();assert(await page.locator('details[open] table').first().isVisible())
  assert.deepEqual(network,[]);assert.deepEqual(errors,[])
  for(const [file,destination] of [[temp,target],[previewPng,shot]]){
    writeFileSync(destination+'.tmp',readFileSync(file));renameSync(destination+'.tmp',destination)
  }
  console.log(basename(target),basename(shot),years.join(' / ')+'년',first.width+' × '+first.height)
}finally{await browser.close()}
