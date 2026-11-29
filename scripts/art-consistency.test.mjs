import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {dirname, join, resolve} from 'node:path'
import test from 'node:test'
import {crc32, deflateSync, inflateSync} from 'node:zlib'

function dataBlock(data) {
  const block=Buffer.alloc(data.length+12)
  block.writeUInt32BE(data.length)
  block.write('IDAT',4)
  data.copy(block,8)
  block.writeUInt32BE(crc32(block.subarray(4,-4)),block.length-4)
  return block
}

// 압축 수준과 IDAT 분할만 달리한 파일, 한 픽셀이 다른 파일을 각각 만든다.
function repack(image,changePixel) {
  let offset=8
  while(image.toString('ascii',offset+4,offset+8)!=='IDAT')offset+=image.readUInt32BE(offset)+12
  const size=image.readUInt32BE(offset)
  const scan=inflateSync(image.subarray(offset+8,offset+8+size))
  if(changePixel)scan[1]=(scan[1]+1)%32
  const data=deflateSync(scan,{level:1}),mid=Math.floor(data.length/2)
  return Buffer.concat([image.subarray(0,offset),dataBlock(data.subarray(0,mid)),dataBlock(data.subarray(mid)),image.subarray(offset+size+12)])
}

test('아트 일치 검사는 압축만 다른 PNG를 허용하고 픽셀·좌표·파일 손상을 보고한다',async t=>{
  const work=resolve('.work')
  await mkdir(work,{recursive:true})
  const sandbox=await mkdtemp(join(work,'art-check-'))
  t.after(()=>rm(sandbox,{recursive:true,force:true}))
  for(const path of ['scripts/build-art.mjs','src/core/balance.ts','art','public/sprites','screenshots/sprites-overview.png']){
    await mkdir(dirname(join(sandbox,path)),{recursive:true})
    await cp(path,join(sandbox,path),{recursive:true})
  }
  function check(status,reported) {
    const p=spawnSync(process.execPath,['scripts/build-art.mjs','--check'],{cwd:sandbox,encoding:'utf8',windowsHide:true})
    assert.equal(p.status,status,p.stderr)
    if(reported)assert.ok(p.stderr.includes(reported),p.stderr)
  }
  const sheet=join(sandbox,'public/sprites/sheet-0-day.png'),meta=join(sandbox,'public/sprites/atlas.json')
  const original=await readFile(sheet)
  const alternate=repack(original,false)
  assert.notDeepEqual(alternate,original)
  await writeFile(sheet,alternate)
  check(0)
  assert.deepEqual(await readFile(sheet),alternate)
  const changed=repack(original,true)
  await writeFile(sheet,changed)
  check(1,'sheet-0-day.png')
  assert.deepEqual(await readFile(sheet),changed)
  await writeFile(sheet,original.subarray(0,-1))
  check(1,'sheet-0-day.png')
  await rm(sheet)
  check(1,'sheet-0-day.png')
  await writeFile(sheet,original)
  const model=JSON.parse(await readFile(meta,'utf8'))
  await writeFile(meta,JSON.stringify(model,null,2))
  check(0)
  model.frames['lake/0'][0]++
  await writeFile(meta,JSON.stringify(model))
  check(1,'atlas.json')
})
