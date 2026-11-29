import {mkdir, open, readFile, stat, writeFile, rename} from 'node:fs/promises'
import {resolve} from 'node:path'
import {StringDecoder} from 'node:string_decoder'
import {pathToFileURL} from 'node:url'

/** 동일 ID의 스트리밍 접두문은 더 긴 실제 원문이 도착할 때 그 자리에서 확정한다. */
export function mergeProgress(existing, incoming) {
  const entries=[...existing]
  const index=new Map(entries.map((row,i)=>[row.thread+'|'+row.id,i]))
  let added=0, extended=0
  for(const entry of incoming) {
    const key=entry.thread+'|'+entry.id
    const i=index.get(key)
    if(i===undefined) {
      index.set(key,entries.length)
      entries.push(entry)
      added++
    } else if(entry.text.length>entries[i].text.length && entry.text.startsWith(entries[i].text)) {
      entries[i]={...entries[i],text:entry.text,collected:entry.collected}
      extended++
    }
  }
  return {entries,added,extended}
}

function parseRow(line, number) {
  try {return JSON.parse(line)} catch {throw Error('진행 로그 '+number+'행의 JSON 형식을 확인하세요.')}
}

// 재시작 중에는 원문을 로컬에서 한 행씩 읽고, 기존 배치 임시 파일에는 조회용 필드만 둔다.
async function* indexRows(path) {
  let file
  try {file=await open(path,'r')} catch(e){if(e.code==='ENOENT')return;throw e}
  try {
    let number=0
    for await(const line of file.readLines({crlfDelay:Infinity})) {
      number++
      const trimmed=line.trim()
      if(!trimmed)continue
      const row=parseRow(trimmed,number)
      if(![row?.thread,row?.agent,row?.id,row?.text].every(s=>typeof s==='string')) {
        throw Error('진행 로그 '+number+'행의 채팅·담당자·발언을 확인하세요.')
      }
      const fields=[row.thread,row.agent,row.id,row.text.length]
      if(typeof row.root==='string')fields.push(row.root)
      yield JSON.stringify(fields)+'\n'
    }
  } finally {await file.close()}
}

export async function stageProgressIndex(source, target) {
  await writeFile(target,indexRows(source),'utf8')
  return (await stat(target)).size
}

export async function readIndexPage(path, offset) {
  if(!Number.isSafeInteger(offset) || offset<0)throw Error('진행 색인 바이트 위치를 확인하세요.')
  const file=await open(path,'r')
  try {
    const buffer=Buffer.alloc(4096)
    const {bytesRead}=await file.read(buffer,0,buffer.length,offset)
    // 마지막 글자가 잘리면 그 글자부터 다음 페이지에서 다시 읽는다.
    const text=new StringDecoder('utf8').write(buffer.subarray(0,bytesRead))
    return {next:offset+Buffer.byteLength(text),text}
  } finally {await file.close()}
}

async function append() {
  const dir=resolve('logs')
  await mkdir(dir,{recursive:true})
  const index=resolve(dir,'progress.jsonl')
  let data=''
  try {data=await readFile(index,'utf8')} catch(e){if(e.code!=='ENOENT')throw e}
  const previous=[]
  for(const [i,line] of data.split('\n').entries()) {
    const trimmed=line.trim()
    if(trimmed)previous.push(parseRow(trimmed,i+1))
  }
  let input=''
  if(process.argv[2])input=await readFile(process.argv[2],'utf8')
  else {
    process.stdin.setEncoding('utf8')
    for await(const chunk of process.stdin)input+=chunk
  }
  const {entries,added,extended}=mergeProgress(previous,JSON.parse(input.replace(/^\uFEFF/,'')))
  const intro='# 작업 진행 로그\n\n실제 작업 채팅에 표시된 진행 메시지를 원문으로 저장한다. 시각은 수집 시각(한국 시간)이다.\n'
  const md=entries.map(e=>'\n## '+e.collected.slice(0,19).replace('T',' ')+' · '+e.agent+'\n\n'+e.text+'\n').join('')
  // 단일 기록기에서 각 파일은 완성된 전체 내용으로만 교체한다. JSONL이 먼저 확정된다.
  if(added || extended) {
    const next=resolve(dir,'.progress-index.tmp')
    await writeFile(next,entries.map(e=>JSON.stringify(e)+'\n').join(''),'utf8')
    await rename(next,index)
  }
  const next=resolve(dir,'.progress.tmp')
  await writeFile(next,intro+md,'utf8')
  await rename(next,resolve(dir,'작업-진행.md'))
  console.log(JSON.stringify({added,extended,total:entries.length}))
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [, , command,path,offset]=process.argv
  if(command==='--stage-index')console.log(await stageProgressIndex(resolve('logs/progress.jsonl'),path))
  else if(command==='--index-page')console.log(JSON.stringify(await readIndexPage(path,Number(offset))))
  else await append()
}
