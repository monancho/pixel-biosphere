import {mod} from './sphere.ts'

/** 극을 넘으면 반대쪽 경선으로 이어지고 위도 진행 방향이 바뀐다. */
export function fieldCoordinate(x:number,y:number,width:number,height:number){
  const row=mod(Math.floor(y),2*height),flip=row>=height
  return {x:mod(Math.floor(x)+(flip?width/2:0),width),y:flip?2*height-1-row:row,flip}
}
export function fieldStrips(cx:number,cy:number,w:number,h:number,worldWidth:number,worldHeight:number){
  const strips:{x:number;y:number;dy:number;rows:number;flip:boolean}[]=[]
  let dy=0
  while(dy<h){
    const p=fieldCoordinate(cx-w/2,cy-h/2+dy,worldWidth,worldHeight)
    const rows=Math.min(h-dy,p.flip?p.y+1:worldHeight-p.y)
    strips.push({x:p.x,y:p.flip?p.y-rows+1:p.y,dy,rows,flip:p.flip});dy+=rows
  }
  return strips
}
