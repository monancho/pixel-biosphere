import type { PlanetModel } from './planet-model.ts'
import { catchmentSites } from './catchment-sites.ts'
import { sectionAt } from './section.ts'
import type { EnvironmentFrame } from './abiotic.ts'
import type { Settings } from './types.ts'

export function observationKey(s:Settings){
  return JSON.stringify([s.terrainVersion,s.seed,s.width,s.height,s.seaRatio,s.baseTemp])
}
export function annualSection(m:PlanetModel,f:EnvironmentFrame,sites:NonNullable<ReturnType<typeof catchmentSites>>){
  const a=m.atlas,r=m.state.route
  let routes=0,closed=0
  for(let i=0;i<a.water.length;i++){if(r.downstream[i]!==a.downstream[i])routes++;if(r.closed[i])closed++}
  return {year:f.day/360,source:sectionAt(m,f,sites.source),receiver:sectionAt(m,f,sites.receiver),mouth:sectionAt(m,f,sites.mouth),routes,closed}
}
export type AnnualSection=ReturnType<typeof annualSection>
