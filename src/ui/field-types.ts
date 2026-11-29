import type {FloraSite} from '../core/potential-flora.ts'
import type {RockWakeSource} from './field-wake.ts'
import type {RenderContext} from './render-canvas.ts'

export type FieldWater='dry'|'stream'|'shore'|'sea'
export type FieldRiverBank={
  floorM:number;accessM:number;datumM:number;stageM:number;depthM:number
  grade:number;stable:number;gravel:number;cut:number;normalDepth:number
}
export type FieldBiome={
  env:string;water:FieldWater;site:FloraSite;depth:number;elevation:number
  groundColor:[number,number,number];biomeBlend:{env:string;weight:number}[]
  flowX:number;flowY:number;flowEnergy?:number;turbidity?:number;salinity?:number
  riverBank?:FieldRiverBank;tidalBedM?:number;tidalLowM?:number;estuarySeaShare?:number;referenceDepth?:number
  /** 관측 모드에서만 있다. 그날의 적설 피복(0–1)·적설 수량(mm)·일 강수(mm)·지표풍(m/s). */
  snowCover?:number;snowMm?:number;rainMm?:number;windEast?:number;windNorth?:number
}
/** 근경 좌표의 층서 위상(px)과 주향. 행성 전체에서 연속인 스칼라라서 창과 타일 경계에서 끊기지 않는다. */
export type FieldStrata={phase:number;along:number;strikeX:number;strikeY:number}
export type FieldSite={
  seed:number;env:string;water:FieldWater;site:FloraSite;originX:number;originY:number
  worldWidth:number;worldHeight:number;wrapX:(x:number)=>number
  sample:(worldX:number,worldY:number)=>FieldBiome
  seasonAt?:(worldX:number,worldY:number)=>{phase:number;strength:number;dryness:number}
  strata?:(worldX:number,worldY:number)=>FieldStrata
}
export type FieldGround={
  rgb:Uint8ClampedArray;depth:Float32Array;normalX:Float32Array;normalY:Float32Array
  soil:Float32Array;rock:Float32Array;flowX:Float32Array;flowY:Float32Array
  roughness:Float32Array;reflectance:Float32Array;wetness:Float32Array;turbidity:Float32Array
  observedSnow?:Float32Array
  wakeWeight:Float32Array;wakePhase:Float32Array;wakeSources:Map<string,RockWakeSource>
}
export type FieldAtmosphere={
  /** 관측 모드 대기 광학(sampleAirLight 기준). 수동 모드에는 없다. */
  direct:number;diffuse:number;directShare:number;beam:number;warmth:number;cloud:number
  fog:number;extinction:number;rain:number
  haze:[number,number,number]
  sunTint:[number,number,number];ambientTint:[number,number,number]
  skyTint:[number,number,number];fordSkyTint:[number,number,number];glintTint:[number,number,number]
}
export type FieldLight={x:number;y:number;z:number;power:number;ambient?:number;atmosphere?:FieldAtmosphere}
export type FieldPlants={
  readonly hasSubmerged:boolean
  rootSignature?:()=>string
  canopy:(light:FieldLight)=>{ground:Uint8ClampedArray;sample:(worldX:number,worldY:number,heightPx?:number)=>number}
  riverCanopy:(light:FieldLight)=>Uint8ClampedArray
  draw:(ctx:RenderContext,pass:'under'|'over',light:FieldLight,windTime:number,waterTime?:number)=>void
  drawReflection?:(ctx:RenderContext,light:FieldLight,time:number)=>boolean
  readonly shadowChanges:ReadonlyArray<number>|undefined
  shadow:(light:FieldLight,windTime:number)=>Uint8ClampedArray;count:number
}
