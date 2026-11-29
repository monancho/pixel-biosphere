import {noiseGrid} from './field-ground.ts'
import {canopyGapCover} from './field-river-optics.ts'
import type {FieldLight} from './field-types.ts'

/** 낮은 주파수의 수관 가림률(0~255)에 지면·잎·수면이 공유하는 햇빛 틈을 낸다. */
export function canopyGaps(worldWidth:number,seed:number){
  const broad=noiseGrid(worldWidth,48,seed+4169,1.1),fine=noiseGrid(worldWidth,21,seed+4170)
  return (obstruction:number,worldX:number,worldY:number,light:FieldLight)=>{
    if(obstruction<=0)return 0
    const x=worldX+17*light.x,y=worldY+10*light.z
    return canopyGapCover(obstruction,broad(x+39,y+31),fine(x-7,y))
  }
}
