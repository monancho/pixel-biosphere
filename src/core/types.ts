export interface Settings {
  seed: string
  width: number
  height: number
  seaRatio: number
  baseTemp: number
  species: boolean[]
  /** 1은 좁은 경도 구역을 건너뛰던 행성의 행동 규칙이다. 새 행성은 2를 쓴다. */
  neighborRule?: 1 | 2
  /** 판의 형성 이력을 사용하는 행성의 생성 규칙. */
  terrainVersion?: 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
}

export interface Land {
  elevation: Float32Array
  temperature: Float32Array
  rain: Float32Array
  soil: Float32Array
  grass: Float32Array
  shrub: Float32Array
  forest: Float32Array
  loss: Float32Array
  fire: Float32Array
  water: Uint8Array
  biome: Uint8Array
  downstream: Int32Array
}

export interface Animal {
  id: number
  species: number
  cell: number
  energy: number
  age: number
  sick: number
  cooldown: number
  facing: number
  action: string
}

/** 당일 섭식한 개체. 사냥은 피식 종과 피식 셀, 사체 섭취는 개체의 현재 셀이다. */
export interface Meal { id: number; hunt?: [number, number]; carrion?: true }

export interface Climate {
  tempDelta: number
  rainFactor: number
  wind: number
  season: number
  night: boolean
  event: string
  eventCell: number
  eventUntil: number
}

export interface Signal { tick?: number; kind: string; cell: number; species: number; amount: number; cause: string }
export interface Ledger {
  vegetation: Record<string, number>
  deaths: Record<string, number>
  births: number[]
  grazed: number
  migrations: number
  details: Signal[]
}
export interface Sample {
  tick: number
  pop: number[]
  biomes: number[]
  temp: number
  rain: number
  forest: number
  green: number
  era: string
}
export interface Passage { count: number; dates: number[]; cell: number; ids: number[] }
export interface RouteSummary { leader: number; counts: number[] }
export interface Routes {
  start: number
  current: (Passage | null)[]
  previous: (RouteSummary | null)[][]
  closedAt?: number
}
export interface Entry { tick: number; witnessTick?: number; cell: number; title: string; text: string; kind: string; era: string }
export interface World {
  settings: Settings
  land: Land
  tick: number
  rngState: number
  animals: Animal[]
  nextId: number
  climate: Climate
  ledger: Ledger
  history: Sample[]
  chronicle: Entry[]
  era: string
  routes: Routes
  /** 이 표본까지는 파일에 기록된 종 하나 선정 규칙을 재현한다. */
  singleExtinctionThrough: number
  /** 이 날까지는 이전 파일에 식사 출처가 기록되지 않았다. */
  mealsAfter: number
  meals: Meal[]
  carcasses: Float32Array
}
