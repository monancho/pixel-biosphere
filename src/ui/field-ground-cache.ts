import {makeFieldGround} from './field-ground.ts'
import type {FieldGround,FieldSite} from './field-types.ts'

const tileSize=96
const channels=['rgb','depth','normalX','normalY','soil','rock','flowX','flowY',
  'roughness','reflectance','wetness','turbidity','wakeWeight','wakePhase'] as const
/** 카메라가 옮겨져도 이미 만든 세계 타일은 다시 그리지 않는다. */
export function groundWindowCache(){
  type Tile={data:FieldGround;w:number;h:number}
  const tiles=new Map<string,Tile>()
  let owner:FieldSite['sample']|undefined,seasonDay:number|undefined,seasonFrame:object|undefined
  return (site:FieldSite,w:number,h:number):FieldGround=>{
    // 계절 비교일·관측 프레임이 바뀌면 지면 계절색도 바뀐다.
    const season=site.seasonAt as {day?:number;frame?:object}|undefined
    if(owner!==site.sample||seasonDay!==season?.day||seasonFrame!==season?.frame){
      tiles.clear();owner=site.sample;seasonDay=season?.day;seasonFrame=season?.frame
    }
    const size=w*h,array=()=>new Float32Array(size)
    const result:FieldGround={rgb:new Uint8ClampedArray(size*4),depth:array(),normalX:array(),normalY:array(),
      soil:array(),rock:array(),flowX:array(),flowY:array(),roughness:array(),reflectance:array(),wetness:array(),
      turbidity:array(),wakeWeight:array(),wakePhase:array(),wakeSources:new Map()}
    for(let y=0;y<h;){
      const gy=site.originY+y,ty=Math.floor(gy/tileSize)*tileSize,fromY=gy-ty
      const countY=Math.min(h-y,tileSize-fromY)
      for(let x=0;x<w;){
        const gx=site.wrapX(site.originX+x),tx=Math.floor(gx/tileSize)*tileSize,fromX=gx-tx
        const key=tx+','+ty
        let tile=tiles.get(key)
        if(!tile){
          const tw=Math.min(tileSize,site.worldWidth-tx),th=Math.min(tileSize,site.worldHeight-ty)
          const cell=site.sample(tx+Math.floor(tw/2),ty+Math.floor(th/2))
          const data=makeFieldGround({...site,originX:tx,originY:ty,env:cell.env,water:cell.water,site:cell.site},tw,th)
          if(tiles.size>=64)tiles.delete(tiles.keys().next().value!)
          tile={data,w:tw,h:th};tiles.set(key,tile)
        }
        const countX=Math.min(w-x,tile.w-fromX)
        for(const [id,source] of tile.data.wakeSources)result.wakeSources.set(id,source)
        const copy=(src:FieldGround['rgb']|Float32Array,dst:FieldGround['rgb']|Float32Array,stride:number)=>{
          for(let row=0;row<countY;row++){
            const from=((row+fromY)*tile.w+fromX)*stride
            dst.set(src.subarray(from,from+countX*stride),((row+y)*w+x)*stride)
          }
        }
        for(const channel of channels)copy(tile.data[channel],result[channel],channel==='rgb'?4:1)
        if(tile.data.observedSnow)copy(tile.data.observedSnow,result.observedSnow??=array(),1)
        x+=countX
      }
      y+=countY
    }
    return result
  }
}
