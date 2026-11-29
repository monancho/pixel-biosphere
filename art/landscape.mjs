import { blit, changed, dot, grid, line, rect, stamp } from './grid.mjs'

// 북·동·남·서 비트는 각각 1, 2, 4, 8이다.
export const groundInks=[
  [4,3,5,6], [25,24,7,28], [14,13,15,16], [15,14,16,17], [17,16,11,15],
  [11,18,12,10], [14,13,15,16], [15,4,16,6], [24,8,25,7],
]
const patches=[
  [[2,4],[10,11]],[[9,3],[4,13]],[[3,8],[11,5]],[[6,2],[10,14]],
]
const motifs=[
  ['.hh.','h..h'],['.h.','hs.','..s'],['.m.','mhm','.s.'],['.h..','hmh.','..s.'],
  ['.h.h','mhm.','.s..'],['..h.','hh..','...s'],['.mm.','shmh','..s.'],['.m.h','m.hh','ss..'],['..h.','.hhs','hsss'],
]
export function terrain(biome,variant){
  const [base,shadow,light,accent]=groundInks[biome],out=grid(16,16,base)
  const key={m:light,s:shadow,h:accent}
  const [[x,y],[sx,sy]]=patches[variant]
  if(variant!==3)stamp(out,x,y,motifs[biome],key)
  if(variant===0)stamp(out,sx,sy,motifs[biome].slice(-2),key)
  if(variant===1){dot(out,sx,sy,shadow);dot(out,sx+2,sy-1,light)}
  if(variant===2){line(out,sx-2,sy,sx+1,sy,light);dot(out,sx+2,sy-1,shadow)}
  if(variant===3){dot(out,x,y,light);dot(out,x+1,y,light);dot(out,sx,sy,shadow)}
  if(biome===0&&variant<2){rect(out,(variant*3+2)%12,12,4,1,light);rect(out,(variant*5+2)%12,2,3,1,shadow)}
  return out
}
// 잔잔한 수면 사이로 짧은 반사가 드문드문 보인다. 타일 가장자리는 같은 물색이다.
export function lakeSurface(variant){
  const out=grid(16,16,5)
  const reflections=[
    [],
    [[2,10,4,4],[5,9,2,6]],
    [[9,4,3,6],[11,5,3,4]],
    [[3,7,2,4],[8,7,3,4],[5,8,3,6]],
  ]
  for(const [x,y,w,ink] of reflections[variant])rect(out,x,y,w,1,ink)
  return out
}
const edgeWidth=[0,0,0,1,1,1,0,0,0,-1,-1,0,0,1,0,0]
const cornerWidth=8
function side(mask,x,y) {
  const d=[y,15-x,15-y,x]
  let edge=32
  for(let i=0;i<4;i++)if(mask&(1<<i)){
    edge=Math.min(edge,d[i]-edgeWidth[i%2?y:x])
    const next=(i+1)%4
    if(mask&(1<<next))edge=Math.min(edge,(d[i]+d[next]-cornerWidth)*.72)
  }
  return edge
}
export function shoreline(mask,biome) {
  const out=grid(16),coast=biome===undefined
  for(let y=0;y<16;y++)for(let x=0;x<16;x++){
    const edge=side(mask,x,y)
    if(edge>4)continue
    if(coast){
      if(edge<0)dot(out,x,y,4)
      else if(edge<1.6)dot(out,x,y,5)
      else if(edge<2.8)dot(out,x,y,6)
      else if((x+y)%5!==0)dot(out,x,y,11)
    }else if(edge<1||((x+2*y)%5)<4-edge)dot(out,x,y,groundInks[biome][0])
  }
  return out
}
// 육지 타일이 물 위로 깎여 들어간 부분만 호수 바탕색으로 잇는다.
export function lakeRim(mask){
  const out=grid(16)
  for(let y=0;y<16;y++)for(let x=0;x<16;x++)if(side(mask,x,y)<0)dot(out,x,y,5)
  return out
}
// 둥글게 깎인 혼합 모서리에서 호수 쪽 절반만 호숫물로 잇는다.
export function lakeCorner(q,horizontal){
  const out=grid(cornerWidth),left=q===0||q===3,top=q<2
  for(let y=0;y<out.h;y++)for(let x=0;x<out.w;x++){
    const dx=left?x:out.w-1-x,dy=top?y:out.h-1-y
    if(dx+dy<cornerWidth && (horizontal?dy<=dx:dx<=dy))dot(out,x,y,5)
  }
  return out
}
// 각 사분면에 물길의 중심선까지 거리를 찍는다. 두 대각선 타일 사이의 물폭은
// 옆 칸의 모서리까지 걸친다. 마스크 16은 그 모서리만 들어 있는 땅·호수·바다다.
export function riverQuarterArt(q,mask){
  // 중앙에서 맞닿는 두 변을 각각 4픽셀 연장해 대각선 둑이 옆 사분면까지 닿게 한다.
  const out=grid(12)
  const left=q===0||q===3,top=q<2
  const x0=left?0:4,y0=top?0:4
  const toDiagonal=(dx,dy)=>Math.abs(dx-dy)*Math.SQRT1_2
  function toStream(dx,dy){
    let distance=mask===16?Infinity:Math.hypot(dx,dy)
    if(mask&1)distance=Math.min(distance,dy)
    if(mask&2)distance=Math.min(distance,dx)
    if(mask&4)distance=Math.min(distance,toDiagonal(dx,dy))
    if(mask>=8)distance=Math.min(distance,(16-dx-dy)*Math.SQRT1_2)
    return distance
  }
  for(let y=0;y<out.h;y++)for(let x=0;x<out.w;x++){
    const u=x+x0,v=y+y0,dx=left?7.5-u:u-7.5,dy=top?7.5-v:v-7.5
    const overlap=dx<0||dy<0
    if(overlap && (!(mask&4) || dx+dy<=0 || Math.hypot(dx,dy)<=3))continue
    const distanceAt=overlap?toDiagonal:toStream
    const distance=distanceAt(dx,dy)
    if(distance>3)continue
    const lit=distanceAt(dx+(left?.5:-.5),dy+(top?.85:-.85))>distance
    let ink=5
    if(distance>1.7)ink=lit?6:4
    else if((v===4&&u>=5&&u<=7)||(v===11&&u>=10&&u<=11))ink=6
    dot(out,x,y,ink)
  }
  return out
}
const plantKey={x:13,s:14,m:15,h:16,a:17,t:9,b:23,k:10,w:6,f:12}
const growth={
  grass:['.........a....','...a....ah..h.','.h..h..h...m..','..mh.h.m..ma.h','...mmhhm.mm.h.','h...hmm.mm.m..','.hmm.mmmssm...','...mssmss.....'],
  reed:['...t......k..','...k......t..','...m..a...t..','...m..h...m.h','h..m..h..m.h.','.h.m..m..m.m.','..mmh.m.hm.m.','...mmhm.msm..','...msmsmsm...','....msss.....'],
  shrub:['.......hh....','...hh.ahhm...','..ahhmhhmm.h.','.hhmmhmms.hhm','hmmsmmmshhmms','.mmssmmmmmmss','..sssxssmssx.','....t..tb....'],
  tundra:['...a....','.hha.hh.','hhmmhmma','.mmmsms.','..msms..','...tt...'],
  taiga:['......a......','.....hhs.....','.....hms.....','....hmmms....','.....msx.....','...hhmmmms...','..hmmsmmss...','....msssx....','..hhmmmmsms..','.hmmmssmmssx.','...mssmmss...','.hhmmmmmsssx.','hmmmssssssxxx','...sssxxs....','......tb.....'],
  temperate:['.....aaa.......','...ahhhmma.....','..hhhhhmmmah...','.hhmmmhhmmhhms.','ahhmmshhhmmmmm.','hhmmssmhhmmmsms','.mmsshmmmsmmsss','hmmmhhmmmsssssx','.mhhmmmsssmmss.','..mmmsssxxxx...','....sxk..tx....','.....kt.tt.....','......ktb......','......ktb......','.....tt.bb.....'],
  steppe:['...........','...hhhhh...','..hhmmmhh..','.hmmmmmmms.','..mmmmsss..','....ts.....','....tt.....','.....bt....'],
  desert:['.h.........','.mh...h....','..mh.hmhh..','...mhm..mh.','hhhhmh.....','....tbhhh..','....tb...h.','....bt.....','....bt.....','...bt......','...bt......'],
  tropical:['......aa.......','...aaahhma.hh..','..ahhhmmmhhmmm.','.hhmmmsmmmmmms.','hhmmssmhhmmsssx','mmssshhhmmmsmx.','.s.smhmmsxss.s.','...m..ssxtm..s.','...s.tt.kt...m.','.....t.ktb.....','......ktb......','......ktb......','.....kttb......','....kt..bb.....','...tt....bb....'],
  wetland:['....hhhhaa....','..hhmmhhhmmh..','.hhmmmhmmmmsm.','hmmsmmmssmmssm','msmssmmmsmsxsm','s.s.msxs..s.ss','..m.ms.tb.s..s','..s..s.tb....s','.....m.tb.....','.......tb.....','......ttb.....','.....kt.bb....','....tt...bt...'],
  alpine:['.....h.....','....hm.....','...hmms....','....ms.....','..hmmms....','...mms.....','.hhmmmss...','..mmssss...','....tb.....','....bt.....'],
}
// 같은 숲에도 좁은 수관과 옆으로 뻗는 수관이 섞인다. 빛은 항상 왼쪽 위에서 온다.
const crowns={
  temperate:['........ahh....','......ahhhmm...','...hh.hhhmmms..','..ahhmhmmmsss..','.hhmmmhhmmx....','hhmmmhhmmms.hh.','hmssmhmmsmhhmms','.mssmmssmmmsss.','..xsxt..mssxx..','....tt..tx.....','.....kt.t......','......ktb......','......ktb......','.....kt.b......','....tt..bb.....'],
  taiga:['......a....','......h....','.....hms...','.....msx...','....hhmms..','...hmmss...','.....msx...','...hhmmms..','..hmmmsssx.','....mssx...','..hhmmmms..','.hmmmsssss.','mmmssxssmsx','.....tb....','.....tb....'],
  tropical:['..hh....hh.....','.hhmm..ahhmm...','...hmmhhmmss...','..ahhmmhha.....','.hhmmshhhhmms..','hmmsshmmmssmms.','msx.mmhmsxx..s.','s..mm.s.mms....','..ms..t..mm....','.....ktb..s....','.....ktb.......','....ktb........','....ktb........','...ktb.........','..tt.bb........'],
}
export const crownKinds=Object.keys(crowns)
const highFoliage={
  temperate:[
    '..........aaa','........ahhhmm...hh','......ahhhhmmms.ahhmm','...hh.hhhmmmmmhhhhmms',
    '..ahhmmmmmssmmhmmsmmss','..hmmssmmssxmmmsmssxxx','.hhmmsxhmmmahmmmssx','ahmmmhhhhhmmhhmmx..hh',
    'hmmsshmmmmsmmmsx..hhmm','mmsshmmmhmmmssxmhhmmmss','.sxxmmsxhmmsx..mmmsmsx','...xsss.mssx..xmmsss',
    '.....x....x....sxx',
  ],
  taiga:[
    '...........a','..........hm','..........hms','.........hhms','........hmmmsx','........smx',
    '.........hms','.......ahhmms','......hhmmmsss','.....mmmsssxxsx','.......xsx','........hmmms',
    '......hhmmmmss','.....hmmmsmmsss','...hhmmsxmmmsssx','..mmssx..ssxxx','.......hhmmms',
    '.....hhmmmmsss','...hhmmmssmssss','.hmmmss..mmmsssx','mmssxx....ssxxx',
  ],
  tropical:[
    '......aa......hh','....ahhhmm..ahhm','...hhmmmms.hhmm.....hh','..hmms..sshmms....ahhm',
    '.hms..hhhmhms..hhmmmms','..s.ahhmmmmmhhmmms..sx','...hhmmsmmmmmsss..hh','..hmms..hmssx..ahhhmm',
    '.hms..hhmms.hhmmmmmss','ms...hhmss.hhmmssx..sm','s...hmsxs.hmmmss....sm','...hms..x.mssx.......s',
    '..hs....s.sx','..s.......x',
  ],
  wetland:[
    '........aahhhh','.....ahhhmmmmmh','...ahhhmmmmshmmmhh','..hhmmmhhmmmmmssmmms',
    '.hmmmhhmmmshmmmmsmmss','hmmshmmmssmmsssmmssss','mmsshmmsxmmssxsmssxxs','ms.smxs.mmss..sxs..ss',
    's..sm.s.mxx...s.s..s','s..s..s.s.....s....s','...s..s.......s','......s',
  ],
}
export const tallKinds=Object.keys(highFoliage)
export function tallTree(kind){
  const tree=grid(25,34), foliage=highFoliage[kind]
  // 수관과 뿌리 사이에 열린 공간을 두고, 가지가 갈라지는 곳에서 줄기가 가늘어진다.
  const bend=kind==='tropical'?14:12, fork=kind==='taiga'?13:18
  line(tree,12,31,bend,18,23);line(tree,11,31,bend-1,18,9)
  line(tree,10,30,bend-2,19,10);line(tree,bend,20,11,5,9)
  line(tree,bend-1,22,6,fork-5,9);line(tree,6,fork-5,4,fork-10,23)
  line(tree,bend,20,18,fork-7,23);line(tree,18,fork-7,19,fork-12,9)
  line(tree,11,29,7,32,9);line(tree,12,30,15,32,23)
  stamp(tree,1,2,foliage,plantKey)
  if(kind==='temperate'){
    line(tree,bend,21,5,16,9)
    stamp(tree,0,12,['...ahhh','..hhmmms','.hmmmssshh','mmssxmmmss','.xs..ssxx'],plantKey)
  }
  return tree
}
export const treeKinds=['temperate','tundra','taiga','temperate','steppe','desert','tropical','wetland','alpine']
export const plantKinds=['grass','reed','shrub',...new Set(treeKinds)]
export function plant(kind,stage){
  const base=grid(16),rows=stage==='crown'?crowns[kind]:growth[kind],w=Math.max(...rows.map(s=>s.length))
  stamp(base,Math.round((16-w)/2),15-rows.length,rows,plantKey)
  if(stage==='dry')return changed(base,{13:23,14:9,15:18,16:11,17:27})
  if(stage==='burnt'){
    const out=grid(16)
    if(kind==='grass'||kind==='reed'||kind==='shrub'){line(out,5,13,4,11,23);rect(out,6,13,7,1,8);line(out,9,13,11,11,2)}
    else{rect(out,7,6,2,8,23);line(out,7,9,4,6,2);line(out,8,10,12,6,2);dot(out,8,5,8);rect(out,6,14,5,1,8)}
    return out
  }
  if(stage==='crown')return base
  const size=[8,12,16][Number(stage)-1],out=grid(16)
  blit(out,base,Math.floor((16-size)/2),16-size,size,size);return out
}
const fx={
  fire:[['...a.','..aam','..amm','.ammr','aahmr','ahhhr','mmhmr','.rrr.'],['....a.','...aa.','.a.am.','.amam.','aahhmm','ahhhmr','.mhmrr','..rrr.']],
  smoke:[['.mm...','mhhm..','.hm...','...mm.','..mhm.','...m..'],['...mm.','..mhhm','...hm.','.mm...','mhhm..','.mm...']],
  rain:[['..h....','..m..h.','.m...m.','....m..','h......','m.....h','......m'],['....h..','....m..','.h.m...','.m...h.','m....m.','....m..','..h....']],
  snow:[['..h....','..m..h.','....hhh','.....h.','h......','...h...','..hhh..'],['....h..','...hhh.','.h..h..','.......','.....h.','....hhh','.h...h.']],
  lightning:[['....hh','...hm.','..hm..','.hmmm.','...hm.','..hm..','.hm...','h.....'],['...hh.','..hm..','.hm...','hmmm..','..hm..','.hm...','..h...','......']],
  ash:[['.m....','...h..','.....m','..m...','....h.'],['....m.','..h...','m.....','...h..','.....m']],
  disease:[['..h..','..h..','hhhhh','..h..','..h..'],['.....','..h..','.hhh.','..h..','.....']],
  dust:[['.....m.','..h....','.hmm.h.','mmm....'],['....m..','...h...','.mm..h.','mm.....']],
}
export const fxKinds=Object.keys(fx)
export function effect(kind,frame){
  const key={m:kind==='fire'?20:kind==='smoke'||kind==='ash'?24:kind==='rain'?5:kind==='dust'?18:25,
    h:kind==='fire'?22:kind==='disease'?30:kind==='dust'?11:kind==='rain'?6:28,a:21,r:31}
  const out=grid(16),rows=fx[kind][frame]
  stamp(out,Math.floor((16-rows[0].length)/2),Math.floor((16-rows.length)/2),rows,key);return out
}
const signs={
  terrain:['.....h..','....hmh.','..h.hsm.','.hmhmss.','hmsmmsss'],
  temp:['..mm...','..mh...','..mh...','..mm...','.hhh...','.mmm...'],
  rain:['....h..','...hm..','..hmm..','.hmmms.','.mmmms.','..sss..'],
  biome:['.hhh...','.mmmm..','..msshh','hhhsmmh','mmmmmms'],
  flora:['.....hh','...hhmh','..hmms.','.hmms..','..ms...','.s.....'],
  density:['..h..h.','..h..h.','.m....m','..hhhm.','.hmmms.','..sss..'],
  soil:['hhhhhhh','.mmmmmm','hhh....','..sssss','ssssss.'],
  birth:['...h...','...h...','.hhhhh.','...h...','...h...'],
  hunt:['.hh..hh','..mmhm.','...mm..','..hmmh.','.hh..hh'],
  migration:['....h..','.....h.','hhhhhhh','.....h.','....h..'],
  recovery:['....hm.','...hms.','.hhms..','.ms....','..s....'],
  climate:['...hh..','..hmmh.','hhmmmmh','.mssss.','..h..h.'],
}
export const iconKinds=Object.keys(signs)
export function symbol(kind){
  const out=grid(8);stamp(out,0,1,signs[kind],{m:16,h:12,s:14});return out
}
