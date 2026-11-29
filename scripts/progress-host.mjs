/**
 * Codex functions.exec 호스트에서 실행하는 어댑터.
 * 공개 진행 메시지 구독에는 앱 세션의 read_thread와 wait_threads가 필요하다.
 */
export async function collectProgress(tools, {
  repo, rootId, selfId, selfName, stopOnRootCompletion=false,
  writerScript='scripts/append-progress.mjs', onStatus=()=>{},
}) {
  const shell = async (cmd, limit = 10000) => {
    const result = await tools.exec_command({workdir:repo, cmd, max_output_tokens:limit})
    if (result.exit_code !== 0) throw Error('진행 로그 로컬 명령 실패 ' + result.exit_code)
    return result.output.trim()
  }
  // PowerShell은 경로와 상태 인수의 곡선 작은따옴표도 문자열 구분자로 읽는다.
  const quote = s => "'" + s.replace(/['\u2018-\u201b]/g, c => c+c) + "'"
  const sleep = ms => new Promise(ok => setTimeout(ok, ms))
  const kst = () => new Date(Date.now()+9*3600000).toISOString().replace('Z','+09:00')
  const decode = r => {
    if (r.isError) throw Error(r.content?.[0]?.text ?? '앱 조회 실패')
    return JSON.parse(r.content[0].text)
  }
  const token = Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)
  const temp='.work/progress-host-'+token+'.json'
  const mark = '.work/stop-progress-collector', lock = '.work/progress-collector.lease'
  const claimed = await shell([
    "$ErrorActionPreference = 'Stop'",
    "New-Item -ItemType Directory -Force -Path '.work' | Out-Null",
    "if (Test-Path -LiteralPath '"+mark+"') { 'stopped'; exit 0 }",
    "$path = Join-Path (Get-Location) '"+lock+"'",
    "try { $lease = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None) } catch { 'busy'; exit 0 }",
    "try { $lease.Write([Text.Encoding]::UTF8.GetBytes("+quote(token)+")) } finally { $lease.Dispose() }",
    "'claimed'",
  ].join('\n'))
  if (claimed!=='claimed') throw Error(claimed==='stopped'?'중지 표식이 있습니다.':'기존 수집기 소유 표식이 있습니다.')
  const targets = new Map(), seen = new Map(), queued = new Map(), cursors = new Map()
  const errors = new Map(), limited = new Set(), completedTurns=new Set()
  let stopping=false, stopReason=null, added=0, historyJob=null, companionRows=0, root=rootId
  const pulseJobs=new Map(), maxGaps=new Map()
  const warn = (key, error) => {
    const msg=String(error?.message??error).slice(0,300)
    if (errors.get(key)!==msg) {errors.set(key,msg);onStatus({event:'source-error',key,message:msg})}
  }
  const discover = (id, name) => {
    if (typeof id!=='string' || !/^[0-9a-f-]{36}$/i.test(id) ) return
    if (targets.has(id) && targets.get(id)!=='/root/'+id) return
    if (typeof name!=='string' || !name.startsWith('/root/')) return
    targets.set(id,name)
  }
  const accept = (id, m, collected=kst()) => {
    if (m?.phase!=='commentary' || typeof m.id!=='string' || typeof m.text!=='string' || !m.text.trim()) return
    if (m.textTruncated || m.truncated) {warn('truncated:'+m.id,'원문 잘림');return}
    const key=id+'|'+m.id
    if (m.text.length>Math.max(seen.get(key)??0,queued.get(key)?.text.length??0)) queued.set(key,{root,thread:id,agent:targets.get(id),id:m.id,collected,text:m.text})
  }
  async function flush() {
    if (!queued.size) return
    const batch=Array.from(queued.entries()).slice(0,32)
    const json=JSON.stringify(batch.map(([,row])=>row))
    let chunk='',method='WriteAllText'
    const writeChunk = async () => {
      await shell("$ErrorActionPreference='Stop'\n[IO.File]::"+method+"((Join-Path (Get-Location) '"+temp+"'), [Uri]::UnescapeDataString('"+chunk+"'), [Text.UTF8Encoding]::new($false))")
      chunk='';method='AppendAllText'
    }
    // Windows 명령 길이를 제한하고, 유니코드 코드 포인트의 UTF-8 바이트는 같은 조각에 둔다.
    for(const character of json){
      const part=encodeURIComponent(character).replaceAll("'", '%27')
      if(chunk.length+part.length>6000)await writeChunk()
      chunk+=part
    }
    await writeChunk()
    const result=JSON.parse(await shell('node '+quote(writerScript)+' '+quote(temp)))
    for (const [key,row] of batch) {
      if(queued.get(key)===row)queued.delete(key)
      seen.set(key,Math.max(row.text.length,seen.get(key)??0))
    }
    added+=result.added
    onStatus({event:'append',added:result.added,extended:result.extended,total:result.total})
  }
  async function read(id, all, drain=false) {
    // 최신 턴이 너무 큰 경우에도 작은 턴 단위로 다른 대상의 원문을 복구한다.
    let cursor
    do {
      const r=await tools.mcp__codex_app__read_thread({threadId:id,hostId:'local',turnLimit:1,includeOutputs:false,maxOutputCharsPerItem:6000,...(cursor?{cursor}:{})})
      let data
      try {data=decode(r)} catch(error) {
        if (/size limit|oversized turn/i.test(String(error))) limited.add(id)
        else warn('read:'+id,error)
        break
      }
      limited.delete(id)
      for (const turn of data.turns??[]) for (const item of turn.items??[]) {
        if (item.type==='agentMessage') accept(id,item)
        if (item.type==='subAgentActivity' && (targets.has(item.agentThreadId) || /^(spawn(ed)?|created)$/i.test(item.kind??''))) {
          discover(item.agentThreadId,item.agentPath)
        }
        if (item.type==='collabAgentToolCall' && /spawn/i.test(item.tool??'')) {
          for (const child of item.receiverThreadIds??[]) discover(child,'/root/'+child)
        }
      }
      const turn=data.turns?.[0], turnKey=id+'|'+turn?.id
      const backfilled=completedTurns.has(turnKey)
      if(all && turn?.status==='completed')completedTurns.add(turnKey)
      cursor=all && !backfilled && data.page?.hasMore ? data.page.nextCursor : null
      if(cursor)await sleep(80)
    } while(cursor && (!stopping || drain))
  }
  const history = async (all,drain=false) => {
    const examined=new Set()
    for (;;) {
      const fresh=[...targets.keys()].filter(id=>!examined.has(id))
      if (!fresh.length) break
      for (const id of fresh) {
        examined.add(id)
        try {await read(id,all,drain)} catch(e){warn('read:'+id,e)}
        await sleep(80)
      }
    }
  }
  async function latest(id) {
    if (id===selfId) return read(id,false)
    const after=cursors.get(id)
    const r=decode(await tools.mcp__codex_app__wait_threads({targets:[{threadId:id,hostId:'local',...(after?{afterCursor:after}:{})}],timeoutMs:0}))
    if(r.errors?.length) throw Error(JSON.stringify(r.errors))
    for(const poll of r.polls??[]) {
      if (poll.thread?.id!==id) continue
      if(poll.cursor)cursors.set(id,poll.cursor)
      accept(id,poll.latestAssistantMessage)
      if(stopOnRootCompletion && id===root && poll.latestTurn?.status==='completed' && poll.thread.status?.type!=='active') {
        stopping=true;stopReason='root-completed'
      }
    }
  }
  async function pollSource(id) {
    let previous=0
    while(!stopping) {
      const start=Date.now()
      const fast=id!==selfId && (id===root || limited.has(id))
      if(fast && previous)maxGaps.set(id,Math.max(maxGaps.get(id)??0,start-previous))
      previous=fast?start:0
      try {if(fast)await latest(id);else await read(id,false)} catch(error){warn('latest:'+id,error)}
      const due=start+(fast?500:limited.has(id)?1000:8000)
      while(!stopping && Date.now()<due)await sleep(Math.min(200,due-Date.now()))
    }
  }
  let writer=null, control=null
  const checkStop = async () => {
    const raw=await shell("if (Test-Path -LiteralPath '"+mark+"') {'stop'} elseif ([IO.File]::ReadAllText((Join-Path (Get-Location) '"+lock+"')) -ne "+quote(token)+") {'lost'} else {(Get-Item -LiteralPath '"+lock+"').LastWriteTimeUtc=[DateTime]::UtcNow;'run'}\nif(Test-Path -LiteralPath '.work/progress-companion.json'){Get-Content -Raw -Encoding UTF8 -LiteralPath '.work/progress-companion.json'}",16000)
    const line=raw.indexOf('\n')
    const status=(line<0 ? raw : raw.slice(0,line)).trim()
    if(line>=0) {
      try {
        const records=JSON.parse(raw.slice(line+1))
        if(!Array.isArray(records))throw Error('보조 조회 형식 확인')
        companionRows=0
        for(const row of records) {
          if(row?.thread!==selfId || row.agent!==targets.get(selfId) || typeof row.text!=='string' ||
            typeof row.id!=='string' || !row.id.startsWith('msg_') || typeof row.collected!=='string' ||
            !row.collected.endsWith('+09:00') || !Number.isFinite(Date.parse(row.collected)))continue
          accept(selfId,{id:row.id,phase:'commentary',text:row.text},row.collected)
          companionRows++
        }
        errors.delete('companion')
      } catch(e) {warn('companion',e)}
    }
    if(status!=='run') {stopping=true;stopReason=status}
    else {
      const health=JSON.stringify({at:kst(),known:targets.size,added,companionRows,pending:queued.size,maxGapMs:Object.fromEntries(maxGaps),limited:[...limited],errors:Object.fromEntries(errors)})
      await shell("[IO.File]::WriteAllText((Join-Path (Get-Location) '.work/progress-collector-status.json'), "+quote(health)+", [Text.UTF8Encoding]::new($false))")
    }
  }
  try {
    const writerCommand='node '+quote(writerScript)
    const bytes=JSON.parse(await shell(writerCommand+' --stage-index '+quote(temp)))
    if(!Number.isSafeInteger(bytes) || bytes<0)throw Error('진행 색인 크기를 확인하세요.')
    const storedGroups=new Map()
    let tail='',offset=0
    while(offset<bytes) {
      const page=JSON.parse(await shell(writerCommand+' --index-page '+quote(temp)+' '+offset))
      if(!Number.isSafeInteger(page.next) || page.next<=offset || page.next>bytes)throw Error('진행 색인 페이지를 확인하세요.')
      const lines=(tail+page.text).split('\n')
      tail=lines.pop()
      for(const line of lines) {
        const [thread,agent,id,size,owner=null]=JSON.parse(line)
        if(!storedGroups.has(owner))storedGroups.set(owner,new Map())
        storedGroups.get(owner).set(thread,agent)
        seen.set(thread+'|'+id,size)
      }
      offset=page.next
    }
    if(tail)throw Error('진행 색인의 마지막 행을 확인하세요.')
    const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
    if(!uuid.test(selfId))throw Error('수집기 채팅 ID를 확인하세요.')
    // 예전 행은 소속을 따로 저장하지 않았다. 그 형식에서 확인되는 단일 상위에만 연결한다.
    const legacy=storedGroups.get(null)??new Map()
    const legacyRoots=[...legacy].filter(([,name])=>name==='통합').map(([id])=>id)
    storedGroups.delete(null)
    if(legacyRoots.length===1) {
      const id=legacyRoots[0]
      storedGroups.set(id,new Map([...legacy,...(storedGroups.get(id)??[])]))
    }
    if(rootId===undefined) {
      const matches=[...storedGroups].filter(([,group])=>group.has(selfId))
      if(matches.length!==1)throw Error('기록할 작업의 rootId, selfId, selfName을 지정하세요.')
      root=matches[0][0]
    }
    for(const [id,name] of storedGroups.get(root)??[])targets.set(id,name)
    if(rootId!==undefined) {
      if(!uuid.test(rootId))throw Error('상위 채팅 ID를 확인하세요.')
      if(!targets.has(selfId) && selfId!==rootId && (typeof selfName!=='string' || !selfName.startsWith('/root/'))) {
        throw Error('새 수집기 채팅의 담당자 이름을 지정하세요.')
      }
      // 로그가 없어도 명시적으로 등록한 로컬 채팅만 확인한다.
      const verified=await Promise.all([...new Set([rootId,selfId])].map(async id=>{
        const data=decode(await tools.mcp__codex_app__read_thread({threadId:id,hostId:'local',includeTurns:false}))
        if(data.thread?.id!==id || data.thread.hostId!=='local')throw Error('로컬 채팅 확인 실패')
        return id
      }))
      for(const id of verified)if(!targets.has(id))targets.set(id,id===rootId?'통합':selfName)
    }
    if(!targets.has(root))targets.set(root,'통합')
    if(!targets.has(selfId))throw Error('기존 로그에 없는 채팅은 rootId, selfId, selfName으로 등록하세요.')
    // 중단된 기록기의 JSONL/마크다운 교체 시점이 달라도 시작할 때 정본에서 다시 렌더링한다.
    await shell("'[]' | node "+quote(writerScript))
    let nextHistory=Date.now()+2300,nextStop=0
    while(!stopping) {
      const start=Date.now()
      // 한 대상의 큰 턴이나 완료 상태가 다른 채팅의 최신 발언 조회를 막지 않게 한다.
      for (const id of targets.keys()) if(!pulseJobs.has(id)) pulseJobs.set(id,pollSource(id))
      if(!historyJob && start>=nextHistory) {
        historyJob=history(true).catch(e=>warn('history',e)).finally(()=>{historyJob=null})
        nextHistory=start+60000
      }
      if(!control && start>=nextStop) {
        control=checkStop().catch(e=>{warn('control',e);stopping=true}).finally(()=>{control=null})
        nextStop=start+4500
      }

      if(!writer && queued.size) writer=flush().catch(e=>{warn('write',e);stopping=true}).finally(()=>{writer=null})
      await sleep(120)
    }
    await Promise.allSettled([writer,control,historyJob,...pulseJobs.values()])
    // 표식을 확인한 뒤 이미 도착한 공개 안내까지 보관한다.
    await history(true,true)
    await Promise.allSettled([...targets.keys()].map(latest))
    await checkStop()
    while(queued.size)await flush()
    const final={event:'stopped',reason:stopReason,added,targets:targets.size,limited:[...limited],maxGapMs:Object.fromEntries(maxGaps)}
    onStatus(final)
    return final
  } finally {
    await shell("if(Test-Path -LiteralPath '"+temp+"'){Remove-Item -LiteralPath '"+temp+"'}\nif((Test-Path -LiteralPath '"+lock+"') -and ([IO.File]::ReadAllText((Join-Path (Get-Location) '"+lock+"')) -eq "+quote(token)+")){Remove-Item -LiteralPath '"+lock+"'}")
  }
}
