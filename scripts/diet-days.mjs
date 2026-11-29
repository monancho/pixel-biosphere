import {DEFAULTS} from '../src/core/balance.ts'
import {advance,createWorld} from '../src/core/engine.ts'
import {captureCheckpoint} from '../src/core/snapshot.ts'

async function digest(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

/** Node와 Chrome에서 같은 코드로 매일 원시 격자와 나머지 전체 상태를 각각 확인한다. */
export async function dietDays(seed,days,neighborRule){
  const world=createWorld({...DEFAULTS,seed,neighborRule})
  const hashes=[]
  let hunts=0,carrion=0,both=0
  for(let day=0;day<=days;day++){
    if(day)advance(world)
    const {meta,tiles}=captureCheckpoint(world)
    const pair=await Promise.all([digest(meta),digest(tiles)])
    hashes.push(pair.join(''))
    if(day<=360)continue
    for(const meal of world.meals){
      if(meal.hunt)hunts++
      if(meal.carrion)carrion++
      if(meal.hunt&&meal.carrion)both++
    }
  }
  return {hashes,meals:[hunts,carrion,both],neighborRule:world.settings.neighborRule}
}
