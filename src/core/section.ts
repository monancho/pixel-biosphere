import type { PlanetModel } from './planet-model.ts'
import type { EnvironmentFrame } from './abiotic.ts'
import { bedThickness,channelDepth } from './sediment.ts'

export function sectionAt(m:PlanetModel,f:EnvironmentFrame,i:number){
  const s=m.state,g=s.grains!,k=3*i,v=s.channel[i]+s.tidalStore[i]
  const grains=Array.from({length:3},(_,c)=>g.minerals.bed[k+c]/([1800,1600,1250][c]*g.area[i]))
  const marine=s.thermal?.coast.marine??m.atlas.marine
  const depth=marine[i]?Math.max(0,(s.thermal?-m.terrain.elevation[i]:m.terrain.depth[i])+s.tide[i]-g.change[i]):channelDepth(g,i,v)
  return {cell:i,day:f.day,rock:g.rock[i],bed:g.rock[i]+bedThickness(g,i),change:g.change[i],grains,
    depth,liquid:v/g.area[i],salinity:v>1e-8?(s.salt[i]+s.tidalSalt[i])/v:0,flow:f.flow[i],snow:f.snow[i],melt:f.melt[i],ice:f.ice[i],temperature:f.temperature[i]}
}
export type SectionSample=ReturnType<typeof sectionAt>
