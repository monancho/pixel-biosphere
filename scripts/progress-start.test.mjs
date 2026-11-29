import {execFile} from 'node:child_process'
import {copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises'
import {join, resolve, sep} from 'node:path'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import test from 'node:test'
import {collectProgress} from './progress-host.mjs'

const execute=promisify(execFile)
const rootId='00000000-0000-0000-0000-000000000001'
const selfId='00000000-0000-0000-0000-000000000002'
const childId='00000000-0000-0000-0000-000000000003'
const remoteId='00000000-0000-0000-0000-000000000004'
const rootItem={type:'agentMessage',phase:'commentary',id:'msg_a',text:'가'}
const paragraph="‘호수’와 “숲”을 살핀다. O'Brien의 관측률은 75%였다. 🌳🦊\r\n"
const childText=paragraph.repeat(90)+'\n두 번째 줄은 그대로 남긴다. e\u0301 👩‍🔬'
const childItem={type:'agentMessage',phase:'commentary',id:'msg_b',text:childText}
const response=data=>({content:[{type:'text',text:JSON.stringify(data)}]})

test('빈 저장소에서 등록·하위 발견·중지·재개·상위 턴 종료까지 공개 항목만 보관한다',async()=>{
  const scratch=resolve('.work')
  await mkdir(scratch,{recursive:true})
  const repo=await mkdtemp(join(scratch,'progress-source-'))
  const mark=join(repo,'.work','stop-progress-collector')
  const lookup=join(repo,'logs','progress.jsonl')
  const requested=new Set(), verified=[], resumedWrites=[], batchCommands=[]
  let pages=0
  let resumed=false,done=false
  const guard=setTimeout(()=>{void writeFile(mark,'timeout').catch(()=>{})},65000)
  const items=id=>{
    if(id===childId)return resumed?[childItem,{...childItem,id:'msg_fixture_5',text:'기존 자식'}]:[childItem]
    if(id===selfId)return []
    return [
      {...rootItem,text:resumed?'가나다':'가'},
      ...(resumed?[{...rootItem,id:'msg_fixture_5',text:'기존 상위'},{...rootItem,id:'msg_new',text:'재개 후 새 원문'}]:[]),
      {type:'agentMessage',phase:'final_answer',id:'msg_c',text:'다'},
      {type:'reasoning',id:'msg_d',text:'라'},
      {type:'mcpToolCall',id:'call_1',receiverThreadIds:[remoteId],text:'마'},
      {type:'collabAgentToolCall',tool:'spawnAgent',receiverThreadIds:[childId]},
      {type:'subAgentActivity',agentThreadId:childId,agentPath:'/root/child'},
    ]
  }
  const tools={
    exec_command:async({workdir,cmd,max_output_tokens})=>{
      assert.equal(workdir,repo)
      if(/\[IO\.File\]::(?:Write|Append)AllText\(\(Join-Path \(Get-Location\) '\.work\/progress-host-/.test(cmd)){
        assert.ok(cmd.length<6500,'배치 한 조각의 명령 길이')
        assert.ok([...cmd].every(c=>c.charCodeAt(0)<128),'배치는 ASCII 명령으로만 전달한다.')
        batchCommands.push(cmd)
      }
      if(resumed && /^node .*'\.work\/progress-host-[\w-]+\.json'$/.test(cmd) && !cmd.includes('--stage-index')) {
        const temp=cmd.match(/'(\.work\/progress-host-[\w-]+\.json)'$/)[1]
        resumedWrites.push(...JSON.parse(await readFile(join(repo,temp),'utf8')))
      }
      const {stdout}=await execute('pwsh',['-NoProfile','-NonInteractive','-Command',cmd],
        {cwd:repo,windowsHide:true,encoding:'utf8',maxBuffer:2**20})
      if(cmd.includes(' --index-page ')) {
        pages++
        assert.ok(Buffer.byteLength(stdout)<max_output_tokens)
        assert.ok(!stdout.includes('기존 상위') && !stdout.includes('기존 자식'))
      }
      return {exit_code:0,output:stdout}
    },
    mcp__codex_app__read_thread:async({threadId,hostId,includeTurns})=>{
      requested.add(threadId);assert.equal(hostId,'local')
      if(includeTurns===false)verified.push(threadId)
      return response({thread:{id:threadId,hostId},page:{hasMore:false},turns:includeTurns===false?[]:[
        {id:'turn',status:done?'completed':'inProgress',items:items(threadId)}]})
    },
    mcp__codex_app__wait_threads:async({targets,timeoutMs})=>{
      assert.equal(timeoutMs,0)
      const id=targets[0].threadId
      requested.add(id)
      const closed=done && id===rootId
      return response({polls:[{thread:{id,status:{type:closed?'idle':'active'}},
        latestTurn:{status:closed?'completed':'inProgress'},
        latestAssistantMessage:id===rootId?{...rootItem,text:resumed?'가나다':'가'}:undefined}]})
    },
  }
  try {
    await mkdir(join(repo,'scripts'))
    await copyFile(new URL('./append-progress.mjs',import.meta.url),join(repo,'scripts','append-progress.mjs'))
    await assert.rejects(stat(join(repo,'.work')),{code:'ENOENT'})
    await assert.rejects(stat(lookup),{code:'ENOENT'})
    let timer,markerPromise
    try {
      const first=await collectProgress(tools,{repo,rootId,selfId,selfName:'/root/collector',onStatus:info=>{
        if(info.event==='append' && info.total>=2 && !timer) {
          timer=setTimeout(()=>{markerPromise=writeFile(mark,'')},0)
        }
      }})
      assert.equal(first.reason,'stop')
    } finally {clearTimeout(timer);await markerPromise}
    assert.deepEqual([...requested].sort(),[rootId,selfId,childId].sort())
    const parse=async()=>(await readFile(lookup,'utf8')).trim().split('\n').map(line=>JSON.parse(line))
    const firstRows=await parse()
    assert.deepEqual(firstRows.map(r=>r.text).sort(),['가',childText].sort())
    assert.ok(batchCommands.some(cmd=>cmd.includes('::AppendAllText(')))
    assert.ok((await readFile(join(repo,'logs','작업-진행.md'),'utf8')).includes(childText))
    assert.equal(firstRows.find(r=>r.thread===childId).agent,'/root/child')
    assert.deepEqual(verified.sort(),[rootId,selfId].sort())
    assert.ok(firstRows.every(row=>row.collected.endsWith('+09:00')))
    await assert.rejects(stat(join(repo,'.work','progress-collector.lease')),{code:'ENOENT'})
    // 이 수집기 채팅은 발언이 없어 기존 JSONL에 행이 없다. 등록 정보로 다시 시작해야 한다.
    await rm(mark)
    const historical=Array.from({length:2000},(_,i)=>i%2?
      {...firstRows.find(r=>r.thread===rootId),id:'msg_fixture_'+(i>>1),text:'기존 상위'}:
      {...firstRows.find(r=>r.thread===childId),id:'msg_fixture_'+(i>>1),text:'기존 자식'})
    await writeFile(lookup,'\uFEFF'+[...firstRows,...historical].map(r=>JSON.stringify(r)).join('\r\n'))
    const writerScript="scripts/‘별도’ ‚원문‛ O'Brien.mjs"
    await copyFile(new URL('./append-progress.mjs',import.meta.url),join(repo,writerScript))
    await rm(join(repo,'scripts','append-progress.mjs'))
    resumed=true
    guard.refresh()
    const second=await collectProgress(tools,{repo,rootId,selfId,selfName:'/root/collector',writerScript,stopOnRootCompletion:true,
      onStatus:info=>{if(info.event==='append' && info.extended===1)done=true}})
    assert.equal(second.reason,'root-completed')
    const final=await parse()
    assert.ok(pages>1)
    assert.deepEqual(resumedWrites.map(r=>r.id).sort(),['msg_a','msg_new'])
    assert.equal(final.length,2003)
    assert.deepEqual(final.filter(r=>!r.id.startsWith('msg_fixture_')).map(r=>r.text).sort(),['가나다',childText,'재개 후 새 원문'].sort())
    assert.deepEqual(final.filter(r=>r.id==='msg_fixture_5').map(r=>r.text).sort(),['기존 상위','기존 자식'])
    assert.equal(final.length,new Set(final.map(r=>r.thread+'|'+r.id)).size)
    assert.ok((await readFile(join(repo,'logs','작업-진행.md'),'utf8')).includes('가나다'))
    await assert.rejects(stat(join(repo,'.work','progress-collector.lease')),{code:'ENOENT'})
  } finally {
    clearTimeout(guard)
    if(repo.startsWith(scratch+sep))await rm(repo,{recursive:true,force:true})
  }
})

test('다음 작업은 같은 기록에 쓰고 현재 작업의 채팅만 조회한다',async t=>{
  const scratch=resolve('.work')
  await mkdir(scratch,{recursive:true})
  const repo=await mkdtemp(join(scratch,'progress-next-'))
  t.after(()=>rm(repo,{recursive:true,force:true}))
  const source=join(repo,'logs','progress.jsonl')
  await mkdir(join(repo,'logs'));await mkdir(join(repo,'scripts'))
  await copyFile(new URL('./append-progress.mjs',import.meta.url),join(repo,'scripts','append-progress.mjs'))
  const original=[{thread:rootId,agent:'통합'},{thread:selfId,agent:'/root/collector'}].map((r,i)=>({
    ...r,id:'msg_previous',text:'예전 시험 '+i,collected:'2026-01-01T00:00:00+09:00',
  }))
  await writeFile(source,original.map(r=>JSON.stringify(r)+'\n').join(''))
  const parse=async()=>(await readFile(source,'utf8')).trim().split('\n').map(JSON.parse)
  async function run(parent,worker,supplyParent,text){
    const calls=new Set()
    const entry=id=>({type:'agentMessage',phase:'commentary',id:'msg_current',text:id===parent?text:'수집기 시험'})
    const lookup=id=>{
      calls.add(id)
      return id===parent?[entry(id),
        {type:'subAgentActivity',kind:'interacted',agentThreadId:'00000000-0000-0000-0000-000000000009',agentPath:'/root/other'},
        {type:'subAgentActivity',kind:'spawned',agentThreadId:worker,agentPath:'/root/collector'}]:[entry(id)]
    }
    const tools={
      exec_command:async({workdir,cmd})=>{
        assert.equal(workdir,repo)
        const {stdout}=await execute('pwsh',['-NoProfile','-NonInteractive','-Command',cmd],{cwd:repo,windowsHide:true,encoding:'utf8'})
        return {exit_code:0,output:stdout}
      },
      mcp__codex_app__read_thread:async({threadId,includeTurns})=>response({thread:{id:threadId,hostId:'local'},page:{hasMore:false},
        turns:includeTurns===false?[]:[{id:'turn',status:'completed',items:lookup(threadId)}]}),
      mcp__codex_app__wait_threads:async({targets})=>{
        const id=targets[0].threadId;calls.add(id)
        return response({polls:[{thread:{id,status:{type:'idle'}},latestTurn:{status:'completed'},latestAssistantMessage:entry(id)}]})
      },
    }
    const result=await collectProgress(tools,{repo,selfId:worker,...(supplyParent?{rootId:parent,selfName:'/root/collector'}:{}),stopOnRootCompletion:true})
    assert.equal(result.reason,'root-completed')
    assert.deepEqual([...calls].sort(),[parent,worker].sort())
  }
  await run(childId,remoteId,true,'둘째')
  let rows=await parse()
  assert.deepEqual(rows.slice(0,2),original)
  assert.deepEqual(rows.slice(2).map(row=>row.root),[childId,childId])
  await run(childId,remoteId,false,'둘째 원문')
  rows=await parse()
  assert.equal(rows.length,4)
  assert.equal(rows.find(r=>r.thread===childId).text,'둘째 원문')
  await run(rootId,selfId,false,'첫 작업 재개')
  const finished=await parse()
  assert.equal(finished.length,6)
  assert.deepEqual(finished.slice(0,4),rows)
  assert.equal(finished.find(r=>r.text==='첫 작업 재개').root,rootId)
  assert.equal(new Set(finished.map(r=>r.thread+'|'+r.id)).size,finished.length)
  assert.equal((await readFile(join(repo,'logs','작업-진행.md'),'utf8')).split('\n## ').length-1,6)
})
