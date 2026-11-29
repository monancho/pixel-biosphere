// 여울 원본의 RGB별 바닥빛 흡수 계수. 길이는 원화의 광학 단위이며 미터 수심과 구분한다.
export const fordAbsorption=[.080,.047,.043] as const

export function baseRiverOpticalColumn(depth:number){
  const d=Math.max(0,Math.min(1,depth))
  // 이탄수는 이 기준 광로를 쓰고, 맑은 담수는 얕은 여울의 감쇠를 더한다.
  const t=Math.min(1,d/.40),ramp=t*t*(3-2*t)
  return -Math.log1p(-.97*d)*(30+52*ramp)
}

export function riverOpticalColumn(depth:number){
  const d=Math.max(0,Math.min(1,depth))
  // 0~5cm 얕은 물가가 2~4px에 걸쳐 부드럽게 청록으로 옮겨가고, 10cm 이후 깊은 감쇠는 기존 곡선으로 수렴시킨다.
  const s=Math.min(1,d/.044),onset=s*s*(3-2*s)
  return baseRiverOpticalColumn(d)+1.6*(1-Math.exp(-d/.034))+3.6*onset*Math.exp(-d/.14)
}

export function canopyGapCover(obstruction:number,broad:number,fine:number){
  // 원본 여울이 두 크기의 빛무늬에서 햇빛 틈을 여는 문턱을 재사용한다.
  const t=Math.max(0,Math.min(1,(.7*broad+.3*fine-.42)*5.5))
  return Math.round(obstruction*.94*(1-t*t*(3-2*t)))
}

const unit=(v:number)=>Math.max(0,Math.min(1,v))
const smoothstep=(a:number,b:number,x:number)=>{const t=unit((x-a)/(b-a));return t*t*(3-2*t)}
const causticSide=128,causticMask=causticSide-1,causticShift=7,causticPeriod=9
export const sinLutSize=256,sinLutMask=sinLutSize-1,radToLut=sinLutSize/(2*Math.PI)
export const sinLut=Float32Array.from({length:sinLutSize},(_,i)=>Math.sin(i*2*Math.PI/sinLutSize))
let cachedCaustic:Uint8Array|undefined

export function fastSin(rad:number){return sinLut[((rad*radToLut+65536)|0)&sinLutMask]}

function hash01(x:number,y:number,seed:number){
  let n=Math.imul(x^seed,1597334677)^Math.imul(y,3812015801)
  n=Math.imul(n^(n>>>16),2246822519)
  n=Math.imul(n^(n>>>13),3266489917)
  return ((n^(n>>>16))>>>0)/4294967296
}

function buildVoronoiLayer(cells:number,seedX:number,seedY:number,warpSign:number){
  const cellSize=causticSide/cells,invCell=1/cellSize,tau=2*Math.PI,halfSide=causticSide>>1
  const px=new Float32Array(cells*cells),py=new Float32Array(cells*cells)
  for(let cy=0;cy<cells;cy++)for(let cx=0;cx<cells;cx++){
    const idx=cy*cells+cx
    px[idx]=(cx+.15+.70*hash01(cx,cy,seedX))*cellSize
    py[idx]=(cy+.15+.70*hash01(cx,cy,seedY))*cellSize
  }
  const layer=new Uint8Array(causticSide*causticSide)
  for(let y=0;y<causticSide;y++)for(let x=0;x<causticSide;x++){
    const a=x*tau/causticSide,b=y*tau/causticSide
    const wx=(x+warpSign*3.2*Math.sin(2*b+a)+1.6*Math.cos(3*a-b)+causticSide)%causticSide
    const wy=(y+warpSign*3.2*Math.cos(2*a-b)+1.6*Math.sin(a+3*b)+causticSide)%causticSide
    const gx=Math.floor(wx*invCell),gy=Math.floor(wy*invCell)
    let d1=9e9
    for(let oy=-1;oy<=1;oy++){
      const cy=(gy+oy+cells)%cells
      for(let ox=-1;ox<=1;ox++){
        const cx=(gx+ox+cells)%cells
        const idx=cy*cells+cx
        let dx=wx-px[idx],dy=wy-py[idx]
        if(dx>halfSide)dx-=causticSide;else if(dx<-halfSide)dx+=causticSide
        if(dy>halfSide)dy-=causticSide;else if(dy<-halfSide)dy+=causticSide
        const d2=dx*dx+dy*dy
        if(d2<d1)d1=d2
      }
    }
    const dist=Math.sqrt(d1)*invCell
    layer[(y<<causticShift)|x]=Math.round(255*smoothstep(.12,.58,dist))
  }
  return layer
}

/**
 * 128×128 주기 타일 이중 셀 커스틱 표본(32KB L1 상주, 9×9 셀 + 8×8 셀, 세계 스케일 ~28px).
 * 중심 골은 어둡고 셀 가장자리 띠가 밝아 두 장의 min()으로 원화 같은 넓은 빛 띠·그물을 만든다.
 */
export function causticSurface(){
  if(cachedCaustic)return cachedCaustic
  const a=buildVoronoiLayer(9,7127,9431,1)
  const b=buildVoronoiLayer(8,4391,8263,-1)
  const data=new Uint8Array(causticSide*causticSide*2)
  for(let i=0;i<causticSide*causticSide;i++){data[i<<1]=a[i];data[(i<<1)|1]=b[i]}
  return cachedCaustic=data
}

/**
 * 두 장의 셀 커스틱을 흐름 방향 이류·반주기 교차 페이드 후 min()으로 합성한다.
 * L1 상주 32KB 표본과 조기 탈출로 프레임 비용을 낮추고 1px 노이즈 없는 원화 스케일 빛 띠를 만든다.
 */
export function sampleCausticDual(surface:Uint8Array,x:number,y:number,vx:number,vy:number,
  stagger:number,time:number,flowX:number,flowY:number,scale=1){
  const s=.5*scale,u=x*s,v=y*s
  const clock=time/causticPeriod+stagger,epoch=Math.floor(clock),phase=clock-epoch
  const nextEpoch=phase<.5?epoch:epoch+1,otherPhase=phase<.5?phase+.5:phase-.5
  const ramp=1-Math.abs(2*phase-1),w=ramp*ramp*(3-2*ramp),iw=1-w
  const ux=vx*s,vyScaled=vy*s
  const ax0=u+((epoch*27)&causticMask)-ux*(phase*causticPeriod)
  const ay0=v+((epoch*45)&causticMask)-vyScaled*(phase*causticPeriod)
  const ax1=u+((nextEpoch*35+67)&causticMask)-ux*(otherPhase*causticPeriod)+flowX*1.6
  const ay1=v+((nextEpoch*21+41)&causticMask)-vyScaled*(otherPhase*causticPeriod)+flowY*1.6
  const ix0=((ax0+65536)|0)-65536,iy0=((ay0+65536)|0)-65536,fx0=ax0-ix0,fy0=ay0-iy0
  const x00=ix0&causticMask,x10=(ix0+1)&causticMask,y00=(iy0&causticMask)<<causticShift,y10=((iy0+1)&causticMask)<<causticShift
  const p00=(y00|x00)<<1,p10=(y00|x10)<<1,p01=(y10|x00)<<1,p11=(y10|x10)<<1
  let top=surface[p00]+fx0*(surface[p10]-surface[p00]),bot=surface[p01]+fx0*(surface[p11]-surface[p01])
  const a0=top+fy0*(bot-top)
  const ix1=((ax1+65536)|0)-65536,iy1=((ay1+65536)|0)-65536,fx1=ax1-ix1,fy1=ay1-iy1
  const x01=ix1&causticMask,x11=(ix1+1)&causticMask,y01=(iy1&causticMask)<<causticShift,y11=((iy1+1)&causticMask)<<causticShift
  const q00=(y01|x01)<<1,q10=(y01|x11)<<1,q01=(y11|x01)<<1,q11=(y11|x11)<<1
  top=surface[q00]+fx1*(surface[q10]-surface[q00]);bot=surface[q01]+fx1*(surface[q11]-surface[q01])
  const layerA=(a0*w+(top+fy1*(bot-top))*iw)*(1/255)
  if(layerA<=.27)return 0
  top=surface[p00|1]+fx0*(surface[p10|1]-surface[p00|1]);bot=surface[p01|1]+fx0*(surface[p11|1]-surface[p01|1])
  const b0=top+fy0*(bot-top)
  top=surface[q00|1]+fx1*(surface[q10|1]-surface[q00|1]);bot=surface[q01|1]+fx1*(surface[q11|1]-surface[q01|1])
  const layerB=(b0*w+(top+fy1*(bot-top))*iw)*(1/255)
  const m=layerA<layerB?layerA:layerB
  if(m<=.27)return 0
  // 연속 3단 톤 테라스: 원화 여울처럼 넓은 청록 빛 띠와 또렷한 중심 줄기를 만든다.
  let t1=(m-.27)*9.09;t1=t1<=0?0:t1>=1?1:t1*t1*(3-2*t1)
  let t2=(m-.47)*8.33;t2=t2<=0?0:t2>=1?1:t2*t2*(3-2*t2)
  let t3=(m-.67)*8.33;t3=t3<=0?0:t3>=1?1:t3*t3*(3-2*t3)
  return .34*t1+.36*t2+.30*t3
}

/** 얕은~중얕은 물(2~26cm)에서 커스틱이 또렷하게 빛나고, 물선 직전 1px와 깊은 소(0.38+)에서는 사라진다. */
export function causticDepthEnvelope(depth:number,bedDepth:number,fordShare:number){
  const onset=smoothstep(.010,.034,depth)
  const d=depth+(bedDepth-depth)*unit(fordShare)
  return onset*(1-smoothstep(.13,.38,d))
}

/** 사선 카메라 시선 V=(0,0.682,0.731)과 반벡터 H의 내적으로 역광 강도를 구한다(0° 역광 ~0.94, 180° 순광 ~0.03). */
export function waterBacklightFactor(halfY:number,halfZ:number){
  const vdh=unit(.682*halfY+.731*halfZ)
  return unit((1-vdh)/.48)
}

/**
 * 태양 방향·역광 프레넬·물결 법선과 연결된 수면 정반사 반짝임.
 * 흐린 흰 타원을 없애고 역광 물결 마루의 극소수 픽셀에만 1~2px 또렷한 반짝임을 올린다.
 */
export function waterSpecularGlint(ndh:number,ndl:number,backFactor:number,
  u:number,v:number,r:number,s:number,fineWave:number,wake:number,depth:number,sunlit:number){
  if(sunlit<=0||ndl<=0||ndh<=.80)return 0
  const wet=depth*18<1?depth*18:1
  const fresnel=.06+.94*backFactor*backFactor
  const ndh2=ndh*ndh,ndh4=ndh2*ndh2,ndh8=ndh4*ndh4,ndh16=ndh8*ndh8
  const ndh32=ndh16*ndh16,ndh64=ndh32*ndh32,ndh128=ndh64*ndh64
  const c1=(r+.16*v-.66)*3.2,c2=(s+.19*u-.22)*1.9
  const crest=(c1<=0?0:c1>=1?1:c1)*(c2<=0?0:c2>=1?1:c2)
  const wPos=wake>0?wake:0
  // 넓은 물결 광택은 아주 은은하게 줄이고(타원 얼룩 제거), 정반사 정점 1~2px만 날카롭게 반짝이게 한다.
  const softSheen=ndh32*ndl*(.006+.028*crest+.05*wPos)*(.25+.75*fresnel)
  const ft=(.58*r+.44*s+.22*u-.62)*3.8
  const facetTip=ft<=0?0:ft>=1?1:ft
  let mp=(facetTip*(.52+.48*fineWave)+.22*wPos-.56)*3.846
  mp=mp<=0?0:mp>=1?1:mp*mp*(3-2*mp)
  const pinpoint=ndh128*ndl*mp*(.16+1.26*fresnel)
  return (softSheen+pinpoint)*sunlit*wet
}

/**
 * 연안·하구 천해 파랑(수심에 따른 파장 축소 √h)과 스워시 한계의 1px 끊긴 거품 레이스.
 */
export function coastalSwashLace(depth:number,sqrtDepthPhase:number,cusp:number,timeLut:number,laceNoise:number,rockCollar:number){
  if(depth>.20&&rockCollar<=0)return 0
  let total=0
  if(depth<.046){
    const cuspLut=(cusp*radToLut+65536)|0
    const swashWave=.5+.5*sinLut[(timeLut+cuspLut)&sinLutMask]
    const swashLimit=.018+.015*swashWave
    let edgeBand=1-(depth-.002)/(swashLimit+.012)
    if(edgeBand>0){
      edgeBand=edgeBand>=1?1:edgeBand*edgeBand*(3-2*edgeBand)
      let el=(laceNoise+.24*edgeBand-.36)*3.57
      if(el>0){el=el>=1?1:el*el*(3-2*el);total+=.58*edgeBand*el}
    }
  }
  if(depth>.015&&depth<.20){
    const waveSin=sinLut[((sqrtDepthPhase+timeLut+((cusp*.85*radToLut)|0)+65536)|0)&sinLutMask]
    if(waveSin>.72){
      let cb=(waveSin-.72)*5.26;cb=cb>=1?1:cb*cb*(3-2*cb)
      let shoal1=(depth-.015)*38.46;shoal1=shoal1>=1?1:shoal1*shoal1*(3-2*shoal1)
      let shoal2=1-(depth-.11)*11.11;shoal2=shoal2<=0?0:shoal2>=1?1:shoal2*shoal2*(3-2*shoal2)
      const crestBand=cb*shoal1*shoal2
      let cl=(laceNoise+.14*crestBand-.40)*3.57
      if(cl>0){cl=cl>=1?1:cl*cl*(3-2*cl);total+=.44*crestBand*cl}
    }
  }
  if(rockCollar>0){
    let rf=(laceNoise+.28*rockCollar-.32)*3.125
    if(rf>0){rf=rf>=1?1:rf*rf*(3-2*rf);total+=.54*rockCollar*rf}
  }
  return total<.72?total:.72
}
