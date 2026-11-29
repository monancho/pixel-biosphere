import { advance, createWorld } from './engine.ts'
import { lastStorySample } from './balance.ts'
import { captureCheckpoint, restoreCheckpoint } from './snapshot.ts'
import type { Checkpoint } from './snapshot.ts'
import type { Settings, World } from './types.ts'

interface ReplayOptions {
  origin?: 'seed' | 'import'
  maxBytes?: number
  maxCount?: number
  interval?: number
}
interface Point { tick: number; data: Checkpoint; size: number }

export class ReplayArchive {
  readonly #settings: Settings
  readonly #routeStart: number
  #singleExtinctionThrough: number
  #mealsAfter: number
  readonly #imported: boolean
  readonly #origin: number
  readonly #maxBytes: number
  readonly #maxCount: number
  readonly #interval: number
  #bytes = 0
  #points: Point[] = []
  #latest: number
  #lastAttempt = -Infinity

  constructor(world: World, options: ReplayOptions = {}) {
    this.#settings = structuredClone(world.settings)
    this.#routeStart = world.routes.start
    this.#singleExtinctionThrough = world.singleExtinctionThrough
    this.#mealsAfter = world.mealsAfter
    this.#imported = options.origin === 'import'
    this.#origin = this.#imported ? world.tick : 0
    this.#maxBytes = options.maxBytes ?? 32 * 1024 * 1024
    this.#maxCount = options.maxCount ?? 24
    this.#interval = options.interval ?? 90
    for (const size of [this.#maxBytes, this.#maxCount, this.#interval]) {
      if (!Number.isSafeInteger(size) || size < 1) throw Error('되감기 보관 한도를 확인하세요.')
    }
    this.#latest = world.tick
    this.capture(world, true)
  }

  get bytes(): number { return this.#bytes }
  get ticks(): number[] { return this.#points.map(p => p.tick) }
  get oldestTick(): number { return this.#origin }
  get mealsAfter(): number { return this.#mealsAfter }

  fromSeed(): World {
    return createWorld(this.#settings, this.#routeStart, this.#singleExtinctionThrough, this.#mealsAfter)
  }

  capture(world: World, force = false): void {
    if (world.tick < this.#latest) throw Error('과거 시점을 재생하려면 먼저 시간선을 분기하세요.')
    this.#latest = world.tick
    const last = this.#points.at(-1)
    if (last?.tick === world.tick || (!force && world.tick - this.#lastAttempt < this.#interval)) return
    this.#lastAttempt = world.tick
    const data = captureCheckpoint(world)
    const size = data.meta.byteLength + data.tiles.byteLength
    if (size > this.#maxBytes) {
      if (this.#imported && this.#points.length === 0) throw Error('불러온 원점을 보관할 되감기 용량이 부족합니다.')
      return
    }
    this.#points.push({ tick: world.tick, data, size })
    this.#bytes += size
    while (this.#points.length > this.#maxCount || this.#bytes > this.#maxBytes) {
      const [removed] = this.#points.splice(this.#imported ? 1 : 0, 1)
      this.#bytes -= removed.size
    }
  }

  /** 원본 기록과 별개의 상태를 돌려주므로 탐색 도중 취소해도 저장된 미래는 보존된다. */
  baseAt(tick: number): World {
    if (!Number.isSafeInteger(tick) || tick < this.#origin) throw Error('복원할 수 있는 시점을 선택하세요.')
    for (let i = this.#points.length - 1; i >= 0; i--) {
      if (this.#points[i].tick <= tick) {
        const world = restoreCheckpoint(this.#points[i].data)
        world.singleExtinctionThrough = this.#singleExtinctionThrough
        world.mealsAfter = this.#mealsAfter
        return world
      }
    }
    return this.fromSeed()
  }

  at(tick: number): World {
    const world = this.baseAt(tick)
    advance(world, tick - world.tick)
    return world
  }

  /** 실제로 재생을 재개한 시점에만 호출한다. */
  fork(tick: number): number {
    if (!Number.isSafeInteger(tick) || tick < this.#origin) throw Error('시간선 분기 시점을 확인하세요.')
    while (this.#points.length && this.#points[this.#points.length - 1].tick > tick) {
      this.#bytes -= this.#points.pop()!.size
    }
    this.#latest = tick
    this.#lastAttempt = this.#points.at(-1)?.tick ?? -Infinity
    this.#singleExtinctionThrough = Math.min(this.#singleExtinctionThrough, lastStorySample(tick))
    this.#mealsAfter = Math.min(this.#mealsAfter, tick)
    return this.#singleExtinctionThrough
  }
}

