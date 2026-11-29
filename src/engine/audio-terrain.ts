import {FIELD_PAD,FIELD_PLANE_BYTES,FIELD_SIDE,MIP_SIDE,byte,unit} from './field-material.ts'
import {BAKED_REGION,DETAIL_MIP_WIDTH,FIELD_CELL_SIZE,TILE,VIEW_HEIGHT,VIEW_WIDTH,WORLD_WIDTH,
  surfacePoint,type Camera,type TileKey} from './grid.ts'
import type {BakeResult} from './bake.worker.ts'

const side=32
const maxTiles=256
const lastLevel=BAKED_REGION+2
type TileSample={cover:Uint8Array;height:number}

function colorCover(rgb:Uint8Array,i:number){
  const r=rgb[i],g=rgb[i+1],b=rgb[i+2]
  // 지도 색에서 청록 수역과 녹색·황록 식생을 추정한다.
  const water=Number(g-r>=19&&b-r>=19&&r<112)
  const vegetation=unit(Math.min(g-r+6,g-b-5)/18)
  return {water,vegetation}
}

export function ambientTerrain(){
  const tiles=new Map<string,TileSample>()
  const id=(seed:string,level:number,spanLevel:number,x:number,y:number)=>`${seed}/${level}/${spanLevel}/${x}/${y}`

  function remember(key:TileKey,result:BakeResult){
    const {seed,level,x,y}=key
    const {pixels,region}=result
    function sample(level:number,spanLevel:number,width:number,height:number,rgb:Uint8Array,stride:number,
      top=0,mask?:'field'|'mip'){
      const key=id(seed,level,spanLevel,x,y)
      const rows=Math.ceil(height*side/width),cover=new Uint8Array(side*rows*2)
      const step=width/side,pad=mask==='field'?FIELD_PAD:0
      for(let row=0;row<rows;row++)for(let col=0;col<side;col++){
        const py=Math.min(height-1,Math.floor((row+.5)*step)),px=Math.floor((col+.5)*step)
        const i=((py+top+pad)*stride+px+pad)*4
        let {water,vegetation}=colorCover(rgb,i)
        if(mask==='field'){
          // 재질 평면 4는 지상 식생, 평면 8의 첫 채널은 수심이다.
          water=Number(rgb[8*FIELD_PLANE_BYTES+i]>0)
          vegetation=Math.max(vegetation,rgb[4*FIELD_PLANE_BYTES+i+3]/255)
        }else if(mask==='mip'){
          // 축소본 오른편에는 같은 픽셀의 수심과 수관 차폐가 있다.
          const aux=i+4*width
          water=Number(rgb[aux]>0)
          vegetation=Math.max(vegetation,rgb[aux+1]/255)
        }
        const j=(row*side+col)*2
        cover[j]=byte(water);cover[j+1]=byte(vegetation*(1-water))
      }
      tiles.delete(key)
      tiles.set(key,{cover,height:rows})
      if(tiles.size>maxTiles)tiles.delete(tiles.keys().next().value!)
    }

    if(pixels){
      if('rgba' in pixels)sample(level,level,pixels.width,pixels.height,new Uint8Array(pixels.rgba),pixels.width)
      else{
        const mips=new Uint8Array('field' in pixels?pixels.field.mips:pixels.mips)
        if('field' in pixels)sample(0,0,TILE,TILE,new Uint8Array(pixels.field.material),FIELD_SIDE,0,'field')
        sample(1,0,TILE/2,TILE/2,mips,MIP_SIDE,0,'mip')
        sample(2,0,TILE/4,TILE/4,mips,MIP_SIDE,TILE/2,'mip')
      }
    }else if(region){
      if(region.base)sample(level,level,TILE,TILE,new Uint8Array(region.base),TILE)
      if(region.detail){
        const detail=new Uint8Array(region.detail),width=DETAIL_MIP_WIDTH
        sample(level+1,level,width,width,detail,width)
        sample(level+2,level,width/2,width/2,detail,width,width)
      }
    }
  }

  function read(seed:string,camera:Camera,albedo?:ArrayBuffer){
    const {x,y,level}=camera,scale=2**level
    const planet=albedo&&new Uint8Array(albedo)
    const first=Math.round(level)
    let water=0,vegetation=0,count=0
    // 화면 가운데 2/3를 표본으로 읽으며 경도와 극을 지나는 좌표도 같은 표면에 접는다.
    for(let row=-4;row<=4;row++)for(let col=-6;col<=6;col++){
      const point=surfacePoint(x+col*VIEW_WIDTH*scale/19,y+row*VIEW_HEIGHT*scale/13)
      function accumulate(detail:number,spanLevel:number){
        const span=TILE*2**spanLevel
        const tile=tiles.get(id(seed,detail,spanLevel,Math.floor(point.x/span),Math.floor(point.y/span)))
        if(!tile)return false
        const iy=Math.floor(point.y%span*side/span)
        if(iy>=tile.height)return false
        const i=(iy*side+Math.floor(point.x%span*side/span))*2
        water+=tile.cover[i]/255;vegetation+=tile.cover[i+1]/255
        return true
      }
      let covered=false
      for(let detail=first;detail<=lastLevel&&!covered;detail++){
        covered=(detail===1||detail===2)&&accumulate(detail,0)||accumulate(detail,Math.min(detail,BAKED_REGION))
      }
      if(!covered&&planet){
        const i=(Math.floor(point.y/FIELD_CELL_SIZE)*(WORLD_WIDTH/FIELD_CELL_SIZE)+Math.floor(point.x/FIELD_CELL_SIZE))*4
        const cover=colorCover(planet,i)
        water+=cover.water;vegetation+=cover.vegetation*(1-cover.water)
      }
      if(covered||planet)count++
    }
    return {water:water/(count||1),vegetation:vegetation/(count||1)}
  }

  return {remember,read}
}
