import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { seasonalHabitatAt } from '../core/seasonal-habitats.ts'
import { waterDomain } from '../core/connected-habitats.ts'

export const seasonalGround=[132,131,119]
const marsh=[97,157,131],dune=[216,178,112],alpine=[146,171,82]
const paletteCache=new WeakMap<EnvironmentFrame,{atlas:ContinentalAtlas;colors:Uint8ClampedArray}>()
export function seasonalPalette(a:ContinentalAtlas,f:EnvironmentFrame){
  const cached=paletteCache.get(f)
  if(cached?.atlas===a)return cached.colors
  const colors=new Uint8ClampedArray(a.water.length*3)
  for(let i=0;i<a.water.length;i++){
    const domain=waterDomain(a,i)
    if(domain){colors.set(domain===1?[97,148,157]:[55,96,117],i*3);continue}
    const h=seasonalHabitatAt(a,f,i)
    const wet=h?.coast?.marsh??0,sand=h?.coast?.dune??0
    const meadow=h?.alpine?Math.max(h.alpine.equator,h.alpine.pole):0
    const score=Math.max(wet,sand,meadow)
    const tint=score===meadow?alpine:score===wet?marsh:dune
    for(let k=0;k<3;k++)colors[i*3+k]=seasonalGround[k]+(tint[k]-seasonalGround[k])*score
  }
  paletteCache.set(f,{atlas:a,colors});return colors
}
