import assert from 'node:assert/strict'
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import test from 'node:test'
import {mergeProgress, readIndexPage, stageProgressIndex} from './append-progress.mjs'

async function fixture(t) {
  const base=resolve('.work')
  await mkdir(base,{recursive:true})
  const dir=await mkdtemp(join(base,'progress-index-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return {source:join(dir,'기존 기록.jsonl'),target:join(dir,'시작 색인.jsonl')}
}

test('빈 파일과 첫 실행은 빈 시작 색인을 만든다',async t=>{
  const {source,target}=await fixture(t)
  for(const content of [undefined,'','\uFEFF\r\n']) {
    if(content!==undefined)await writeFile(source,content)
    assert.equal(await stageProgressIndex(source,target),0)
    assert.deepEqual(await readIndexPage(target,0),{next:0,text:''})
  }
})

test('2,000행의 다른 채팅·긴 식별자·원문 길이를 작은 UTF-8 페이지로 복구한다',async t=>{
  const {source,target}=await fixture(t)
  const root='통합',child='/root/한글🦊',hidden='공개 원문은 색인에 넣지 않는다'
  const rows=Array.from({length:2000},(_,i)=>({
    thread:i%2?'root-id':'child-id',agent:i%2?root:child,id:'msg_'+(i>>1),
    collected:'2026-01-01T00:00:00+09:00',text:hidden+i,
  }))
  rows[35].text=hidden+'한글🦊\n'.repeat(30000)
  rows[53].id+='🦊\\"'.repeat(1900)
  const expected=rows.map(r=>[r.thread,r.agent,r.id,r.text.length])
  for(const ending of ['', '\r\n']) {
    await writeFile(source,'\uFEFF'+rows.map(r=>JSON.stringify(r)).join('\r\n')+ending)
    const bytes=await stageProgressIndex(source,target)
    let offset=0,decoded='',pages=0
    while(offset<bytes) {
      const page=await readIndexPage(target,offset)
      assert.ok(page.next>offset && page.next<=bytes)
      assert.equal(page.next-offset,Buffer.byteLength(page.text))
      assert.ok(page.next-offset<=4096)
      assert.ok(Buffer.byteLength(JSON.stringify(page))<9000)
      assert.ok(!page.text.includes(hidden))
      decoded+=page.text;offset=page.next;pages++
    }
    assert.ok(pages>1)
    const restored=decoded.trimEnd().split('\n').map(line=>JSON.parse(line))
    assert.deepEqual(restored,expected)
    assert.equal(decoded,await readFile(target,'utf8'))
    const seen=new Map(restored.map(([thread,,id,size])=>[thread+'|'+id,size]))
    const newRow={...rows[0],id:'msg_new'},longer={...rows[1],text:rows[1].text+' 연장'}
    const incoming=[rows[0],rows[1],newRow,longer].filter(r=>r.text.length>(seen.get(r.thread+'|'+r.id)??0))
    const saved=mergeProgress(rows,incoming)
    assert.equal(saved.added,1);assert.equal(saved.extended,1)
    assert.equal(saved.entries[0].text,rows[0].text);assert.equal(saved.entries[1].text,longer.text)
  }
})

test('깨진 JSON을 만나면 원문을 노출하지 않고 위치를 알린다',async t=>{
  const {source,target}=await fixture(t)
  await writeFile(source,'\r\n{"text":"시험 원문"} 잘린 JSON')
  await assert.rejects(stageProgressIndex(source,target),{message:'진행 로그 2행의 JSON 형식을 확인하세요.'})
})
