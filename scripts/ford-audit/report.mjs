import {readFile, mkdir, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {readPng,markPng,writePng} from './png.mjs'
import {matchSeams} from './match.mjs'
import {measure, difference, depthLocations} from './metrics.mjs'
import {validate} from './render.mjs'

const readJson = async file => JSON.parse(await readFile(file,'utf8'))
const esc = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const settings = ['version','width','height','day','azimuth','direct','riverOffsetM']

async function frame(folder, site, width, height) {
  const dir = join(folder,site.id)
  const [png,rawBytes,bin,habitat] = await Promise.all(['day.png','raw.png','sections.bin','habitat.bin'].map(f => readFile(join(dir,f))))
  const day = readPng(png), raw = readPng(rawBytes)
  if ([day,raw].some(img => img.width !== width || img.height !== height) ||
      bin.length !== width*height*16 || habitat.length !== width*height || habitat.some(v => v>3)) {
    throw Error(site.id+'의 화면·단면·물가 마스크 규격이 다릅니다.')
  }
  const sections = new Float32Array(bin.buffer,bin.byteOffset,bin.length/4)
  const optional=async name=>readFile(join(dir,name)).catch(e=>{if(e.code!=='ENOENT')throw e;return null})
  const [meters,bend]=await Promise.all(['depth-m.bin','bend.bin'].map(optional))
  if(!!meters!==!!bend || (meters && (meters.length!==width*height*4 || bend.length!==width*height || bend.some(s=>s>4)))) {
    throw Error(site.id+'의 실수심·굽이 자료 규격이 다릅니다.')
  }
  return {png,day,raw,sections,habitat,roots:site.roots,bend,
    depthM:meters?new Float32Array(meters.buffer,meters.byteOffset,meters.length/4):undefined}
}

function depthFigure(before,after,stats) {
  const percent=(n,d)=>d?(100*n/d).toFixed(1)+'%':'—'
  const {changed,wet}=stats,colors=[[215,215,215],[242,148,30],[65,187,245],[203,118,213],[245,65,66]]
  const image={...after.day,data:Buffer.from(after.day.data)}
  for(let i=0;i<after.bend.length;i++){
    const k=i*4
    if(before.depthM[i]!==after.depthM[i])image.data.set(colors[after.bend[i]],k)
    else image.data.fill(Math.round(.20*image.data[k]+.32*image.data[k+1]+.08*image.data[k+2]),k,k+3)
  }
  return `<details><summary>실수심 변화 위치 · ${stats.total} px (얕아짐 ${stats.shallower}, 깊어짐 ${stats.deeper})</summary>
    <p>변화 중 굽이 안쪽 ${percent(changed[1]+changed[4],stats.total)} · 전체 습윤 표본 중 안쪽 ${percent(wet[1]+wet[4],wet.reduce((a,b)=>a+b,0))}</p>
    <img width="${image.width}" height="${image.height}" alt="실수심 변화 위치 지도" src="data:image/png;base64,${writePng(image).toString('base64')}">
    <p>빨강 자갈톱 ${changed[4]} · 주황 기타 안쪽 ${changed[1]} · 파랑 바깥쪽 ${changed[2]} · 보라 직선·중심 ${changed[3]} · 흰색 단면 미확인 ${changed[0]} px</p></details>`
}

function figure(label, frame, metrics, changes, status) {
  const line = s => `<line x1="${s.x+.5}" y1="${s.y+.5}" x2="${s.endX+.5}" y2="${s.endY+.5}"/>`
  const overlay = (kind, lines) => `<svg class="${kind}" viewBox="0 0 ${frame.day.width} ${frame.day.height}" aria-hidden="true">${lines.map(line).join('')}</svg>`
  const g = metrics.gravelWidth
  const kinds = ['image','section']
  const layers = kinds.map(kind => overlay(kind+' total',metrics[kind+'Seams'])).join('') +
    kinds.map(kind => overlay(kind+' '+status,changes[kind][status])).join('')
  return `<figure><figcaption>${label}</figcaption><div class="frame"><img width="${frame.day.width}" height="${frame.day.height}" alt="${label} 낮 하천 화면" src="data:image/png;base64,${frame.png.toString('base64')}">${layers}</div>
  <p>하천 ${metrics.streamPixels.toLocaleString('ko-KR')} px · 화면 선분 ${metrics.imageSeams.length}개 (물가 ${metrics.imageSeams.filter(s=>s.bank).length}개) · 단면 선분 ${metrics.sectionSeams.length}개</p>
  <p>자갈 띠 P10 / 중앙 / P90　${[g.p10,g.median,g.p90].map(x=>x??'—').join(' / ')} px<br>측정 ${g.measured}곳 · 경계 등으로 제외 ${g.censored}곳</p></figure>`
}

function colors(a,b) {
  const cells = g => `<td>${g.pixels}</td><td>${g.meanRGB?.join(' / ') ?? '—'}</td><td>${g.luma ?? '—'}</td>`
  return `<details><summary>물리 수심별 낮 화면색</summary><table><thead><tr><th rowspan="2">수심 (cm)</th><th colspan="3">기준</th><th colspan="3">변경</th></tr><tr>${'<th>픽셀 수</th><th>평균 RGB</th><th>휘도 Y′</th>'.repeat(2)}</tr></thead>
  <tbody>${a.map((g,i)=>`<tr><th>${g.lowCm}–${g.highCm}</th>${cells(g)}${cells(b[i])}</tr>`).join('')}</tbody></table></details>`
}

export async function compare(base, changed, out, baseLabel='기준', changedLabel='변경') {
  const [a,b] = await Promise.all([base,changed].map(dir=>readJson(join(dir,'manifest.json'))))
  if (a.version !== 1 || !Number.isSafeInteger(a.width) || !Number.isSafeInteger(a.height) ||
      settings.some(k => a[k] == null || a[k] !== b[k])) throw Error('두 렌더의 규격 또는 관측 조건이 다릅니다.')
  validate(a.sites)
  validate(b.sites)
  const byId = new Map(b.sites.map(p=>[p.id,p]))
  if (byId.size !== a.sites.length) throw Error('지점 수가 다릅니다.')
  const summary = {settings:Object.fromEntries(settings.map(k=>[k,a[k]])), labels:[baseLabel,changedLabel],sites:[]}, rows = []
  const maps = []
  for (const p of a.sites) {
    const q = byId.get(p.id)
    if (!q || ['seed','x','y'].some(k=>p[k] !== q[k])) throw Error(p.id+'의 비교 좌표가 다릅니다.')
    const [before,after] = await Promise.all([frame(base,p,a.width,a.height),frame(changed,q,b.width,b.height)])
    // 구 형식과 비교할 때 양쪽 색 구간은 동일한 수심 채널로 측정한다.
    if (!before.depthM || !after.depthM) { before.depthM=undefined; after.depthM=undefined }
    const baseline = measure(before), candidate = measure(after), delta = difference(before,after)
    const locations=before.depthM?depthLocations(before,after):null
    const seams = {}
    for (const kind of ['image','section']) {
      const key = kind+'Seams'
      const change = matchSeams(baseline[key],candidate[key])
      if (change.addedCount) {
        change.addedMap = p.id+'-new-'+kind+'.png'
        maps.push([change.addedMap,markPng(after.day,change.added)])
      }
      seams[kind] = change
    }
    summary.sites.push({id:p.id,seed:p.seed,x:p.x,y:p.y,reason:p.reason,baseline,candidate,delta,seams,locations})
    rows.push(`<article id="${esc(p.id)}"><h2>${esc(p.seed)} (${p.x}, ${p.y})</h2><p>${esc(p.id)}　${esc(p.reason ?? '')}</p>
    <p><b>화면</b> 신규 ${seams.image.addedCount} · 해소 ${seams.image.resolvedCount}　<b>단면</b> 신규 ${seams.section.addedCount} · 해소 ${seams.section.resolvedCount}</p>
    <div class="pair">${figure(esc(baseLabel),before,baseline,seams,'resolved')}${figure(esc(changedLabel),after,candidate,seams,'added')}</div>
    <p>변경 픽셀　${locations?'실수심 '+locations.total+' · ':''}단면 수위−바닥 ${delta.physical} · 광학 수심 ${delta.optical} · 낮 화면 ${delta.day} · 원색 ${delta.raw}</p>
    ${locations?depthFigure(before,after,locations):''}
    <p>식물 배치　${delta.rootsChanged == null ? '확인 불가' : delta.rootsChanged ? '변경' : '동일'}　<code>${esc(before.roots ?? '—')} → ${esc(after.roots ?? '—')}</code></p>
    ${colors(baseline.depthColors,candidate.depthColors)}</article>`)
  }
  const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>여울 근경 비교</title>
  <style>*{box-sizing:border-box}body{max-width:960px;margin:auto;padding:1rem;color:#162720;background:#f7f7f2;font:16px/1.5 system-ui,sans-serif}article{border-top:1px solid #91a49a;padding:1rem 0}h2{margin-bottom:0}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}figure{margin:0}figcaption{font-weight:bold}.frame{position:relative}.frame img{display:block;width:100%;height:auto;image-rendering:pixelated}.frame svg{position:absolute;inset:0;width:100%;height:100%;display:none;stroke-width:1.5}.total{stroke:#ffe500}.added{stroke:#ff308c}.resolved{stroke:#39e6fc}.section{stroke-dasharray:3 1}body:has(#image:checked) svg.image,body:has(#section:checked) svg.section{display:block}body:not(:has(#total:checked)) svg.total,body:not(:has(#change:checked)) :is(svg.added,svg.resolved){display:none}table{border-collapse:collapse;font-size:.9rem}td,th{border:1px solid #abb7b0;padding:.3em}details{overflow-x:auto}p,code{overflow-wrap:anywhere}label{margin-right:1rem}summary{cursor:pointer}</style>
  <h1>여울 근경 비교</h1><p>${a.sites.length}곳 · ${a.day}일 · 평수위 · 역광 ${a.azimuth}° · 직사광 ${Math.round(100*a.direct)}% · ${a.width} × ${a.height}</p>
  <label><input id="change" type="checkbox" checked>변경 선분 (신규 분홍 · 해소 하늘색)</label><label><input id="total" type="checkbox">전체 선분 (노랑)</label><br><label><input id="image" type="checkbox" checked>화면 (실선)</label><label><input id="section" type="checkbox" checked>단면 (점선)</label>
  ${rows.join('\n')}</html>`
  await mkdir(out,{recursive:true})
  for (const [name,png] of maps) await writeFile(join(out,name),png)
  await writeFile(join(out,'summary.json'),JSON.stringify(summary)+'\n')
  await writeFile(join(out,'index.html'),html)
  return summary
}
