import {TILE,VIEW_HEIGHT,VIEW_WIDTH,WORLD_HEIGHT,WORLD_WIDTH,columns,mod,visibleTiles,type Camera} from './grid.ts'
import {MORPH_END,globeProjection,longitudeScale} from './globe-frame.ts'

export const CAPTURE_VIEW={width:384,height:216}
export const TILE_CAPACITY=96
export const CAPTURE_TILE_CAPACITY=128

// 현재 속도로 내다보되, 빠른 이동에도 화면 폭보다 가깝게 표본을 잡는다.
export function terrainLookahead(camera:Camera,vx:number,vy:number,horizon=3.2){
  const speed=Math.hypot(vx,vy)
  if(speed<8)return []
  const scale=2**camera.level
  const step=Math.min(.55,152/speed)
  const count=Math.min(20,Math.ceil(horizon/step))
  return Array.from({length:count},(_,i)=>{
    const seconds=step*(i+1)
    return {seconds,camera:{...camera,x:camera.x+vx*seconds*scale,y:camera.y+vy*seconds*scale}}
  })
}

type FadeRect={rect:{left:number;top:number;width:number;height:number};opacity?:number}
export function terrainEdges(tile:FadeRect,tiles:FadeRect[],view:{width:number;height:number}):[number,number,number,number]{
  const {left,top,width,height}=tile.rect,right=left+width,bottom=top+height
  const epsilon=1e-5
  const sides:[number,number,number,number]=[
    Number(left<=epsilon),Number(top<=epsilon),Number(right>=view.width-epsilon),Number(bottom>=view.height-epsilon),
  ]
  for(const {rect:r,opacity=1} of tiles){
    if(r===tile.rect)continue
    if(r.top<bottom-epsilon&&r.top+r.height>top+epsilon){
      if(Math.abs(r.left+r.width-left)<epsilon)sides[0]=opacity
      if(Math.abs(r.left-right)<epsilon)sides[2]=opacity
    }
    if(r.left<right-epsilon&&r.left+r.width>left+epsilon){
      if(Math.abs(r.top+r.height-top)<epsilon)sides[1]=opacity
      if(Math.abs(r.top-bottom)<epsilon)sides[3]=opacity
    }
  }
  return sides
}

export function fitsFieldMips(camera:Camera,view:{width:number;height:number},capacity:number){
  const width=view.width*longitudeScale(camera)*2**camera.level/TILE
  const height=view.height*2**camera.level/TILE
  const cells=(scale:number)=>(Math.ceil(width/scale)+1)*(Math.ceil(height/scale)+1)
  // 살아 있는 축소본과 L3 조각, 한 프레임의 업로드를 함께 담을 여유를 둔다.
  return cells(1)+(camera.level>2?cells(8):cells(2))+4<=capacity
}

export function viewTiles(seed:string,level:number,camera:Camera,horizontal:number,view:{width:number;height:number}){
  if(view.width===VIEW_WIDTH&&view.height===VIEW_HEIGHT&&horizontal===1)return visibleTiles(seed,level,camera)
  // 기존 극·경도 접기 규칙으로 넉넉히 열거한 후 실제 화면 사각형으로 자른다.
  const span=Math.max(view.width*horizontal/VIEW_WIDTH,view.height/VIEW_HEIGHT)
  return visibleTiles(seed,level,{...camera,level:camera.level+Math.log2(span)}).flatMap(tile=>{
    const rect={
      left:(tile.rect.left-VIEW_WIDTH/2)*span/horizontal+view.width/2,
      top:(tile.rect.top-VIEW_HEIGHT/2)*span+view.height/2,
      width:tile.rect.width*span/horizontal,height:tile.rect.height*span,
    }
    return rect.left<view.width&&rect.top<view.height&&rect.left+rect.width>0&&rect.top+rect.height>0?
      [{...tile,rect}]:[]
  })
}

export function sphericalViewTiles(seed:string,level:number,camera:Camera,view:{width:number;height:number}){
  const {angle,flat}=globeProjection(camera.level,view.height)
  const row=mod(camera.y,2*WORLD_HEIGHT),flip=row>WORLD_HEIGHT
  const lon=mod(camera.x+(flip?WORLD_WIDTH/2:0),WORLD_WIDTH)
  const lat=(.5-(flip?2*WORLD_HEIGHT-row:row)/WORLD_HEIGHT)*Math.PI
  const sin=Math.sin(lat),cos=Math.cos(lat)
  const x=view.width*.5*angle,y=view.height*.5*angle
  const radius=Math.hypot(x,y),cap=Math.asin(Math.min(1,radius))
  const z=Math.sqrt(Math.max(0,1-radius*radius))
  let south=lat-cap,north=lat+cap
  const denominator=cos*z-Math.abs(sin)*y
  let halfLon=cap+Math.abs(lat)>=Math.PI/2?Math.PI:Math.asin(Math.min(1,Math.sin(cap)/cos))
  if(flat===0&&radius<1){
    // 위도 극값은 화면 가운데 열과 가장자리 열에서, 경도 극값은 극을 피하면 모서리에서 찾는다.
    const ys=[-y,y,Math.max(-y,Math.min(y,-Math.sign(sin)*cos)),
      Math.max(-y,Math.min(y,-Math.sign(sin)*cos*Math.sqrt(1-x*x)))]
    const latitudes=[0,x].flatMap(east=>ys.map(down=>
      Math.asin(Math.max(-1,Math.min(1,sin*Math.sqrt(1-east*east-down*down)-cos*down)))))
    south=Math.min(...latitudes)
    north=Math.max(...latitudes)
    if(denominator>0)halfLon=Math.atan2(x,denominator)
  }else if(flat>0){
    // 섞는 두 광선을 같은 구면 모자 안에 넣어 그 사이 방향도 포함한다.
    const maxCos=Math.cos(Math.max(0,Math.abs(lat)-y))
    const blendedCap=Math.max(cap,Math.hypot(y,x*longitudeScale(camera)*maxCos))
    south=lat-blendedCap;north=lat+blendedCap
    halfLon=blendedCap+Math.abs(lat)>=Math.PI/2?Math.PI:Math.asin(Math.min(1,Math.sin(blendedCap)/cos))
  }
  const padding=2
  const top=Math.max(0,(.5-north/Math.PI)*WORLD_HEIGHT-padding)
  const bottom=Math.min(WORLD_HEIGHT,(.5-south/Math.PI)*WORLD_HEIGHT+padding)
  const height=bottom-top,width=Math.min(WORLD_WIDTH,halfLon*WORLD_WIDTH/Math.PI+2*padding)
  const centerY=(top+bottom)*.5
  const seen=new Set<number>(),count=columns(level)
  return viewTiles(seed,level,{x:lon,y:centerY,level:0},1,{width,height}).filter(({key})=>{
    const id=key.y*count+key.x
    if(seen.has(id))return false
    seen.add(id)
    return true
  }).map(tile=>{
    const r=tile.rect
    return {...tile,rect:{
      left:(r.left-width/2)*view.width/width+view.width/2,
      top:(r.top-height/2)*view.height/height+view.height/2,
      width:r.width*view.width/width,height:r.height*view.height/height,
    }}
  })
}

export function terrainViewTiles(seed:string,level:number,camera:Camera,view:{width:number;height:number}){
  return camera.level>MORPH_END?sphericalViewTiles(seed,level,camera,view):
    viewTiles(seed,level,camera,longitudeScale(camera),view)
}
