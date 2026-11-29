import type { FormationStep } from './tectonics.ts'
import { randomSource,seedHash } from './random.ts'
import { angles,cellAngles,cross,direction,dot,mod,normalized,rotate,TAU,type Vec3 } from './sphere.ts'
import type { Settings } from './types.ts'
import { convergentBelts } from './mountain-ranges.ts'

function noiseVolume(rng:()=>number){
  const values=Float32Array.from({length:32**3},rng)
  function get(x:number,y:number,z:number){return values[(x&31)+((y&31)<<5)+((z&31)<<10)]}
  const ease=(t:number)=>t*t*(3-2*t)
  const mix=(a:number,b:number,t:number)=>a+(b-a)*t
  return (p:Vec3,scale:number,offset:number)=>{
    const x=p[0]*scale+offset,y=p[1]*scale+offset*.61,z=p[2]*scale-offset*.37
    const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z),u=ease(x-i),v=ease(y-j),w=ease(z-k)
    const slice=(k:number)=>mix(mix(get(i,j,k),get(i+1,j,k),u),mix(get(i,j+1,k),get(i+1,j+1,k),u),v)
    return mix(slice(k),slice(k+1),w)-.5
  }
}
function randomDirection(rng:()=>number){return direction(TAU*rng(),Math.asin(2*rng()-1))}

export function sphericalHistory(cfg:Settings){
  const {width:w,height:h}=cfg,n=w*h,rng=randomSource({rngState:seedHash('구면 지각/'+cfg.seed)})
  const noise=noiseVolume(rng),spin=randomDirection(rng),angle=TAU*rng()
  const plates=Array.from({length:15},(_,id)=>{
    const p=direction(id*Math.PI*(3-Math.sqrt(5))+(rng()-.5)*.42,Math.asin(1-2*(id+.2+.6*rng())/15))
    const axis=randomDirection(rng),speed=.027+.047*rng()
    return {pos:rotate(p,spin,Math.cos(angle),Math.sin(angle)),axis,speed,cos:Math.cos(speed),sin:Math.sin(speed)}
  })
  const points:Vec3[]=[],warped:Vec3[]=[],fold=new Float32Array(n)
  let crust=new Float32Array(n),heights=new Float32Array(n),uplift=new Float32Array(n),volcanic=new Float32Array(n),subsidence=new Float32Array(n)
  for(let i=0;i<n;i++){
    const {lon,lat}=cellAngles(i,w,h),p=direction(lon,lat)
    const q=normalized(p[0]+.26*noise(p,2.8,2),p[1]+.26*noise(p,2.8,13),p[2]+.26*noise(p,2.8,22))
    points.push(p);warped.push(q)
    const broad=noise(q,1.65,7),middle=noise(q,4.6,21),fine=noise(p,16,3)
    crust[i]=Math.min(1,Math.max(0,.51+1.35*broad+.52*middle+.14*fine))
    heights[i]=(crust[i]-.5)*.94+.14*middle+.07*fine
    fold[i]=(1-Math.abs(noise(q,11,5)*2))**2
  }
  const rawSteps:Omit<FormationStep,'marine'>[]=[]
  for(let step=0;step<9;step++){
    if(step)for(const plate of plates)plate.pos=rotate(plate.pos,plate.axis,plate.cos,plate.sin)
    const owner=new Uint8Array(n),z=new Float32Array(n),c=new Float32Array(n)
    const up=new Float32Array(n),vol=new Float32Array(n),sub=new Float32Array(n)
    for(let i=0;i<n;i++){
      const p=points[i],q=warped[i]
      let best=-2,second=-2,a=0,b=0
      for(let k=0;k<plates.length;k++){
        const similarity=dot(q,plates[k].pos)
        if(similarity>best){second=best;b=a;best=similarity;a=k}
        else if(similarity>second){second=similarity;b=k}
      }
      owner[i]=a
      if(!step)continue
      const left=plates[a],right=plates[b]
      const normal=normalized(right.pos[0]-left.pos[0],right.pos[1]-left.pos[1],right.pos[2]-left.pos[2])
      const relative:Vec3=[left.axis[0]*left.speed-right.axis[0]*right.speed,left.axis[1]*left.speed-right.axis[1]*right.speed,left.axis[2]*left.speed-right.axis[2]*right.speed]
      const speed=dot(cross(relative,p),normal),edge=Math.exp(-17*(best-second))
      const collisionSpeed=Math.min(1,Math.max(0,speed)*10)*edge,rift=Math.min(1,Math.max(0,-speed)*10)*edge
      const source=angles(rotate(p,left.axis,left.cos,-left.sin))
      const x=(source.lon/TAU+.5)*w-.5,y=(.5-source.lat/Math.PI)*h-.5
      const iy=Math.floor(y),ty=y-iy
      function row(rowY:number){
        const over=rowY<0||rowY>=h,xx=x+(over?w/2:0),ix=Math.floor(xx),tx=xx-ix
        const base=Math.max(0,Math.min(h-1,rowY))*w
        return {a:base+mod(ix,w),b:base+mod(ix+1,w),tx}
      }
      const top=row(iy),bottom=row(iy+1)
      function advect(field:Float32Array){
        const t=field[top.a]+(field[top.b]-field[top.a])*top.tx
        const s=field[bottom.a]+(field[bottom.b]-field[bottom.a])*bottom.tx
        return t+(s-t)*ty
      }
      const old=advect(crust),fresh=rift*.30,lift=collisionSpeed*(.48+.70*old),sink=rift*.65+collisionSpeed*(1-old)*.32
      c[i]=old*(1-fresh)+.08*fresh
      z[i]=advect(heights)*(1-fresh)-.44*fresh+.15*lift*(.62+.93*fold[i])-.073*sink
      if((cfg.terrainVersion??0)>=5){
        // 판 경계와 평행한 습곡과 배후 고원, 해양 쪽의 좁은 섭입 해구.
        const along=cross(normal,p),strike=dot(p,left.axis)+.28*dot(along,left.pos)
        const spine=.5+.5*Math.cos(82*(best-second)+3*noise(q,4,9)+strike*2)
        const belt=collisionSpeed*(.55+.45*old)
        z[i]+=.095*belt*(.24+spine*spine)+.032*lift*old-.105*collisionSpeed*(1-old)**2
        z[i]+=.035*rift*(1-old)-.024*rift*old
      }
      up[i]=advect(uplift)*.98+lift;vol[i]=advect(volcanic)*.98+rift*.36+collisionSpeed*(1-old);sub[i]=advect(subsidence)*.98+sink
    }
    if(step){crust=c;heights=z;uplift=up;volcanic=vol;subsidence=sub}
    const display=plates.map(plate=>{
      const now=angles(plate.pos),next=angles(rotate(plate.pos,plate.axis,plate.cos,plate.sin))
      return {x:mod(.5+now.lon/TAU,1),y:.5-now.lat/Math.PI,dx:mod((next.lon-now.lon)/TAU+.5,1)-.5,dy:(now.lat-next.lat)/Math.PI}
    })
    rawSteps.push({elevation:heights,owner,plates:display})
  }
  const belts=(cfg.terrainVersion??0)>=10?convergentBelts(plates,cfg.seed):undefined
  return {rawSteps,crust,rockHeight:heights,uplift,volcanic,subsidence,belts}
}
