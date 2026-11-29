import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync, inflateSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { animal, actions, speciesNames } from '../art/animals.mjs'
import { blit, changed, grid, inks, palette, rect } from '../art/grid.mjs'
import { crownKinds, effect, fxKinds, iconKinds, lakeCorner, lakeRim, lakeSurface, plant, plantKinds, riverQuarterArt, shoreline, symbol, tallKinds, tallTree, terrain } from '../art/landscape.mjs'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const output=join(root,'public','sprites'), photos=join(root,'screenshots')
const checking=process.argv.includes('--check')
const outdated=[]
if(!checking){mkdirSync(output,{recursive:true});mkdirSync(photos,{recursive:true})}
const crcTable=Array.from({length:256},(_,n)=>{
  for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1
  return n>>>0
})
function chunk(kind,data){
  const type=Buffer.from(kind),size=Buffer.alloc(4),checksum=Buffer.alloc(4)
  size.writeUInt32BE(data.length)
  let crc=0xffffffff
  for(const b of Buffer.concat([type,data]))crc=crcTable[(crc^b)&255]^(crc>>>8)
  checksum.writeUInt32BE((crc^0xffffffff)>>>0)
  return Buffer.concat([size,type,data,checksum])
}
function imageData(img){
  const header=Buffer.alloc(13);header.writeUInt32BE(img.w);header.writeUInt32BE(img.h,4)
  header[8]=8;header[9]=3
  const plte=Buffer.from(palette.flatMap(p=>{const n=p?Number.parseInt(p.slice(1),16):0;return [n>>16,n>>8&255,n&255]}))
  const scan=Buffer.alloc((img.w+1)*img.h)
  for(let row=0;row<img.h;row++)scan.set(img.data.subarray(row*img.w,(row+1)*img.w),row*(img.w+1)+1)
  const prefix=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('PLTE',plte),chunk('tRNS',Buffer.from([0]))])
  return {prefix,scan}
}

const imageEnd=chunk('IEND',Buffer.alloc(0))

// 생성기가 정한 헤더·팔레트·투명도와 원본 픽셀을 비교한다. zlib 압축 결과는 환경마다 다를 수 있다.
function matchesImage(bytes,prefix,scan){
  if(!bytes.subarray(0,prefix.length).equals(prefix))return false
  const blocks=[]
  let offset=prefix.length
  while(offset+12<=bytes.length && bytes.toString('ascii',offset+4,offset+8)==='IDAT'){
    const end=offset+12+bytes.readUInt32BE(offset)
    if(end>bytes.length)return false
    const data=bytes.subarray(offset+8,end-4)
    if(!chunk('IDAT',data).equals(bytes.subarray(offset,end)))return false
    blocks.push(data)
    offset=end
  }
  if(!blocks.length || !bytes.subarray(offset).equals(imageEnd))return false
  return inflateSync(Buffer.concat(blocks),{maxOutputLength:scan.length}).equals(scan)
}

function imageFile(file,img){
  const {prefix,scan}=imageData(img)
  if(!checking){
    writeFileSync(file,Buffer.concat([prefix,chunk('IDAT',deflateSync(scan,{level:9})),imageEnd]))
    return
  }
  try {if(matchesImage(readFileSync(file),prefix,scan))return} catch { /* 누락·손상도 같은 파일명으로 보고한다. */ }
  outdated.push(relative(root,file))
}
const columns=20,pitch=24,width=columns*pitch,items=[],frames={},groups=[]
let row=0
function group(label,entries,perRow=columns,spacing=pitch){
  const start=row
  for(const [index,[name,image]] of entries.entries()){
    if(frames[name])throw Error('중복 프레임 '+name)
    const x=(index%perRow)*spacing+Math.floor((spacing-image.w)/2)
    const y=row*pitch+Math.floor(index/perRow)*spacing+spacing-image.h
    frames[name]=[x,y,image.w,image.h];items.push([x,y,image])
  }
  row+=Math.ceil(Math.ceil(entries.length/perRow)*spacing/pitch)
  groups.push({label,firstRow:start,rows:row-start,frames:entries.length})
}
for(let s=0;s<speciesNames.length;s++){
  const list=[]
  for(const stage of ['adult','young'])for(const health of ['well','sick'])
    for(const a of actions)for(const facing of ['r','l'])for(const f of [0,1])
      list.push([['animal',s,a,facing,stage,health,f].join('/'),animal(s,a,facing,stage,health,f)])
  group(speciesNames[s],list)
}
group('지형',[
  ...Array.from({length:36},(_,i)=>['ground/'+Math.floor(i/4)+'/'+i%4,terrain(Math.floor(i/4),i%4)]),
  ...Array.from({length:4},(_,i)=>['lake/'+i,lakeSurface(i)]),
])
group('해안',Array.from({length:16},(_,i)=>['coast/'+i,shoreline(i)]))
group('강줄기 사분면',Array.from({length:68},(_,i)=>{
  const q=Math.floor(i/17),mask=i%17
  return ['river/'+q+'/'+mask,riverQuarterArt(q,mask)]
}),34,12)
for(let b=0;b<9;b++)group('바이옴 경계 '+b,Array.from({length:16},(_,i)=>['border/'+b+'/'+i,shoreline(i,b)]))
group('식생',[
  ...plantKinds.flatMap(kind=>['1','2','3','dry','burnt'].map(stage=>['plant/'+kind+'/'+stage,plant(kind,stage)])),
  ...crownKinds.map(kind=>['plant/'+kind+'/crown',plant(kind,'crown')]),
])
group('기상·생태 효과',fxKinds.flatMap(kind=>[0,1].map(f=>['fx/'+kind+'/'+f,effect(kind,f)])))
group('레이어·사건 아이콘',iconKinds.map(kind=>['icon/'+kind,symbol(kind)]))
group('종 아이콘',speciesNames.map((_,s)=>['icon/species/'+s,animal(s)]))
group('호숫가 수면',[
  ...Array.from({length:15},(_,i)=>['lake-rim/'+(i+1),lakeRim(i+1)]),
  ...[0,1,2,3].flatMap(q=>[0,1].map(h=>['lake-corner/'+q+'/'+h,lakeCorner(q,h)])),
],24,20)
group('키 큰 성목',tallKinds.map(kind=>['plant/'+kind+'/tall',tallTree(kind)]),4,36)
const atlas=grid(width,row*pitch)
for(const [x,y,img] of items)blit(atlas,img,x,y)
for(const [name,[x,y,w,h]] of Object.entries(frames))assert.ok(x>=0&&y>=0&&x+w<=atlas.w&&y+h<=atlas.h,name)
for(let s=0;s<speciesNames.length;s++)for(const a of actions)for(const stage of ['adult','young'])for(const health of ['well','sick']){
  for(const f of [0,1]){
    const l=animal(s,a,'l',stage,health,f),r=animal(s,a,'r',stage,health,f)
    assert.ok(l.data.every((v,i)=>v===r.data[Math.floor(i/r.w)*r.w+r.w-1-i%r.w]),'좌우 반전 검사')
  }
  assert.notDeepEqual(animal(s,a,'r',stage,health,0).data,animal(s,a,'r',stage,health,1).data,'두 동작 프레임 검사')
}
for(const mask of [1,2]){
  const parts=Array.from({length:4},(_,q)=>riverQuarterArt(q,mask))
  const tile=grid(16)
  for(const [q,part] of parts.entries())blit(tile,part,q===1||q===2?4:0,q>=2?4:0)
  const at=(x,y)=>tile.data[y*16+x],bank=[]
  for(let i=0;i<16;i++){
    const start=mask===1?at(0,i):at(i,0),end=mask===1?at(15,i):at(i,15)
    assert.equal(start,end,'강줄기가 맞닿는 변의 색')
    if(start)bank.push(i)
  }
  assert.deepEqual(bank,[5,6,7,8,9,10],'직선 물길의 폭')
}
const palettes=[]
for(let season=0;season<4;season++)for(const night of [false,true]){
  const name='sheet-'+season+'-'+(night?'night':'day')+'.png'
  imageFile(join(output,name),changed(atlas,inks(season,night)));palettes.push(name)
}
const meta={version:1,width,height:atlas.h,palette,variations:palettes,groups,frames}
const metaFile=join(output,'atlas.json')
if(checking){
  try {assert.deepEqual(JSON.parse(readFileSync(metaFile,'utf8')),meta)} catch {outdated.push(relative(root,metaFile))}
}else writeFileSync(metaFile,JSON.stringify(meta)+'\n')
const zoom=2,overview=grid((width+8)*zoom,(atlas.h+8)*zoom,2)
for(let y=0;y<row;y++)for(let x=0;x<columns;x++){
  rect(overview,(4+x*pitch)*zoom,(4+y*pitch)*zoom,(pitch-1)*zoom,(pitch-1)*zoom,(x+y)%2?1:2)
}
blit(overview,atlas,4*zoom,4*zoom,atlas.w*zoom,atlas.h*zoom)
imageFile(join(photos,'sprites-overview.png'),overview)
if(!checking && process.argv.includes('--inspect')){
  const folder=join(root,'.work','art-check');mkdirSync(folder,{recursive:true})
  const detail=grid(6*26*4,6*26*4,2)
  for(let s=0;s<6;s++)for(let a=0;a<6;a++){
    const sprite=a<5?animal(s,actions[a]):animal(s,'walk','l','young','sick',1)
    blit(detail,sprite,(a*26+Math.floor((26-sprite.w)/2))*4,(s*26+26-sprite.h)*4,sprite.w*4,sprite.h*4)
  }
  imageFile(join(folder,'animals.png'),detail)
  const habitats=grid(9*22*4,4*22*4,1)
  for(let b=0;b<9;b++)for(let v=0;v<4;v++)blit(habitats,terrain(b,v),b*22*4,v*22*4,64,64)
  imageFile(join(folder,'biomes.png'),habitats)
}
if(outdated.length){
  console.error('아트 원본과 다음 파일이 다르거나 누락됐습니다. npm run art로 다시 생성하세요.\n'+outdated.join('\n'))
  process.exitCode=1
}else console.log((checking?'원본 일치':'생성 완료')+' · '+items.length+'프레임 · '+atlas.w+'×'+atlas.h+' · 계절·밤낮 8장')
