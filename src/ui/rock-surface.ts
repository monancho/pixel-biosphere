import type { ContinentalAtlas } from '../core/continental.ts'
import { lithologies, structuralFrame, surfaceExposure } from '../core/geologic-history.ts'
import { regionCell, regionNoise, type regionPatch } from '../core/region.ts'
import { TAU } from '../core/sphere.ts'

const unit = (v:number) => Math.max(0, Math.min(1, v))

/** 노출 암반, 사면을 내려온 암설, 토양의 면적 비율. 퇴적 질량은 시뮬레이션이 별도로 보유한다. */
export function surfaceCover(thin:number, grade:number, foot:number, sediment:number, gravel:number) {
  const steep = grade / (.32 + grade)
  const rock = thin * (.50 + .46 * steep) * (1 - .55 * foot)
  const debris = (1 - rock) * foot * unit(.24 + .43 * sediment + .45 * gravel) * (.42 + .58 * thin)
  return {rock, debris}
}

const fields = new WeakMap<ContinentalAtlas, ReturnType<typeof groundField>>()
function groundField(a:ContinentalAtlas) {
  const frame = structuralFrame(a.settings.seed)
  const foot = new Float32Array(a.elevation.length)
  const geo=a.geology!
  const thin=Float64Array.from(geo.coverDepthM,surfaceExposure)
  const sinDip=Float64Array.from(geo.dipDegrees,d=>Math.sin(d*Math.PI/180))
  const cosDip=Float64Array.from(geo.dipDegrees,d=>Math.cos(d*Math.PI/180))
  for (let i = 0; i < foot.length; i++) {
    if (a.marine[i]) continue
    const x = i % a.width, y = Math.floor(i / a.width)
    let above = 0, below = 0
    // 경사는 같아도 더 높은 사면이 가까운 기슭과 양옆이 낮은 마루는 다르게 덮인다.
    for (const [dx, dy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const near = regionCell(a,x+dx,y+dy)
      if (a.marine[near]) continue
      const dz = a.elevation[near] - a.elevation[i]
      above = Math.max(above, dz)
      below = Math.max(below, -dz)
    }
    foot[i] = unit(above * 3.6) * unit(.52 + (above - below) * 2)
  }
  return {frame,foot,thin,sinDip,cosDip}
}
export function outcropField(a:ContinentalAtlas) {
  let field = fields.get(a)
  if (!field) { field = groundField(a); fields.set(a,field) }
  return field
}

/** 경계의 만곡은 구면에 고정하고, 더 가까운 배율에서만 좁은 암상 접촉부를 분해한다. */
export function contactFraction(f:number, bend:number, resolved:number) {
  const t=unit(f+f*(1-f)*bend)
  const band=.47-.25*resolved
  const x=unit(.5+(t-.5)/(2*band))
  // 좁은 해안 육지의 마지막 표본도 서서히 사라지도록 약한 넓은 혼합을 남긴다.
  return .90*x*x*(3-2*x)+.10*f
}
export function contactBend(px:number,py:number,pz:number,seed:number) {
  // 대륙 격자 경계 양쪽에서 같은 암체가 이어지도록 경위도 대신 구면 좌표에서 변위를 읽는다.
  return regionNoise(px*72,py*72,pz*72,seed+947)*1.2+
    regionNoise(px*178,py*178,pz*178,seed+479)*.44
}

// 행성 지도에서 구별되는 것은 암체이고, 지역 지도에서는 여러 층·절리가 모인 암면까지 보인다.
// 각 값은 암종 순서대로 층면의 강도, 덩어리 면의 강도, 표면 고유색의 변동폭이다.
const faces = [
  [0, .85, 3], [.07, 1, 4], [.68, .54, 4], [.22, .68, 2],
  [1, .22, 5], [.48, .09, 2], [.76, .41, 3],
] as const
type Patch = ReturnType<typeof regionPatch>
type Grain = {bank:Float32Array; chips:Float32Array}
const tiles = new WeakMap<Float32Array, {atlas:ContinentalAtlas; normals:Float32Array; tile:ReturnType<typeof makeRockTile>}>()

function makeRockTile(a:ContinentalAtlas,p:Patch,grain:Grain) {
  const {left,top,width,density} = p.grid, geo = a.geology!
  const {frame,foot,thin,sinDip,cosDip} = outcropField(a)
  const samples = p.height.length
  // RGB는 피복률을 곱한 고유색, 4번째 값은 그 피복률이다. 법선과 고유색은 독립적으로 합성한다.
  const color = new Float32Array(samples*4), normal = new Float32Array(samples*2), bare = new Float32Array(samples)
  const ids = new Int32Array(4), weights = new Float64Array(4)
  const km = Math.PI*6371/(a.height*density)
  const layerDetail = unit((14-km)/10), blockDetail = unit((9-km)/6)
  const cosLon=Float64Array.from({length:width},(_,x)=>Math.cos(((left+x+.5)/(density*a.width)-.5)*TAU))
  const sinLon=Float64Array.from({length:width},(_,x)=>Math.sin(((left+x+.5)/(density*a.width)-.5)*TAU))
  for (let j=0; j<samples; j++) {
    if (p.waterKind[j]) continue
    const gx=(left+j%width+.5)/density, gy=(top+Math.floor(j/width)+.5)/density
    const bx=Math.floor(gx-.5), by=Math.floor(gy-.5), fx=gx-.5-bx, fy=gy-.5-by
    const lat=(.5-gy/a.height)*Math.PI
    const cl=Math.cos(lat), px=cl*cosLon[j%width], py=Math.sin(lat), pz=cl*sinLon[j%width]
    const warp=grain.bank[j], chip=grain.chips[j], height=p.height[j]
    const bend=3.7*(px*frame.bend[0]+py*frame.bend[1]+pz*frame.bend[2])+frame.phase
    const across=6371*(px*frame.normal[0]+py*frame.normal[1]+pz*frame.normal[2]+.19*Math.sin(bend))
    const grade=Math.hypot(p.normalEast[j]/Math.max(.2,Math.abs(cl)),p.normalNorth[j])
    const bendEast=contactBend(px,py,pz,a.detailSeed), bendSouth=contactBend(py,pz,px,a.detailSeed+29)
    const cx=contactFraction(fx,bendEast,layerDetail)
    const cy=contactFraction(fy,bendSouth*(cl<0?-1:1),layerDetail)
    let land=0, coarse=0, coarseLand=0
    for (let h=0; h<4; h++) {
      const id=regionCell(a,bx+h%2,by+(h>>1))
      const weight=(h%2?fx:1-fx)*(h<2?1-fy:fy)
      ids[h]=id; weights[h]=a.marine[id]?0:(h%2?cx:1-cx)*(h<2?1-cy:cy)
      land+=weights[h]
      if(!a.marine[id]){coarse+=weight*a.elevation[id];coarseLand+=weight}
    }
    if (land<.001) continue
    const toe=unit((coarse/Math.max(.001,coarseLand)-height)*3)
    // 하상과 물이 최근 덮었던 젖은 모래의 재질은 수리 단면이 결정한다.
    const apron=p.bank&&p.owner[j]>=0?unit((p.bank.floor[j]-.32)/.72):1
    const window=unit(.48+1.6*warp+.5*chip)
    const cut=Math.tanh(5*(warp+.52*chip)), crossCut=Math.tanh(5*(chip-.38*warp))
    const rubble=blockDetail*Math.round(3*(warp+.55*chip))*2
    const k=j*4
    for (let h=0; h<4; h++) {
      if (!weights[h]) continue
      const id=ids[h], type=geo.lithology[id], rock=lithologies[type], weight=weights[h]/land*apron
      const position=unit(foot[id]+toe*(1-foot[id]))
      const mantle=surfaceCover(thin[id],grade,position,a.sediment[id],rock.gravel)
      const face=weight*mantle.rock, debris=weight*mantle.debris
      const [bedded,blocky,contrast]=faces[type]
      // 층의 교선은 주향으로 이어지고 경사각과 지형 고도에 따라 굽는다.
      const phase=TAU*(across*sinDip[id]+height*4.8*cosDip[id])/20 + warp*1.8
      const ledge=Math.cos(phase+.62*Math.sin(phase*.57))
      const bedFace=bedded*ledge*window*layerDetail
      const block=blocky*blockDetail*(.45+.55*geo.fracture[id])
      const along=block*crossCut, acrossStrike=bedFace+block*cut
      const east=geo.strikeEast[id], north=geo.strikeNorth[id]
      normal[2*j]+=face*(along*east-acrossStrike*north)
      normal[2*j+1]+=face*(along*north+acrossStrike*east)
      const tone=contrast*(bedFace+.5*block*cut)
      const total=face+debris
      color[k]+=face*(rock.rgb[0]+tone)+debris*(.60*rock.rgb[0]+.40*163+rubble)
      color[k+1]+=face*(rock.rgb[1]+tone)+debris*(.60*rock.rgb[1]+.40*145+rubble)
      color[k+2]+=face*(rock.rgb[2]+tone)+debris*(.60*rock.rgb[2]+.40*123+rubble)
      color[k+3]+=total; bare[j]+=face
    }
  }
  return {color, normal, bare}
}
export function rockTile(a:ContinentalAtlas,p:Patch,grain:Grain) {
  const saved=tiles.get(p.height)
  if(saved?.atlas===a&&saved.normals===p.normalEast)return saved.tile
  const tile=makeRockTile(a,p,grain)
  tiles.set(p.height,{atlas:a,normals:p.normalEast,tile})
  return tile
}
