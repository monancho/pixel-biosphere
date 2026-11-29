// L4–L2 중간 배율용 픽셀 아트 작은 나무·관목 에셋.
// 근경 원화(src/art/field-plants-color.png)의 제한 팔레트와 실루엣을 3단계(S=L4, M=L3, L=L2)로 다시 그렸다.
// 픽셀 역할: '.' 투명, 'h' 양지 윗면, 'm' 중간 잎, 'd' 어두운 그늘 잎, 't' 줄기·뿌리, 's' 접지 그림자.

export type MiniTreeSpecies=
  |'spruce'
  |'fir'
  |'cedar'
  |'coniferCluster'
  |'sapling'
  |'canopy'
  |'acacia'
  |'mangrove'
  |'shrub'

export type MiniTreePaletteId=
  |'spruce'
  |'fir'
  |'cedar'
  |'canopy'
  |'acacia'
  |'mangrove'
  |'shrubForest'
  |'shrubWarm'

export type MiniTreeSize='S'|'M'|'L'

export type RGB=readonly [number,number,number]
export type MiniTreePalette={readonly h:RGB;readonly m:RGB;readonly d:RGB;readonly t:RGB}

// 원화 대표색과 지역 PIXEL_RAMPS.forest/tropical/meadow 사이를 잇는 정오 기준 3+1색 팔레트.
export const MINI_TREE_PALETTES:Record<MiniTreePaletteId,MiniTreePalette>={
  spruce:{h:[76,92,70],m:[55,72,56],d:[37,51,44],t:[66,56,48]},
  fir:{h:[88,103,75],m:[62,79,59],d:[40,55,46],t:[70,60,52]},
  cedar:{h:[78,96,68],m:[57,74,55],d:[39,53,43],t:[72,58,47]},
  canopy:{h:[96,115,74],m:[69,90,62],d:[44,61,47],t:[82,78,60]},
  acacia:{h:[112,109,75],m:[84,86,62],d:[57,60,46],t:[78,70,55]},
  mangrove:{h:[96,112,74],m:[72,82,59],d:[46,58,45],t:[74,56,52]},
  shrubForest:{h:[98,99,70],m:[66,75,54],d:[43,53,42],t:[68,58,48]},
  shrubWarm:{h:[108,104,74],m:[80,82,60],d:[54,58,44],t:[76,68,54]},
}

// 픽셀 코드: 0=투명, 1=h, 2=m, 3=d, 4=t, 5=s(접지 그림자)
export const PIXEL_NONE=0
export const PIXEL_HIGHLIGHT=1
export const PIXEL_MID=2
export const PIXEL_DARK=3
export const PIXEL_TRUNK=4
export const PIXEL_SHADOW=5

export type MiniTreeGlyph={
  readonly width:number
  readonly height:number
  readonly ax:number
  readonly ay:number
  readonly pixels:Uint8Array
}

function compileGlyph(ax:number,ay:number,rows:readonly string[]):MiniTreeGlyph{
  const height=rows.length,width=rows[0].length
  const pixels=new Uint8Array(width*height)
  for(let y=0;y<height;y++){
    const row=rows[y]
    if(row.length!==width)throw Error(`작은 나무 격자 폭 불일치: ${y}행 (${row.length}!==${width})`)
    for(let x=0;x<width;x++){
      const ch=row[x]
      pixels[y*width+x]=ch==='h'?PIXEL_HIGHLIGHT:ch==='m'?PIXEL_MID:ch==='d'?PIXEL_DARK:ch==='t'?PIXEL_TRUNK:ch==='s'?PIXEL_SHADOW:PIXEL_NONE
    }
  }
  return {width,height,ax,ay,pixels}
}

export const MINI_TREE_GLYPHS:Record<MiniTreeSpecies,Record<MiniTreeSize,MiniTreeGlyph>>={
  spruce:{
    S:compileGlyph(1,5,[
      '.h.',
      'hm.',
      'hmd',
      'mmd',
      'mdd',
      '.ts',
    ]),
    M:compileGlyph(2,11,[
      '..h..',
      '.hm..',
      '..md.',
      '.hmd.',
      'hmmd.',
      '.mdd.',
      'hmmdd',
      '.mmd.',
      'hmmdd',
      'mmddd',
      '..t..',
      '.sts.',
    ]),
    L:compileGlyph(4,26,[
      '....h....',
      '....m....',
      '...hm....',
      '...hmd...',
      '....md...',
      '...hmd...',
      '..hmmd...',
      '...mdd...',
      '..hmmdd..',
      '.hhmmdd..',
      '...mdd...',
      '..hmmdd..',
      '.hhmmmdd.',
      '..mmddd..',
      '.hhmmdd..',
      'hhmmmddd.',
      '..mmddd..',
      '.hhmmmdd.',
      'hhmmmddd.',
      '.mmdddd..',
      '..mmtdd..',
      'hhmmmdddd',
      'mmddtddd.',
      '....t....',
      '....t....',
      '....t....',
      '...sts...',
    ]),
  },
  fir:{
    S:compileGlyph(2,5,[
      '..h..',
      '.hmd.',
      'hhmd.',
      'hmmdd',
      'mmddd',
      '..ts.',
    ]),
    M:compileGlyph(3,11,[
      '...h...',
      '..hmd..',
      '..mdd..',
      '.hhmdd.',
      '.hmmdd.',
      '..mdd..',
      'hhmmmdd',
      'hmmdddd',
      '.mmddd.',
      'hhmmmdd',
      'mmddddd',
      '..sts..',
    ]),
    L:compileGlyph(6,26,[
      '......h......',
      '.....hm......',
      '.....hmd.....',
      '....hhmd.....',
      '....hmmd.....',
      '.....mdd.....',
      '...hhmmdd....',
      '...hmmddd....',
      '....mddd.....',
      '..hhmmmddd...',
      '..hmmmdddd...',
      '...mmdddd....',
      '.hhhmmmdddd..',
      '.hmmdddddd...',
      '..hmmdddd....',
      'hhhmmmmdddd..',
      'hhmmmdddddd..',
      '..mmmddddd...',
      '.hhhmmmdddd..',
      'hhhmmmmddddd.',
      '..mmmddddd...',
      'hhhmmmmddddd.',
      'hmmdddtddddd.',
      '......t......',
      '......t......',
      '......t......',
      '.....sts.....',
    ]),
  },
  cedar:{
    S:compileGlyph(2,6,[
      '.hh..',
      'hhmd.',
      'hmmdd',
      '.mmd.',
      'mmddd',
      '..t..',
      '..ts.',
    ]),
    M:compileGlyph(3,12,[
      '..hh...',
      '.hhmd..',
      '.hmmdd.',
      '..mmd..',
      'hhmmdd.',
      'hmmddd.',
      '.mmdd..',
      'hhmmmdd',
      'mmddddd',
      '...t...',
      '...t...',
      '...t...',
      '..sts..',
    ]),
    L:compileGlyph(5,24,[
      '....hh.....',
      '...hhmd....',
      '..hhmmdd...',
      '..hmmddd...',
      '...mmdd....',
      '.hhmmmdd...',
      '.hmmmdddd..',
      '..mmmddd...',
      '.hhmmmddd..',
      'hhmmmmdddd.',
      '.mmmddddd..',
      '..hmmddd...',
      'hhmmmmdddd.',
      'hmmddddddd.',
      '..mmddtd...',
      'hhmmmttddd.',
      'mmdddtdddd.',
      '.....t.....',
      '.....t.....',
      '.....t.....',
      '.....t.....',
      '.....t.....',
      '.....t.....',
      '....ttt....',
      '...sstss...',
    ]),
  },
  coniferCluster:{
    S:compileGlyph(3,5,[
      '..h....',
      '.hmd...',
      'hmmd.h.',
      'mmddhmd',
      'mddmmdd',
      '..t.ts.',
    ]),
    M:compileGlyph(5,11,[
      '....h......',
      '...hm......',
      '...hmd.....',
      '..hmmd.....',
      '..mmdd..h..',
      '.hmmdd.hm..',
      '.mmdddhmd..',
      'hhmmddmmdd.',
      'mmdddmmddd.',
      '.mmddmdddd.',
      '...htmdmd..',
      '...st.t.s..',
    ]),
    L:compileGlyph(9,22,[
      '......h............',
      '.....hm............',
      '.....hmd...........',
      '....hmmd...........',
      '....mmdd...........',
      '...hhmdd.....h.....',
      '...hmmdd....hm.....',
      '....mddd....hmd....',
      '..hhmmmdd..hmmd....',
      '..hmmdddd..mmdd....',
      '.hhmmmddd.hhmdd....',
      '.hmmdddddhmmddd..h.',
      '..mmmddd.mmdddd.hm.',
      '.hhmmmddhhmmdddhmd.',
      'hhmmddddmmddddhmmd.',
      '.mmddtddmdddd.mmdd.',
      'hhmmmtddmmdddhmmddd',
      'mmdddtddhmdddmmdmdd',
      '....mthhmmddhmmmddd',
      '.....t.mmddddmmddd.',
      '.....t..mddtddtd...',
      '....sts...sts..s...',
      '.....s.....s.......',
    ]),
  },
  sapling:{
    S:compileGlyph(1,3,[
      '.h.',
      'hmd',
      'mdd',
      '.ts',
    ]),
    M:compileGlyph(1,5,[
      '.h.',
      'hm.',
      'hmd',
      'mmd',
      'mdd',
      '.ts',
    ]),
    L:compileGlyph(3,10,[
      '...h...',
      '..hm...',
      '..hmd..',
      '..mmd..',
      '.hhmdd.',
      '.hmmdd.',
      '..mddd.',
      'hhmmmdd',
      'mmddddd',
      '...t...',
      '..sts..',
    ]),
  },
  canopy:{
    S:compileGlyph(3,5,[
      '.hhhh..',
      'hhmmmd.',
      'hmmdddd',
      '.mmddd.',
      '..ttt..',
      '.sttts.',
    ]),
    M:compileGlyph(5,10,[
      '...hhhh....',
      '.hhhhmmmd..',
      'hhhhmmmmdd.',
      'hhmmmmdddd.',
      'hmmddddddd.',
      '.mmmddddd..',
      '...mmddd...',
      '....ttt....',
      '...ttttt...',
      '..ttttttt..',
      '.ssstttsss.',
    ]),
    L:compileGlyph(9,19,[
      '......hhhh.hhh.....',
      '...hhhhh.hhhhmmd...',
      '..hhhhhhmmmmmmmdd..',
      '.hhhhhmmmmmmmmmmdd.',
      'hhhhhmmmmmmmmmddddd',
      'hhhhmmmmmmmmmdddddd',
      '.hhmmmmmmmmmdddddd.',
      'hhmmmmmmmddddddddd.',
      '.hmmmmmdddddddddd..',
      '..mmmmddddd.dddd...',
      '....mmddd..dddd....',
      '......tttttt.......',
      '......tttttt.......',
      '.....tttttttt......',
      '.....ttt.tttt......',
      '....ttt..ttttt.....',
      '...ttt.tt..tttt....',
      '..ttt.ttt...tttt...',
      '.stt..tt.....ttss..',
      '..ss..........ss...',
    ]),
  },
  acacia:{
    S:compileGlyph(3,4,[
      '.hhhhh.',
      'hhmmmmd',
      '.ddddd.',
      '...t...',
      '..sts..',
    ]),
    M:compileGlyph(5,8,[
      '..hhhhhhh..',
      'hhhhhmmmmdd',
      '.hmmmmdddd.',
      '..ddtddtd..',
      '....tt.t...',
      '.....t.....',
      '.....t.....',
      '.....t.....',
      '....sts....',
    ]),
    L:compileGlyph(9,16,[
      '...hhhhhhhhhhh.....',
      '.hhhhhhhhhmmmmddd..',
      'hhhhhhhmmmmmmmdddd.',
      'hhmmmmmmmmddddddddd',
      '.dddddddddddddddd..',
      '...ddd.t...t.ddd...',
      '.......tt.t........',
      '........tt.........',
      '........t..........',
      '.........t.........',
      '.........t.........',
      '.........t.........',
      '.........t.........',
      '.........t.........',
      '........tt.........',
      '........tt.........',
      '.......stts........',
    ]),
  },
  mangrove:{
    S:compileGlyph(2,3,[
      '.hhh.',
      'hmmd.',
      '.mdd.',
      '.t.t.',
    ]),
    M:compileGlyph(3,6,[
      '..hhh..',
      '.hhmmd.',
      'hhmmddd',
      '.mmddd.',
      '..t.t..',
      '.t.t.t.',
      'st.t.ts',
    ]),
    L:compileGlyph(6,12,[
      '...hhh..hh...',
      '..hhhhmmdd...',
      '.hhhhmmmmdd..',
      'hhh.mmmmmddd.',
      'hhmmmmmddddd.',
      '.mmmm.ddddd..',
      '..mmmddddd...',
      '....ttttt....',
      '...t.t.t.t...',
      '..t..t.t..t..',
      '.t..t...t..t.',
      '.t.t.....t.t.',
      '.ts.......ts.',
    ]),
  },
  shrub:{
    S:compileGlyph(1,2,[
      '.h.',
      'hmd',
      '.ds',
    ]),
    M:compileGlyph(2,3,[
      '.h.h.',
      'hhmd.',
      '.mdd.',
      '.sds.',
    ]),
    L:compileGlyph(4,7,[
      '..hh..h..',
      '.hhh.mhd.',
      'hhhmmmdd.',
      '.hmmmdddd',
      'hmm.mdddd',
      '.mmtddtd.',
      '..dt..d..',
      '..ss.ss..',
    ]),
  },
}

export type MiniTreeVisual={
  readonly species:MiniTreeSpecies
  readonly palette:MiniTreePaletteId
  readonly layer:0|1
  readonly heightClass:number
}

// 근경 식물 키(src/art/field-plants.json)를 작은 나무 종류·팔레트로 매핑한다.
// 관목·교목 외의 초본(풀·양치·이끼·수초·사초)은 undefined를 반환해 L4–L2에 찍지 않는다.
export function classifyPlantSprite(key:string):MiniTreeVisual|undefined{
  if(key==='ford/spruce'||key==='taiga/1')return {species:'spruce',palette:'spruce',layer:0,heightClass:3}
  if(key==='taiga/2')return {species:'coniferCluster',palette:'spruce',layer:0,heightClass:3}
  if(key==='olympic/1')return {species:'fir',palette:'fir',layer:0,heightClass:3}
  if(key==='olympic/2')return {species:'coniferCluster',palette:'fir',layer:0,heightClass:3}
  if(key==='patagonia/1')return {species:'cedar',palette:'cedar',layer:0,heightClass:3}
  if(key==='patagonia/2')return {species:'coniferCluster',palette:'cedar',layer:0,heightClass:3}
  if(key==='ford/sapling'||key==='taiga/0')return {species:'sapling',palette:'spruce',layer:0,heightClass:2}
  if(key==='olympic/0')return {species:'sapling',palette:'fir',layer:0,heightClass:2}
  if(key==='patagonia/0')return {species:'sapling',palette:'cedar',layer:0,heightClass:2}
  if(key==='canopy/1'||key==='canopy/2')return {species:'canopy',palette:'canopy',layer:0,heightClass:3}
  if(key==='canopy/0')return {species:'canopy',palette:'canopy',layer:0,heightClass:2}
  if(key==='satara/1'||key==='satara/2')return {species:'acacia',palette:'acacia',layer:0,heightClass:3}
  if(key==='satara/0')return {species:'acacia',palette:'acacia',layer:0,heightClass:2}
  if(key.startsWith('mangrove/')){
    const n=Number(key.slice(9))
    return {species:'mangrove',palette:'mangrove',layer:0,heightClass:n===0||n===3||n===6?2:3}
  }
  // 중간층 관목·어린 활엽수(숲 하층·초지 덤불·건조 관목)
  if(key==='ford/brush'||key==='ford/brushlet'||key==='taiga/3'||key==='taiga/4'||key==='taiga/5'||
    key==='patagonia/3'||key==='patagonia/4'||key==='patagonia/5'||
    key==='danum/6'||key==='danum/7'||key==='danum/8'||
    key==='lava/3'||key==='lava/4'||key==='lava/5'){
    return {species:'shrub',palette:'shrubForest',layer:1,heightClass:1}
  }
  if(key==='fynbos/0'||key==='fynbos/1'||key==='fynbos/2'||key==='fynbos/3'||key==='fynbos/4'||key==='fynbos/5'||
    key==='mojave/0'||key==='mojave/1'||key==='mojave/2'||key==='mojave/3'||key==='mojave/4'||key==='mojave/5'||
    key==='mojave/6'||key==='mojave/7'||key==='mojave/8'||
    key==='bog/3'||key==='bog/4'||key==='bog/5'||
    key==='foredune/6'||key==='foredune/7'||key==='foredune/8'){
    return {species:'shrub',palette:'shrubWarm',layer:1,heightClass:1}
  }
  return undefined
}

export const MINI_TREE_SPECIES_LIST:readonly MiniTreeSpecies[]=[
  'spruce','fir','cedar','coniferCluster','sapling','canopy','acacia','mangrove','shrub',
]

export const MINI_TREE_SIZES:readonly MiniTreeSize[]=['S','M','L']
