import {ALPINE_PLANET} from '../core/balance.ts'
import {continentalAtlas} from '../core/continental.ts'
import {reliefColor} from '../ui/continent-map.ts'
import {planetBiomes} from '../ui/planet-biome.ts'
import {weatherTerrain,type WeatherWorld} from './weather.ts'

export type WeatherReply={world:WeatherWorld}|{error:string}

self.onmessage=({data:seed}:MessageEvent<string>)=>{
  try{
    const atlas=continentalAtlas({...ALPINE_PLANET,seed})
    const {albedo,valid}=planetBiomes(atlas),count=atlas.width*atlas.height
    const pixels=new Uint8ClampedArray(count*4)
    for(let i=0;i<count;i++){
      const rgb=valid[i]?albedo.subarray(i*3,i*3+3):reliefColor(atlas.elevation[i],Boolean(atlas.marine[i]))
      pixels.set(rgb,i*4);pixels[i*4+3]=255
    }
    const terrain=weatherTerrain(atlas),world={albedo:pixels.buffer,terrain}
    self.postMessage({world} satisfies WeatherReply,{transfer:[world.albedo,terrain.buffer]})
  }catch(error){
    self.postMessage({error:error instanceof Error?error.message:String(error)} satisfies WeatherReply)
  }
}
