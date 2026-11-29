import type { Settings } from './types.ts'

export const DEFAULTS: Settings = {
  seed: '솔바람', width: 256, height: 128, seaRatio: 0.48, baseTemp: 14,
  species: [true, true, true, true, true, true],
}
export const DAYS_PER_YEAR = 360
export const NEW_PLANET: Settings = {...DEFAULTS, seaRatio:.70, terrainVersion:4}
export const ORBITAL_PLANET: Settings = {...NEW_PLANET, terrainVersion:5}
export const SEDIMENT_PLANET:Settings={...ORBITAL_PLANET,terrainVersion:6}
export const BANK_PLANET:Settings={...SEDIMENT_PLANET,terrainVersion:7}
export const PHYSICAL_PLANET:Settings={...BANK_PLANET,terrainVersion:8}
export const EARTH_PLANET:Settings={...PHYSICAL_PLANET,terrainVersion:9}
export const ALPINE_PLANET:Settings={...EARTH_PLANET,terrainVersion:10}
export type PlanetVersion=NonNullable<Settings['terrainVersion']>|1|2
export function isPlanetVersion(v:unknown):v is PlanetVersion{
  return typeof v==='number' && Number.isInteger(v) && v>=1 && v<=10
}
export const DAYS_PER_SECOND = 2
export const SPECIES = ['산토끼', '순록', '멧돼지', '붉은여우', '늑대', '큰까마귀'] as const
export const BIOMES = ['바다·호수', '툰드라', '타이가', '온대림', '초원', '사막', '열대우림', '습지', '고산'] as const
export const SPEEDS = [1, 2, 4, 8, 16, 32, 64] as const
export const MAX_CELLS = 512 * 256

export function validateSettings(input: unknown, formatRule?: PlanetVersion): Settings {
  if (!input || typeof input !== 'object') throw Error('행성 설정을 읽을 수 없습니다.')
  const c = input as Partial<Settings>
  if (typeof c.seed !== 'string' || !c.seed.trim() || c.seed.length > 128) throw Error('시드는 1~128자로 입력하세요.')
  const {width, height, seaRatio, baseTemp} = c
  if (typeof width !== 'number' || typeof height !== 'number' || !Number.isInteger(width) || !Number.isInteger(height) ||
      width < 32 || width > 512 || height < 16 || height > 256 || width * height > MAX_CELLS) throw Error('행성 크기를 확인하세요.')
  if (typeof seaRatio !== 'number' || !Number.isFinite(seaRatio) || seaRatio < 0.1 || seaRatio > 0.9) throw Error('바다 비율은 10~90%입니다.')
  if (typeof baseTemp !== 'number' || !Number.isFinite(baseTemp) || baseTemp < -15 || baseTemp > 40) throw Error('기준 기온은 −15~40℃입니다.')
  if (!Array.isArray(c.species) || c.species.length !== 6 || c.species.some(v => typeof v !== 'boolean')) throw Error('여섯 종의 설정을 확인하세요.')
  const terrainRule = formatRule===1||formatRule===2?undefined:formatRule
  const required = terrainRule ? 2 : formatRule
  const neighborRule = c.neighborRule === undefined ? required ?? 2 : c.neighborRule
  if ((neighborRule !== 1 && neighborRule !== 2) || (required !== undefined && required !== neighborRule)) {
    throw Error('행성의 경도 이웃 탐색 규칙을 확인하세요.')
  }
  const formation = c.terrainVersion ?? terrainRule
  if ((c.terrainVersion!==undefined && (!isPlanetVersion(c.terrainVersion) || c.terrainVersion<3)) || (formation && (neighborRule!==2 || (formatRule!==undefined && formatRule!==formation)))) throw Error('행성 생성 규칙을 확인하세요.')
  return {seed:c.seed, width, height, seaRatio, baseTemp, species:[...c.species], neighborRule,...(formation?{terrainVersion:formation}:{})}
}

/** 지형·수문·식생에서 사용하는 기본 계수. */
export const landBalance = {
  plates: 14,
  erosionPasses: 3,
  stableSlope: 0.035,
  erosionRate: 0.23,
  riverCatchment: 38,
  lakeDepth: 0.016,
  drainageGrade: 0.000015,
  equatorWarmth: 17,
  polarCooling: 40,
  mountainCooling: 23,
  cloudRecharge: 0.08,
  mountainRain: 1.85,
  rainShadow: 0.92,
  desertRain: 0.29,
  forestRain: 0.47,
  rainforestRain: 0.64,
  alpineHeight: 0.71,
  wetlandHeight: 0.11,
  woodland: [0, 0.045, 0.92, 0.93, 0.35, 0.07, 1, 0.83, 0.06],
  floraInterval: 8,
  grassGrowth: 0.036,
  shrubGrowth: 0.010,
  forestGrowth: 0.009,
  shrubPioneer: 0.12,
  forestPioneer: 0.24,
  forestSeedRain: 0.07,
  seedDispersal: 1.5,
  riverIrrigation: 0.18,
  wiltingPoint: 0.075,
  fieldCapacity: 0.62,
  coldStress: 0,
  droughtStress: 0.25,
  turnover: 0.0032,
  stressDecay: 0.014,
  soilBase: 0.18,
  soilMoisture: 0.56,
  soilRelaxation: 0.00045,
  litterFertility: 0.16,
  scarRecovery: 0.0018,
  lightningChance: 0.14,
  ignitionRain: 0.35,
  ignitionTemp: 11,
  ignitionFuel: 0.36,
  fireGrassLoss: 0.92,
  fireShrubLoss: 0.80,
  fireForestLoss: 0.68,
  fireScar: 0.74,
  ashFertility: 0.03,
  fireDecay: 0.33,
  rainExtinguish: 0.31,
  fireWetLimit: 0.56,
  reburnScarLimit: 0.42,
  spreadRate: 0.83,
  signalLimit: 96,
  grasslandForestLimit: 0.09,
  recoveredCanopy: 0.19,
  desertGrassLimit: 0.20,
  recoveredGrass: 0.32,
};

/** 개체의 에너지는 상대량이며, 식생의 밀도는 셀 면적을 1로 둔다. */
export const FAUNA = {
  names: SPECIES,
  perThousand: [8.5, 3.4, 2.5, 1.25, 0.62, 1.3],
  habitat: [[3, 4, 2], [2, 1, 4], [3, 7, 6], [3, 4, 2], [2, 3, 4], [1, 2, 3, 4, 5, 7, 8]],
  comfort: [[-9, 26], [-23, 15], [-5, 29], [-16, 27], [-21, 21], [-20, 32]],
  mature: [34, 135, 82, 76, 138, 96],
  lifespan: [610, 1600, 990, 880, 1450, 1180],
  gestation: [30, 120, 81, 110, 160, 92],
  dailyCost: [0.58, 0.87, 0.76, 0.55, 0.68, 0.44],
  bite: [0.007, 0.016, 0.010, 0, 0, 0.002],
  yield: [220, 137, 137, 0, 0, 350],
  corpse: [48, 125, 80, 36, 66, 12],
  prey: [[], [], [0], [0], [0, 1, 2], []],
  huntRadius: [0, 0, 1, 2, 3, 0],
  huntChance: [0, 0, 0.009, 0.28, 0.24, 0],
  groupSize: [4, 7, 3, 2, 3, 3],
  energyCap: 120, breedEnergy: 90, offspringInvestment: 33,
  youngEnergy: 48, densityMultiplier: 2.75, absoluteLimit: 1450,
  terrainLimit: 0.045, minimumLimit: 20, tile: 7,
  senescence: 0.028, lethalEnergy: 0, extremeDamage: 0.16,
  infectionDays: 15, illnessCost: 1.05, infectionDensity: 7,
  infectionContactChance: 0.028, infectionSeedChance: 0.00018,
  carrionDecayPeriod: 32, carrionRetention: 0.65,
  seedCandidates: 22, browseAttract: 3.6, searchSteps: 4,
  scentRings: 3, huntingEnergy: 72, predatorCapacity: 1.35, carrionScent: 0.8, coverShelter: 0.68, alarmRadius: 5, escapeBias: 1.1, territory: [0, 0, 0, 3, 4, 0],
  fireThreshold: 0.16, fireMortality: 0.35,
  migrationStart: 0.075, migrationPeriod: DAYS_PER_YEAR,
  recoveryDebt: 2.2, compaction: 0.08, bareThreshold: 0.13,
  populationScaleSea: 0.45, signalLimit: 96,
} as const

export const WEATHER = {
  year: DAYS_PER_YEAR, seasonLength: DAYS_PER_YEAR / 4, solarDayHours: 22.5, sampleHours: 24,
  seasonalAmplitude: 6, seasonalRain: 0.14, rainCycle: 130,
  firstEventDay: 24, eventChance: 0.008, originCandidates: 16,
  eruptionRadius: 4, floodRadius: 7, overflowHeight: 0.19,
  floodSoil: 0.015, floodDamage: 0.022, ashSoil: 0.08,
  eruptionDamage: 0.24, ignition: 0.96, shoulder: 8,
  events: [
    {name: '가뭄', days: 76, weight: 30, heat: 3.3, rain: 0.24},
    {name: '홍수', days: 26, weight: 23, heat: -0.9, rain: 1.95},
    {name: '한파', days: 36, weight: 21, heat: -11, rain: 0.78},
    {name: '화산', days: 18, weight: 12, heat: -1.3, rain: 0.90},
    {name: '빙하기', days: 640, weight: 6, heat: -7.3, rain: 0.80},
    {name: '온난기', days: 540, weight: 8, heat: 5.6, rain: 1.14},
  ],
} as const

export const STORY = {
  sampleDays: 15, maxHistory: 320, maxEntries: 120,
  popDelta: 0.16, minAnimals: 3, minGainsDays: 60,
  forestDelta: 0.009, greenDelta: 0.018, desertDelta: 0.006,
  eraDays: 120, eraSamples: 8, eraForestDelta: 0.035, eraGreenDelta: 0.065,
  migrations: 28, reportInterval: 45, migrationInterval: 90,
  routeColumns: 16, routeRows: 8, routePassages: 8, routeWitnesses: 3, routeShareChange: 0.5,
} as const

export function lastStorySample(tick: number) {
  return tick - tick % STORY.sampleDays
}
