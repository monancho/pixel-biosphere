import type {ContinentalAtlas} from '../core/continental.ts'
import {potentialFloraAt} from '../core/potential-flora.ts'
import {seedHash} from '../core/random.ts'
import {WORLD_HEIGHT,WORLD_WIDTH,mod,surfacePoint} from './grid.ts'
import {unit} from './field-material.ts'

export const WEATHER_MAP={width:64,height:32}
export const WEATHER_HOURS=3
const cells=WEATHER_MAP.width*WEATHER_MAP.height
const slots=24/WEATHER_HOURS
export type WeatherSample={snow:number;fog:number;rain:number;cloud:number;windEast:number;windNorth:number}
export const clearWeather:WeatherSample={snow:0,fog:0,rain:0,cloud:0,windEast:0,windNorth:0}
export type WeatherWorld={albedo:ArrayBuffer;terrain:Uint8Array<ArrayBuffer>}
export const smooth=(t:number)=>unit(t)**2*(3-2*unit(t))
const rise=(v:number,lo:number,hi:number)=>smooth((v-lo)/(hi-lo))
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const quantize=(value:number)=>Math.round(unit(value)*255)

function weatherRandom(seed:number,cell:number){
  let hash=(seed^Math.imul(cell+1,0x9e3779b1))>>>0
  hash=Math.imul(hash^(hash>>>16),0x7feb352d)
  hash=Math.imul(hash^(hash>>>15),0x846ca68b)
  return ((hash^(hash>>>16))>>>0)/4294967296
}

export function weatherTerrain(atlas:ContinentalAtlas){
  const terrain=new Uint8Array(cells*3)
  for(let y=0;y<WEATHER_MAP.height;y++)for(let x=0;x<WEATHER_MAP.width;x++){
    const col=Math.floor((x+.5)*atlas.width/WEATHER_MAP.width)
    const row=Math.floor((y+.5)*atlas.height/WEATHER_MAP.height)
    const i=row*atlas.width+col,k=(y*WEATHER_MAP.width+x)*3
    const {site,scores}=potentialFloraAt(atlas,i)
    const latitude=Math.abs(2*(y+.5)/WEATHER_MAP.height-1)
    const cold=Math.max(rise(latitude,.64,.94),rise(site.elevationM,1900,3700),1-rise(site.coldC,-13,4))
    const wetland=Math.max(site.ponding,scores[13],scores[15],scores[21])
    const hollow=Math.max(1-rise(site.elevationM,120,800),1-rise(site.slope,.04,.25))
    const humidity=site.domain===1?.75:site.domain===2?.52:Math.max(site.moisture,.86*site.rain)
    const fog=Math.max(wetland,.86*rise(humidity,.34,.72)*hollow)
    terrain[k]=quantize(cold)
    terrain[k+1]=quantize(fog)
    terrain[k+2]=quantize(humidity)
  }
  return terrain
}

function forecast(terrain:Uint8Array,seed:string,slot:number){
  const pixels=new Uint8Array(cells*4),wind=new Uint8Array(cells*2)
  const window=mod(slot,slots)
  const pattern=seedHash(seed+'/날씨/'+window),strength=seedHash(seed+'/날씨 세기/'+window)
  for(let i=0;i<cells;i++){
    const x=i%WEATHER_MAP.width,y=Math.floor(i/WEATHER_MAP.width)
    const k=i*3,lat=1-2*(y+.5)/WEATHER_MAP.height
    const cold=terrain[k]/255,wet=terrain[k+1]/255,humidity=terrain[k+2]/255
    const dice=weatherRandom(pattern,i)
    const local=mod(slot*WEATHER_HOURS+24*((x+.5)/WEATHER_MAP.width-.5),24)
    const dawn=1-rise(Math.min(Math.abs(local-5),24-Math.abs(local-5)),2,7)
    const snowChance=.73*rise(cold,.44,.90)
    const fogChance=(.24+.55*dawn)*rise(wet,.26,.87)
    const rainChance=.40*rise(humidity,.36,.84)*(1-cold*.75)
    const intensity=.59+.40*weatherRandom(strength,i)
    let snow=0,fog=0,rain=0,cloud=.03+.22*humidity+.11*dice
    if(dice<snowChance){snow=intensity*cold;cloud=.60+.32*intensity}
    else if(dice<snowChance+fogChance*(1-snowChance)){fog=intensity*wet;cloud=.28+.39*humidity}
    else if(dice<snowChance+(fogChance+rainChance*(1-fogChance))*(1-snowChance)){
      rain=intensity;cloud=.68+.29*intensity
    }
    const offset=i*4
    pixels[offset]=quantize(cloud);pixels[offset+1]=quantize(fog)
    pixels[offset+2]=quantize(rain);pixels[offset+3]=quantize(snow)
    wind[2*i]=128+Math.round((5*Math.sin(Math.PI*(Math.abs(lat)*2-.38))+3*(dice-.5))*2)
    wind[2*i+1]=128+Math.round((2.8*Math.sin(3*Math.PI*lat)+2*(dice-.5))*2)
  }
  return {pixels,wind}
}

export function weatherPhase(hour:number){
  const value=mod(hour,24)/WEATHER_HOURS,slot=Math.floor(value)
  return {slot,blend:smooth(value-slot)}
}

export function weatherPair(terrain:Uint8Array,seed:string,slot:number){
  const a=forecast(terrain,seed,slot),b=forecast(terrain,seed,slot+1)
  const clouds=new Uint8Array(cells*4*2)
  for(const [layer,frame] of [a,b].entries())for(let i=0;i<cells;i++){
    const p=(layer*cells+i)*4
    clouds[p]=frame.pixels[i*4]
    clouds[p+1]=frame.wind[i*2];clouds[p+2]=frame.wind[i*2+1]
  }
  return {slot,clouds:clouds.buffer,a,b}
}

export function sampleWeather(pair:ReturnType<typeof weatherPair>,x:number,y:number,blend:number):WeatherSample{
  const point=surfacePoint(x,y)
  const {width,height}=WEATHER_MAP
  const u=point.x/WORLD_WIDTH*width-.5
  const v=Math.max(0,Math.min(height-1,point.y/WORLD_HEIGHT*height-.5))
  const left=Math.floor(u),top=Math.floor(v),fx=u-left,fy=v-top
  const ix=[mod(left,width),mod(left+1,width)],bottom=Math.min(top+1,height-1)
  const sample=(channel:number,stride:number,plane:'pixels'|'wind')=>{
    const read=(row:number,col:number)=>{
      const i=(row*width+ix[col])*stride+channel
      return mix(pair.a[plane][i],pair.b[plane][i],blend)
    }
    return mix(mix(read(top,0),read(top,1),fx),mix(read(bottom,0),read(bottom,1),fx),fy)
  }
  return {cloud:sample(0,4,'pixels')/255,fog:sample(1,4,'pixels')/255,
    rain:sample(2,4,'pixels')/255,snow:sample(3,4,'pixels')/255,
    windEast:(sample(0,2,'wind')-128)/2,windNorth:(sample(1,2,'wind')-128)/2}
}

export function weatherLabel({cloud,fog,rain,snow}:WeatherSample){
  const strongest=Math.max(fog,rain,snow)
  if(strongest>.22)return strongest===snow?'Snow':strongest===fog?'Fog':'Rain'
  return cloud>.47?'Cloudy':'Clear'
}
