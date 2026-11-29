import { fieldAt } from './environment-material.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { regionCell, type regionPatch } from '../core/region.ts'
import { riverWater } from '../core/river-surface.ts'
import { surfaceVelocity } from '../core/water-reading.ts'

// 확대 관찰용 표지. 모든 패널은 같은 재생 시간을 사용하고 바닥 영상은 고정한다.
export function driftOverlay(canvas:HTMLCanvasElement,a:ContinentalAtlas,frame:EnvironmentFrame,p:ReturnType<typeof regionPatch>,
  left:number,top:number,density:number,hour:number,factor:number,seaHour:number){
  const ctx=canvas.getContext('2d')!,w=canvas.width,h=canvas.height
  const background=ctx.getImageData(0,0,w,h),hyd=riverWater(a,frame,hour,factor,seaHour)
  const velocity=surfaceVelocity(a,frame,hour),vx=new Float32Array(w*h),vy=new Float32Array(w*h)
  const origins:number[]=[],bank=p.bank!
  for(let n=0;n<w*h;n++){
    const x=n%w,y=Math.floor(n/w),cell=regionCell(a,(left+x+.5)/density,(top+y+.5)/density)
    const sample=hyd.pixel(p,n,cell)
    if(sample.kind===3){
      const speed=velocity(sample.owner,sample.depth)
      vx[n]=speed*bank.tangentX[n];vy[n]=speed*bank.tangentY[n]
    }else if(sample.kind===1){
      const i=bank.neighbor[n]>=0?bank.neighbor[n]:cell
      const ocean=frame.planet!.oceanHours
      vx[n]=ocean?fieldAt(ocean,'driftEast',i,seaHour):frame.planet!.currentEast[i]
      vy[n]=ocean?-fieldAt(ocean,'driftNorth',i,seaHour):-frame.planet!.currentNorth[i]
    }
    if(!vx[n]&&!vy[n])continue
    const wx=x+left,wy=y+top,bx=Math.floor(wx/11),by=Math.floor(wy/11)
    const hash=(Math.imul(bx,73856093)^Math.imul(by,19349663)^a.detailSeed)>>>0
    if(wx-bx*11===hash%11&&wy-by*11===(hash>>>12)%11)origins.push(n)
  }
  const particles=origins.map(n=>({x:n%w+.5,y:Math.floor(n/w)+.5,age:(n%97)/23}))
  return (dt:number)=>{
    ctx.putImageData(background,0,0)
    for(let i=0;i<particles.length;i++){
      const q=particles[i],n=Math.floor(q.y)*w+Math.floor(q.x)
      if(q.x<0||q.x>=w||q.y<0||q.y>=h||(!vx[n]&&!vy[n])||q.age>=5){
        q.x=origins[i]%w+.5;q.y=Math.floor(origins[i]/w)+.5;q.age=0
      }else{
        // 양쪽 화면에 같은 확대 속도를 적용한다. 숫자 관측값은 m/s를 유지한다.
        const scale=36*density/128
        let time=dt
        while(time>0){
          const j=Math.floor(q.y)*w+Math.floor(q.x),speed=Math.hypot(vx[j],vy[j])
          if(!speed){q.age=5;break}
          const step=Math.min(time,.75/(scale*speed)),x=q.x+vx[j]*step*scale,y=q.y+vy[j]*step*scale
          const next=Math.floor(y)*w+Math.floor(x)
          if(x<0||x>=w||y<0||y>=h||(!vx[next]&&!vy[next])){q.age=5;break}
          q.x=x;q.y=y;q.age+=step;time-=step
        }
      }
      if(q.x>=0&&q.x<w&&q.y>=0&&q.y<h){
        const j=Math.floor(q.y)*w+Math.floor(q.x)
        if(vx[j]||vy[j]){
          const alpha=.26+.48*Math.max(0,Math.min(1,q.age*3,(5-q.age)*2))
          ctx.fillStyle='rgba(230,239,209,'+alpha+')'
          ctx.fillRect(Math.floor(q.x),Math.floor(q.y),1,1)
        }
      }
    }
  }
}
