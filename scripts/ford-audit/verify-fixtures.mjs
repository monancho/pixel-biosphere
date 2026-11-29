import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {imageSeams,sectionSeams} from './seams.mjs'
import {matchSeams} from './match.mjs'
import {readPng,markPng} from './png.mjs'

const [dir,out] = process.argv.slice(2)
if (!dir || !out) throw Error('사용법: node scripts/ford-audit/verify-fixtures.mjs <img 폴더> <출력 폴더>')
await mkdir(out,{recursive:true})
const hash = b => createHash('sha256').update(b).digest('hex')
const results = {}
for (const tag of ['eunA-product','sol-product','eunA-shelf','sol-shelf','eunA-before']) {
  const imageBytes = await readFile(join(dir,tag+'-day.png'))
  const img = readPng(imageBytes), {width,height} = img
  const image = imageSeams(img)
  const bin = await readFile(join(dir,tag+'-sections.bin'))
  assert.equal(bin.length,width*height*7*4)
  const section = sectionSeams(new Float32Array(bin.buffer,bin.byteOffset,bin.length/4),width,height,7)
  const imageOverlay = tag+'-image.png', sectionOverlay = tag+'-section.png'
  await writeFile(join(out,imageOverlay),markPng(img,image))
  await writeFile(join(out,sectionOverlay),markPng(img,section))
  results[tag] = {imageCount:image.length, bankCount:image.filter(s=>s.bank).length, sectionCount:section.length,
    imageHash:hash(imageBytes), sectionHash:hash(bin), imageOverlay, sectionOverlay, image, section}
}
// 사람이 원본에서 지목한 둑·물길 안에 해당 방향 선분이 있는지 별도로 검사한다.
const landmarks = [
  ['sol-shelf','sol-product','image',s=>s.dx===0 && s.x>=246 && s.x<=255 && s.y>=125 && s.endY<=183],
  ['eunA-shelf','eunA-product','image',s=>s.dy===0 && s.y>=80 && s.y<=84 && s.x>=120 && s.endX<=168],
  ['eunA-before','eunA-product','image',s=>s.dy===0 && s.y>=81 && s.y<=91 && s.x>=65 && s.endX<=105],
  ['eunA-shelf','eunA-product','section',s=>s.dy===0 && s.y>=80 && s.y<=84 && s.x>=116 && s.endX<=168],
]
for (const [bad,good,kind,within] of landmarks) {
  const defect = results[bad], control = results[good]
  assert.ok(defect.bankCount >= 2*control.bankCount, bad+' 물가 선분 수')
  assert.ok(defect.sectionCount > control.sectionCount, bad+' 단면 선분 수')
  assert.ok(defect[kind].some(within),bad+' 알려진 위치')
  assert.ok(!control[kind].some(within),good+' 대조 위치')
  const changes = matchSeams(control[kind], defect[kind])
  const segments = changes.added.filter(within)
  assert.ok(segments.length,bad+' 알려진 위치의 신규 선분')
  ;(defect.landmarks ??= []).push({kind,segments,addedCount:changes.addedCount,resolvedCount:changes.resolvedCount})
}
await writeFile(join(out,'fixtures.json'),JSON.stringify(results,null,2)+'\n')
console.table(Object.fromEntries(Object.entries(results).map(([tag,r])=>[tag,{화면:r.imageCount,물가:r.bankCount,단면:r.sectionCount}])))
