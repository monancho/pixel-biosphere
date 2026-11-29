import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {readPng} from './png.mjs'

const [ref,out,file] = process.argv.slice(2)
if (!file) throw Error('사용법: node scripts/ford-audit/verify-fixed.mjs <참고 렌더 폴더> <고정 렌더 폴더> <결과.json>')
const fixed = JSON.parse(await readFile(new URL('./fixed.json',import.meta.url)))
const reference = JSON.parse(await readFile(join(ref,'meta.json')))
const current = JSON.parse(await readFile(join(out,'manifest.json')))
const results = []
for (const p of fixed.sites) {
  const site = current.sites.find(q=>q.id===p.id), original = reference[p.id]
  for (const k of ['seed','x','y']) {
    assert.equal(site[k],p[k])
    assert.equal(original[k],p[k])
  }
  assert.deepEqual(original.errors,[])
  assert.equal(typeof site.roots,'string')
  assert.equal(site.roots,original.roots)
  const files = {}
  for (const name of ['day.png','raw.png','sections.bin']) {
    const [a,b] = await Promise.all([readFile(join(ref,p.id+'-'+name)),readFile(join(out,p.id,name))])
    if (name.endsWith('.png')) {
      const x=readPng(a), y=readPng(b)
      assert.equal(x.width,320)
      assert.equal(x.height,232)
      assert.equal(y.width,x.width)
      assert.equal(y.height,x.height)
      assert.ok(x.data.equals(y.data),p.id+' '+name)
    } else {
      assert.equal(a.length,320*232*4*4)
      assert.ok(a.equals(b),p.id+' '+name)
    }
    const hash = v=>createHash('sha256').update(v).digest('hex')
    files[name]={referenceSHA256:hash(a),auditSHA256:hash(b)}
  }
  results.push({...p, dayChangedPixels:0,rawChangedPixels:0,sectionsIdentical:true,roots:site.roots,files})
}
await writeFile(file,JSON.stringify(results,null,2)+'\n')
console.log('고정 지점 4곳의 낮·원색 픽셀, 단면 바이트, 식물 서명 일치')
