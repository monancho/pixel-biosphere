import type {ContinentalAtlas} from '../core/continental.ts'
import {observationWorld} from '../core/field-observation.ts'
import {seasonSampler} from '../core/field-weather.ts'
import {buildPixelMipChain} from '../core/pixel-downsample.ts'
import {sharedGroundCover,type GroundCoverSample} from '../ui/field-ground.ts'
import {groundWindowCache} from '../ui/field-ground-cache.ts'
import {makeFieldPlants} from '../ui/field-plants.ts'
import {renderCanvas,renderContext} from '../ui/render-canvas.ts'
import {baseRiverOpticalColumn,riverOpticalColumn} from '../ui/field-river-optics.ts'
import type {FieldBiome,FieldGround,FieldSite} from '../ui/field-types.ts'
import {FIELD_SIDE as SIDE,FIELD_PAD as PAD,FIELD_LAYERS,FIELD_PLANE_BYTES,MIP_SIDE,MIP_ROWS,
  type FieldMaterial,unit,byte,signedByte,depthByte,writeRiverSection} from './field-material.ts'
import {TILE,WORLD_WIDTH} from './grid.ts'
import {stampFieldL2MiniTrees} from './mid-tree-layout.ts'

const vertical={x:0,y:1,z:0,power:1}
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const rise=(a:number,b:number,v:number)=>{const t=unit((v-a)/(b-a));return t*t*(3-2*t)}

function basin(site:FieldSite,left:number,top:number){
  const step=16,size=SIDE/step+1,grid=new Float32Array(size*size)
  const elevation=(x:number,y:number)=>site.sample(site.wrapX(x),Math.max(0,Math.min(site.worldHeight-1,y))).elevation
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const x=left-PAD+i*step,y=top-PAD+j*step,e=elevation(x,y)
    const difference=(d:number)=>(elevation(x-d,y)+elevation(x+d,y)+elevation(x,y-d)+elevation(x,y+d))*.25-e
    grid[j*size+i]=unit(.5+.36*Math.tanh(.14*difference(96))+.22*Math.tanh(.35*difference(32)))
  }
  return (x:number,y:number)=>{
    const ix=x>>4,iy=y>>4,k=iy*size+ix,u=(x%step)/step,v=(y%step)/step
    return mix(mix(grid[k],grid[k+1],u),mix(grid[k+size],grid[k+size+1],u),v)
  }
}

function waterEdges(g:FieldGround,i:number,x:number,y:number,grade:number,cut:number,river:number,energy:number){
  let edge=unit(1-g.depth[i]/.015)*.45,collar=0,ledge=0
  const flow=Math.hypot(g.flowX[i],g.flowY[i])
  const contact=(dx:number,dy:number)=>{
    const j=i+dx+dy*SIDE
    if(x+dx<0||x+dx>=SIDE||y+dy<0||y+dy>=SIDE||g.depth[j]>0)return
    edge=1
    if(g.rock[j]>.68){
      const lee=flow>.02?unit((-dx*g.flowX[i]-dy*g.flowY[i])/flow+.30):.55
      collar=Math.max(collar,mix(.62,unit(energy*1.9)*(.32+.68*lee),river))
    }
  }
  contact(-1,0);contact(1,0);contact(0,-1);contact(0,1)
  const steep=Math.max(rise(.0026,.0074,grade),unit(Math.sqrt(cut)*1.3))
  const solid=(j:number)=>g.depth[j]<=0&&(cut>.012||g.rock[j]<.74||j>=SIDE&&g.depth[j-SIDE]<=0)
  if(steep>.02){
    const weights=[.82,.58,.34,.14]
    for(let d=1;d<=4;d++)if(y>=d&&solid(i-d*SIDE)){ledge=steep*weights[d-1];break}
    if(x>0&&solid(i-1)||x+1<SIDE&&solid(i+1))ledge=Math.max(ledge,.48*steep)
    else if(x>1&&solid(i-2)||x+2<SIDE&&solid(i+2))ledge=Math.max(ledge,.22*steep)
  }else if(river<.5&&y>0&&g.depth[i-SIDE]<=0&&g.rock[i-SIDE]>.56){
    const slope=Math.hypot(g.normalX[i-SIDE],g.normalY[i-SIDE])
    ledge=(1-river)*unit((slope-.13)/.22)*.34*unit((grade-.0012)/.0026)
  }
  return [ledge,edge,collar]
}

function isGrassPixel(flex:Uint8Array,i:number){
  return Math.abs(flex[i+2]-235)<=3&&flex[i+1]<=58
}

function downsampleAux2x(src:Uint8Array,width:number,height:number){
  const outW=width>>1,outH=height>>1
  const out=new Uint8Array(outW*outH*4)
  for(let y=0;y<outH;y++)for(let x=0;x<outW;x++){
    let waterN=0,waterSum=0,maxDepth=0,energySum=0,soilSum=0,shadSum=0,plantSum=0
    for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
      const s=((y*2+dy)*width+x*2+dx)*4
      const r=src[s],g=src[s+1],b=src[s+2],a=src[s+3]
      if(r>0){waterN++;waterSum+=r;if(r>maxDepth)maxDepth=r;energySum+=a}
      else soilSum+=a
      shadSum+=g;plantSum+=b
    }
    const o=(y*outW+x)*4
    // 좁은 실개천도 축소에서 끊기지 않도록 수심이 있는 물줄기는 우선 보존한다.
    const keepWater=waterN>=2||(waterN===1&&maxDepth>=46)
    out[o]=keepWater?Math.max(1,Math.round(waterSum/waterN)):0
    out[o+1]=Math.round(shadSum*.25)
    out[o+2]=Math.round(plantSum*.25)
    out[o+3]=keepWater?Math.round(energySum/waterN):Math.round(soilSum/Math.max(1,4-waterN))
  }
  return {data:out,width:outW,height:outH}
}

function preserveStreamColor(dst:Uint8ClampedArray,dstW:number,dstH:number,srcColor:Uint8ClampedArray,srcAux:Uint8Array,srcW:number,dstAux:Uint8Array){
  for(let y=0;y<dstH;y++)for(let x=0;x<dstW;x++){
    const o=(y*dstW+x)*4
    if(dstAux[o]===0)continue
    let waterN=0,r=0,g=0,b=0
    for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
      const s=((y*2+dy)*srcW+x*2+dx)*4
      if(srcAux[s]>0){waterN++;r+=srcColor[s];g+=srcColor[s+1];b+=srcColor[s+2]}
    }
    // 2×2 중 물 픽셀이 1–2개뿐이어서 clusterMix가 육지 색을 골랐다면 수면 평균색으로 강 연속성을 지킨다.
    if(waterN>0&&waterN<=2){
      dst[o]=Math.round(r/waterN);dst[o+1]=Math.round(g/waterN);dst[o+2]=Math.round(b/waterN)
    }
  }
}

// 9-B 단계별 축소본(L1 실루엣·반짝임, L2 지표+실제 배치 작은 나무 에셋·깊이색)과 보조 마스크를 함께 굽는다.
function makeMips(
  site:FieldSite,
  ground:Uint8Array,land:Uint8Array,caster:Uint8Array,plant:Uint8Array,under:Uint8Array,
  reflection:Uint8Array,flex:Uint8Array,water:Uint8Array,flow:Uint8Array,edges:Uint8Array,
  left:number,top:number,detailSeed:number,
){
  const src1=new Uint8ClampedArray(TILE*TILE*4),aux1=new Uint8Array(TILE*TILE*4)
  const src2=new Uint8ClampedArray(TILE*TILE*4),aux2=new Uint8Array(TILE*TILE*4)
  // 숲 바닥 톤을 L3 군락 배치와 잇기 위해 상부 잎 평균색과 수관 존재 여부만 8px 격자에서 읽는다.
  const bCols=SIDE>>3
  const leafR=new Float32Array(bCols*bCols),leafG=new Float32Array(bCols*bCols),leafB=new Float32Array(bCols*bCols),leafW=new Float32Array(bCols*bCols)
  const blockTrees=new Float32Array(bCols*bCols)
  let sumR=0,sumG=0,sumB=0,sumW=0
  for(let y=0;y<SIDE;y++)for(let x=0;x<SIDE;x++){
    const i=(y*SIDE+x)*4,a=plant[i+3]
    if(a<=110||isGrassPixel(flex,i))continue
    const tissue=flex[i+2],height=flex[i+1]
    if(tissue<115)continue
    const r=Math.min(255,plant[i]/.74),g=Math.min(255,plant[i+1]/.74),b=Math.min(255,plant[i+2]/.74)
    const upper=height>=65?1:.35
    const greenBonus=g>=r?1.15:.65
    const w=(a/255)*upper*greenBonus,bi=(y>>3)*bCols+(x>>3)
    leafR[bi]+=r*w;leafG[bi]+=g*w;leafB[bi]+=b*w;leafW[bi]+=w
    if(height>=65)blockTrees[bi]+=a/255
    sumR+=r*w;sumG+=g*w;sumB+=b*w;sumW+=w
  }
  const fallbackTree=sumW>1?[sumR/sumW,sumG/sumW,sumB/sumW]:[56,74,52]
  const crownAt=(x:number,y:number)=>{
    const cx=Math.max(0,Math.min(SIDE-1,Math.round((x+192)*.5)))
    const cy=Math.max(0,Math.min(SIDE-1,Math.round((y+192)*.5)))
    return caster[(cy*SIDE+cx)*4]/255
  }
  const localCanopy=(x:number,y:number):{rgb:[number,number,number];woodland:number}=>{
    const bx=(x+PAD)>>3,by=Math.max(0,((y+PAD)>>3)-1)
    let r=0,g=0,b=0,w=0,trees=0,cells=0
    for(let dy=-2;dy<=2;dy++){
      const ry=by+dy;if(ry<0||ry>=bCols)continue
      for(let dx=-2;dx<=2;dx++){
        const rx=bx+dx;if(rx<0||rx>=bCols)continue
        const bi=ry*bCols+rx,bw=leafW[bi]
        cells++;trees+=blockTrees[bi]
        if(bw>0){r+=leafR[bi];g+=leafG[bi];b+=leafB[bi];w+=bw}
      }
    }
    const cLocal=.34*crownAt(x,y)+.165*(crownAt(x+20,y)+crownAt(x-20,y)+crownAt(x,y+20)+crownAt(x,y-20))
    const woodland=Math.max(rise(1.0,10,trees/Math.max(1,cells)*10),rise(.03,.18,cLocal))
    if(w>.5)return {rgb:[r/w,g/w,b/w],woodland}
    return {rgb:[fallbackTree[0],fallbackTree[1],fallbackTree[2]],woodland}
  }
  const qSide=TILE>>2
  const coverAt=sharedGroundCover(WORLD_WIDTH,detailSeed)
  const gc:GroundCoverSample={grove:0,glade:1,trail:0,mosaic:0,mosaicKind:0}
  const qGrove=new Float32Array(qSide*qSide),qWoodland=new Float32Array(qSide*qSide)
  const qColR=new Float32Array(qSide*qSide),qColG=new Float32Array(qSide*qSide),qColB=new Float32Array(qSide*qSide)
  for(let qy=0;qy<qSide;qy++)for(let qx=0;qx<qSide;qx++){
    const x=qx*4+2,y=qy*4+2,wx=left+x,wy=top+y,idx=qy*qSide+qx
    coverAt(wx,wy,gc)
    qGrove[idx]=gc.grove
    const {rgb,woodland}=localCanopy(x,y)
    qWoodland[idx]=woodland
    qColR[idx]=rgb[0];qColG[idx]=rgb[1];qColB[idx]=rgb[2]
  }

  for(let y=0;y<TILE;y++)for(let x=0;x<TILE;x++){
    const i=((y+PAD)*SIDE+x+PAD)*4,k=(y*TILE+x)*4
    const depthByteVal=water[i],depth=(depthByteVal/255)**2
    const river=(water[i+2]&127)/127,peat=water[i+2]>=128,silt=water[i+3]/255
    const energy=flow[i+2]/255,ledge=edges[i]/255
    const wet=ground[i+3]/255,soil=land[i]/255,contactVal=land[i+3]/255
    const c0=crownAt(x,y)
    let r1=ground[i]*(1-.07*wet),g1=ground[i+1]*(1-.07*wet),b1=ground[i+2]*(1-.07*wet)
    let r2=r1,g2=g1,b2=b1
    if(depthByteVal>0){
      const optical=river>0&&!peat?riverOpticalColumn(depth):baseRiverOpticalColumn(depth)*(peat?1.15:1)
      const deep=rise(24,62,optical),shallow=rise(0,1,1-depth/.20)
      const baseTint=peat?[61-9*deep,90-11*deep,64-5*deep]:[20-20*deep-18*shallow,146-54*deep+66*shallow,154-42*deep+62*shallow]
      const openTone=peat&&river===0?[71,85,61]:river===1?[35,126,130]:[40,107,125]
      const siltW=silt*silt*.65
      const leafA=under[i+3]/255,reflA=reflection[i+3]/255,ledgeDim=1-.28*ledge
      const rgb1=[0,0,0],rgb2=[0,0,0]
      for(let c=0;c<3;c++){
        const tint=mix(mix(openTone[c],baseTint[c],river),[121,111,78][c],siltW)
        const atten=mix(depth*[3.49,2.75,2.48][c],optical*[.080,.047,.043][c],river)*(1+1.30*silt)
        const trans=Math.exp(-atten)
        const bed=mix(ground[i+c]*(1-.07*wet),Math.min(255,under[i+c]/.74),leafA)*ledgeDim
        const col=mix(tint*ledgeDim,bed,trans)
        const sky=[162,188,184][c]
        const withRefl=mix(col,Math.min(255,reflection[i+c]/.74),reflA*.15)
        rgb1[c]=mix(withRefl,sky,.065)
        rgb2[c]=mix(col,sky,.085)*.94
      }
      r1=rgb1[0];g1=rgb1[1];b1=rgb1[2]
      r2=rgb2[0];g2=rgb2[1];b2=rgb2[2]
    }
    // L1: 나무·관목 실루엣은 살리고 1px 풀·꽃 잡음은 지표 질감으로 85% 통합한다.
    const alpha=plant[i+3]/255,grass=isGrassPixel(flex,i)
    const l1PlantA=grass?alpha*.15:alpha
    if(l1PlantA>0){
      r1=mix(r1,Math.min(255,plant[i]/.74),l1PlantA)
      g1=mix(g1,Math.min(255,plant[i+1]/.74),l1PlantA)
      b1=mix(b1,Math.min(255,plant[i+2]/.74),l1PlantA)
    }
    src1[k]=r1;src1[k+1]=g1;src1[k+2]=b1;src1[k+3]=255
    const waterEnergy=byte(river*(.35+.65*energy)*(peat?.22:1))
    aux1[k]=depthByteVal
    aux1[k+1]=byte(Math.min(1,c0*.85+contactVal*.55))
    aux1[k+2]=grass?0:plant[i+3]
    aux1[k+3]=depthByteVal>0?waterEnergy:byte(soil)

    // L2 지표: 숲 군락(grove) 내부 바닥은 이끼·숲 바닥 색으로 정리하고, 낮은 하층 이끼·양치·덤불 질감만 은은히 남겨 L1 바닥과 잇는다.
    const qx=x>>2,qy=y>>2,qIdx=qy*qSide+qx
    const groveVal=qGrove[qIdx],woodland=qWoodland[qIdx]
    if(depthByteVal===0&&woodland>.05){
      const forestTone=woodland*rise(.16,.70,groveVal)*.46
      r2=mix(r2,qColR[qIdx]*.92,forestTone)
      g2=mix(g2,qColG[qIdx]*1.02,forestTone)
      b2=mix(b2,qColB[qIdx]*.96,forestTone)
    }
    if(depthByteVal===0&&!grass&&alpha>.30&&flex[i+1]<52){
      const lowW=alpha*.30
      r2=mix(r2,Math.min(255,plant[i]/.74),lowW)
      g2=mix(g2,Math.min(255,plant[i+1]/.74),lowW)
      b2=mix(b2,Math.min(255,plant[i+2]/.74),lowW)
    }
    src2[k]=r2;src2[k+1]=g2;src2[k+2]=b2;src2[k+3]=255
    aux2[k]=depthByteVal
    aux2[k+1]=byte(Math.min(1,woodland*groveVal*.36+c0*.24+contactVal*.20))
    aux2[k+2]=0
    aux2[k+3]=depthByteVal>0?waterEnergy:byte(soil)
  }
  const [half]=buildPixelMipChain({width:TILE,height:TILE,data:src1},1,{originX:left,originY:top})
  const halfAux=downsampleAux2x(aux1,TILE,TILE)
  preserveStreamColor(half.data,half.width,half.height,src1,aux1,TILE,halfAux.data)

  const [mid2,quarter]=buildPixelMipChain({width:TILE,height:TILE,data:src2},2,{originX:left,originY:top})
  const mid2Aux=downsampleAux2x(aux2,TILE,TILE)
  preserveStreamColor(mid2.data,mid2.width,mid2.height,src2,aux2,TILE,mid2Aux.data)
  const quarterAux=downsampleAux2x(mid2Aux.data,mid2Aux.width,mid2Aux.height)
  preserveStreamColor(quarter.data,quarter.width,quarter.height,mid2.data,mid2Aux.data,mid2.width,quarterAux.data)
  // L2(64×64)에 근경 실제 배치와 같은 위치·종류의 L 크기 픽셀 아트 작은 나무를 직접 찍는다.
  stampFieldL2MiniTrees(site,left,top,quarter.data,quarterAux.data,quarter.width)

  const mips=new Uint8Array(MIP_SIDE*MIP_ROWS*4)
  for(let y=0;y<half.height;y++){
    const row=y*MIP_SIDE*4
    mips.set(half.data.subarray(y*half.width*4,(y+1)*half.width*4),row)
    mips.set(halfAux.data.subarray(y*halfAux.width*4,(y+1)*halfAux.width*4),row+half.width*4)
  }
  for(let y=0;y<quarter.height;y++){
    const row=(half.height+y)*MIP_SIDE*4
    mips.set(quarter.data.subarray(y*quarter.width*4,(y+1)*quarter.width*4),row)
    mips.set(quarterAux.data.subarray(y*quarterAux.width*4,(y+1)*quarterAux.width*4),row+quarter.width*4)
  }
  return mips.buffer
}

export function fieldBaker(atlas:ContinentalAtlas){
  const {normal:world}=observationWorld(atlas),groundWindow=groundWindowCache()
  return async (left:number,top:number,day:number):Promise<FieldMaterial>=>{
    const site=world.windowAt(left+TILE/2,top+TILE/2,SIDE,SIDE)
    site.seasonAt=seasonSampler(atlas,site,day)
    const ground=groundWindow(site,SIDE,SIDE)
    const plants=await makeFieldPlants(site,ground,SIDE,SIDE)
    const crown=plants.canopy(vertical),contact=plants.shadow(vertical,0)
    const lowland=basin(site,left,top)
    const material=new ArrayBuffer(FIELD_PLANE_BYTES*FIELD_LAYERS)
    const [albedo,normal,land,caster,over,under,reflection,flex,water,flow,edges,sections]=
      Array.from({length:FIELD_LAYERS},(_,n)=>new Uint8Array(material,n*FIELD_PLANE_BYTES,FIELD_PLANE_BYTES))
    const sample=site.sample as FieldSite['sample']&{
      cachedSurfaceSample?:(x:number,y:number)=>Omit<FieldBiome,'elevation'>
    }
    const surface=sample.cachedSurfaceSample??sample
    const dy=top-PAD-site.originY
    const ctx=renderContext(renderCanvas(SIDE,SIDE),{willReadFrequently:true})
    for(const [layer,buffer] of [['over',over],['under',under],['reflection',reflection],['motion',flex]] as const){
      if(layer==='under'&&!plants.hasSubmerged)continue
      ctx.clearRect(0,0,SIDE,SIDE)
      plants.drawMaterial(ctx,layer)
      buffer.set(ctx.getImageData(0,dy,SIDE,SIDE).data)
    }
    for(let y=0;y<SIDE;y++)for(let x=0;x<SIDE;x++){
      const i=Math.max(0,Math.min(SIDE-1,y+dy))*SIDE+x,j=(y*SIDE+x)*4,k=i*4
      const wx=site.wrapX(left-PAD+x),wy=top-PAD+y
      albedo[j]=ground.rgb[k];albedo[j+1]=ground.rgb[k+1];albedo[j+2]=ground.rgb[k+2];albedo[j+3]=byte(ground.wetness[i])
      normal[j]=signedByte(ground.normalX[i]);normal[j+1]=signedByte(ground.normalY[i])
      normal[j+2]=byte(ground.roughness[i]);normal[j+3]=byte(ground.reflectance[i])
      land[j]=byte(ground.soil[i]);land[j+1]=byte(ground.rock[i]);land[j+2]=byte(lowland(x,y));land[j+3]=contact[i]
      // 그림자장은 2px 간격으로 조각 밖 192px까지 포함한다. 높이별 누적 차폐를 광선 방향에 맞춰 셰이더에서 읽는다.
      const sx=site.wrapX(left+2*x-(SIDE-TILE/2)),sy=top+2*y-(SIDE-TILE/2)
      const a=crown.sample(sx,sy)
      caster[j]=byte(a)
      if(a>.003){
        caster[j+1]=byte(crown.sample(sx,sy,22))
        caster[j+2]=byte(crown.sample(sx,sy,55))
        caster[j+3]=byte(crown.sample(sx,sy,100))
      }
      const d=ground.depth[i]
      const b=surface(wx,Math.max(0,Math.min(site.worldHeight-1,wy)))
      const bank=b.riverBank
      if(bank&&Number.isFinite(bank.floorM)&&Number.isFinite(bank.accessM)){
        writeRiverSection(sections,j,bank.floorM,bank.accessM)
        if(d<=0){
          const peat=b.biomeBlend.some(e=>e.env==='bog'&&e.weight>.38)
          water[j+2]=127+128*Number(peat)
          flow[j]=signedByte(b.flowX);flow[j+1]=signedByte(b.flowY);flow[j+2]=byte(b.flowEnergy??0)
        }
      }
      if(d<=0)continue
      const river=b.estuarySeaShare===undefined?Number(b.water==='stream'):1-b.estuarySeaShare
      const peat=b.biomeBlend.some(e=>e.env==='bog'&&e.weight>.38)&&!(river===0&&b.water==='sea')
      const energy=unit(b.flowEnergy??0)
      const [ledge,edge,collar]=waterEdges(ground,i,x,Math.max(0,Math.min(SIDE-1,y+dy)),bank?.grade??0,bank?.cut??0,river,energy)
      water[j]=depthByte(d);water[j+1]=depthByte(Math.max(d,b.depth));water[j+2]=Math.round(127*unit(river))+128*Number(peat)
      water[j+3]=byte(ground.turbidity[i])
      flow[j]=signedByte(ground.flowX[i]);flow[j+1]=signedByte(ground.flowY[i]);flow[j+2]=byte(energy)
      flow[j+3]=byte(((ground.wakePhase[i]/(2*Math.PI))%1+1)%1)
      edges[j]=byte(ledge);edges[j+1]=byte(edge);edges[j+2]=byte(collar);edges[j+3]=byte(ground.wakeWeight[i])
    }
    return {material,mips:makeMips(site,albedo,land,caster,over,under,reflection,flex,water,flow,edges,left,top,atlas.detailSeed)}
  }
}
