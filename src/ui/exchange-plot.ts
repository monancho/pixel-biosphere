type Series={values:number[];color:string;dashed?:boolean}
const left=48,right=12,top=12,bottom=24
export function hourLabel(hour:number){return Math.floor((hour-1)/24)+1+'일 '+((hour-1)%24+1)+'시'}
export function plotIndex(canvas:HTMLCanvasElement,x:number,count:number){
  const rect=canvas.getBoundingClientRect()
  return Math.round(Math.max(0,Math.min(1,(x-rect.left-left)/(rect.width-left-right)))*(count-1))
}
export function exchangePlot(canvas:HTMLCanvasElement,series:Series[],hours:number[],rainDays:number[],selected:number,domain:[number,number]){
  const w=Math.max(210,Math.floor(canvas.getBoundingClientRect().width)),h=164,dpr=Math.min(2,window.devicePixelRatio||1)
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)
  const g=canvas.getContext('2d')!
  g.scale(dpr,dpr);g.fillStyle='#132823';g.fillRect(0,0,w,h)
  const [lo,hi]=domain,x=(i:number)=>left+(w-left-right)*i/(hours.length-1),y=(v:number)=>top+(h-top-bottom)*(1-(v-lo)/(hi-lo))
  const tick=(v:number)=>Math.abs(v)>=1000?Intl.NumberFormat('ko-KR',{notation:'compact',maximumFractionDigits:1}).format(v):v.toLocaleString('ko-KR',{maximumFractionDigits:2})
  for(const day of rainDays){
    const at=hours.findIndex(t=>t>(day-1)*24)
    if(at<0)continue
    g.fillStyle='#464433';g.fillRect(x(at)-2,top,4,h-top-bottom)
  }
  g.font='11px system-ui';g.textBaseline='middle';g.textAlign='right'
  for(const v of [hi,(hi+lo)/2,lo]){
    g.fillStyle='#334c43';g.fillRect(left,y(v),w-left-right,1)
    g.fillStyle='#cbd4bc';g.fillText(tick(v),left-6,y(v))
  }
  if(lo<0&&hi>0){g.fillStyle='#789486';g.fillRect(left,y(0),w-left-right,1)}
  for(const s of series){
    g.beginPath();g.strokeStyle=s.color;g.lineWidth=s.dashed?1.7:2.3;g.setLineDash(s.dashed?[5,4]:[])
    s.values.forEach((v,i)=>{if(i)g.lineTo(x(i),y(v));else g.moveTo(x(i),y(v))})
    g.stroke()
  }
  g.setLineDash([]);const mark=x(selected);g.strokeStyle='#d8d3a3';g.lineWidth=1;g.beginPath();g.moveTo(mark,top);g.lineTo(mark,h-bottom);g.stroke()
  for(const s of series){g.fillStyle=s.color;g.fillRect(mark-2,y(s.values[selected])-2,5,5)}
  g.fillStyle='#bccabe';g.textBaseline='bottom'
  for(const [i,j] of [0,Math.floor((hours.length-1)/2),hours.length-1].entries()){
    g.textAlign=i===0?'left':i===2?'right':'center';g.fillText(Math.ceil(hours[j]/24)+'일',x(j),h-2)
  }
}
