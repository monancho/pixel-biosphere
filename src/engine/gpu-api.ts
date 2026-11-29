// TypeScript DOM 라이브러리에 없는 WebGPU 인터페이스 중 탐사 화면에서 쓰는 부분.
type Format='rgba8unorm'|'bgra8unorm'
type Extent={width:number;height:number;depthOrArrayLayers?:number}
type View=object
type Buffer={mapAsync(mode:number):Promise<void>;getMappedRange():ArrayBuffer;unmap():void}
type BindGroup=object
type Shader=object
type Pipeline={getBindGroupLayout(index:number):object}
type Texture={createView(descriptor?:{dimension:'2d-array'}):View}
type Command=object
type QuerySet=object
export type TimestampWrites={querySet:QuerySet;beginningOfPassWriteIndex?:number;endOfPassWriteIndex?:number}
type PipelineDescriptor={
  layout:'auto'
  vertex:{module:Shader;entryPoint:string;buffers?:{
    arrayStride:number;stepMode:'instance';attributes:{shaderLocation:number;offset:number;format:'float32x3'|'float32x4'}[]
  }[]}
  fragment:{module:Shader;entryPoint:string;targets:{format:Format}[]}
}
type Pass={
  setPipeline(pipeline:Pipeline):void
  setBindGroup(index:number,group:BindGroup):void
  setVertexBuffer(slot:number,buffer:Buffer,offset?:number):void
  draw(vertexCount:number,instanceCount?:number):void
  end():void
}
export type Device=EventTarget&{
  lost:Promise<{message:string}>
  createTexture(descriptor:{size:Extent;format:Format|'rgba8uint';usage:number;mipLevelCount?:number}):Texture
  createBuffer(descriptor:{size:number;usage:number}):Buffer
  createQuerySet(descriptor:{type:'timestamp';count:number}):QuerySet
  createSampler(descriptor:{addressModeU:'repeat';addressModeV:'repeat';minFilter:'linear';magFilter:'linear'}):object
  createShaderModule(descriptor:{code:string}):Shader
  createRenderPipelineAsync(descriptor:PipelineDescriptor):Promise<Pipeline>
  createBindGroup(descriptor:{layout:object;entries:{binding:number;resource:View|{buffer:Buffer}}[]}):BindGroup
  createCommandEncoder():{
    beginRenderPass(descriptor:{timestampWrites?:TimestampWrites;colorAttachments:{view:View;clearValue:number[];loadOp:'clear';storeOp:'store'}[]}):Pass
    resolveQuerySet(querySet:QuerySet,firstQuery:number,count:number,destination:Buffer,destinationOffset:number):void
    copyBufferToBuffer(source:Buffer,sourceOffset:number,destination:Buffer,destinationOffset:number,size:number):void
    copyTextureToTexture(source:{texture:Texture},destination:{texture:Texture},size:Extent):void
    finish():Command
  }
  queue:{
    writeBuffer(buffer:Buffer,offset:number,data:Float32Array<ArrayBuffer>):void
    writeTexture(destination:{texture:Texture;origin:{x?:number;y?:number;z:number};mipLevel?:number},data:ArrayBuffer|Uint8Array<ArrayBuffer>,
      layout:{bytesPerRow:number;rowsPerImage?:number},size:Extent):void
    submit(commands:Command[]):void
  }
}
export type GPU={requestAdapter():Promise<{features:Set<string>;requestDevice(options?:{requiredFeatures:string[]}):Promise<Device>}|null>;getPreferredCanvasFormat():Format}
export type GPUCanvas={configure(options:{device:Device;format:Format;usage?:number}):void;getCurrentTexture():Texture}
