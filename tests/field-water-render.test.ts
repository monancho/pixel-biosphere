import assert from 'node:assert/strict'
import {test,type TestContext} from 'node:test'
import {fieldRenderer,fieldSun} from '../src/ui/field-light.ts'
import type {FieldBiome,FieldGround,FieldLight,FieldPlants,FieldSite} from '../src/ui/field-types.ts'

// 화면 입출력만 메모리로 대체하고 실제 근경의 수주·그림자·파면 합성을 실행한다.
class PixelCanvas{
  width=0
  height=0
  pixels=new Uint8ClampedArray()
    getContext(){
      return {
        createImageData:(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)}),
        putImageData:(image:{data:Uint8ClampedArray},dx=0,dy=0)=>{
          if(dx===0&&dy===0&&image.data.length===this.pixels.length||!this.pixels.length)this.pixels=image.data.slice()
          else this.pixels=image.data.slice()
        },
        getImageData:()=>({data:this.pixels.slice()}),
        drawImage:(source:PixelCanvas)=>{this.pixels=source.pixels.slice()},
      }
    }
}

function memoryCanvas(t:TestContext){
  const previous=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>new PixelCanvas()}})
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document')})
}

const width=52,height=18,n=width*height
type Sample={depth:number;channelDepth?:number;turbidity?:number;pigment?:number|[number,number,number];leaf?:number;canopy?:number;mirror?:boolean;water?:FieldBiome['water'];estuarySeaShare?:number;peat?:boolean;snow?:number;originX?:number;elevation?:(x:number,y:number)=>number}
function patch({depth,channelDepth,turbidity=0,pigment=115,leaf,canopy=0,mirror=false,water,estuarySeaShare,peat=false,snow,originX=0,elevation}:Sample){
  const field=(v=0)=>new Float32Array(n).fill(v)
  const rgb=new Uint8ClampedArray(n*4)
  const baseRgb=typeof pigment==='number'?[pigment,pigment,pigment]:pigment
  for(let i=0;i<n;i++)rgb.set([baseRgb[0],baseRgb[1],baseRgb[2],255],4*i)
  const ground:FieldGround={
    rgb,depth:field(depth),flowX:field(1),flowY:field(),normalX:field(),normalY:field(),
    roughness:field(.7),reflectance:field(.12),wetness:field(Number(depth>0)),turbidity:field(turbidity),
    rock:field(),soil:field(),wakeWeight:field(),wakePhase:field(),wakeSources:new Map(),
    observedSnow:snow===undefined?undefined:field(snow),
  }
  const sample={
    biomeBlend:peat?[{env:'bog',weight:.7},{env:'taiga',weight:.3}]:[{env:'meadow',weight:1}],
    flowEnergy:.6,water:water??(depth?'stream':'dry'),estuarySeaShare,depth:channelDepth,elevation:0,
  } as FieldBiome
  const site:FieldSite={env:'meadow',water:sample.water,site:sample.site,originX,originY:0,
    worldWidth:8192,worldHeight:4096,seed:31,wrapX:(x:number)=>((x%8192)+8192)%8192,
    sample:elevation?(x,y)=>({...sample,elevation:elevation(x,y)}):()=>sample}
  const mask=new Uint8ClampedArray(n).fill(canopy),empty=new Uint8ClampedArray(n)
  const plants:FieldPlants={
    hasSubmerged:leaf!==undefined,count:0,shadowChanges:undefined,shadow:()=>empty,
    riverCanopy:()=>mask,canopy:()=>({ground:mask,sample:()=>canopy/255}),
    draw:(ctx,pass)=>{
      if(pass!=='under'||leaf===undefined)return
      const data=ctx.getImageData(0,0,width,height)
      for(let i=0;i<n;i++)data.data.set([leaf,leaf,leaf,255],4*i)
      ctx.putImageData(data,0,0)
    },
    drawReflection:mirror?(ctx)=>{
      const image=ctx.createImageData(width,height)
      for(let i=0;i<n;i++)image.data.set([28,40,22,255],i*4)
      ctx.putImageData(image,0,0)
      return true
    }:undefined,
  }
  const renderer=fieldRenderer(site,ground,plants,width,height)
  return (light:FieldLight,time=0)=>{
    renderer.relight(light)
    const canvas=renderer.render(time,0,{x:0,y:0,width,height}) as unknown as PixelCanvas
    return canvas.pixels.slice()
  }
}
function mean(pixels:Uint8ClampedArray){
  let value=0
  for(let i=0;i<pixels.length;i+=4)value+=(pixels[i]+pixels[i+1]+pixels[i+2])/3
  return value/(pixels.length/4)
}

test('태양이 꺼진 동안 파면에는 하늘과 수목이 비치고, 방위와 무관하게 환경광에 반응한다',t=>{
  memoryCanvas(t)
  const sky=patch({depth:.32}),trees=patch({depth:.32,mirror:true})
  const light={...fieldSun(0,0),ambient:1}
  const water=sky(light)
  assert.deepEqual(sky({...fieldSun(207,0),ambient:1}),water)
  assert.notDeepEqual(sky(light,1),water)
  const green=water.filter((_,i)=>i%4===1)
  assert(Math.max(...green)-Math.min(...green)<=9,'균일한 하늘이 넓은 고대비 광택 띠를 만들었다')
  assert(mean(trees(light))<mean(water))
  assert(mean(sky({...light,ambient:.2}))<mean(water)*.23)
  assert.equal(mean(sky({...light,ambient:0})),0)
  assert.deepEqual(sky(light),water)
})

test('수심·탁도가 늘면 바닥과 잠긴 잎의 색 대비가 감쇠하며 잎의 광로가 더 짧다',t=>{
  memoryCanvas(t)
  const illumination={...fieldSun(65,.86),ambient:.85}
  function contrast(depth:number,turbidity:number,leaf=false){
    const frame=(color:number)=>patch(leaf?{depth,turbidity,leaf:color}:{depth,turbidity,pigment:color})(illumination)
    return mean(frame(156))-mean(frame(70))
  }
  const shallow=contrast(.06,0),deep=contrast(.25,0),murky=contrast(.25,.75)
  assert(shallow>deep&&deep>murky&&murky>0)
  assert(contrast(.25,.75,true)>murky)
})

test('수면 광택을 공통으로 뺀 뒤에도 맑은 물에서는 물결을 따라 바닥 재질의 수광량이 달라진다',t=>{
  memoryCanvas(t)
  function focusRange(silt:number,power:number){
    // 두 바닥의 차를 같은 프레임에서 구하면 수면에만 더해진 광택·물색은 서로 상쇄된다.
    const bright=patch({depth:.12,turbidity:silt,pigment:195})
    const dark=patch({depth:.12,turbidity:silt,pigment:35})
    const light={...fieldSun(46,power,53),ambient:.65}
    const a=bright(light),b=dark(light),c=bright(light,.58),d=dark(light,.58)
    const changes:number[]=[]
    for(let i=1;i<a.length;i+=4)changes.push(Math.abs((a[i]-b[i])-(c[i]-d[i])))
    return changes.sort((u,v)=>u-v)[Math.floor(changes.length*.96)]
  }
  const clear=focusRange(0,.95)
  assert(clear>focusRange(.85,.95))
  assert(clear>focusRange(0,0))
})

test('수관은 지면과 수중 수광량을 줄이고 강한 직사광의 방위는 수면의 밝은 무늬를 바꾼다',t=>{
  memoryCanvas(t)
  const sun={...fieldSun(0,1),ambient:.4},front={...fieldSun(180,1),ambient:.4}
  for(const depth of [0,.10]){
    const open=patch({depth})
    assert(mean(open(sun))>mean(patch({depth,canopy:255})(sun)))
  }
  const water=patch({depth:.18})
  assert.notDeepEqual(water(sun),water(front))
})

test('낮은 한낮 태양 아래의 관측 눈은 열린 땅에서 밝고 수관 그림자에서 푸르며 수중과 밤은 기존 조명을 쓴다',t=>{
  memoryCanvas(t)
  const ground:Sample={depth:0,pigment:[204,209,205]}
  const low={...fieldSun(0,.96,11),ambient:.75},high={...fieldSun(0,.62,41),ambient:.95}
  const snow=patch({...ground,snow:1}),shade=patch({...ground,snow:1,canopy:255})
  assert(Math.abs(mean(snow(low))-mean(patch(ground)(high)))<=10)
  assert(mean(shade(low))<mean(snow(low)))
  const shaded=shade(low);assert(shaded[2]>shaded[0])
  const night={...fieldSun(0,0,-15),ambient:.15}
  assert.deepEqual(snow(night),patch(ground)(night))
  assert.deepEqual(patch({...ground,snow:1,depth:.3})(low),patch({...ground,depth:.3})(low))
})

test('여울은 얕은 물가에서 바닥과 청록기를 함께 남기고 10~20cm에서 20~40cm로 갈수록 짙은 청록이 된다',t=>{
  memoryCanvas(t)
  const light=fieldSun(0,.75)
  const rgbAt=(sample:Sample)=>{
    const pixels=patch({pigment:148,...sample})(light)
    let r=0,g=0,b=0
    for(let i=0;i<pixels.length;i+=4){r+=pixels[i];g+=pixels[i+1];b+=pixels[i+2]}
    const count=pixels.length/4
    return [r/count,g/count,b/count] as const
  }
  const lum=([r,g,b]:readonly [number,number,number])=>.2126*r+.7152*g+.0722*b
  const gravel:[number,number,number]=[152,145,121]
  const rim=rgbAt({depth:.007,pigment:gravel}),edge=rgbAt({depth:.028,pigment:gravel}),shallow=rgbAt({depth:.09,pigment:gravel})
  const mid=rgbAt({depth:.34}),deep=rgbAt({depth:.43}),flood=rgbAt({depth:.75})
  assert.ok(rim[1]-rim[0]>0&&rim[1]-rim[0]<edge[1]-edge[0]&&edge[1]-edge[0]<shallow[1]-shallow[0],'물선에서 얕은 물로 청록 전이가 부드럽게 이어져야 한다')
  assert.ok(edge[1]-edge[0]>=25,'0~2cm 얕은 물가에 청록기가 충분히 올라오지 않았다')
  assert.ok(shallow[1]-shallow[0]>=45&&shallow[2]-shallow[0]>=30,'2~5cm 얕은 물이 터쿼이즈 쪽으로 충분히 옮겨가지 않았다')
  const brightBed=rgbAt({depth:.09,pigment:[180,172,146]}),darkBed=rgbAt({depth:.09,pigment:[112,106,88]})
  assert.ok(lum(brightBed)-lum(darkBed)>=20,'2~5cm 얕은 물에서 바닥 자갈 명암이 충분히 비쳐야 한다')
  assert.ok(lum(mid)-lum(deep)>=8,'20~40cm 구간이 10~20cm보다 충분히 짙어지지 않았다')
  assert.ok(deep[1]/Math.max(1,deep[0])>=3.5&&deep[2]/deep[1]>=1.0&&deep[2]/deep[1]<=1.15,'깊은 여울이 청록 채도·비율을 유지해야 한다')
  assert.ok(lum(flood)>35&&flood[2]>flood[0]*3,'매우 깊은 수심에서 검게 죽거나 회색화되었다')

  // 깊은 수로(channelDepth=0.43) 안의 잠긴 돌(ground.depth=0.31)은 수주 색을 끌어올리지 않아 과도한 밝은 얼룩이 생기지 않는다.
  const deepOpen=rgbAt({depth:.43,channelDepth:.43,pigment:125})
  const deepStone=rgbAt({depth:.31,channelDepth:.43,pigment:155})
  const shallowOpen=rgbAt({depth:.12,channelDepth:.12,pigment:125})
  const shallowStone=rgbAt({depth:.03,channelDepth:.12,pigment:155})
  assert.ok(lum(deepStone)-lum(deepOpen)<10,'깊은 물의 잠긴 돌이 밝은 얼룩으로 도드라졌다')
  assert.ok(lum(shallowStone)-lum(shallowOpen)>lum(deepStone)-lum(deepOpen)+12,'얕은 물의 돌은 깊은 물보다 뚜렷하게 보여야 한다')

  // 바다와 이탄수의 색은 잠긴 돌 뒤의 수로 깊이에 영향받지 않는다.
  for(const nonFord of [
    {depth:.03,water:'sea' as const},{depth:.31,water:'sea' as const},
    {depth:.03,estuarySeaShare:.5,peat:true},{depth:.31,estuarySeaShare:.5,peat:true},
    {depth:.03,peat:true},{depth:.31,peat:true},
  ]){
    assert.deepEqual(patch(nonFord)(light),patch({...nonFord,channelDepth:.45})(light))
  }
})

test('하구의 맑은 물과 이탄수는 담수·해수 양 끝에서 같은 물빛으로 수렴한다',t=>{
  memoryCanvas(t)
  const light=fieldSun(0,.75)
  for(const peat of [false,true])for(const depth of [.03,.31]){
    const sample={depth,channelDepth:.48,peat}
    const fresh=patch(sample)(light),sea=patch({...sample,water:'sea'})(light)
    for(const [share,endpoint] of [[.0001,fresh],[.9999,sea]] as const){
      const mixed=patch({...sample,water:'sea',estuarySeaShare:share})(light)
      assert.ok(mixed.every((v,i)=>Math.abs(v-endpoint[i])<=1),`해수 비율 ${share}, 수심 ${depth}, 이탄수 ${peat}`)
    }
  }
  const mixed={depth:.03,estuarySeaShare:.5}
  assert.notDeepEqual(patch(mixed)(light),patch({...mixed,channelDepth:.48})(light))
})

test('관측 대기광은 저각에서 따뜻한 직달과 노출 적응을, 짙은 안개에서 거리별 대비 감소를, 과노출 눈에서 240 이하 압착을 적용한다',t=>{
  memoryCanvas(t)
  const baseAtmos={
    direct:.6,diffuse:.1,directShare:.86,beam:1,warmth:0,cloud:.05,fog:0,extinction:.00005,rain:0,
    haze:[180,184,188] as [number,number,number],
    sunTint:[.72,.67,.56] as [number,number,number],ambientTint:[.68,.71,.74] as [number,number,number],
    skyTint:[156,182,175] as [number,number,number],fordSkyTint:[166,192,189] as [number,number,number],
    glintTint:[238,232,197] as [number,number,number],
  }
  const earth=patch({depth:0,pigment:[130,126,104]})
  const noonPx=earth({...fieldSun(0,.9,50),ambient:.91,atmosphere:baseAtmos})
  const duskPx=earth({...fieldSun(90,.7,7),ambient:.55,atmosphere:{
    ...baseAtmos,warmth:.7,sunTint:[.98,.71,.36],ambientTint:[.64,.70,.79],haze:[164,148,132],
  }})
  const redShare=(px:Uint8ClampedArray)=>{
    let s=0;for(let i=0;i<px.length;i+=4)s+=px[i]/Math.max(1,px[i]+px[i+1]+px[i+2]);return s/(px.length/4)
  }
  assert(redShare(duskPx)>redShare(noonPx),'저녁 빛이 한낮보다 따뜻해야 한다')

  // 고알베도 눈밭도 관측 노출 압착으로 240 이하에 머문다.
  const snowField=patch({depth:0,pigment:[225,228,225]})
  const brightSnow=snowField({...fieldSun(0,.95,78),ambient:.95,atmosphere:baseAtmos})
  assert(mean(brightSnow)<=235)

  // 시정 650m대에서는 장면 대비를 남기되 거리별 감쇠를 주고, 시정 200m 이하 짙은 안개에서 크게 덮는다.
  const darkPatch=patch({depth:0,pigment:[42,50,40]}),lightPatch=patch({depth:0,pigment:[196,200,196]})
  const clearLight={...fieldSun(0,.8,20),ambient:.82,atmosphere:baseAtmos}
  const foggyLight={...fieldSun(0,.8,20),ambient:.82,atmosphere:{...baseAtmos,fog:.4,extinction:.00465}}
  const denseFogLight={...fieldSun(0,.8,20),ambient:.82,atmosphere:{...baseAtmos,fog:.85,extinction:.016}}
  const clearDiff=mean(lightPatch(clearLight))-mean(darkPatch(clearLight))
  const foggyDiff=mean(lightPatch(foggyLight))-mean(darkPatch(foggyLight))
  const denseFogDiff=mean(lightPatch(denseFogLight))-mean(darkPatch(denseFogLight))
  assert(foggyDiff<clearDiff*.60&&foggyDiff>clearDiff*.20,`시정 650m 안개 대비 범위 이탈: ${foggyDiff} vs ${clearDiff}`)
  assert(denseFogDiff<foggyDiff*.25,`시정 200m 이하 짙은 안개 차폐 부족: ${denseFogDiff} vs ${foggyDiff}`)
  const rowMean=(px:Uint8ClampedArray,row:number)=>{
    let s=0;for(let x=0;x<width;x++){const k=(row*width+x)*4;s+=(px[k]+px[k+1]+px[k+2])/3};return s/width
  }
  const darkFog=darkPatch(foggyLight)
  assert(rowMean(darkFog,0)>rowMean(darkFog,height-1)+10,'먼 위쪽이 가까운 아래쪽보다 안개에 더 녹아야 한다')

  // 골짜기(주변보다 낮은 곳)는 능선보다 안개가 더 고이고, 창을 수평 이동해도 세계 좌표 기준 안개 무늬가 이어진다.
  const valley=patch({depth:0,pigment:[42,50,40],elevation:(x,y)=>Math.hypot(x-26,y-9)<40?0:18})
  const ridge=patch({depth:0,pigment:[42,50,40],elevation:(x,y)=>Math.hypot(x-26,y-9)<40?18:0})
  assert(mean(valley(foggyLight))>mean(ridge(foggyLight))+5,'골짜기가 능선보다 안개가 더 고여야 한다')
  const shifted=patch({depth:0,pigment:[42,50,40],originX:16})(foggyLight)
  for(let y=0;y<height;y++)for(let x=0;x<width-16;x++){
    const a=(y*width+x+16)*4,b=(y*width+x)*4
    assert.deepEqual([darkFog[a],darkFog[a+1],darkFog[a+2]],[shifted[b],shifted[b+1],shifted[b+2]])
  }
})

test('수면 반짝임은 역광에서 순광보다 강하고 급한 둑 아래 물가에는 어두운 그늘선이 생긴다',t=>{
  memoryCanvas(t)
  const water=patch({depth:.16,pigment:[130,126,110]})
  const back=water({...fieldSun(0,.85),ambient:.75})
  const front=water({...fieldSun(180,.85),ambient:.75})
  const peakLuma=(px:Uint8ClampedArray)=>{
    let max=0
    for(let i=0;i<px.length;i+=4){
      const y=.2126*px[i]+.7152*px[i+1]+.0722*px[i+2]
      if(y>max)max=y
    }
    return max
  }
  assert.ok(peakLuma(back)>peakLuma(front)+12,'역광 정반사 반짝임이 순광보다 뚜렷해야 한다')

  // 상단 절반이 마른 둑이고 하단 절반이 얕은 하천일 때 급한 둑(grade 높음) 바로 아래 1~2px 수면이 완만한 둑보다 어둡다.
  const bankRow=(grade:number,cut:number)=>{
    const f=(v=0)=>new Float32Array(n).fill(v)
    const depth=f(),flowX=f(),wet=f(),rgb=new Uint8ClampedArray(n*4)
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=y*width+x,isWater=y>=6
      rgb.set([140,134,116,255],4*i)
      depth[i]=isWater?.08:0;flowX[i]=isWater?1:0;wet[i]=isWater?1:0
    }
    const ground:FieldGround={
      rgb,depth,flowX,flowY:f(),normalX:f(),normalY:f(),roughness:f(.7),reflectance:f(.1),wetness:wet,
      turbidity:f(),rock:f(),soil:f(),wakeWeight:f(),wakePhase:f(),wakeSources:new Map(),
    }
    const site:FieldSite={
      env:'meadow',water:'stream',site:{} as FieldBiome['site'],originX:0,originY:0,
      worldWidth:8192,worldHeight:4096,seed:31,wrapX:x=>((x%8192)+8192)%8192,
      sample:(_x,y)=>({
        env:'meadow',water:y>=6?'stream':'dry',site:{} as FieldBiome['site'],depth:y>=6?.08:0,elevation:0,
        groundColor:[140,134,116],biomeBlend:[{env:'meadow',weight:1}],flowX:y>=6?1:0,flowY:0,flowEnergy:.5,
        riverBank:{floorM:.14,accessM:.14,datumM:.14,stageM:.22,depthM:y>=6?.08:0,grade,stable:1,gravel:.2,cut,normalDepth:.08},
      }),
    }
    const empty=new Uint8ClampedArray(n)
    const plants:FieldPlants={
      hasSubmerged:false,count:0,shadowChanges:undefined,shadow:()=>empty,
      riverCanopy:()=>empty,canopy:()=>({ground:empty,sample:()=>0}),draw:()=>{},
    }
    const r=fieldRenderer(site,ground,plants,width,height)
    r.relight(fieldSun(0,.75))
    const px=(r.render(0,0,{x:0,y:0,width,height}) as unknown as PixelCanvas).pixels
    let sum=0
    for(let x=4;x<width-4;x++){
      const k=(6*width+x)*4
      sum+=.2126*px[k]+.7152*px[k+1]+.0722*px[k+2]
    }
    return sum/(width-8)
  }
  assert.ok(bankRow(.0085,.6)+10<bankRow(.0015,0),'급한 둑 아래 물선에 어두운 그늘선이 생겨야 한다')
})
