const side=256,mask=side-1,tau=2*Math.PI,period=8
let surface:Int8Array|undefined

/** 한 물결 표본의 두 기울기와 짧은 파봉을 나누는 세부 무늬. 경도와 표본 가장자리에서 이어진다. */
export function currentSurface(){
  if(surface)return surface
  const data=new Int8Array(side*side*4)
  for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const a=x*tau/side,b=y*tau/side,i=(x+y*side)*4
    const warp=1.6*Math.sin(2*a+b)+1.3*Math.cos(a-2*b)
    data[i]=Math.round(127*Math.sin(4*a+6*b+warp))
    data[i+1]=Math.round(127*Math.sin(9*a-3*b+.85*warp+1.8*Math.sin(2*b)))
    data[i+2]=Math.round(127*Math.sin(3*a+19*b+warp+2.1*Math.sin(5*b+6*a)+1.8*Math.cos(2*a-2*b)))
    data[i+3]=Math.round(127*Math.sin(a+2*b+.57*Math.sin(2*a+b)))
  }
  return surface=data
}

function sample(data:Int8Array,x:number,y:number,out:Float64Array){
  const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy
  const x0=ix&mask,x1=(ix+1)&mask,y0=(iy&mask)*side,y1=((iy+1)&mask)*side
  const a=(y0+x0)*4,b=(y0+x1)*4,c=(y1+x0)*4,d=(y1+x1)*4
  for(let k=0;k<4;k++){
    const top=data[a+k]+fx*(data[b+k]-data[a+k]),bottom=data[c+k]+fx*(data[d+k]-data[c+k])
    out[k]=(top+fy*(bottom-top))/127
  }
}

/** 두 표본 모두 같은 하류 벡터로 운반한다. 번갈아 갱신해 굽이에서 시간에 비례하는 늘어짐을 피한다. */
export function advectSurface(data:Int8Array,x:number,y:number,vx:number,vy:number,
  stagger:number,time:number,out:Float64Array,other:Float64Array){
  if(vx===0&&vy===0){sample(data,x,y,out);return}
  const clock=time/period+stagger,epoch=Math.floor(clock),phase=clock-epoch
  const nextEpoch=phase<.5?epoch:epoch+1,otherPhase=phase<.5?phase+.5:phase-.5
  const ramp=1-Math.abs(2*phase-1),weight=ramp*ramp*(3-2*ramp)
  sample(data,x+((epoch*71)&mask)-vx*(phase*period),y+((epoch*37)&mask)-vy*(phase*period),out)
  sample(data,x+((nextEpoch*47+129)&mask)-vx*(otherPhase*period),y+((nextEpoch*83+53)&mask)-vy*(otherPhase*period),other)
  // 겹치는 두 무늬의 평균 기울기가 지나치게 평평해지는 것을 완화한다.
  const gain=1+.65*weight*(1-weight)
  for(let k=0;k<4;k++)out[k]=(out[k]*weight+other[k]*(1-weight))*gain
}
