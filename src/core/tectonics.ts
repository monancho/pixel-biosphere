import type { Settings } from './types.ts'
import { drainage,noise } from './terrain.ts'
import { randomSource, seedHash } from './random.ts'
import { gridNeighbors,rowWeights } from './sphere.ts'
import { sphericalHistory } from './spherical-crust.ts'
import { applyGeologicHistory } from './geologic-history.ts'
import { applyMountainRanges } from './mountain-ranges.ts'

export interface Plate { x:number; y:number; dx:number; dy:number }
export interface FormationStep {
  elevation:Float32Array; owner:Uint8Array; plates:Plate[]; marine:Uint8Array
}
export const rockGroups=['결정질 기반암','퇴적분지','변성대','화산대'] as const
export const wrapX=(x:number,w:number)=>((x%w)+w)%w
const cap=(x:number)=>Math.min(1,Math.max(0,x))
function sample(a:Float32Array,w:number,h:number,x:number,y:number){
  const ix=Math.floor(x),cy=Math.max(0,Math.min(h-1,y)),iy=Math.floor(cy)
  const x0=wrapX(ix,w),x1=(x0+1)%w,y0=iy*w,y1=Math.min(h-1,iy+1)*w
  const fx=x-ix,fy=cy-iy
  return (a[y0+x0]*(1-fx)+a[y0+x1]*fx)*(1-fy)+(a[y1+x0]*(1-fx)+a[y1+x1]*fx)*fy
}
const longitude=(v:number)=>v-Math.round(v)
// 갈라져 있는 큰 바다도 해수면을 공유한다. 작은 내륙 저지대에는 해협이 열려야 바닷물이 들어간다.
function connectedSeas(z:Float32Array,w:number,h:number,level:number,oceanArea:number,weights?:Float64Array){
  const n=z.length,marine=new Uint8Array(n),seen=new Uint8Array(n),queue=new Int32Array(n)
  const minArea=Math.max(2,Math.ceil(oceanArea*.035))
  let fallback=new Int32Array(0),hasSea=false
  for(let start=0;start<n;start++){
    if(z[start]>level||seen[start])continue
    seen[start]=1;queue[0]=start;let tail=1,area=0
    for(let p=0;p<tail;p++){
      const i=queue[p]
      area+=weights?weights[Math.floor(i/w)]:1
      gridNeighbors(i,w,h,j=>{
        if(!seen[j]&&z[j]<=level){seen[j]=1;queue[tail++]=j}
      },!!weights)
    }
    if(area>=minArea){
      hasSea=true
      for(let k=0;k<tail;k++)marine[queue[k]]=1
    }else if(!hasSea&&tail>fallback.length)fallback=queue.slice(0,tail)
  }
  if(!hasSea)for(const i of fallback)marine[i]=1
  return marine
}
function flatHistory(cfg:Settings){
  const {width:w,height:h}=cfg,n=w*h,rng=randomSource({rngState:seedHash('판/'+cfg.seed)})
  const broad=noise(5,3,rng),middle=noise(12,7,rng),detail=noise(38,21,rng)
  const warpX=noise(8,5,rng),warpY=noise(9,5,rng)
  const wx=new Float32Array(n),wy=new Float32Array(n),fold=new Float32Array(n)
  let crust=new Float32Array(n),rockHeight=new Float32Array(n)
  let uplift=new Float32Array(n),volcanic=new Float32Array(n),subsidence=new Float32Array(n)
  const plates:Plate[]=[]
  for(let i=0;i<15;i++){
    const angle=rng()*Math.PI*2,speed=.007+rng()*.009
    plates.push({x:(i%5+.18+.64*rng())/5,y:(Math.floor(i/5)+.18+.64*rng())/3,dx:Math.cos(angle)*speed,dy:Math.sin(angle)*speed*1.35})
  }
  for(let i=0;i<n;i++){
    const u=(i%w+.5)/w,v=(Math.floor(i/w)+.5)/h
    const fine=detail(u,v)-.5
    wx[i]=u+.10*(warpX(u,v)-.5);wy[i]=v+.12*(warpY(u,v)-.5)
    fold[i]=(1-Math.abs(detail(u+(middle(u,v)-.5)*.10,v)*2-1))**2
    const buoyancy=cap(.5+(broad(wx[i],wy[i])-.5)*1.65+(middle(wx[i],wy[i])-.5)*.65+fine*.19)
    crust[i]=buoyancy
    rockHeight[i]=(buoyancy-.5)*.9+.15*(middle(u,v)-.5)+.09*fine
  }
  const rawSteps:Omit<FormationStep,'marine'>[]=[]
  for(let step=0;step<=8;step++){
    if(step)for(const p of plates){
      p.x=wrapX(p.x+p.dx,1)
      if(p.y+p.dy<0||p.y+p.dy>1)p.dy=-p.dy
      p.y+=p.dy
    }
    const owner=new Uint8Array(n),z=new Float32Array(n),c=new Float32Array(n)
    const up=new Float32Array(n),vol=new Float32Array(n),sub=new Float32Array(n)
    for(let i=0;i<n;i++){
      let best=Infinity,second=Infinity,firstId=0,nextId=0
      for(let k=0;k<plates.length;k++){
        const dx=longitude(wx[i]-plates[k].x)*1.8,dy=wy[i]-plates[k].y,d=dx*dx+dy*dy
        if(d<best){second=best;nextId=firstId;best=d;firstId=k}
        else if(d<second){second=d;nextId=k}
      }
      owner[i]=firstId
      if(!step)continue
      const p=plates[firstId],q=plates[nextId]
      const nx=longitude(q.x-p.x)*1.8,ny=q.y-p.y
      const relative=((p.dx-q.dx)*1.8*nx+(p.dy-q.dy)*ny)/Math.max(.025,Math.hypot(nx,ny))
      const edge=Math.exp(-22*(Math.sqrt(second)-Math.sqrt(best)))
      const convergence=cap(relative*25)*edge,rift=cap(-relative*25)*edge
      const x=i%w-p.dx*w,y=Math.floor(i/w)-p.dy*h
      const oldCrust=sample(crust,w,h,x,y)
      const fresh=rift*.30
      c[i]=oldCrust*(1-fresh)+.08*fresh
      const collision=convergence*(.48+.70*oldCrust)
      const sinking=rift*.65+convergence*(1-oldCrust)*.32
      up[i]=sample(uplift,w,h,x,y)*.98+collision
      vol[i]=sample(volcanic,w,h,x,y)*.98+rift*.36+convergence*(1-oldCrust)
      sub[i]=sample(subsidence,w,h,x,y)*.98+sinking
      const oldZ=sample(rockHeight,w,h,x,y)
      z[i]=oldZ*(1-fresh)-.44*fresh+.15*collision*(.62+.93*fold[i])-.073*sinking
    }
    if(step){crust=c;rockHeight=z;uplift=up;volcanic=vol;subsidence=sub}
    rawSteps.push({elevation:rockHeight,owner,plates:plates.map(p=>({...p}))})
  }
  return {rawSteps,crust,rockHeight,uplift,volcanic,subsidence,belts:undefined}
}
function areaCut(order:Int32Array,w:number,weights:Float64Array,target:number){
  let covered=0
  for(let k=0;k<order.length;k++){
    const area=weights[Math.floor(order[k]/w)]
    if(covered+area*.5>=target)return Math.max(1,k)
    covered+=area
  }
  return order.length-1
}
export function buildCrust(cfg:Settings){
  const {width:w,height:h}=cfg,n=w*h,sphere=(cfg.terrainVersion??0)>=4
  const {rawSteps,crust,rockHeight,uplift,volcanic,subsidence,belts}=sphere?sphericalHistory(cfg):flatHistory(cfg)
  const weights=sphere?rowWeights(h):undefined
  let deepest=0,highest=0
  for(let i=1;i<n;i++){if(rockHeight[i]<rockHeight[deepest])deepest=i;if(rockHeight[i]>rockHeight[highest])highest=i}
  const wetCells=Math.max(1,Math.min(n-1,Math.round(n*cfg.seaRatio)))
  let initialLevel:number
  if(weights){
    const sorted=Int32Array.from({length:n},(_,i)=>i).sort((a,b)=>rockHeight[a]-rockHeight[b])
    initialLevel=rockHeight[sorted[areaCut(sorted,w,weights,n*cfg.seaRatio)-1]]
  }else initialLevel=rockHeight.slice().sort()[wetCells-1]
  const oceanSeed=connectedSeas(rockHeight,w,h,initialLevel,wetCells,weights)
  const oceanHead=rockHeight.slice(),marine=new Uint8Array(n)
  const flooding=drainage(oceanHead,w,h,new Uint8Array(n),oceanSeed,0,sphere).order
  const cut=weights?areaCut(flooding,w,weights,n*cfg.seaRatio):wetCells
  const sea=oceanHead[flooding[cut-1]]
  for(let k=0;k<cut;k++)marine[flooding[k]]=1
  const below=Math.max(.01,sea-rockHeight[deepest]),above=Math.max(.01,rockHeight[highest]-sea)
  const steps:FormationStep[]=rawSteps.map((frame,i)=>({...frame,marine:i===rawSteps.length-1?marine:connectedSeas(frame.elevation,w,h,sea,wetCells,weights)}))
  for(const frame of steps)for(let i=0;i<n;i++){
    const v=frame.elevation[i]-sea;frame.elevation[i]=v/(v<0?below:above)
    if((cfg.terrainVersion??0)>=5&&frame.marine[i]&&v<0){
      const d=-frame.elevation[i],edge=.10+.21*crust[i],slope=cap((d-edge)/.46)
      frame.elevation[i]=-(d*(.12+.88*slope*slope*(3-2*slope)))
    }
  }
  const elevation=steps[8].elevation,province=new Uint8Array(n)
  const mountainRanges=belts?applyMountainRanges(belts,w,h,elevation,marine,uplift):undefined
  const sediment=new Float32Array(n),lava=new Float32Array(n),secondProvince=new Uint8Array(n),contact=new Float32Array(n)
  for(let i=0;i<n;i++){
    const basin=cap(.52-.86*elevation[i]+subsidence[i]*.26-uplift[i]*.18)
    sediment[i]=Math.max(0,basin-.21)*4.8;lava[i]=Math.max(0,volcanic[i]-.16)*1.7
    const scores=[.42+.27*crust[i],basin*.96,cap(uplift[i]*.48)*(.7+.38*crust[i]),cap(volcanic[i]*.79)]
    province[i]=scores.indexOf(Math.max(...scores))
    const top=scores[province[i]];scores[province[i]]=-1
    const runner=Math.max(...scores);secondProvince[i]=scores.indexOf(runner)
    contact[i]=.5*cap(1-(top-runner)/.16)
  }
  const geology=(cfg.terrainVersion??0)>=9?applyGeologicHistory(cfg,steps[8],{province,uplift,volcanic,subsidence,sediment},steps[4].marine):undefined
  return {steps,elevation,marine,province,secondProvince,contact,sediment,lava,uplift,volcanic,subsidence,...(geology?{geology}:{}),...(mountainRanges?{mountainRanges}:{})}
}
