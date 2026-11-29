// 나무·관목·초본 원화의 계절 상태. 원화 픽셀의 명암 순위로 계절 팔레트를 고르고,
// 개체마다 시기·색을 달리해 숲 전체가 한꺼번에 같은 색이 되지 않게 한다.
// 위상 0은 북반구 춘분(남반구는 반년 이동), 0.25는 하지다. 하지 무렵에는 원화 색을 그대로 쓴다.

type Season={phase:number;strength:number;dryness:number}
type Climate={warmC:number;coldC:number;moisture:number}
type RGB=readonly [number,number,number]

const unit=(v:number)=>Math.max(0,Math.min(1,v))
const smooth=(t:number)=>t*t*(3-2*t)
const rise=(x:number,a:number,b:number)=>smooth(unit((x-a)/(b-a)))
const wrap=(v:number)=>((v%1)+1)%1

/** 잎 습성. 상록, 활엽 낙엽, 낙엽송, 건기 낙엽, 지상부가 마르는 초본. */
export type LeafHabit='evergreen'|'deciduous'|'larch'|'drought'|'herb'

/** 온대 숲의 활엽·낙엽송 비중. 여름이 따뜻한 온대에서 높고, 서늘한 여름의 침엽수림·열대 우림에서는 0이다. */
export function deciduousShare(env:string,c:Climate){
  const warmSummer=rise(c.warmC,15.2,19.6),winter=rise(-c.coldC,-14,4)
  if(env==='olympic')return .56*warmSummer*(1-.6*rise(c.coldC,13,18))
  if(env==='patagonia')return .30+.34*warmSummer
  // 대륙성 냉대림은 낙엽송이 섞인다.
  if(env==='taiga')return .45*rise(-c.coldC,8,24)
  if(env==='bog')return .20+.30*warmSummer
  if(env==='mangrove'||env==='danum')return 0
  return .25*warmSummer*(.4+.6*winter)
}

/** 원화 종류·서식지·기후에서 개체의 습성을 고른다. roll은 개체 고유 난수다. */
export function leafHabit(key:string,kind:string,c:Climate,roll:number):LeafHabit{
  const env=key.slice(0,key.indexOf('/'))
  const share=deciduousShare(env==='ford'?'olympic':env==='canopy'?'danum':env,c)
  if(kind==='mat'||kind==='water'||kind==='submerged'||kind==='kelp'||kind==='mangrove'||kind==='vine'||kind==='trunk')return 'evergreen'
  if(key==='ford/spruce'||key==='ford/sapling'||env==='krummholz')return 'evergreen'
  if(env==='satara'&&kind==='tree')return 'drought'
  if(env==='mojave'||env==='fynbos'||env==='foredune'&&kind==='shrub')return 'drought'
  if(kind==='tree')return roll<share?env==='patagonia'?'deciduous':'larch':'evergreen'
  if(kind==='grass'||kind==='reed'||kind==='forb'||kind==='succulent')return 'herb'
  if(kind==='fern')return roll<.45?'herb':'evergreen'
  if(kind==='dwarf')return env==='svalbard'?'deciduous':'evergreen'
  if(env==='danum'||env==='lava'&&c.warmC>26)return 'evergreen'
  // 숲 하층 관목·어린 활엽수는 대부분 낙엽성이다. 서늘한 여름의 침엽수림 관목도 낙엽성(블루베리·버드나무)이 많다.
  return roll<.18+.62*Math.max(share,rise(-c.coldC,-12,6)*.7)?'deciduous':'evergreen'
}

/** 원화 위에 칠할 계절 상태. 모든 값은 0~1, 하지 무렵 기본값은 {leaf:1, turn:0, flush:0, dry:0}. */
export type LeafState={leaf:number;turn:number;flush:number;dry:number;palette:number;bare:number;straw:number}
export const summerLeaf:LeafState={leaf:1,turn:0,flush:0,dry:0,palette:0,bare:0,straw:0}

/**
 * 개체 시기와 색. jitter와 tint는 개체 고유 난수다. 서늘한 곳은 일찍 물든다.
 * strength가 작은 열대·해양성 지점에서는 변화가 줄어든다.
 */
export function leafState(habit:LeafHabit,season:Season|undefined,climate:Climate,jitter:number,tint:number):LeafState{
  if(!season||habit==='evergreen')return evergreenState(habit,season)
  const amp=rise(season.strength,.22,.55)
  const early=Math.max(-.02,Math.min(.03,(16.5-climate.warmC)*.004))
  const p=wrap(season.phase+early+(jitter-.5)*.06)
  if(habit==='drought'){
    // 건기 갈변: 해가 낮은 반년의 건기에 건조한 곳일수록 잎이 올리브·황갈로 바래고 일부가 진다.
    const dry=dryShare(season,p)
    return {leaf:1-.42*dry,turn:0,flush:0,dry,palette:0,bare:.6*dry,straw:0}
  }
  // 가을 물들기(위상 .47~.60), 낙엽(.59~.72), 겨울 맨가지, 봄 새잎(.00~.11)과 연두(~.20까지).
  const winter=p>.5
  const turn=winter?rise(p,.47,.60):0
  const fall=winter?rise(p,.585,.72):1-rise(p,.005,.115)
  const flush=winter?0:(1-rise(p,.08,.20))*rise(p,.0,.07)
  if(habit==='herb'){
    // 초본·갈대는 가을에 짚빛으로 마르고 겨울에는 일부만 선 채 남는다.
    const straw=winter?rise(p,.45,.62):1-rise(p,.04,.15)
    const down=winter?rise(p,.64,.80):1-rise(p,.02,.12)
    return {leaf:1-.55*down*amp,turn:0,flush:flush*amp,dry:0,palette:tint<.5?0:1,bare:0,straw:straw*amp}
  }
  // 낙엽송은 황금·노랑·호박색, 활엽은 노랑·주황·빨강·적갈을 개체별로 고른다.
  const palette=habit==='larch'?tint<.55?4:tint<.85?0:1:tint<.42?0:tint<.70?1:tint<.88?2:3
  return {leaf:1-fall*amp,turn:turn*amp,flush:flush*amp,dry:0,palette,bare:fall*amp,straw:0}
}
function evergreenState(habit:LeafHabit,season:Season|undefined):LeafState{
  if(!season||habit!=='evergreen')return summerLeaf
  // 상록수는 봄에 새순 끝만 밝아진다.
  const p=wrap(season.phase),amp=rise(season.strength,.22,.55)
  const flush=p<.5?(1-rise(p,.10,.20))*rise(p,.03,.09)*.45*amp:0
  return flush>0?{...summerLeaf,flush}:summerLeaf
}

/** 캐시 키용 양자화. 같은 단계의 개체는 같은 칠한 원화를 공유한다. */
export function quantizeLeaf(s:LeafState):LeafState{
  const q=(v:number,n:number)=>Math.round(v*n)/n
  return {leaf:q(s.leaf,10),turn:q(s.turn,8),flush:q(s.flush,4),dry:q(s.dry,4),palette:s.palette,bare:q(s.bare,4),straw:q(s.straw,6)}
}
export const leafKey=(s:LeafState)=>s.leaf===1&&s.turn===0&&s.flush===0&&s.dry===0&&s.straw===0?'':
  [s.leaf,s.turn,s.flush,s.dry,s.palette,s.bare,s.straw].join(',')

// 어두운 그늘 → 밝은 잎끝 4단. 픽셀 명암 순위로 고른다.
const autumn:readonly (readonly RGB[])[]=[
  [[98,74,28],[152,114,36],[196,156,52],[228,198,98]], // 노랑: 자작·사시나무
  [[106,54,26],[162,88,34],[206,126,46],[232,168,84]], // 주황: 단풍
  [[88,32,28],[138,46,36],[180,64,44],[212,106,72]], // 빨강: 덩굴단풍·블루베리
  [[84,54,32],[124,80,42],[160,108,58],[190,142,86]], // 적갈: 참나무·너도밤나무
  [[104,82,34],[158,122,44],[200,162,64],[224,194,110]], // 낙엽송 황금
]
const fresh:readonly RGB[]=[[72,104,42],[110,146,54],[148,182,72],[186,212,112]]
const drySpell:readonly RGB[]=[[94,86,54],[130,116,68],[164,148,88],[194,178,114]]
const strawRamp:readonly (readonly RGB[])[]=[
  [[96,84,58],[138,120,80],[176,156,106],[206,188,140]], // 마른 풀·갈대
  [[104,70,46],[146,100,62],[182,134,84],[208,168,116]], // 적갈 초본
]
const twig:readonly RGB[]=[[80,68,64],[96,84,78],[114,102,94],[132,120,108]]

type Pigment={cls:Uint8Array;rank:Float32Array;order:Float32Array;twig:Uint8Array}
const pigments=new WeakMap<object,Pigment>()

function hash(x:number,y:number,seed:number){
  let h=Math.imul(x^seed,374761393)+Math.imul(y,668265263)
  h=Math.imul(h^(h>>>13),1274126177)
  return ((h^(h>>>16))>>>0)/4294967296
}
function blob(x:number,y:number,cell:number,seed:number){
  const gx=x/cell,gy=y/cell,ix=Math.floor(gx),iy=Math.floor(gy),u=smooth(gx-ix),v=smooth(gy-iy)
  const a=hash(ix,iy,seed),b=hash(ix+1,iy,seed),c=hash(ix,iy+1,seed),d=hash(ix+1,iy+1,seed)
  return (a+(b-a)*u)*(1-v)+(c+(d-c)*u)*v
}

// 공용 원화 팔레트의 색 계열로 분류한다. 녹색은 잎, 크림·분홍은 꽃, 올리브·황갈은 관목 잎(교목에서는 회갈 줄기),
// 짙은 갈색·자주 지의류는 목질이다.
function pixelClass(r:number,g:number,b:number,tree:boolean){
  const l=(r+2*g+b)/4,chroma=Math.max(r,g,b)-Math.min(r,g,b)
  if(g>=r+3&&g>=b-2)return 1
  if(l>=170&&chroma<70)return 2
  if(r-g>=40&&l>100)return 2
  if(l>=110&&g-b>=30)return 1
  if(g-b>=12&&r-g<=20&&l>=78)return tree&&l<140?0:1
  return 0
}

/**
 * 원화별 픽셀 분류(0 목질, 1 잎, 2 꽃·밝은 끝), 잎 명암 순위, 물듦·낙엽 순서, 맨가지로 남는 잎 픽셀.
 * 순서는 4~5 px 덩어리 잡음과 높이를 섞어 위·바깥 잎부터 덩어리로 물들고 진다.
 */
export function leafPigment(sprite:{kind:string;width:number;height:number;ay:number;color:Uint8ClampedArray;occupied:Uint32Array}):Pigment{
  const cached=pigments.get(sprite)
  if(cached)return cached
  const {width,height,color,occupied}=sprite,n=width*height
  const cls=new Uint8Array(n),rank=new Float32Array(n),order=new Float32Array(n),keep=new Uint8Array(n)
  const leaves:number[]=[],luma=new Float32Array(n)
  for(const i of occupied){
    const r=color[i*4],g=color[i*4+1],b=color[i*4+2],l=(r+2*g+b)/4
    luma[i]=l
    cls[i]=pixelClass(r,g,b,sprite.kind==='tree')
    if(cls[i])leaves.push(i)
  }
  // 줄기 위 이끼 점은 잎이 아니다. 좌우가 목질인 잎 픽셀은 목질로 돌린다.
  for(let k=leaves.length-1;k>=0;k--){
    const i=leaves[k],x=i%width,side=(dx:number)=>x+dx>=0&&x+dx<width&&color[(i+dx)*4+3]>8&&cls[i+dx]===0
    const vert=(d:number)=>i+d>=0&&i+d<n&&color[(i+d)*4+3]>8&&cls[i+d]===0
    if(side(-1)&&side(1)||vert(-width)&&vert(width)&&(side(-1)||side(1))){cls[i]=0;leaves.splice(k,1)}
  }
  leaves.sort((a,b)=>luma[a]-luma[b])
  leaves.forEach((i,k)=>{rank[i]=leaves.length>1?k/(leaves.length-1):.5})
  const salt=width*131+height*17
  for(const i of leaves){
    const x=i%width,y=Math.floor(i/width)
    const top=1-Math.max(0,Math.min(1,y/Math.max(1,sprite.ay)))
    order[i]=Math.max(0,Math.min(1,.62*blob(x,y,4.5,salt)+.30*(1-top)+.08*hash(x,y,salt+7)+.06*rank[i]-.04))
    // 맨가지: 잎 층 아랫면(아래가 비었거나 목질)의 픽셀이 가지 선으로, 줄기 옆 잎은 잔가지로 남는다.
    const solid=(xx:number,yy:number)=>xx>=0&&yy>=0&&xx<width&&yy<height&&color[(yy*width+xx)*4+3]>8
    const below=!solid(x,y+1)||cls[(y+1)*width+x]===0
    const nearWood=[[1,0],[-1,0]].some(([dx,dy])=>solid(x+dx,y+dy)&&cls[(y+dy)*width+x+dx]===0)
    // 잔가지 덩어리는 3 px 결로 뭉쳐 소금·후추 같은 점이 되지 않게 한다.
    keep[i]=Number(below&&hash(x,y,salt+11)<.8||nearWood||blob(x,y,3.2,salt+17)>.47)
  }
  const result={cls,rank,order,twig:keep}
  pigments.set(sprite,result)
  return result
}

/**
 * 원화 픽셀 i의 계절 고유색을 out에 쓴다. 잎이 진 픽셀은 false(투명)를 돌려준다.
 * woody가 참이면 진 잎 자리 일부가 맨가지 색으로 남는다.
 */
export function seasonalPixel(out:Float32Array,color:Uint8ClampedArray,pig:Pigment,i:number,s:LeafState,woody:boolean){
  const j=i*4
  let r=color[j],g=color[j+1],b=color[j+2]
  const cls=pig.cls[i]
  out[0]=r;out[1]=g;out[2]=b
  if(cls===0)return true
  const rank=pig.rank[i],order=pig.order[i],step=Math.min(3,Math.floor(rank*4))
  // 낙엽: 먼저 물든 덩어리부터 진다.
  if(order<1-s.leaf-1e-6){
    if(!woody||!pig.twig[i]||s.bare<=0)return false
    const t=twig[step]
    out[0]=t[0];out[1]=t[1];out[2]=t[2]
    return true
  }
  if(cls===2&&(s.turn>0||s.straw>0||s.dry>0)){
    // 꽃은 물들기 시작하면 잎과 같은 계열로 바뀐다.
    r=r*.55+40;g=g*.75+20;b=b*.55+12
  }
  if(s.flush>0){
    const f=fresh[step],w=s.flush*(cls===2?.3:.72)
    r+=(f[0]-r)*w;g+=(f[1]-g)*w;b+=(f[2]-b)*w
  }
  if(s.turn>0){
    // 물듦 경계는 반쯤 물든 황록 한 단계를 거쳐 픽셀 덩어리로 끊긴다.
    const t=Math.max(0,Math.min(1,(s.turn*1.25-order)/.22))
    const w=t>=.67?1:t>=.2?.5:0
    if(w>0){
      const a=autumn[s.palette][step]
      r+=(a[0]-r)*w;g+=(a[1]-g)*w;b+=(a[2]-b)*w
    }
  }
  if(s.straw>0){
    const t=Math.max(0,Math.min(1,(s.straw*1.3-order*.6)/.4))
    const w=t>=.67?1:t>=.2?.55:0
    if(w>0){
      const a=strawRamp[s.palette][step]
      r+=(a[0]-r)*w;g+=(a[1]-g)*w;b+=(a[2]-b)*w
    }
  }
  if(s.dry>0){
    const d=drySpell[step],w=s.dry*(order<.55?.78:.45)
    r+=(d[0]-r)*w;g+=(d[1]-g)*w;b+=(d[2]-b)*w
  }
  out[0]=r;out[1]=g;out[2]=b
  return true
}

/** 건기 비중. 토양 수분은 연중 추세가 섞여 있어 건조도는 진폭에만 쓰고, 시기는 해가 낮은 반년(위상 .75 정점)을 따른다. */
function dryShare(season:Season,p:number){
  return rise(season.dryness,.50,.86)*(1+Math.cos(2*Math.PI*(p-.75)))/2
}

/** 지면 낙엽층·마른 풀 비중. 가을 낙엽부터 봄 새 풀이 덮을 때까지 남는다. */
export function groundSeason(season:Season|undefined){
  if(!season)return {litter:0,straw:0,flush:0,dry:0}
  const p=wrap(season.phase),amp=rise(season.strength,.22,.55)
  const litter=(p>.5?rise(p,.515,.64):1-rise(p,.08,.20))*amp
  const straw=(p>.5?rise(p,.46,.64):1-rise(p,.07,.19))*amp
  const flush=p<.5?(1-rise(p,.10,.20))*rise(p,.02,.09)*amp:0
  return {litter,straw,flush,dry:dryShare(season,p)}
}
