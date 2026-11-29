import {createWorld, advance} from '../src/core/engine.ts'
import {NEW_PLANET} from '../src/core/balance.ts'
const days = Number(process.argv[3] ?? 360)
if (!Number.isInteger(days) || days < 0 || days > 1000000) throw Error('날짜 범위는 0~100만 일입니다.')
const world = createWorld({...NEW_PLANET,seed:process.argv[2] ?? NEW_PLANET.seed})
advance(world,days)
console.log(JSON.stringify({seed:world.settings.seed,day:world.tick,animals:world.animals.length,forest:world.land.forest.reduce((a,b)=>a+b,0),latest:world.chronicle.at(-1)??null},null,2))
