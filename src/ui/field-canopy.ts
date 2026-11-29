import type {FieldLight} from './field-types.ts'

type CrownSprite={width:number;height:number;ax:number;ay:number;color:Uint8ClampedArray;tissue:Uint8Array;occupied:Uint32Array}
type Foliage={offset:number;height:number;area:number}
type Crown={width:number;height:number;foliage:Foliage[]}
export type CanopyTree={crown:Crown;x:number;y:number;scale:number;flip:boolean;reach:number;density:number}

// 같은 광선으로 잎의 실루엣과 수관 반그늘을 투영한다. 높은 해의 그림자는 뿌리 가까이 짧아진다.
export function canopyProjection(light:FieldLight){
  const altitude=.72+.54*Math.max(0,light.y)
  return {x:-.76*light.x/altitude,y:-.55*light.z/altitude}
}

/** 잎의 면적과 중심을 높이와 폭에 따라 모은다. 투명한 틈과 줄기는 하늘 가림에 더하지 않는다. */
export function crownSilhouette(sprite:CrownSprite):Crown{
  const cols=5,rows=6,bins=Array.from({length:cols*rows},()=>({offset:0,height:0,area:0}))
  for(const i of sprite.occupied){
    const x=i%sprite.width,y=Math.floor(i/sprite.width),height=sprite.ay-y
    if(height<=sprite.ay*.12)continue
    const leaf=Math.min(1,Math.max(0,(sprite.tissue[i]-48)/160))*sprite.color[4*i+3]/255
    if(leaf<=0)continue
    const b=bins[Math.floor(y*rows/sprite.height)*cols+Math.floor(x*cols/sprite.width)]
    b.area+=leaf;b.offset+=(x-sprite.ax)*leaf;b.height+=height*leaf
  }
  const foliage=bins.filter(b=>b.area>0)
  for(const b of foliage){b.offset/=b.area;b.height/=b.area}
  return {width:sprite.width,height:sprite.height,foliage}
}

/** 실제 수관 조각에 도달하는 여러 입사각의 범위를 넓고 부드러운 반그늘로 근사한다. */
function canopyPlane(trees:CanopyTree[],ox:number,oy:number,w:number,h:number,light:FieldLight,receiver:number){
  const step=4,baseX=-((ox%step+step)%step),baseY=-((oy%step+step)%step)
  const cols=Math.ceil((w-1-baseX)/step)+2,rows=Math.ceil((h-1-baseY)/step)+2
  const density=new Uint32Array(cols*rows)
  const {x:towardsX,y:towardsY}=canopyProjection(light)
  for(const tree of trees){
    const {crown,scale,flip}=tree
    for(const leaf of crown.foliage){
      const above=leaf.height*scale-receiver,side=leaf.offset*scale*(flip?-1:1)
      if(above<=0)continue
      const dx=above*towardsX+side*.91,dy=above*towardsY+side*.10
      const rx=2+scale*crown.width*.19+above*.14,ry=2+scale*crown.height*.074+above*.13
      // 뿌리 열거 반경 안에서 완전히 사라진다. 화면 밖에서 드리운 그늘도 인접한 창과 일치한다.
      const k=Math.min(1,(tree.reach-step-1)/Math.max(Math.abs(dx)+rx,Math.abs(dy)+ry))
      const x=tree.x+dx*k,y=tree.y+dy*k,rX=rx*k,rY=ry*k
      const xmin=Math.max(0,Math.ceil((x-rX-baseX)/step)),xmax=Math.min(cols-1,Math.floor((x+rX-baseX)/step))
      const ymin=Math.max(0,Math.ceil((y-rY-baseY)/step)),ymax=Math.min(rows-1,Math.floor((y+rY-baseY)/step))
      const opacity=4096*tree.density*leaf.area*scale*scale*3/(Math.PI*rX*rY)
      for(let gy=ymin;gy<=ymax;gy++){
        const vy=(baseY+gy*step-y)/rY,inside=1-vy*vy
        for(let gx=xmin;gx<=xmax;gx++){
          const vx=(baseX+gx*step-x)/rX,weight=inside-vx*vx
          if(weight>0)density[gy*cols+gx]+=Math.round(opacity*weight*weight)
        }
      }
    }
  }
  const values=Float32Array.from(density,v=>255*(1-Math.exp(-v/4096)))
  return (x:number,y:number)=>{
    if(x<0||y<0||x>w-1||y>h-1)return 0
    const gy=(y-baseY)/step,iy=Math.floor(gy),fy=gy-iy,row=iy*cols
    const gx=(x-baseX)/step,ix=Math.floor(gx),fx=gx-ix,i=row+ix
    const north=values[i]+fx*(values[i+1]-values[i]),south=values[i+cols]+fx*(values[i+cols+1]-values[i+cols])
    return north+fy*(south-north)
  }
}

export const canopyMargin=168
const heights=[0,12,30,62,104,156,220]
export function canopyVolume(trees:CanopyTree[],ox:number,oy:number,w:number,h:number,light:FieldLight,worldWidth:number){
  const ground=new Uint8ClampedArray(w*h)
  if(!trees.length)return {ground,sample:()=>0}
  // 관측창 바로 바깥에 뿌리를 둔 관목과 교목도 같은 세계 격자에서 입사광을 받는다.
  const pad=canopyMargin
  const extended=trees.map(t=>({...t,x:t.x+pad,y:t.y+pad}))
  const planes=new Map<number,ReturnType<typeof canopyPlane>>()
  const get=(z:number)=>{
    let plane=planes.get(z)
    if(!plane){
      plane=canopyPlane(extended,ox-pad,oy-pad,w+pad*2,h+pad*2,light,z)
      planes.set(z,plane)
    }
    return plane
  }
  const floor=get(0)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)ground[y*w+x]=Math.round(floor(x+pad,y+pad))
  function sample(wx:number,wy:number,z=0){
    let x=wx-ox
    x-=Math.round((x-w/2)/worldWidth)*worldWidth
    const y=wy-oy
    if(z<=0&&x>=0&&x<w&&y>=0&&y<h&&Number.isInteger(x)&&Number.isInteger(y))return ground[y*w+x]/255
    if(z<=0)return Math.round(floor(x+pad,y+pad))/255
    const k=heights.findIndex(v=>v>=z)
    if(k<1)return 0
    const lo=heights[k-1],hi=heights[k],t=(z-lo)/(hi-lo)
    return ((1-t)*get(lo)(x+pad,y+pad)+t*get(hi)(x+pad,y+pad))/255
  }
  return {ground,sample}
}

export function canopyField(trees:CanopyTree[],ox:number,oy:number,w:number,h:number,light:FieldLight){
  return canopyVolume(trees,ox,oy,w,h,light,Number.MAX_SAFE_INTEGER).ground
}
