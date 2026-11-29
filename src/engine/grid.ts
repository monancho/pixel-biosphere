export const TILE=256
export const VIEW_WIDTH=320
export const VIEW_HEIGHT=232
// ALPINE_PLANET의 256×128 셀, 셀당 근경 1024픽셀.
export const FIELD_CELL_SIZE=1024
export const WORLD_WIDTH=256*FIELD_CELL_SIZE
export const WORLD_HEIGHT=128*FIELD_CELL_SIZE
export const LAST_REGION=10
export const BAKED_REGION=4
export const GLOBAL_REGION=7
export const GLOBE_LEVEL=LAST_REGION+1
export const BAKE_VERSION='stage2-midtrees-2'
export const FIELD_BAKE_VERSION='stage6-hydro-midtrees-2'
export const REGION_BAKE_VERSION='stage3-midtrees-2'
// 기존 탐사 초기 지형의 저장 키를 유지한다.
export const WORLD_LAYOUT='initial-0'
export const DEFAULT_SEASON_DAY=91
export const ARRIVAL_MS=250

export const sites=[
  {seed:'솔바람',name:'솔바람 여울',x:86476,y:27148},
  {seed:'은모래',name:'은모래 여울',x:160232,y:106952},
  {seed:'붉은모래톱',name:'붉은모래톱 툰드라',x:96768,y:8704},
  {seed:'얼음곶',name:'얼음곶 극지',x:173568,y:130560},
] as const

export type TileKey={seed:string;version:typeof BAKE_VERSION;layout:typeof WORLD_LAYOUT;level:number;x:number;y:number;seasonDay?:number}
export type Camera={x:number;y:number;level:number}
export type Rect={left:number;top:number;width:number;height:number}
export type TilePlacement={key:TileKey;rect:Rect;flip:boolean;rows:number}
export type BakeJob={kind:'tile';key:TileKey;mipOnly?:boolean;region?:'mips'|'coarse';cachedOnly?:boolean}

export function mod(x:number,n:number){return ((x%n)+n)%n}
export function density(level:number){return FIELD_CELL_SIZE/2**level}
export function tileKey(seed:string,level:number,x:number,y:number,seasonDay=DEFAULT_SEASON_DAY):TileKey{
  return {seed,version:BAKE_VERSION,layout:WORLD_LAYOUT,level,x:mod(x,columns(level)),y,...(level===0?{seasonDay}:{})}
}
export function columns(level:number){return WORLD_WIDTH/(TILE*2**level)}
export const REGION_COLUMNS=columns(BAKED_REGION)
export const REGION_ROWS=WORLD_HEIGHT/(TILE*2**BAKED_REGION)
export const REGION_COUNT=REGION_COLUMNS*REGION_ROWS
export function regionSide(level:number){return TILE>>>(level-BAKED_REGION)}
export const DETAIL_MIP_WIDTH=regionSide(BAKED_REGION+1)
export const DETAIL_MIP_HEIGHT=DETAIL_MIP_WIDTH+regionSide(BAKED_REGION+2)
export const COARSE_MIP_WIDTH=regionSide(GLOBAL_REGION)
export const COARSE_MIP_HEIGHT=2*COARSE_MIP_WIDTH-regionSide(LAST_REGION)

export function regionCovered(camera:Camera,ready:Uint8Array){
  const scale=2**(camera.level-BAKED_REGION)/TILE
  const x=camera.x/(TILE*2**BAKED_REGION),y=camera.y/(TILE*2**BAKED_REGION)
  const left=Math.floor(x-VIEW_WIDTH/2*scale),right=Math.ceil(x+VIEW_WIDTH/2*scale)
  const top=Math.floor(y-VIEW_HEIGHT/2*scale),bottom=Math.ceil(y+VIEW_HEIGHT/2*scale)
  for(let row=top;row<bottom;row++){
    const bandRow=mod(row,2*REGION_ROWS),flip=bandRow>=REGION_ROWS
    const start=(flip?2*REGION_ROWS-1-bandRow:bandRow)*REGION_COLUMNS
    for(let col=left;col<Math.min(right,left+REGION_COLUMNS);col++){
      if(!ready[start+mod(col+(flip?REGION_COLUMNS/2:0),REGION_COLUMNS)])return false
    }
  }
  return true
}

export function regionKeys(seed:string,camera:Camera){
  const span=TILE*2**BAKED_REGION
  const p=surfacePoint(camera.x,camera.y)
  const cx=Math.floor(p.x/span),cy=Math.floor(p.y/span)
  const keys:TileKey[]=[]
  const distance=(key:TileKey)=>{
    const dx=Math.abs(key.x-cx)
    return Math.hypot(Math.min(dx,REGION_COLUMNS-dx),key.y-cy)
  }
  for(let y=0;y<REGION_ROWS;y++)for(let x=0;x<REGION_COLUMNS;x++)keys.push(tileKey(seed,BAKED_REGION,x,y))
  return keys.sort((a,b)=>distance(a)-distance(b))
}

export function regionAtlasOrigin(level:number){
  const width=WORLD_WIDTH>>GLOBAL_REGION,height=WORLD_HEIGHT>>GLOBAL_REGION
  return level===GLOBAL_REGION?{x:0,y:0}:
    {x:width-(width>>>(level-GLOBAL_REGION-1)),y:height}
}
// 축소 층을 담은 텍스처의 마지막 빈 칸에 조각 도착 시각을 기록한다.
export const REGION_AGE_ORIGIN={x:(WORLD_WIDTH-(WORLD_WIDTH>>3))>>GLOBAL_REGION,y:WORLD_HEIGHT>>GLOBAL_REGION}
export function rowsInTile(level:number,y:number){
  return Math.max(0,Math.min(TILE,WORLD_HEIGHT/2**level-y*TILE))
}
export function jobId(job:BakeJob){
  const k=job.key
  const version=k.level===BAKED_REGION?REGION_BAKE_VERSION:k.level===0?FIELD_BAKE_VERSION:k.version
  return JSON.stringify([k.seed,version,k.layout,k.level,k.x,k.y,...(k.level===0?[k.seasonDay??DEFAULT_SEASON_DAY]:[])])
}

export function surfacePoint(x:number,y:number){
  const row=mod(Math.floor(y),2*WORLD_HEIGHT),flip=row>=WORLD_HEIGHT
  return {x:mod(Math.floor(x)+(flip?WORLD_WIDTH/2:0),WORLD_WIDTH),
    y:flip?2*WORLD_HEIGHT-1-row:row,flip}
}

// 화면과 만나는 정준 조각을 펼쳐진 동서·극 타일 띠마다 배치한다.
export function visibleTiles(seed:string,level:number,camera:Camera,seasonDay=DEFAULT_SEASON_DAY):TilePlacement[]{
  const scale=2**camera.level,span=TILE*2**level
  const left=camera.x-VIEW_WIDTH/2*scale,top=camera.y-VIEW_HEIGHT/2*scale
  const right=left+VIEW_WIDTH*scale,bottom=top+VIEW_HEIGHT*scale
  const placements:TilePlacement[]=[]
  for(let band=Math.floor(top/WORLD_HEIGHT);band<=Math.ceil(bottom/WORLD_HEIGHT)-1;band++){
    const start=band*WORLD_HEIGHT,flip=mod(band,2)===1,shift=flip?WORLD_WIDTH/2:0
    const a=Math.max(top-start,0),b=Math.min(bottom-start,WORLD_HEIGHT)
    const minY=flip?WORLD_HEIGHT-b:a,maxY=flip?WORLD_HEIGHT-a:b
    for(let y=Math.floor(minY/span);y<Math.ceil(maxY/span);y++){
      const count=rowsInTile(level,y),height=count*2**level
      const ty=start+(flip?WORLD_HEIGHT-y*span-height:y*span)
      for(let x=Math.floor((left+shift)/span);x<Math.ceil((right+shift)/span);x++){
        placements.push({
          key:tileKey(seed,level,x,y,seasonDay),rows:count,flip,
          rect:{left:(x*span-shift-left)/scale,top:(ty-top)/scale,width:span/scale,height:height/scale},
        })
      }
    }
  }
  return placements
}
