import assert from 'node:assert/strict'
import test from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {DETAIL,regionPatch} from '../src/core/region.ts'
import {regionFloraSampler} from '../src/core/region-flora.ts'
import {paintRegionVegetation} from '../src/ui/region-vegetation.ts'
import {paintRegionWater} from '../src/ui/region-pixel-art.ts'
import {PlanetModel} from '../src/core/planet-model.ts'
import {regionWeather} from '../src/ui/environment-material.ts'

function windowStats(rgba:Uint8ClampedArray){
  const n=rgba.length/4,rs:number[]=[],gs:number[]=[],bs:number[]=[],lumas:number[]=[]
  for(let i=0;i<n;i++){
    const r=rgba[4*i],g=rgba[4*i+1],b=rgba[4*i+2]
    rs.push(r);gs.push(g);bs.push(b)
    lumas.push(.2126*r+.7152*g+.0722*b)
  }
  const med=(a:number[])=>{const s=a.slice().sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2}
  const mean=lumas.reduce((a,v)=>a+v,0)/n
  const std=Math.sqrt(lumas.reduce((a,v)=>a+(v-mean)**2,0)/n)
  return {med:[med(rs),med(gs),med(bs)] as const,std}
}

test('관측 지역의 숲은 식생색을 유지하고 기상 합성 후에도 정적 도트는 보존된다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'}),model=new PlanetModel(atlas)
  const frame=model.step(true),width=24,left=10644,top=1364
  const tile=regionPatch(atlas,left,top,width,width,false,DETAIL,true)
  paintRegionVegetation(atlas,tile)
  const original=tile.rgba.slice()
  class Pixels{
    data:Uint8ClampedArray
    constructor(w:number,h:number){this.data=new Uint8ClampedArray(w*h*4)}
  }
  const previous=globalThis.ImageData
  try{
    Object.assign(globalThis,{ImageData:Pixels})
    const pixels=regionWeather(atlas,model.terrain,frame,tile,left,top,width,DETAIL,17.05).data
    const colors=windowStats(pixels).med
    // 이 수림의 지방 한낮에 녹색·적색 중앙값이 출력 양자화 네 단계 이상 갈린다.
    assert(colors[1]-colors[0]>=8)
    assert.deepEqual(tile.rgba,original)
  }finally{
    if(previous)globalThis.ImageData=previous
    else Reflect.deleteProperty(globalThis,'ImageData')
  }
})

test('두 시드의 내륙 숲과 평원에서 근경 수관·드러난 흙의 순서가 지역 도트에도 이어진다',()=>{
  for(const [seed,sites] of [
    ['솔바람',[[170496,22016],[39424,80384]]],['은모래',[[139776,31232],[169472,47616]]]
  ] as const){
    const atlas=continentalAtlas({...ALPINE_PLANET,seed})
    const [forest,plain]=sites.map(([x,y])=>{
      const p=regionPatch(atlas,x/16-10,y/16-7,20,15),sample=regionFloraSampler(atlas,p)
      let canopy=0,soil=0
      for(let i=0;i<p.waterKind.length;i++){
        const cover=sample(i),values=Object.values(cover)
        assert(values.every(v=>v>=0&&v<=1))
        assert(values.reduce((a,b)=>a+b,0)<=1+1e-6)
        canopy+=cover.canopy;soil+=cover.openSoil
      }
      return {canopy,soil}
    })
    assert(forest.canopy>plain.canopy*2)
    assert(plain.soil>forest.soil)
  }
})

test('두 시드의 숲은 짙은 침엽 녹색 수관 덩어리로, 평원은 밝고 따뜻한 초지·관목으로 구분된다',()=>{
  for(const [seed,sites] of [
    ['솔바람',[[170496,22016],[39424,80384]]],['은모래',[[139776,31232],[169472,47616]]]
  ] as const){
    const atlas=continentalAtlas({...ALPINE_PLANET,seed})
    const [forest,plain]=sites.map(([x,y])=>{
      const p=regionPatch(atlas,x/16-10,y/16-7,20,15)
      paintRegionVegetation(atlas,p)
      return windowStats(p.rgba)
    })
    // 같은 범위를 지역 확대(2×)로 본 창
    const [forest2,plain2]=sites.map(([x,y])=>{
      const p=regionPatch(atlas,x/8-20,y/8-14,40,30,false,DETAIL*2)
      paintRegionVegetation(atlas,p)
      return windowStats(p.rgba)
    })
    const luma=(c:readonly [number,number,number])=>.2126*c[0]+.7152*c[1]+.0722*c[2]
    // 숲은 어둡고 G > R인 차분한 침엽 녹색 무드, 평원은 더 밝고 따뜻한(R/G 비율이 높은) 초지·관목 무드다.
    assert(forest.med[1]>forest.med[0])
    assert(forest.med[1]-forest.med[0]<=12)
    assert(plain.med[0]-forest.med[0]>=16,`평원이 숲보다 충분히 밝지 않습니다: plain=${plain.med.join(',')} forest=${forest.med.join(',')}`)
    assert(luma(plain.med)-luma(forest.med)>=12)
    assert(plain.med[0]/plain.med[1]>forest.med[0]/forest.med[1])
    // 1×에서는 큰 덩어리·지형이 먼저 읽히도록 잔 점 대비를 절제하되 픽셀 결은 남기고,
    // 지역 확대(2×)에서는 근경 수준의 수관·덤불 점 대비가 드러난다(확대할수록 점무늬가 열린다).
    for(const [one,two] of [[forest,forest2],[plain,plain2]]){
      assert(one.std>=6&&one.std<=18,`1× 휘도 대비가 범위를 벗어났습니다: ${one.std.toFixed(1)}`)
      assert(two.std>=18&&two.std>=one.std*1.6,`확대 시 점무늬 대비가 충분히 열리지 않습니다: 1×=${one.std.toFixed(1)} 2×=${two.std.toFixed(1)}`)
    }
  }
})

test('사막과 고산 초지·적설에는 숲 녹색을 입히지 않는다',()=>{
  const sol=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})
  const eun=continentalAtlas({...ALPINE_PLANET,seed:'은모래'})
  for(const [atlas,dotX,dotY] of [
    [eun,2594,1704],  // 내륙 모래지(사막)
    [eun,10397,6184], // 고산 초지
    [sol,5746,2344],  // 고산 적설·암반
  ] as const){
    const p=regionPatch(atlas,dotX-10,dotY-7,20,15)
    paintRegionVegetation(atlas,p)
    const {med}=windowStats(p.rgba)
    assert(med[1]<=med[0]+4,`사막·고산에 과도한 녹색이 입혀졌습니다: ${med.join(',')}`)
  }
})

test('해안 단면 끝 반 칸 경계를 건널 때 평균 색 단차가 생기지 않는다',()=>{
  const eun=continentalAtlas({...ALPINE_PLANET,seed:'은모래'})
  // gx=132.500 (dotX=8480) 근방의 저지 해안 전이 구간(픽셀 수관 개별 대비는 허용하되 경계 양쪽 평균 단차를 검사한다)
  const p=regionPatch(eun,8472,2102,16,24)
  paintRegionVegetation(eun,p)
  const left=[0,0,0],right=[0,0,0]
  for(let y=0;y<24;y++){
    const a=4*(y*16+7),b=4*(y*16+8)
    for(let c=0;c<3;c++){left[c]+=p.rgba[a+c];right[c]+=p.rgba[b+c]}
  }
  const seamJump=Math.hypot((left[0]-right[0])/24,(left[1]-right[1])/24,(left[2]-right[2])/24)
  assert(seamJump<18,`해안 반 칸 경계에서 급격한 평균 색 단차가 감지되었습니다: ${seamJump.toFixed(1)}`)
})

test('타일 잘림과 경도 한 바퀴를 건너도 같은 육지 도트를 같은 색으로 그린다',()=>{
  const a=continentalAtlas({...ALPINE_PLANET,seed:'은모래'}),x=8730,y=1940
  const whole=regionPatch(a,x,y,24,20),overlap=regionPatch(a,x+7+a.width*DETAIL,y+5,8,9)
  paintRegionVegetation(a,whole);paintRegionVegetation(a,overlap)
  for(let row=0;row<9;row++)for(let col=0;col<8;col++){
    const j=4*((row+5)*24+col+7),k=4*(row*8+col)
    assert.deepEqual(whole.rgba.slice(j,j+4),overlap.rgba.slice(k,k+4))
  }
})

test('해수·호수·수로와 해안·물가의 원래 RGBA를 보존한다',()=>{
  const a=continentalAtlas(ALPINE_PLANET),p=regionPatch(a,10650,1360,8,2)
  p.waterKind.set([1,2,3,0,0]);p.shoreLevel.set([1000,1000,1000,2,1000]);p.proximity[4]=0
  const before=p.rgba.slice(0,20)
  paintRegionVegetation(a,p)
  assert.deepEqual(p.rgba.slice(0,20),before)
})

test('솔바람 연안 숲은 해빈 단면이 끝나는 행을 지나서도 연속적으로 옅어진다',()=>{
  const a=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})
  // 경계 행 위아래 24도트 띠의 평균 변화를 비교한다(도트별 디더·수관 점 차이는 평균에서 상쇄된다).
  const W=24,p=regionPatch(a,2335+550-12,4756+75,W,2),base=p.rgba.slice()
  assert(p.waterKind.every(v=>v===0))
  assert.equal(p.shoreLevel[12],1000)
  assert(p.shoreLevel[W+12]>43&&p.shoreLevel[W+12]<45)
  paintRegionVegetation(a,p)
  for(let c=0;c<3;c++){
    let upper=0,lower=0
    for(let x=0;x<W;x++){upper+=p.rgba[4*x+c]-base[4*x+c];lower+=p.rgba[4*(W+x)+c]-base[4*(W+x)+c]}
    upper/=W;lower/=W
    assert(upper<0&&lower<0)
    assert(Math.abs(upper-lower)<=2.5,`해빈 단면 경계에서 평균 색 단차: ${(upper-lower).toFixed(2)}`)
  }
})

test('식생 채색 뒤에도 법선 기반 지형 음영 기울기와 해안 연두 띠 억제가 유지된다',()=>{
  const eun=continentalAtlas({...ALPINE_PLANET,seed:'은모래'})
  // EI2 산지 사면(지형 음영 회귀 기울기 확인)
  const hill=regionPatch(eun,10560-64,2944-64,128,128)
  paintRegionVegetation(eun,hill)
  let n=0,sumH=0,sumL=0
  const hs=new Float64Array(hill.waterKind.length),ls=new Float64Array(hill.waterKind.length)
  for(let i=0;i<hill.waterKind.length;i++){
    if(hill.waterKind[i])continue
    const h=Math.max(-40,Math.min(40,-(hill.normalEast[i]*.65-hill.normalNorth[i])*75))
    const l=.2126*hill.rgba[4*i]+.7152*hill.rgba[4*i+1]+.0722*hill.rgba[4*i+2]
    hs[n]=h;ls[n]=l;sumH+=h;sumL+=l;n++
  }
  const mH=sumH/n,mL=sumL/n
  let varH=0,cov=0
  for(let i=0;i<n;i++){const dh=hs[i]-mH;varH+=dh*dh;cov+=dh*(ls[i]-mL)}
  assert(cov/varH>=.95,`지형 음영 기울기가 부족합니다: ${(cov/varH).toFixed(3)}`)

  // 은모래 연안 0~30도트 대역에 연두 띠(G-R > 8)가 남지 않는다.
  const coast=regionPatch(eun,8555,1780,36,36)
  paintRegionVegetation(eun,coast)
  let r=0,g=0,cnt=0
  for(let i=0;i<coast.waterKind.length;i++){
    if(coast.waterKind[i])continue
    r+=coast.rgba[4*i];g+=coast.rgba[4*i+1];cnt++
  }
  assert(cnt>0&&(g-r)/cnt<=8,`해안 띠에 연두 치우침이 남아 있습니다: G-R=${((g-r)/cnt).toFixed(1)}`)
})

test('지역 지도는 생물군별 제한 팔레트와 4단계 물빛·1도트 물가 밝은 테를 유지한다',()=>{
  const sol=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})
  // 1. 평탄한 온대림(SI1)에서 매끈한 그라데이션 없이 제한된 팔레트 색 수로 표현된다.
  const forest=regionPatch(sol,10656-16,1376-16,32,32)
  paintRegionVegetation(sol,forest)
  // 수관 점은 바닥 단계 위의 고정 반단계 색조이고 지형 음영도 단계 양자화되므로, 색 수는 유한하고 소수 색이 화면을 지배한다.
  const palette=new Map<number,number>()
  for(let i=0;i<forest.waterKind.length;i++){
    const k=4*i,key=(forest.rgba[k]<<16)|(forest.rgba[k+1]<<8)|forest.rgba[k+2]
    palette.set(key,(palette.get(key)??0)+1)
  }
  assert(palette.size>=4&&palette.size<=48,`평탄 숲 팔레트 색 수가 제한 범위를 벗어났습니다: ${palette.size}`)
  const counts=[...palette.values()].sort((x,y)=>y-x)
  const top24=counts.slice(0,24).reduce((x,y)=>x+y,0)/forest.waterKind.length
  assert(top24>=.88,`상위 24색이 평탄 숲 화면을 지배하지 못합니다(매끈한 그라데이션 의심): ${top24.toFixed(3)}`)

  // 2. 하구(SC2)에서 물은 얕은 청록→깊은 남색 단계와 물가 1도트 밝은 테를 갖고 타일 경계와 무관하다.
  const sc2=regionPatch(sol,4065-32,1802-32,64,64)
  paintRegionVegetation(sol,sc2)
  paintRegionWater(sol,sc2)
  let rimSum=0,rimCnt=0,innerSum=0,innerCnt=0
  for(let y=1;y<63;y++)for(let x=1;x<63;x++){
    const i=y*64+x
    if(!sc2.waterKind[i])continue
    const isRim=!sc2.waterKind[i-1]||!sc2.waterKind[i+1]||!sc2.waterKind[i-64]||!sc2.waterKind[i+64]
    const l=.2126*sc2.rgba[4*i]+.7152*sc2.rgba[4*i+1]+.0722*sc2.rgba[4*i+2]
    if(isRim){rimSum+=l;rimCnt++}else{innerSum+=l;innerCnt++}
  }
  assert(rimCnt>20&&innerCnt>200)
  assert(rimSum/rimCnt>innerSum/innerCnt+12,`물가 1도트 밝은 테가 내부 수면보다 충분히 밝지 않습니다`)

  // 3. 수면·해빈 픽셀도 타일 분할 후 내부 픽셀이 일치한다.
  const sub=regionPatch(sol,4065-16,1802-16,32,32)
  paintRegionVegetation(sol,sub)
  paintRegionWater(sol,sub)
  for(let y=1;y<31;y++)for(let x=1;x<31;x++){
    const a=4*((y+16)*64+(x+16)),b=4*(y*32+x)
    assert.deepEqual(sc2.rgba.slice(a,a+4),sub.rgba.slice(b,b+4))
  }
})
