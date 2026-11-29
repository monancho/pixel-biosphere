import colorUrl from '../art/field-plants-color.png?inline'
import mapsUrl from '../art/field-plants-maps.png?inline'
import regions from '../art/field-plants.json'
import {kelpSprite} from '../art/field-kelp.ts'
import {canopyMargin,canopyProjection,canopyVolume,crownSilhouette,type CanopyTree} from './field-canopy.ts'
import {canopyGaps} from './field-canopy-gap.ts'
import {fieldEcotone,mangroveEstablishment,type FieldEcotone} from './field-ecotone.ts'
import {foliageLamp,grassGrowth,shadeTissue} from './field-foliage.ts'
import {leafHabit,leafKey,leafPigment,leafState,quantizeLeaf,seasonalPixel,summerLeaf,type LeafState} from './field-leaf-season.ts'
import {normalRiverStageM,type ApronBank,type BankSampler} from '../core/field-bank.ts'
import type {FieldBiome, FieldGround, FieldLight, FieldPlants, FieldSite} from './field-types.ts'
import {sharedGroundCover,type GroundCoverSample} from './field-ground.ts'
import {sharedMire} from './field-mire.ts'
import {renderCanvas,renderContext,type RenderCanvas,type RenderContext} from './render-canvas.ts'

// 이 모듈의 픽셀 좌표는 모두 뿌리 기준이다. 화면 밖 뿌리도 같은 군락에서 가져온다.
const clamp = (value:number, low=0, high=1) => Math.max(low, Math.min(high, value))
const modulo = (value:number, period:number) => ((value % period) + period) % period
const tau = Math.PI * 2
const halo = 220

function random(x:number, y:number, seed:number) {
  let bits = Math.imul(x ^ seed, 374761393) + Math.imul(y, 668265263)
  bits = Math.imul(bits ^ (bits >>> 13), 1274126177)
  return ((bits ^ (bits >>> 16)) >>> 0) / 4294967296
}

function patch(site:FieldSite, x:number, y:number, spacing:number, salt:number) {
  const columns = Math.max(1, Math.round(site.worldWidth / spacing))
  const gx = site.wrapX(x) * columns / site.worldWidth, gy = y / spacing
  const cx = Math.floor(gx), cy = Math.floor(gy)
  const fx = gx-cx, fy = gy-cy, dx = fx*fx*(3-2*fx), dy = fy*fy*(3-2*fy)
  const point = (a:number, b:number) => random(modulo(a, columns), b, site.seed ^ salt)
  const upper = point(cx,cy)*(1-dx) + point(cx+1,cy)*dx
  return upper*(1-dy) + (point(cx,cy+1)*(1-dx)+point(cx+1,cy+1)*dx)*dy
}

async function readAtlas(url:string) {
  if(typeof document==='undefined'){
    const response=await fetch(url)
    if(!response.ok)throw Error('식물 원화를 불러오지 못했습니다.')
    const image=await createImageBitmap(await response.blob())
    try {
      const ctx=new OffscreenCanvas(image.width,image.height).getContext('2d',{willReadFrequently:true})!
      ctx.drawImage(image,0,0)
      return ctx.getImageData(0,0,image.width,image.height)
    } finally {
      image.close()
    }
  }
  const image = new Image()
  image.src=url
  await image.decode()
  const ctx=renderContext(renderCanvas(image.width,image.height),{willReadFrequently:true})
  ctx.drawImage(image,0,0)
  return ctx.getImageData(0,0,image.width,image.height)
}

type Sprite={
  key:string; kind:string; width:number; height:number; ax:number; ay:number
  color:Uint8ClampedArray; normals:Float32Array; flex:Uint8Array
  tissue:Uint8Array; shade:Uint8Array; occupied:Uint32Array
}
type Atlas=Map<string,Sprite>
let atlasPromise:Promise<Atlas> | undefined

async function decodePlants() {
  const [colors,maps] = await Promise.all([readAtlas(colorUrl),readAtlas(mapsUrl)])
  const atlas:Atlas=new Map()
  const plane=maps.width*colors.height*4
  for (const [key,rect] of Object.entries(regions)) {
    const [kind,left,top,width,height,ax,ay]=rect as [string,number,number,number,number,number,number]
    const count=width*height, rgba=new Uint8ClampedArray(count*4), normals=new Float32Array(count*3)
    const tissue=new Uint8Array(count), shade=new Uint8Array(count), flex=new Uint8Array(count)
    const occupied:number[]=[]
    for(let y=0;y<height;y++) {
      for(let x=0;x<width;x++) {
        const i=y*width+x, j=((top+y)*maps.width+left+x)*4
        if(colors.data[j+3]<8) continue
        rgba.set(colors.data.subarray(j,j+4),i*4)
        occupied.push(i)
        normals[i*3]=(maps.data[j]-127.5)/127.5
        normals[i*3+1]=(maps.data[j+1]-127.5)/127.5
        normals[i*3+2]=(maps.data[j+plane+2]-127.5)/127.5
        tissue[i]=maps.data[j+plane]
        shade[i]=maps.data[j+plane+1]
        // 원화에서 목질부와 뿌리를 고정한다. 같은 높이의 옆 가지 끝은 독립적으로 휜다.
        const above=clamp((ay-y)/Math.max(3,height*.20))
        flex[i]=Math.round(3*above*maps.data[j+2]/255*clamp((tissue[i]-48)/116))
      }
    }
    atlas.set(key,{key,kind,width,height,ax,ay,color:rgba,normals,tissue,shade,flex,occupied:new Uint32Array(occupied)})
  }
  for(let age=0;age<3;age++) for(let form=0;form<2;form++){
    const kelp=kelpSprite(age,form)
    const flex=new Uint8Array(kelp.width*kelp.height)
    for(const i of kelp.occupied)flex[i]=Math.round(3*kelp.motion[Math.floor(i/kelp.width)])
    atlas.set(kelp.key,{...kelp,flex})
  }
  return atlas
}

type Layers = readonly [number[], number[], number[]]
// 각 행은 같은 서식지의 수관·중간층·지표층 원화 번호다. 한 종의 세 원화는 어린 개체/성체/군락이다.
const flora:Record<string,{slots:Layers;density:[number,number,number];grass:number}>={
  olympic:{slots:[[0],[1],[2,1]],density:[.84,.89,.79],grass:.46},
  taiga:{slots:[[0],[1],[2]],density:[.87,.75,.71],grass:.34},
  danum:{slots:[[0],[2],[2]],density:[.85,.62,.35],grass:.22},
  patagonia:{slots:[[0],[1],[2]],density:[.78,.78,.65],grass:.39},
  svalbard:{slots:[[],[0],[1,2]],density:[0,.36,.41],grass:.19},
  rainier:{slots:[[],[1,2],[0,1,2]],density:[0,.64,.86],grass:.80},
  bog:{slots:[[],[1],[0,2]],density:[0,.64,.83],grass:.65},
  upo:{slots:[[],[0],[0]],density:[0,.62,.32],grass:.63},
  saltmarsh:{slots:[[],[0],[1,2]],density:[0,.71,.76],grass:.69},
  mangrove:{slots:[[0,1,2],[1,2],[]],density:[.83,.48,0],grass:.17},
  foredune:{slots:[[],[2],[0,1]],density:[0,.35,.46],grass:.47},
  seagrass:{slots:[[],[],[]],density:[0,0,0],grass:0},
  kelp:{slots:[[],[],[]],density:[0,0,0],grass:0},
  mojave:{slots:[[],[0,1,2],[0,2]],density:[0,.34,.18],grass:.059},
  satara:{slots:[[0],[],[1,2]],density:[.36,0,.73],grass:.81},
  fynbos:{slots:[[],[0,1],[2,1]],density:[0,.78,.57],grass:.49},
  meadow:{slots:[[],[1],[1,2]],density:[0,.37,.59],grass:.88},
  rocky:{slots:[[],[1],[2]],density:[0,.10,.18],grass:.08},
  inlandsand:{slots:[[],[],[1,2]],density:[0,0,.22],grass:.22},
  lava:{slots:[[],[1],[0,2]],density:[0,.30,.40],grass:.13},
  karst:{slots:[[],[],[]],density:[0,0,0],grass:.20},
  saltflat:{slots:[[],[],[]],density:[0,0,0],grass:.045},
  polarbare:{slots:[[],[],[]],density:[0,0,0],grass:0},
  snow:{slots:[[],[],[]],density:[0,0,0],grass:.01},
  deep:{slots:[[],[],[]],density:[0,0,0],grass:0}
}
// 교목 군락 장에 더하는 지면 그늘 덩어리 비중.
const GROVE_INFILL=.55
const forest = (env:string) => env==='taiga' || env==='olympic' || env==='patagonia'

function chooseEnvironment(b:FieldBiome, roll:number) {
  // 해안·하천의 광학 수심은 지형 혼합과 별도로 뿌리의 침수 가능성을 결정한다.
  let sum=0
  for(const value of b.biomeBlend) sum+=Math.max(0,value.weight)
  let t=roll*sum
  for(const value of b.biomeBlend) {
    t-=Math.max(0,value.weight)
    if(t<0 && flora[value.env]) return value.env
  }
  return flora[b.env] ? b.env : 'rainier'
}

type Planted={sprite:Sprite;x:number;y:number;worldX:number;flip:boolean;scale:number;phase:number;windPhase:number;water:number;wet:'land'|'bed'|'emergent'|'float';rank:number;flowX:number;flowY:number;reach:number;lower:number;upper:number;sky:number;leaf:LeafState;leafId:string}
type Blade={x:number;y:number;worldX:number;length:number;rootLength:number;lean:number;tone:number;phase:number;windPhase:number;stride:number;submerged:number;cover:number;sky:number;growth:ReturnType<typeof grassGrowth>;colors:Map<number,[string,string]>}
type DrawOrder=({plant:Planted;grass?:undefined}|{grass:Blade;plant?:undefined})[]

function lattice(site:FieldSite,w:number,h:number,spacing:number,salt:number,reach:number,
  visit:(x:number,y:number,worldX:number,worldY:number,pick:(n:number)=>number)=>void) {
  const cols=Math.max(1,Math.round(site.worldWidth/spacing)), pitch=site.worldWidth/cols
  const y0=Math.max(0,Math.floor((site.originY-reach)/spacing))
  const y1=Math.min(Math.ceil(site.worldHeight/spacing)-1,Math.floor((site.originY+h+reach)/spacing))
  const x0=Math.floor((site.originX-reach)/pitch),x1=Math.floor((site.originX+w+reach)/pitch)
  for(let j=y0;j<=y1;j++) for(let i=x0;i<=x1;i++) {
    const col=modulo(i,cols)
    const pick=(n:number)=>random(col,j,site.seed ^ Math.imul(salt+n,2654435761))
    const px=Math.floor((i+.055+.89*pick(1))*pitch), py=Math.floor((j+.055+.89*pick(2))*spacing)
    if(py>=site.worldHeight)continue
    visit(px-site.originX,py-site.originY,site.wrapX(px),py,pick)
  }
}

function originalFord(env:string, layer:number, age:number, pick:number) {
  if(!forest(env)) return ''
  const threshold=env==='taiga'?.83:env==='olympic'?.44:.21
  if(pick>=threshold)return ''
  if(layer===0) return age===0?'sapling':age===1?'spruce':''
  if(layer===1) return age===0?'brushlet':'brush'
  return age===0?'mosslet':'moss'
}

function ecotoneFlora(edge:FieldEcotone,woodyRoll:number,cold:number){
  if(edge.kind==='tidal')return woodyRoll<edge.woodland?'mangrove':'upo'
  return woodyRoll<edge.woodland?(cold<0?'taiga':'patagonia'):'rainier'
}

function buildPopulation(site:FieldSite,atlas:Atlas,w:number,h:number) {
  const plants:Planted[]=[], blades:Blade[]=[],outer:Planted[]=[]
  // 물에 잠기지 않은 습지의 젖은 골·마른 둔덕, 그리고 큰 수관·덤불 군락과 빈터. 지면과 같은 세계 좌표 함수다.
  const mireAt=sharedMire(site.worldWidth,site.seed),dryMire={hollow:0,core:0,hummock:0}
  const coverAt=sharedGroundCover(site.worldWidth,site.seed)
  const mc:GroundCoverSample={grove:0,glade:1,trail:0,mosaic:0,mosaicKind:0}
  const mire=(b:FieldBiome,wx:number,wy:number)=>{
    if(b.depth>.006)return dryMire
    const m=mireAt(wx,wy,b,false)
    return m.share>0?{hollow:m.hollow,core:m.core,hummock:m.hummock}:dryMire
  }
  // 경도를 한 바퀴 돌면 같은 위상이다. 이웃한 나무와 풀도 같은 돌풍을 받는다.
  const windX=tau*Math.round(site.worldWidth/280)/site.worldWidth
  const windPhase=(wx:number,wy:number)=>wx*windX-wy*.018+(site.seed%461)*.05
  function nearLand(x:number,y:number,range:number) {
    return [[range,0],[-range,0],[0,range],[0,-range]].some(([dx,dy])=>site.sample(site.wrapX(x+dx),y+dy).depth<=.002)
  }
  // 개체의 잎 습성과 계절 상태. 물속·물 위 식물과 계절 입력이 없는 화면은 원화 색 그대로다.
  // 계절은 세계 정렬 32 px 칸마다 한 번 읽는다(칸 안의 위상 차이는 개체 시기 난수보다 작다). 기후는 뿌리 표본을 쓴다.
  const seasons=new Map<number,ReturnType<NonNullable<FieldSite['seasonAt']>>>()
  function foliage(sprite:Sprite,wx:number,wy:number,wet:Planted['wet'],pick:(n:number)=>number,climate:FieldBiome['site']){
    if(wet==='bed'||wet==='float'||!site.seasonAt)return {leaf:summerLeaf,leafId:''}
    const cx=Math.floor(wx/32),cy=Math.floor(wy/32),key=cy*65536+cx
    let season=seasons.get(key)
    if(!season){season=site.seasonAt(site.wrapX(cx*32+16),Math.min(site.worldHeight-1,cy*32+16));seasons.set(key,season)}
    const leaf=quantizeLeaf(leafState(leafHabit(sprite.key,sprite.kind,climate,pick(141)),season,climate,pick(142),pick(143)))
    return {leaf,leafId:leafKey(leaf)}
  }
  function plant(key:string,x:number,y:number,wx:number,scale:number,wet:Planted['wet'],depth:number,pick:(n:number)=>number,
    climate:FieldBiome['site'],flowX=0,flowY=0,waterPhase?:number,reach=65) {
    const sprite=atlas.get(key)
    if(!sprite)return
    // 단계별 최근접 확대. 줄기와 지면 접점은 항상 같은 세계 픽셀에 고정한다.
    const flip=sprite.kind==='kelp'&&Math.abs(flowX)>.22?flowX<0:pick(45)<.5
    const outside=x< -reach-42||x>w+reach+42||y< -reach-42||y>h+reach+42
    const population=outside?outer:plants
    population.push({sprite,x,y,worldX:wx,scale:Math.round(scale*24)/24,flip,phase:waterPhase??pick(46)*tau,
      wet,water:depth,windPhase:windPhase(wx,y+site.originY),rank:pick(47),flowX,flowY,reach,lower:0,upper:0,sky:-1,
      ...foliage(sprite,wx,y+site.originY,wet,pick,climate)})
  }
  for(const layer of [0,1,2] as const) {
    const pitch=[41,26,18][layer],reach=[halo,80,45][layer]
    lattice(site,w,h,pitch,11+layer*71,reach+(layer<2?canopyMargin:0),(x,y,wx,wy,r)=>{
      const b=site.sample(wx,wy),edge=fieldEcotone(site,b,wx,wy)
      const local=edge&&r(87)<edge.weight?edge:undefined
      const bog=mire(b,wx,wy)
      let env=local?ecotoneFlora(local,r(88),b.site.coldC):chooseEnvironment(b,r(3))
      // 젖은 골에는 건조지 초본 대신 이탄·담수 습지 군락이 뿌리내린다.
      if(!local&&bog.hollow>.4&&env!=='bog'&&env!=='upo'&&r(89)<bog.hollow)env=r(90)<.62?'bog':'upo'
      const rule=flora[env]
      const slots=rule.slots[layer]
      const tidalRoot=env==='mangrove'&&b.water==='sea'&&b.tidalBedM!==undefined&&b.tidalLowM!==undefined
      if(!slots.length || !tidalRoot&&b.depth>(env==='mangrove'?.34:env==='upo'||env==='saltmarsh'?.17:.006))return
      const group=patch(site,wx,wy,36,75)
      const gcover=coverAt(wx,wy,mc)
      const openPlain=env==='fynbos'||env==='satara'||env==='meadow'||env==='rainier'
      let cover=0
      if(layer===0){
        // 교목은 6fabb75의 숲 군락 장을 그대로 따른다(여울 원화의 물가 침엽수 보존).
        // 지면 그늘 덩어리(grove) 깊은 곳에는 낮은 확률로 나무를 더해 그늘과 수관이 어긋나지 않게 한다.
        const stand=clamp((patch(site,wx,wy,91,51)*.58+group*.42-.18)*1.58,.03,1)
        cover=Math.max(stand,GROVE_INFILL*clamp((gcover.grove*.74+group*.26-.14)*1.48,.02,1))
      }else if(layer===1){
        // 초지·관목지는 덤불이 덩어리로 뭉치고 빈터가 트이도록(듀랑고 초지), 숲 하층은 수관 가장자리를 감싼다.
        cover=openPlain
          ?clamp((gcover.grove*.78+group*.22-.18)*1.72,.02,1)
          :clamp((gcover.grove*.64+group*.36-.16)*1.55,.04,1)
      }else{
        // 지표층: 숲에서는 그늘 이끼·양치, 초지·물가에서는 양지 풀 포기·야생화 군락이 카펫 위를 채운다.
        cover=openPlain||env==='upo'
          ?clamp((.35+.55*gcover.glade)*(.55+.65*group),.08,1)
          :clamp((.32+.58*gcover.grove)*(.55+.65*group),.08,1)
      }
      const s=b.site
      const timberline=2130+clamp((s.annualC+8)/33)*1450
      let habitat=env==='lava'?clamp(.28+.85*s.coverM):1
      if(env==='mangrove'){
        habitat*=mangroveEstablishment(b)
        if(!habitat)return
      }
      if(b.riverBank){
        const bank=b.riverBank,woody=layer===0
        habitat*=1-(woody?.96:.64)*clamp(Math.max(bank.gravel,bank.cut)*(1-bank.stable))
      }
      if(layer===0){
        if(local?.kind!=='alpine'){
          habitat*=clamp((s.warmC-5.5)/7)*clamp((timberline+180-s.elevationM)/470)*(1-clamp((s.snow-.35)/.50))
        }
        if(env!=='mangrove'){
          const tidalCover=b.biomeBlend.reduce((v,m)=>v+(['saltmarsh','mangrove','seagrass','kelp'].includes(m.env)?m.weight:0),0)
          habitat*=1-clamp(Math.max(s.tide*1.18,tidalCover*2.6))
        }
      }
      if(b.depth>.002 && (env==='upo'||env==='saltmarsh')) {
        const river=b.water==='stream',bankDistance=river?11:23
        if(b.depth>(river?.055:.155) || !nearLand(wx,wy,bankDistance))return
        habitat*=river?.22:.58
      }
      // 목본은 마른 둔덕에, 지표 군락은 젖은 골에 모인다.
      habitat*=layer===2?1+.9*bog.hollow:(1-(layer===0?.9:.7)*bog.hollow)*(1+.5*bog.hummock)
      // 초지 덤불 군락 내부는 더 촘촘히 뭉쳐 덩어리감을 만든다.
      if(openPlain&&layer===1&&gcover.grove>.45)habitat*=1+.32*gcover.grove
      if(r(4)>rule.density[layer]*cover*habitat)return
      const row=slots[Math.floor(r(5)*slots.length)]
      const ageRoll=r(6),age=ageRoll<.25?0:ageRoll<(layer===0?.91:.80)?1:2
      const ford=originalFord(env,layer,age,r(7))
      const set=({meadow:'rainier',rocky:'lava',inlandsand:'foredune'} as Record<string,string>)[env]??env
      const key=ford?'ford/'+ford:env==='danum'&&layer===0?'canopy/'+age:set+'/'+(row*3+age)
      let scale=layer===0?.68+.31*r(8):layer===1?(.54+.31*r(8))*(openPlain?.84+.30*gcover.grove:1):.48+.30*r(8)
      if(local&&layer===0)scale*=.33+.76*local.height
      plant(key,x,y,wx,scale,b.depth>.006?'emergent':'land',b.depth,r,s,0,0,undefined,reach)
    })
  }
  // 분포가 빠르게 바뀌는 얕은 물·암면·수목한계선은 뿌리 지점의 조건으로 다시 검사한다.
  lattice(site,w,h,19,310,65,(x,y,wx,wy,r)=>{
    const b=site.sample(wx,wy), env=chooseEnvironment(b,r(3)),d=b.depth,s=b.site
    const group=patch(site,wx,wy,41,12),age=r(11)<.32?0:r(12)<.76?1:2
    const fresh=b.water==='stream'||(b.water==='shore' && (s.domain===1 || s.fresh>.6 && s.tide<.22))
    let key='',rate=0,wet:Planted['wet']='land',scale=.51+.28*r(16)
    const transition=fieldEcotone(site,b,wx,wy)
    const marsh=transition?.kind==='tidal'?transition.weight*(1-transition.woodland):0
    const bog=mire(b,wx,wy)
    let massed=false
    if(bog.hollow>.3&&r(81)<bog.hollow){
      // 젖은 골의 사초·황새풀·물이끼 포기는 서로 붙어 자라 맨땅을 덮는다.
      const clump=r(79)
      key=clump<.34?'ford/sedge':clump<.58?'bog/'+(6+age):clump<.76?'bog/'+age:clump<.90?'upo/'+age:'ford/stand'
      rate=.60+.30*bog.core;scale=.52+.34*r(16);massed=true
    } else if(bog.hummock>.45&&r(81)<.55*bog.hummock){
      // 마른 둔덕 꼭대기에는 낮은 관목과 굵은 풀 포기가 선다.
      key=r(79)<.62?'bog/'+(3+age):'ford/brushlet';rate=.42
    } else if(marsh>.12&&d<.14&&r(78)<marsh&&(d<=.006||nearLand(wx,wy,20))){
      // 갈대 줄기와 넓은 사초 포기는 담수측 낮은 지면과 얕은 가장자리에 함께 선다.
      const clump=r(79)
      key=clump<.22?'ford/stand':clump<.56?'ford/sedge':'upo/'+(r(11)<.26?0:r(12)<.72?1:2)
      wet=d<=.006?'land':'emergent'
      rate=.63+.22*s.ponding;scale=.57+.35*r(16)
    } else if(d>.018) {
      const rockySea=b.water==='sea'&&(env==='kelp'||b.env==='kelp'&&s.rockBed>.54)&&s.rockBed>.21
      const dark=rockySea?.94:.69
      if(d>dark)return
      const aquatic=clamp((dark-d)/(rockySea?.33:.41))
      if(fresh && d>.041 && s.salineBasin<.65) {
        const river=b.water==='stream'
        if(river && (d>.33 || !nearLand(wx,wy,24) || group<.53))return
        const exposed=river?clamp((d-.015)*3+Math.hypot(b.flowX,b.flowY)*.19):0
        if(env==='upo' && exposed<.22 && d<.26 && r(15)<(river?.16:.47)) {
          key='upo/'+((r(18)<.5?3:6)+age); wet='float'; rate=river?.22:.53
        } else {
          key='milfoil/'+age;wet='bed';rate=river?.34*(1-exposed)**2:.66
        }
      } else if(rockySea) {
        key='kelp/'+(age*2+Math.floor(r(13)*2));wet='bed'
        rate=clamp((s.rockBed-.21)/.46)*(.78+.16*s.exposure)
        scale=.66+.29*r(16)
      } else if(!fresh && (env==='seagrass'||(b.env==='seagrass' && s.sand>.42))) {
        key='seagrass/'+(Math.floor(r(13)*3)*3+age);wet='bed';rate=.93
      }
      rate*=aquatic
    } else if(s.domain===0 && s.tide>.15 && s.slope<.58 && s.warmC>2 &&
      b.biomeBlend.some(m=>m.env==='saltmarsh'&&m.weight>.20) && (env==='saltmarsh'||env==='upo')){
      // 조수가 닿는 완만한 지면의 초본은 작은 개체보다 연속된 포기로 읽힌다.
      key='saltmarsh/'+(r(13)<.5?5:8);rate=.78*clamp(s.tide*2);scale=.74+.24*r(16)
    } else if((env==='karst' || ((s.fracture>.46||s.carbonate>.50) && s.exposure>.39)) && s.moisture>.21 && s.warmC>1) {
      // 부드럽게 이어진 긴 절리 중 흙과 습기가 모이는 포켓에만 뿌리가 붙는다.
      const seam=patch(site,wx,wy,82,2109)+.14*(patch(site,wx,wy,21,932)-.5)
      key='crevice/'+age;rate=(env==='karst'?.76:.39)*clamp((.15-Math.abs(seam-.48))/.12)
    } else if((env==='rainier'||env==='snow'||env==='svalbard'||env==='patagonia'||env==='taiga') &&
      s.warmC>3 && (s.elevationM>1050 || env==='svalbard') && (s.wind>.36 || s.exposure>.35) && s.snow<.81) {
      key='krummholz/'+age;rate=.47;scale=.68+.26*r(16)
      if(transition?.kind==='alpine'){
        // 군락 주변의 낮은 목본을 남겨 성목과 초본 사이의 높이 차를 잇는다.
        rate*=1+transition.weight*(3.6*transition.woodland*(1-transition.woodland)-.80)
        scale*=1-.34*transition.weight*(1-transition.height)
      }
    } else if(env==='saltflat'||env==='snow') {
      // 극히 드문 초본은 해당 미세 서식지의 토양과 융설 또는 염도를 따른다.
      if(env==='saltflat' && s.salineBasin<.78 && s.moisture>.15){key='saltmarsh/'+(3+age);rate=.10}
      if(env==='snow' && s.snow<.55 && s.warmC>2){key='svalbard/'+(6+age);rate=.15}
    }
    if(!key||r(14)>=rate*(massed?.55+.45*group:clamp((group-.15)*1.57)))return
    if(key.startsWith('kelp/')){
      // 물 이동 표본이 있는 곳에서는 실제 방향을 따른다. 정수면에서는 고정 세계 좌표의 너울이 군락을 함께 움직인다.
      const swell=patch(site,wx,wy,117,1228)*tau
      const calm=Math.hypot(b.flowX,b.flowY)<.08
      plant(key,x,y,wx,scale,wet,d,r,s,calm?.54*Math.sin(swell):clamp(b.flowX,-1,1),
        calm?.31*Math.cos(swell):clamp(b.flowY,-1,1),swell+.56*r(44))
    }else plant(key,x,y,wx,scale,wet,d,r,s,b.flowX,b.flowY)
  })
  // 짧은 기부에서 여러 잎이 솟아 풀 카펫의 결을 만든다. 양지 빈터·그늘·모자이크 색과 이어진다.
  lattice(site,w,h,12,870,15,(x,y,wx,wy,r)=>{
    const b=site.sample(wx,wy)
    if(b.depth>.01)return
    const edge=fieldEcotone(site,b,wx,wy)
    const env=edge&&r(87)<edge.weight?ecotoneFlora(edge,r(88),b.site.coldC):chooseEnvironment(b,r(3))
    const group=patch(site,wx,wy,33,387)
    const gcover=coverAt(wx,wy,mc)
    const bankCover=b.riverBank?1-.68*Math.max(b.riverBank.gravel,b.riverBank.cut)*(1-b.riverBank.stable):1
    const bog=mire(b,wx,wy)
    const lushPlain=env==='meadow'||env==='upo'||env==='fynbos'||env==='satara'||env==='rainier'
    const carpetSward=lushPlain&&b.site.moisture>.24&&b.site.exposure<.55?.58*(.55+.45*gcover.glade):0
    const sward=Math.max(clamp((group-.16)*1.75),carpetSward,.85*bog.hollow)*(1+.5*bog.hollow)*(1-.35*bog.hummock)
    if(r(4)>Math.max(flora[env].grass,.7*bog.hollow)*sward*bankCover)return
    const humid=Math.min(1,b.site.moisture+.4*bog.hollow),fan=2+Math.floor(r(9)*(5+3*bog.hollow)),tone=r(8)
    const season=site.seasonAt?.(wx,wy)
    const sunShift=gcover.glade-.5
    const goldenPatch=gcover.mosaic>.25&&gcover.glade>.32&&gcover.mosaicKind>=.58&&lushPlain&&b.site.warmC>14&&bog.hollow<.2
    const flowerPatch=gcover.mosaic>.32&&gcover.glade>.44&&gcover.mosaicKind<.58&&b.site.moisture>.34&&b.site.warmC>8&&bog.hollow<.2
    for(let a=0;a<fan;a++) {
      const bx=Math.round((r(12+a)-.5)*7),by=Math.floor(r(25+a)*3)
      const rootLength=2+Math.round(r(39+a)*(3+humid*4)),stride=r(72+a),growth=grassGrowth(season,stride)
      // 양지 빈터는 밝은 연두, 그늘 아래는 짙고 서늘한 청녹, 모자이크 군락은 황금풀·꽃잎으로 맞춘다.
      growth.r=clamp(growth.r+22*sunShift-4,28,235)
      growth.g=clamp(growth.g+28*sunShift+8,36,240)
      growth.b=clamp(growth.b-8*sunShift-2,24,225)
      if(goldenPatch){
        const w0=gcover.mosaic*(gcover.mosaicKind>.79?.75:.65)
        growth.r=clamp(growth.r+44*w0,28,235);growth.g=clamp(growth.g+18*w0,36,235);growth.b=clamp(growth.b-16*w0,24,220)
      }else if(flowerPatch&&a===0&&r(55)>.62){
        const mk=gcover.mosaicKind
        if(mk<.20){growth.r=220;growth.g=194;growth.b=78}
        else if(mk<.38){growth.r=224;growth.g=224;growth.b=200}
        else{growth.r=164;growth.g=168;growth.b=216}
      }
      blades.push({x:x+bx,y:y+by,worldX:site.wrapX(wx+bx),length:growth.visible?Math.max(1,Math.round(rootLength*growth.height)):0,
        rootLength,lean:Math.round((a/(fan-1)-.5)*3*r(60+a)),tone,phase:r(53)*tau,windPhase:windPhase(wx,wy),stride,submerged:0,cover:0,sky:-1,growth,colors:new Map()})
    }
  })
  return {plants,blades,outer}
}

type LitPair=(RenderCanvas|undefined)[]
function litPlant(p:Planted,light:FieldLight,pose:number,memory:Map<string,LitPair>,motion=false){
  const {sprite,flip,lower,upper}=p
  const id=[sprite.key,Number(flip),pose,lower,upper,p.sky,p.leafId].join('/')+(motion?'/motion':'')
  const old=memory.get(id)
  if(old)return old
  const out:LitPair=[],layers:ImageData[]=[],rgb=new Float32Array(3)
  const lamps=[0,1,2,3].map(group=>foliageLamp(light,flip,pose*group/3))
  // 계절색은 원화 고유색을 바꾼 뒤 같은 조명식을 거친다. 진 잎 픽셀은 비운다.
  const seasonal=p.leafId!=='',pigment=seasonal?leafPigment(sprite):undefined,woody=sprite.kind!=='grass'&&sprite.kind!=='reed'&&sprite.kind!=='forb'
  const albedo=seasonal?new Float32Array(3):undefined
  let color:ArrayLike<number>=sprite.color,c=0
  for(const i of sprite.occupied) {
    if(albedo){
      if(!seasonalPixel(albedo,sprite.color,pigment!,i,p.leaf,woody))continue
      color=albedo;c=0
    }else c=i*4
    const group=sprite.flex[i]
    const pixels=layers[group]??=new ImageData(sprite.width,sprite.height),data=pixels.data
    const k=i*3,j=i*4,nx=sprite.normals[k],ny=sprite.normals[k+1],nz=sprite.normals[k+2]
    const fraction=clamp((sprite.ay-Math.floor(i/sprite.width))/Math.max(1,sprite.ay))
    if(motion){
      data[j]=255*group/3
      data[j+1]=255*fraction
      data[j+2]=sprite.tissue[i]
      data[j+3]=sprite.color[j+3]
      continue
    }
    const cover=(lower+(upper-lower)*fraction)/4
    shadeTissue(rgb,lamps[group],nx,ny,nz,sprite.tissue[i]/255,sprite.shade[i]/255,cover,p.sky/3)
    data[j]=color[c]*rgb[0]+(color[c]*.22+29)*rgb[1]+218*rgb[2]
    data[j+1]=color[c+1]*rgb[0]+(color[c+1]*.24+31)*rgb[1]+210*rgb[2]
    data[j+2]=color[c+2]*rgb[0]+(color[c+2]*.13+7)*rgb[1]+167*rgb[2]
    data[j+3]=sprite.color[j+3]
  }
  for(let group=0;group<layers.length;group++){
    if(!layers[group])continue
    const layer=out[group]??=renderCanvas(sprite.width,sprite.height)
    renderContext(layer).putImageData(layers[group],0,0)
  }
  memory.set(id,out)
  return out
}

function visible(p:Planted,w:number,h:number) {
  const width=p.sprite.width*p.scale+4, high=(p.sprite.ay+2)*p.scale
  const below=(p.sprite.height-p.sprite.ay+2)*p.scale
  return p.x+width>=0 && p.x-width<w && p.y-high<h && p.y+below>=0
}

function breeze(phase:number,variation:number,time:number){
  return .64*Math.sin(time*1.17-phase)+.25*Math.sin(time*.62+2*phase+.22*variation)+.11*Math.sin(time*1.95+variation)
}
const flexibility:Record<string,number>={
  tree:2.9,mangrove:2.3,sapling:2.2,reed:2.7,grass:2.35,shrub:1.85,mat:.35,dwarf:1.15,succulent:.70
}
function kelpSwell(time:number,phase:number){
  return Math.sin(time*1.22+phase)*.72+Math.sin(time*.53+.64*phase)*.28
}
function bendAt(p:Planted,time:number){
  if(p.sprite.kind==='kelp'){
    return 1.65*(kelpSwell(time,p.phase)*(1.08+.66*Math.abs(p.flowX))+p.flowX*.63)
  }
  const response=flexibility[p.sprite.kind]??1.65
  if(p.wet==='bed'||p.wet==='float'){
    const swell=kelpSwell(time,p.windPhase+p.phase*.2)
    return response*p.scale*(.70*swell+.30*p.flowX)
  }
  return response*p.scale*breeze(p.windPhase,p.phase,time-(p.sprite.kind==='tree'?.31:0))
}
const leafOffset=(bend:number,group:number)=>Math.round(bend*group/3)

function drawPlant(ctx:RenderContext,p:Planted,pass:'under'|'over',light:FieldLight,time:number|undefined,lit:Map<string,LitPair>,motion=false) {
  if(p.wet==='bed' && pass==='over' || p.wet!=='bed' && p.wet!=='emergent' && pass==='under')return
  const s=p.sprite,bend=time===undefined?0:bendAt(p,time),pose=light.power>0?Math.round(clamp(bend,-1,1)):0
  const src=litPlant(p,light,pose,lit,motion)
  const aquatic=s.kind==='kelp'
  const surge=aquatic&&time!==undefined?kelpSwell(time,p.phase):0
  const width=Math.max(1,Math.round(s.width*p.scale)),height=Math.max(1,Math.round(s.height*p.scale*(1+.09*p.flowY*surge)))
  const top=p.y-Math.round(aquatic?s.ay*height/s.height:s.ay*p.scale),base=p.flip?width-1-Math.round(s.ax*p.scale):Math.round(s.ax*p.scale)
  const bottom=p.wet==='emergent'?clamp(p.y-Math.round(p.water*17)-top,0,height):height
  const y0=p.wet==='emergent' && pass==='under'?bottom:0,y1=p.wet==='emergent' && pass==='over'?bottom:height
  if(y0>=y1)return
  // 반전은 전역 좌표를 바꾸지 않고 원화와 법선의 X에만 적용한다.
  ctx.save()
  ctx.translate(p.x-base+(p.flip?width:0),top)
  if(p.flip)ctx.scale(-1,1)
  for(let group=0;group<src.length;group++){
    const layer=src[group]
    if(layer)ctx.drawImage(layer,0,y0*s.height/height,s.width,(y1-y0)*s.height/height,
      leafOffset(bend,group)*(p.flip?-1:1),y0,width,y1-y0)
  }
  ctx.restore()
}

function drawBlade(ctx:RenderContext,b:Blade,pass:'under'|'over',light:FieldLight,time:number|undefined,motion=false) {
  const from=pass==='under'?0:b.submerged,to=pass==='under'?b.submerged:b.length
  if(from>=to)return
  const wind=time===undefined?0:breeze(b.windPhase,b.phase,time)
  const lean=b.lean+wind*(.50+b.length*.155)
  const pose=light.power>0?Math.round(wind*2):0
  let colors=b.colors.get(pose)
  if(!colors){
    const rgb=new Float32Array(3),albedo=b.growth
    const ink=(tip:boolean)=>{
      const lamp=foliageLamp(light,false,pose*(tip?.65:.13))
      const face=clamp(b.lean*.26+(b.stride-.5)*.76,-.85,.85)
      const ny=tip?.56:.28,nz=Math.sqrt(Math.max(.08,1-face*face-ny*ny))
      shadeTissue(rgb,lamp,face,ny,nz,tip?.94:.60,tip?.96:.72,b.cover,b.sky)
      const gain=rgb[0]*(.89+.24*b.tone)*(tip?1.09:.90)
      return 'rgb('+Math.round(albedo.r*gain+rgb[1]*28+rgb[2]*178)+','+
        Math.round(albedo.g*gain+rgb[1]*35+rgb[2]*169)+','+Math.round(albedo.b*gain+rgb[1]*9+rgb[2]*127)+')'
    }
    colors=[ink(false),ink(true)];b.colors.set(pose,colors)
  }
  const [stalk,tip]=colors
  ctx.fillStyle=from>=b.length-2?tip:stalk
  for(let j=from;j<to;j++){
    if(j===b.length-2)ctx.fillStyle=tip
    const bend=j/Math.max(1,b.length-1)
    if(motion)ctx.fillStyle=`rgb(${Math.round(255*bend*bend)},${Math.round(56*bend)},235)`
    ctx.fillRect(b.x+Math.round(lean*bend*bend),b.y-j,1,1)
  }
}

// 각 유연도 층을 한 번 투영한 뒤 움직인 만큼 옮긴다. 고정된 목질부는 매 프레임 투영하지 않는다.
function projectPlants(plants:Planted[],w:number,h:number,light:FieldLight) {
  const pad=9,stride=w+pad*2,rows=h+2,fixed=new Uint8Array(stride*rows)
  const out=new Uint8ClampedArray(w*h)
  type LeafShadow={group:number;offset:number;indices:Uint32Array;darkness:Uint8Array}
  const casters:{plant:Planted;leaves:LeafShadow[]}[]=[]
  const {x:sx,y:sy}=canopyProjection(light)
  for(const p of plants){
    if(light.power<=0)break
    if(p.wet==='bed'||p.wet==='float')continue
    const s=p.sprite, tall=p.scale*s.height
    const span=p.scale*s.width+Math.abs(sx)*tall+5
    const reachY=Math.abs(sy)*tall+.32*s.width*p.scale+3
    if(p.x+span<0||p.x-span>=w||p.y+reachY<0||p.y-reachY>=h)continue
    const flip=p.flip?-1:1,mass=s.kind==='mat'?.44:.74
    const ink:(Map<number,number>|undefined)[]=[]
    // 잎이 진 개체는 맨가지만 옅은 그림자를 드리운다.
    const pigment=p.leafId&&p.leaf.leaf<1?leafPigment(s):undefined,shed=1-p.leaf.leaf
    const maxBend=(flexibility[s.kind]??1.65)*p.scale
    for(const i of s.occupied){
      const row=Math.floor(i/s.width),col=i-row*s.width
      const above=(s.ay-row)*p.scale,wide=(col-s.ax)*p.scale*flip
      const px=p.x+Math.round(wide*.87+above*sx)+pad
      const crownDepth=(s.normals[i*3+2]-.55)*.13*s.width*p.scale*(s.tissue[i]/255)
      const py=p.y+Math.round(above*sy+wide*.10+crownDepth)+1
      if(px<4||py<0||px>=stride-4||py>=rows)continue
      const at=py*stride+px
      let alpha=Math.round(s.color[i*4+3]*mass*(.64+.34*s.shade[i]/255))
      if(pigment&&pigment.cls[i]&&pigment.order[i]<shed-1e-6){
        if(!pigment.twig[i])continue
        alpha=Math.round(alpha*.55)
      }
      const group=s.flex[i]
      if(leafOffset(maxBend,group)===0){
        if(alpha>fixed[at])fixed[at]=alpha
      }else{
        const part=ink[group]??=new Map()
        if(alpha>(part.get(at)??0))part.set(at,alpha)
      }
    }
    const leaves:LeafShadow[]=[]
    ink.forEach((part,group)=>{
      if(part)leaves.push({group,offset:0,indices:Uint32Array.from(part.keys()),darkness:Uint8Array.from(part.values())})
    })
    if(leaves.length)casters.push({plant:p,leaves})
  }
  let current=new Uint8Array(fixed.length),last=new Uint8Array(fixed.length),initial=true
  const left=new Int32Array(h),right=new Int32Array(h),changed:number[]=[]
  function update(time:number){
    changed.length=0
    let moved=initial
    for(const caster of casters){
      const bend=bendAt(caster.plant,time)
      for(const leaf of caster.leaves){
        const dx=leafOffset(bend,leaf.group)
        if(dx!==leaf.offset){moved=true;leaf.offset=dx}
      }
    }
    if(!moved)return changed
    const swap=current;current=last;last=swap;current.set(fixed)
    for(const caster of casters)for(const leaf of caster.leaves){
      const {indices,darkness,offset}=leaf
      for(let j=0;j<indices.length;j++){
        const idx=indices[j]+offset
        if(darkness[j]>current[idx])current[idx]=darkness[j]
      }
    }
    left.fill(initial?0:w);right.fill(initial?w-1:-1)
    if(!initial)for(let row=0;row<rows;row++){
      const start=row*stride+pad
      let min=w+1,max=-2
      for(let x=-1;x<=w;x++){
        if(current[start+x]!==last[start+x]){if(x<min)min=x;max=x}
      }
      if(max<min)continue
      for(let y=Math.max(0,row-2);y<=Math.min(h-1,row);y++){
        left[y]=Math.min(left[y],Math.max(0,min-1))
        right[y]=Math.max(right[y],Math.min(w-1,max+1))
      }
    }
    for(let y=0;y<h;y++)for(let x=left[y];x<=right[y];x++){
      const k=y*w+x,i=(y+1)*stride+x+pad,previous=out[k]
      out[k]=(current[i]*3+current[i-1]+current[i+1]+current[i-stride]+current[i+stride]+
        (current[i-stride-1]+current[i-stride+1]+current[i+stride-1]+current[i+stride+1])*.5)/9
      if(!initial&&previous!==out[k])changed.push(k)
    }
    if(initial){initial=false;return undefined}
    return changed
  }
  return {out,update}
}

function wetRegion(depth:Float32Array,w:number,h:number){
  const stride=w+1,sums=new Uint32Array(stride*(h+1))
  for(let y=0;y<h;y++){
    let row=0
    for(let x=0;x<w;x++){
      row+=Number(depth[y*w+x]>0)
      sums[(y+1)*stride+x+1]=sums[y*stride+x+1]+row
    }
  }
  return (left:number,top:number,right:number,bottom:number)=>{
    const x0=clamp(Math.floor(left),0,w),x1=clamp(Math.ceil(right),0,w)
    const y0=clamp(Math.floor(top),0,h)*stride,y1=clamp(Math.ceil(bottom),0,h)*stride
    return sums[y1+x1]-sums[y0+x1]-sums[y1+x0]+sums[y0+x0]>0
  }
}

const crowns=new WeakMap<Sprite,ReturnType<typeof crownSilhouette>>()
function overstory(plants:Planted[]){
  const trees:CanopyTree[]=[]
  for(const p of plants){
    if(p.wet!=='land'&&p.wet!=='emergent')continue
    const s=p.sprite,height=s.ay*p.scale,kind=s.kind
    const tree=kind==='tree'||kind==='mangrove',sapling=kind==='sapling',shrub=kind==='shrub'
    if(!(tree||sapling&&height>=24||shrub&&height>=23))continue
    let crown=crowns.get(s)
    if(!crown){crown=crownSilhouette(s);crowns.set(s,crown)}
    // 맨가지 수관은 빛을 덜 가린다.
    const leafy=.30+.70*p.leaf.leaf
    trees.push({crown,x:p.x,y:p.y,scale:p.scale,flip:p.flip,reach:p.reach,density:(tree?1.65:sapling?.92:.47)*leafy})
  }
  return trees
}

export async function makeFieldPlants(site:FieldSite,ground:FieldGround,w:number,h:number,establishmentSite=site) {
  const atlas=await (atlasPromise??=decodePlants().catch(error=>{atlasPromise=undefined;throw error}))
  // 정착 후보는 퇴적 전 평수위 단면을 읽고, 그 위에 비치는 물은 관측 수심을 읽는다.
  const observed:BankSampler=establishmentSite.sample
  const roots={...establishmentSite,sample:observed.baseBankSample??((x:number,y:number)=>{
    const b=observed(x,y),bank:ApronBank|undefined=b.riverBank,shelf=bank?.shelf
    return shelf?{...b,depth:shelf.baseNormalDepth,site:{...b.site,depthM:normalRiverStageM-shelf.baseFloorM}}:b
  })}
  const {plants,blades,outer}=buildPopulation(roots,atlas,w,h)
  if(site!==establishmentSite){
    for(const p of plants)if(p.wet==='land'||p.wet==='emergent'){
      p.water=site.sample(p.worldX,establishmentSite.originY+p.y).depth
      p.wet=p.water>.006?'emergent':'land'
    }
    for(const b of blades){
      const d=site.sample(b.worldX,establishmentSite.originY+b.y).depth
      b.submerged=Math.min(b.length,Math.round(17*d))
    }
  }
  const onScreen=plants.filter(p=>visible(p,w,h))
  const wet=wetRegion(ground.depth,w,h)
  const mirrored=plants.filter(p=>{
    if((p.wet!=='land'&&p.wet!=='emergent')||p.sprite.height*p.scale<=12)return false
    if(p.y>=h+5||p.y+p.scale*p.sprite.height*.46<0)return false
    const s=p.sprite,width=Math.max(1,Math.round(s.width*p.scale)),height=Math.max(1,Math.round(s.height*p.scale))
    const left=p.x-(p.flip?width-1-Math.round(s.ax*p.scale):Math.round(s.ax*p.scale)),top=p.y-Math.round(s.ay*p.scale)
    const axis=p.y-Math.round(p.water*17),compression=.36+p.rank*.08
    // 양옆의 잎 변위와 수면 굴절이 원화 바깥 픽셀까지 읽는 폭을 포함한다.
    return wet(left-7,axis-(top+height-axis)*compression-4,left+width+7,axis+(axis-top)*compression+4)
  })
    .sort((a,b)=>a.y-b.y||a.worldX-b.worldX||a.rank-b.rank)
  const drawOrder:DrawOrder=[...onScreen.map(plant=>({plant})),...blades.map(grass=>({grass}))]
  // 같은 줄에서는 세계 좌표의 뿌리 순서로 겹친다. 경도 경계에서도 순서가 보존된다.
  drawOrder.sort((a,b)=>{
    const first=a.plant??a.grass, second=b.plant??b.grass
    return first.y-second.y || first.worldX-second.worldX ||
      (a.plant?a.plant.rank:a.grass.stride)-(b.plant?b.plant.rank:b.grass.stride)
  })
  const lit=new Map<string,LitPair>()
  const receivers=[...new Set([...onScreen,...mirrored])]
  const offsets=new Int16Array(mirrored.length)
  let mirrorContext:RenderContext|undefined,mirrorLight=''
  let previous:FieldLight|undefined,projection:ReturnType<typeof projectPlants>|undefined
  let changes:ReadonlyArray<number>|undefined
  let trees:CanopyTree[]|undefined,obstruction:ReturnType<typeof canopyVolume>|undefined,canopyDirection=''
  let skylight:ReturnType<typeof canopyVolume>|undefined
  let pigmentLight=''
  const gaps=canopyGaps(site.worldWidth,site.seed)
  function canopy(light:FieldLight){
    const direction=light.x+'/'+light.y+'/'+light.z
    trees??=overstory([...plants,...outer])
    if(light.x===0&&light.y===1&&light.z===0){
      return skylight??=canopyVolume(trees,site.originX,site.originY,w,h,light,site.worldWidth)
    }
    if(!obstruction||direction!==canopyDirection){
      obstruction=canopyVolume(trees,site.originX,site.originY,w,h,light,site.worldWidth)
      canopyDirection=direction
    }
    return obstruction
  }
  function prepare(light:FieldLight){
    const key=(light.power>0?[light.x,light.y,light.z,light.power].join('/'):'0')+'/'+(light.ambient??1)
    if(key===pigmentLight)return
    pigmentLight=key;lit.clear()
    const field=light.power>0?canopy(light):undefined
    const sky=canopy({x:0,y:1,z:0,power:1})
    const block=(x:number,y:number,z:number)=>gaps(255*(field?.sample(x,y,z)??0),x,y,light)/255
    for(const p of receivers){
      const height=p.sprite.ay*p.scale,wy=p.y+site.originY
      if(p.sky<0)p.sky=Math.round(3*sky.sample(p.worldX,wy,height*.49))
      p.lower=Math.round(4*block(p.worldX,wy,height*.12))
      p.upper=Math.round(4*block(p.worldX,wy,height*.88))
    }
    for(const b of blades){
      if(b.sky<0)b.sky=sky.sample(b.worldX,b.y+site.originY,b.length*.55)
      b.cover=block(b.worldX,b.y+site.originY,b.length*.55)
      b.colors.clear()
    }
  }
  function paintReflection(ctx:RenderContext,light:FieldLight,time?:number){
    ctx.save()
    ctx.clearRect(0,0,w,h)
    ctx.imageSmoothingEnabled=false
    for(const p of mirrored){
      // 수면에 닿는 점을 축으로 같은 원화를 수직 압축한다.
      const compression=.36+p.rank*.08,axis=p.y-Math.round(p.water*17)
      ctx.save()
      ctx.translate(0,axis)
      ctx.scale(1,-compression)
      ctx.translate(0,-axis)
      drawPlant(ctx,p,'over',light,time,lit)
      ctx.restore()
    }
    ctx.restore()
  }
  function drawMaterial(ctx:RenderContext,layer:'over'|'under'|'motion'|'reflection'){
    const light={x:0,y:1,z:0,power:0,ambient:1}
    prepare(light)
    if(layer==='reflection'){paintReflection(ctx,light);return}
    const pass=layer==='under'?'under':'over'
    ctx.save()
    ctx.imageSmoothingEnabled=false
    for(const item of drawOrder){
      if(item.plant)drawPlant(ctx,item.plant,pass,light,undefined,lit,layer==='motion')
      else if(pass==='over'||item.grass.submerged>0)drawBlade(ctx,item.grass,pass,light,undefined,layer==='motion')
    }
    ctx.restore()
  }
  return {
    drawMaterial,
    count:onScreen.length+blades.filter(b=>b.x>=0&&b.y>=0&&b.x<w&&b.y<h).length,
    rootSignature(){
      // 관측창·평수위가 같을 때 식물의 원화, 수, 크기와 뿌리가 보존됐는지 비교한다.
      let hash=2166136261
      const add=(v:number)=>{hash=Math.imul(hash^v,16777619)}
      for(const p of plants){
        add(p.worldX);add(establishmentSite.originY+p.y);add(Math.round(p.scale*24));add(Number(p.flip))
        for(let k=0;k<p.sprite.key.length;k++)add(p.sprite.key.charCodeAt(k))
      }
      for(const b of blades){add(b.worldX);add(establishmentSite.originY+b.y);add(b.rootLength)}
      return plants.length+'/'+blades.length+'/'+(hash>>>0).toString(16)
    },
    hasSubmerged:blades.some(b=>b.submerged>0&&b.x>=-4&&b.x<w+4&&b.y>=0&&b.y-b.length<h)||onScreen.some(p=>(p.wet==='bed'||p.wet==='emergent')&&
      wet(p.x-p.sprite.width*p.scale-6,p.y-p.sprite.ay*p.scale-7,p.x+p.sprite.width*p.scale+6,p.y+(p.sprite.height-p.sprite.ay)*p.scale+7)),
    canopy,riverCanopy:light=>canopy(light).ground,
    draw(ctx,pass,light,windTime,waterTime=windTime){
      prepare(light)
      ctx.save()
      ctx.imageSmoothingEnabled=false
      for(const item of drawOrder){
        if(item.plant){
          const p=item.plant
          drawPlant(ctx,p,pass,light,p.wet==='bed'||p.wet==='float'?waterTime:windTime,lit)
        }else if(pass==='over'||item.grass.submerged>0)drawBlade(ctx,item.grass,pass,light,windTime)
      }
      ctx.restore()
    },
    drawReflection:mirrored.length?(ctx,light,time)=>{
      prepare(light)
      const lightKey=pigmentLight
      let changed=mirrorContext!==ctx||mirrorLight!==lightKey
      for(let i=0;i<mirrored.length;i++){
        const bend=bendAt(mirrored[i],time)
        const pose=leafOffset(bend,1)+9*leafOffset(bend,2)+81*leafOffset(bend,3)
        if(pose!==offsets[i]){offsets[i]=pose;changed=true}
      }
      if(!changed)return false
      mirrorContext=ctx;mirrorLight=lightKey
      paintReflection(ctx,light,time)
      return true
    }:undefined,
    get shadowChanges(){return changes},
    shadow(light,time){
      if(!projection||previous?.x!==light.x||previous.y!==light.y||previous.z!==light.z||(previous.power>0)!==(light.power>0)){
        projection=projectPlants(plants,w,h,light);previous={...light}
      }
      changes=projection.update(time)
      return projection.out
    }
  } satisfies FieldPlants&{drawMaterial:typeof drawMaterial}
}
