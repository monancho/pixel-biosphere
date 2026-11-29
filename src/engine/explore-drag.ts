import {dragCamera} from './camera-motion.ts'
import {GLOBE_LEVEL,VIEW_HEIGHT,VIEW_WIDTH,type Camera} from './grid.ts'

type Point={x:number;y:number}
type Contact={point:Point;start:Point}
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
const center=(a:Point,b:Point)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
const origin={x:0,y:0}

export function exploreDrag(canvas:HTMLCanvasElement,camera:Camera,onChange:()=>void,stopTrail:()=>void){
  const contacts=new Map<number,Contact>()
  let dragging=false,suppressClick=false,lastMove=0
  let vx=0,vy=0
  let pinch:{center:Point;span:number}|undefined
  const point=(event:PointerEvent)=>{
    const rect=canvas.getBoundingClientRect()
    return {x:(event.clientX-rect.left)*VIEW_WIDTH/rect.width-VIEW_WIDTH/2,
      y:(event.clientY-rect.top)*VIEW_HEIGHT/rect.height-VIEW_HEIGHT/2}
  }
  const fingers=()=>{
    const [a,b]=contacts.values()
    return {center:center(a.point,b.point),span:Math.max(8,distance(a.point,b.point))}
  }
  const advance=(from:Point,to:Point,level=camera.level)=>{
    onChange()
    Object.assign(camera,dragCamera(camera,from,to,level))
  }
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==0||contacts.size>=2||contacts.size&&event.pointerType!=='touch')return
    if(!contacts.size){dragging=false;suppressClick=false;vx=vy=0}
    const start=point(event)
    contacts.set(event.pointerId,{point:start,start})
    canvas.setPointerCapture(event.pointerId)
    lastMove=event.timeStamp
    if(contacts.size===2){
      pinch=fingers();dragging=suppressClick=true;vx=vy=0;stopTrail()
    }
  })
  canvas.addEventListener('pointermove',event=>{
    const contact=contacts.get(event.pointerId)
    if(!contact)return
    const from=contact.point,to=point(event)
    contact.point=to
    if(pinch){
      const next=fingers()
      const level=Math.max(0,Math.min(GLOBE_LEVEL,camera.level-Math.log2(next.span/pinch.span)))
      advance(pinch.center,next.center,level)
      pinch=next
      return
    }
    const previous=dragging?from:contact.start
    if(!dragging){
      if(distance(contact.start,to)<4)return
      dragging=suppressClick=true;stopTrail()
    }
    advance(previous,to)
    const ms=Math.max(8,event.timeStamp-lastMove),weight=1-Math.exp(-ms/28)
    vx+=(Math.max(-860,Math.min(860,(to.x-previous.x)*1000/ms))-vx)*weight
    vy+=(Math.max(-860,Math.min(860,(to.y-previous.y)*1000/ms))-vy)*weight
    lastMove=event.timeStamp
  })
  function release(event:PointerEvent,fling:boolean){
    if(!contacts.delete(event.pointerId))return
    if(pinch||!dragging||!fling||event.timeStamp-lastMove>85)vx=vy=0
    pinch=undefined
    if(!contacts.size)dragging=false
  }
  canvas.addEventListener('pointerup',event=>release(event,true))
  canvas.addEventListener('pointercancel',event=>release(event,false))
  canvas.addEventListener('lostpointercapture',event=>release(event,false))
  canvas.addEventListener('click',event=>{
    if(!suppressClick)return
    suppressClick=false;event.preventDefault();event.stopImmediatePropagation()
  },{capture:true})

  return {
    active:()=>contacts.size>0,
    dragging:()=>dragging,
    stop(){vx=vy=0},
    velocity(now:number){return now-lastMove<=85||!contacts.size?{x:-vx,y:-vy}:origin},
    step(dt:number){
      if(contacts.size||Math.hypot(vx,vy)<4){if(!contacts.size)vx=vy=0;return false}
      const decay=Math.exp(-14*dt),travel=(1-decay)/14
      advance(origin,{x:vx*travel,y:vy*travel})
      vx*=decay;vy*=decay
      return true
    },
  }
}
