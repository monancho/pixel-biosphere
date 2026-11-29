import {
  BAKED_REGION,GLOBAL_REGION,LAST_REGION,REGION_COLUMNS,REGION_ROWS,TILE,regionSide,
  VIEW_WIDTH,WORLD_WIDTH,WORLD_HEIGHT,COARSE_MIP_WIDTH,DETAIL_MIP_HEIGHT,DETAIL_MIP_WIDTH,
  type Rect,type TileKey,
} from './grid.ts'
import type {Pixels} from './bake.worker.ts'
import type {RegionResult} from './bake-region.ts'
import {FIELD_SIDE,FIELD_LAYERS,MIP_SIDE,MIP_ROWS} from './field-material.ts'
import {POINTER_SLOTS,type FieldFrame} from './field-frame.ts'
import type {Device,GPU,GPUCanvas,TimestampWrites} from './gpu-api.ts'
import {currentSurface} from '../ui/field-current.ts'
import {causticSurface} from '../ui/field-river-optics.ts'
import shader from './explore.wgsl?raw'
import fieldShader from './field.wgsl?raw'
import globeShader from './globe.wgsl?raw'
import {CLOUD_SLOTS,GLOBE_MAP,MORPH_END,globeUniform,type GlobeFrame} from './globe-frame.ts'
import {WEATHER_MAP} from './weather.ts'
import {atlasLevels} from './demo-format.ts'
import {CAPTURE_TILE_CAPACITY,TILE_CAPACITY} from './explore-view.ts'

const FIELD_CAPACITY=16,CAPTURE_FIELD_CAPACITY=12
const MAX_INSTANCES=256,FLOATS=24
const TextureUsage={copySource:1,copyDestination:2,textureBinding:4,renderAttachment:16}
const BufferUsage={mapRead:1,copySource:4,copyDestination:8,vertex:32,uniform:64,queryResolve:512}
export type DrawTile={id:string;rect:Rect;width:number;rows:number;flip?:boolean;fade?:number;
  opacity?:number;edges?:[number,number,number,number];neighbors?:string[];
  field?:{left:number;top:number;level:0|1|2};region?:{level:number};cell?:Pick<TileKey,'x'|'y'>}

function tileSlots(capacity:number){
  const slots=new Map<string,number>()
  return {
    assign(id:string){
      const old=slots.get(id)
      if(old!==undefined)return old
      let slot=slots.size
      if(slot===capacity){
        const first=slots.keys().next().value!
        slot=slots.get(first)!
        slots.delete(first)
      }
      slots.set(id,slot)
      return slot
    },
    use(id:string){
      const slot=slots.get(id)
      if(slot!==undefined){slots.delete(id);slots.set(id,slot)}
      return slot
    },
    has:(id:string)=>slots.has(id),
  }
}

function timer(device:Device,onTiming:(ms:number)=>void){
  const querySet=device.createQuerySet({type:'timestamp',count:2})
  const resolved=device.createBuffer({size:16,usage:BufferUsage.queryResolve|BufferUsage.copySource})
  const pool=Array.from({length:3},()=>({busy:false,buffer:device.createBuffer({size:16,usage:BufferUsage.mapRead|BufferUsage.copyDestination})}))
  return {
    querySet,
    read(command:ReturnType<Device['createCommandEncoder']>){
      const slot=pool.find(item=>!item.busy)
      if(!slot)return
      slot.busy=true
      command.resolveQuerySet(querySet,0,2,resolved,0)
      command.copyBufferToBuffer(resolved,0,slot.buffer,0,16)
      return ()=>{
        void slot.buffer.mapAsync(1).then(()=>{
          const [start,end]=new BigUint64Array(slot.buffer.getMappedRange())
          slot.buffer.unmap()
          if(end>=start&&start>0n)onTiming(Number(end-start)/1e6)
        }).catch(()=>{}).finally(()=>{slot.busy=false})
      }
    },
  }
}

function filterPolarClouds(cloud:ArrayBuffer){
  const {width:w,height:h}=WEATHER_MAP,plane=w*h*4
  const src=new Uint8Array(cloud),dst=new Uint8Array(src)
  const sinLat=new Float32Array(h),cosLat=new Float32Array(h)
  const cosLon=new Float32Array(w),sinLon=new Float32Array(w)
  for(let y=0;y<h;y++){
    const lat=(.5-(y+.5)/h)*Math.PI
    sinLat[y]=Math.sin(lat);cosLat[y]=Math.cos(lat)
  }
  for(let x=0;x<w;x++){
    const lon=((x+.5)/w-.5)*Math.PI*2
    cosLon[x]=Math.cos(lon);sinLon[x]=Math.sin(lon)
  }
  const invSigma2=1/(.145*.145)
  const smoothstep=(lo:number,hi:number,v:number)=>{
    const t=Math.max(0,Math.min(1,(v-lo)/(hi-lo)))
    return t*t*(3-2*t)
  }
  for(let slot=0;slot<CLOUD_SLOTS;slot++){
    const base=slot*plane
    for(let y=0;y<h;y++){
      const blend=smoothstep(.45,.78,Math.abs(sinLat[y]))
      if(blend<=0){
        for(let x=0;x<w;x++){const o=base+(y*w+x)*4;dst[o+3]=src[o]}
        continue
      }
      const sy=sinLat[y],cy=cosLat[y]
      const y0=Math.max(0,y-4),y1=Math.min(h-1,y+4)
      for(let x=0;x<w;x++){
        const nx=cy*cosLon[x],nz=cy*sinLon[x]
        let sumC=0,sumW=0
        for(let j=y0;j<=y1;j++){
          const sj=sinLat[j],cj=cosLat[j],row=base+j*w*4
          const sySj=sy*sj
          for(let i=0;i<w;i++){
            const dot=sySj+nx*cj*cosLon[i]+nz*cj*sinLon[i]
            const d=1-dot
            if(d>.22)continue
            const weight=cj*Math.exp(-d*invSigma2)
            sumC+=src[row+i*4]*weight
            sumW+=weight
          }
        }
        const o=base+(y*w+x)*4
        dst[o+3]=sumW>0?Math.round(src[o]*(1-blend)+(sumC/sumW)*blend):src[o]
      }
    }
  }
  return dst.buffer
}

function makePatterns(device:Device){
  const width=256,height=256
  const texture=device.createTexture({size:{width,height,depthOrArrayLayers:2},format:'rgba8unorm',
    usage:TextureUsage.textureBinding|TextureUsage.copyDestination})
  const waves=currentSurface(),caustics=causticSurface()
  const data=new Uint8Array(width*height*8),plane=waves.length
  for(let i=0;i<plane;i++)data[i]=Math.round(255*(waves[i]+127)/254)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=2*((y&127)*128+(x&127)),j=plane+4*(y*width+x)
    data[j]=caustics[i];data[j+1]=caustics[i+1]
  }
  device.queue.writeTexture({texture,origin:{z:0}},data.buffer,{bytesPerRow:width*4,rowsPerImage:height},
    {width,height,depthOrArrayLayers:2})
  const sampler=device.createSampler({addressModeU:'repeat',addressModeV:'repeat',minFilter:'linear',magFilter:'linear'})
  return {view:texture.createView({dimension:'2d-array'}),sampler}
}

export async function createRenderer(canvas:HTMLCanvasElement,onError:(message:string)=>void,
  {capture,onTiming}:{capture:boolean;onTiming?:(ms:number)=>void}){
  const {gpu}=navigator as Navigator&{gpu?:GPU}
  const adapter=await gpu?.requestAdapter()
  if(!gpu||!adapter)return
  const timed=onTiming&&adapter.features.has('timestamp-query')
  const device=await adapter.requestDevice(timed?{requiredFeatures:['timestamp-query']}:undefined)
  const context=canvas.getContext('webgpu') as GPUCanvas|null
  if(!context)return
  const format=gpu.getPreferredCanvasFormat()
  context.configure({device,format,usage:TextureUsage.renderAttachment|TextureUsage.copySource})
  void device.lost.then(info=>onError(info.message||'WebGPU 장치 연결이 끊겼습니다.'))
  device.addEventListener('uncapturederror',event=>{
    onError((event as Event&{error?:{message:string}}).error?.message??'WebGPU 렌더링 오류')
  })

  const screen={width:canvas.width,height:canvas.height}
  const screenConstants={constants:{screenWidth:screen.width,screenHeight:screen.height}}
  const rgba='rgba8unorm'
  const usage=TextureUsage.textureBinding|TextureUsage.copyDestination
  const tileCapacity=capture?CAPTURE_TILE_CAPACITY:TILE_CAPACITY
  const fieldCapacity=capture?CAPTURE_FIELD_CAPACITY:FIELD_CAPACITY
  const texture=device.createTexture({
    size:{width:Math.max(TILE,VIEW_WIDTH),height:TILE,depthOrArrayLayers:tileCapacity},format:rgba,usage,
  })
  const regionSlotSize={width:REGION_COLUMNS,height:REGION_ROWS,depthOrArrayLayers:3}
  const regionSlots=device.createTexture({size:regionSlotSize,format:'rgba8uint',usage})
  const regionData=new Uint8Array(REGION_COLUMNS*REGION_ROWS*4*regionSlotSize.depthOrArrayLayers)
  const globeWidth=WORLD_WIDTH>>GLOBAL_REGION
  const atlas=device.createTexture({size:{width:globeWidth,height:globeWidth/2},format:rgba,usage,
    mipLevelCount:LAST_REGION-GLOBAL_REGION+1})
  const initialMap=device.createTexture({size:GLOBE_MAP,format:rgba,usage})
  const weather=device.createTexture({size:{...WEATHER_MAP,depthOrArrayLayers:CLOUD_SLOTS},format:rgba,usage})
  const fields=device.createTexture({
    size:{width:FIELD_SIDE,height:FIELD_SIDE,depthOrArrayLayers:fieldCapacity*FIELD_LAYERS},format:rgba,usage,
  })
  const layers=[0,1,2].map(()=>device.createTexture({
    size:screen,format:rgba,usage:TextureUsage.textureBinding|TextureUsage.renderAttachment,
  }).createView())
  const previousWorld=device.createTexture({size:screen,format,usage})
  const data=new Float32Array(layers.length*MAX_INSTANCES*FLOATS)
  const instances=device.createBuffer({size:data.byteLength,usage:BufferUsage.vertex|BufferUsage.copyDestination})
  const screenUniform=new Float32Array(4),lighting=new Float32Array((12+POINTER_SLOTS*2)*4)
  const amount=device.createBuffer({size:screenUniform.byteLength,usage:BufferUsage.uniform|BufferUsage.copyDestination})
  const frameBuffer=device.createBuffer({size:lighting.byteLength,usage:BufferUsage.uniform|BufferUsage.copyDestination})
  const globeData=new Float32Array(20)
  const globeBuffer=device.createBuffer({size:globeData.byteLength,usage:BufferUsage.uniform|BufferUsage.copyDestination})
  const module=device.createShaderModule({code:fieldShader+'\n'+shader+'\n'+globeShader})
  const [tilePipeline,screenPipeline]=await Promise.all([
    device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'tileVertex',...screenConstants,buffers:[{
      arrayStride:FLOATS*4,stepMode:'instance',attributes:[
        {shaderLocation:0,offset:0,format:'float32x4'},{shaderLocation:1,offset:16,format:'float32x4'},
        {shaderLocation:2,offset:32,format:'float32x4'},{shaderLocation:3,offset:48,format:'float32x4'},
        {shaderLocation:4,offset:64,format:'float32x4'},{shaderLocation:5,offset:80,format:'float32x4'},
      ],
    }]},fragment:{module,entryPoint:'tileFragment',targets:[{format:rgba}]}}),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'screenVertex'},
      fragment:{module,entryPoint:'screenFragment',...screenConstants,targets:[{format}]}}),
  ])
  const patterns=makePatterns(device)
  const tileView=texture.createView({dimension:'2d-array'})
  const tileGroup=device.createBindGroup({layout:tilePipeline.getBindGroupLayout(0),entries:[
    {binding:0,resource:tileView},{binding:1,resource:fields.createView({dimension:'2d-array'})},
    {binding:2,resource:{buffer:frameBuffer}},{binding:3,resource:patterns.view},{binding:4,resource:patterns.sampler},
  ]})
  const screenGroup=device.createBindGroup({layout:screenPipeline.getBindGroupLayout(0),
    entries:[{binding:0,resource:layers[0]},{binding:1,resource:layers[1]},{binding:2,resource:{buffer:amount}},
      {binding:3,resource:{buffer:globeBuffer}},{binding:4,resource:atlas.createView()},
      {binding:5,resource:initialMap.createView()},{binding:6,resource:weather.createView({dimension:'2d-array'})},
      {binding:7,resource:patterns.sampler},{binding:8,resource:layers[2]},
      {binding:9,resource:previousWorld.createView()},{binding:10,resource:tileView},
      {binding:11,resource:regionSlots.createView({dimension:'2d-array'})}]})
  const profile=timed?timer(device,onTiming):undefined
  const tiles=tileSlots(tileCapacity),near=tileSlots(fieldCapacity)
  const mipId=(id:string)=>id+':mip'
  const regionId=(id:string)=>id+':region'

  function upload(id:string,pixels:Pixels){
    if('field' in pixels||'mips' in pixels){
      if(!tiles.has(mipId(id))){
        const slot=tiles.assign(mipId(id))
        const mips='mips' in pixels?pixels.mips:pixels.field.mips
        device.queue.writeTexture({texture,origin:{z:slot}},mips,
          {bytesPerRow:MIP_SIDE*4},{width:MIP_SIDE,height:MIP_ROWS})
      }
      if('mips' in pixels)return
      const z=near.assign(id)*FIELD_LAYERS
      device.queue.writeTexture({texture:fields,origin:{z}},pixels.field.material,
        {bytesPerRow:FIELD_SIDE*4,rowsPerImage:FIELD_SIDE},{width:FIELD_SIDE,height:FIELD_SIDE,depthOrArrayLayers:FIELD_LAYERS})
      return
    }
    const {width,height,rgba}=pixels
    const slot=tiles.assign(id)
    device.queue.writeTexture({texture,origin:{z:slot}},rgba,{bytesPerRow:width*4},{width,height})
  }

  function uploadRegion(id:string,key:TileKey,result:RegionResult,newChunk:boolean){
    if(result.base)upload(id,{width:TILE,height:TILE,rgba:result.base})
    if(result.detail&&!tiles.has(regionId(id))){
      const z=tiles.assign(regionId(id))
      device.queue.writeTexture({texture,origin:{z}},result.detail,
        {bytesPerRow:DETAIL_MIP_WIDTH*4},{width:DETAIL_MIP_WIDTH,height:DETAIL_MIP_HEIGHT})
    }
    if(!newChunk)return
    let row=0
    for(let level=GLOBAL_REGION;level<=LAST_REGION;level++){
      const side=regionSide(level)
      const pixels=new Uint8Array(result.coarse,row*COARSE_MIP_WIDTH*4,((side-1)*COARSE_MIP_WIDTH+side)*4)
      const origin={x:key.x*side,y:key.y*side,z:0}
      device.queue.writeTexture({texture:atlas,origin,mipLevel:level-GLOBAL_REGION},pixels,
        {bytesPerRow:COARSE_MIP_WIDTH*4},{width:side,height:side})
      row+=side
    }
  }

  function record(items:DrawTile[],offset:number){
    let count=0
    for(const {id,rect,width,rows,flip,field,region,fade,opacity,edges,neighbors} of items){
      const slot=field?.level===0?near.use(id):tiles.use(field?mipId(id):region?regionId(id):id)
      if(slot===undefined)continue
      const start=offset+count*FLOATS
      data[start]=rect.left;data[start+1]=rect.top;data[start+2]=rect.width;data[start+3]=rect.height
      data[start+4]=width;data[start+5]=flip?-rows:rows
      data[start+6]=slot*(field?.level===0?FIELD_LAYERS:1)
      data[start+7]=opacity??-1
      data[start+8]=field?.left??0;data[start+9]=field?.top??0
      data[start+10]=field?field.level+1:region?4+region.level-(GLOBAL_REGION-2):0
      data[start+11]=fade??1
      if(edges)data.set(edges,start+12)
      else data.fill(1,start+12,start+16)
      data.fill(-1,start+16,start+24)
      if(neighbors)for(const [i,neighbor] of neighbors.entries()){
        data[start+16+i]=tiles.use(mipId(neighbor))??-1
      }
      if(++count===MAX_INSTANCES)break
    }
    return count
  }

  const stride=MAX_INSTANCES*FLOATS
  let counts=[0,0,0]
  function setTiles(fine:DrawTile[],coarse:DrawTile[],fallback:DrawTile[],blend:number,arrival:number,level:number,local=false){
    if(level>MORPH_END&&level<GLOBAL_REGION){
      regionData.fill(0)
      for(const [layer,items] of [fine,coarse,fallback].entries()){
        for(const {id,cell,region,fade} of items){
          if(!cell)continue
          const slot=tiles.use(region?regionId(id):id)
          if(slot===undefined)continue
          const start=4*((layer*REGION_ROWS+cell.y)*REGION_COLUMNS+cell.x)
          regionData[start]=slot+1
          regionData[start+1]=region?region.level-BAKED_REGION:0
          regionData[start+2]=Math.round((fade??1)*255)
        }
      }
      device.queue.writeTexture({texture:regionSlots,origin:{z:0}},regionData,
        {bytesPerRow:REGION_COLUMNS*4,rowsPerImage:REGION_ROWS},regionSlotSize)
    }else if(level<=MORPH_END){
      counts=[record(fine,0),record(coarse,stride),record(fallback,2*stride)]
      device.queue.writeBuffer(instances,0,data)
    }
    screenUniform[0]=blend
    screenUniform[1]=arrival
    screenUniform[2]=Number(fallback.length>0)+2*Number(local)
  }

  function draw(frame:FieldFrame,globe:GlobeFrame,worldMix:number,captureWorld:boolean,measure=false){
    const {light,snow,windEast,windNorth,waterTime,windTime,windOn,seedPhase}=frame
    const a=light.atmosphere,y=Math.max(-1,Math.min(1,light.y))
    const warmth=a?.warmth??Math.max(0,Math.min(1,(.38-y)/.40))
    const warm=warmth*Math.max(0,Math.min(1,(y+.03)/.07))
    lighting.set([light.x,y,light.z,light.power],0)
    lighting.set([light.ambient??1,a?.cloud??0,a?.directShare??1,warmth],4)
    lighting.set([a?.extinction??0,a?.fog??0,snow,a?.rain??0],8)
    lighting.set([waterTime,windTime,seedPhase%173,Number(windOn)],12)
    lighting.set([windEast,windNorth,seedPhase&255,(seedPhase>>>8)&255],16)
    lighting.set(a?.sunTint??[.72*(1+.48*warm),.67*(1+.08*warm),.56*(1-.46*warm)],20)
    lighting.set(a?.ambientTint??[.68*(1-.07*warm),.71*(1-.01*warm),.74*(1+.09*warm)],24)
    const palette=[
      a?.skyTint??[156+23*warm,182-3*warm,175-17*warm],
      a?.fordSkyTint??[166+22*warm,192-4*warm,189-20*warm],
      a?.glintTint??[244+10*warm,238-17*warm,208-67*warm],
      a?.haze??[0,0,0],
    ]
    for(const [i,rgb] of palette.entries())for(let ch=0;ch<3;ch++)lighting[28+i*4+ch]=rgb[ch]/255
    lighting[31]=globe.camera.level
    lighting[43]=(seedPhase%997)*.13
    let activePointers=0
    const ptr=frame.pointer
    if(ptr&&ptr.count>0){
      for(const s of ptr.slots){
        if(s.strength<=0||activePointers>=POINTER_SLOTS)continue
        const pOff=48+activePointers*4,dOff=48+POINTER_SLOTS*4+activePointers*4
        lighting[pOff]=s.x;lighting[pOff+1]=s.y;lighting[pOff+2]=s.age;lighting[pOff+3]=s.strength
        lighting[dOff]=s.dx;lighting[dOff+1]=s.dy;lighting[dOff+2]=s.speed;lighting[dOff+3]=0
        activePointers++
      }
    }
    lighting[44]=activePointers
    lighting[45]=Math.max(waterTime,windTime)
    lighting[46]=0;lighting[47]=0
    device.queue.writeBuffer(frameBuffer,0,lighting)
    screenUniform[3]=worldMix
    device.queue.writeBuffer(amount,0,screenUniform)
    globeUniform(globe,globeData,screen.height,globe.camera.level>MORPH_END&&globe.camera.level<GLOBAL_REGION)
    device.queue.writeBuffer(globeBuffer,0,globeData)
    const command=device.createCommandEncoder()
    const active=measure?profile:undefined
    const tiled=globe.camera.level<=MORPH_END
    const begin=(view:object,timestampWrites?:TimestampWrites)=>command.beginRenderPass({timestampWrites,colorAttachments:[
      {view,clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'},
    ]})
    if(tiled)for(const [i,view] of layers.entries()){
      if(i===2&&!counts[i])continue
      const pass=begin(view,i===0&&active?{querySet:active.querySet,beginningOfPassWriteIndex:0}:undefined)
      if(counts[i]){
        pass.setPipeline(tilePipeline);pass.setBindGroup(0,tileGroup)
        pass.setVertexBuffer(0,instances,i*stride*4);pass.draw(6,counts[i])
      }
      pass.end()
    }
    const current=context!.getCurrentTexture()
    const pass=begin(current.createView(),active?{
      querySet:active.querySet,beginningOfPassWriteIndex:tiled?undefined:0,endOfPassWriteIndex:1,
    }:undefined)
    pass.setPipeline(screenPipeline);pass.setBindGroup(0,screenGroup);pass.draw(3);pass.end()
    if(captureWorld)command.copyTextureToTexture({texture:current},{texture:previousWorld},screen)
    const readTiming=active?.read(command)
    device.queue.submit([command.finish()])
    readTiming?.()
  }

  return {
    has:tiles.has,hasField:near.has,hasMip:(id:string)=>tiles.has(mipId(id)),hasRegionMip:(id:string)=>tiles.has(regionId(id)),
    upload,uploadRegion,setTiles,draw,timestampQuery:Boolean(profile),
    settled:()=> (device.queue as typeof device.queue&{onSubmittedWorkDone():Promise<void>}).onSubmittedWorkDone(),
    uploadAtlas(levels:ArrayBuffer[]){
      for(const [i,level] of atlasLevels.entries()){
        const width=WORLD_WIDTH>>level,height=WORLD_HEIGHT>>level
        device.queue.writeTexture({texture:atlas,origin:{z:0},mipLevel:i},levels[i],{bytesPerRow:width*4},{width,height})
      }
    },
    uploadGlobe(albedo:ArrayBuffer){
      device.queue.writeTexture({texture:initialMap,origin:{z:0}},albedo,{bytesPerRow:GLOBE_MAP.width*4},GLOBE_MAP)
    },
    uploadCloud(cloud:ArrayBuffer){
      device.queue.writeTexture({texture:weather,origin:{z:0}},filterPolarClouds(cloud),
        {bytesPerRow:WEATHER_MAP.width*4,rowsPerImage:WEATHER_MAP.height},{...WEATHER_MAP,depthOrArrayLayers:CLOUD_SLOTS})
    },
  }
}
