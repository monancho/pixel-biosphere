import type { Land, World } from './types.ts';
import { landBalance as b, classifyBiome } from './land-balance.ts';

const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
const wrap = (x: number, width: number) => (x + width) % width;

/** 풀·관목·나무가 겹쳐 덮는 한 칸의 피복률. */
export function plantCover(land: Land, cell: number) {
  return 1 - (1 - land.forest[cell]) * (1 - land.shrub[cell]) * (1 - land.grass[cell]);
}

export function seedFlora(land: Land, patchAge: (cell: number) => number) {
  for (let i = 0; i < land.biome.length; i++) {
    const biome = land.biome[i];
    if (biome === 0) continue;
    const age = patchAge(i);
    const cover = clamp((land.temperature[i] + 16) / 28, 0.06, 1) * land.soil[i];
    const woodland = b.woodland[biome];
    land.grass[i] = clamp(cover * (1.05 - woodland * age * 0.43));
    land.shrub[i] = clamp(cover * (0.16 + 0.65 * age));
    land.forest[i] = clamp(woodland * cover * clamp((age - 0.18) / 0.55));
  }
}

function recordLoss(world: World, cause: string, amount: number) {
  if (amount > 0) world.ledger.vegetation[cause] = (world.ledger.vegetation[cause] ?? 0) + amount;
}

/** 한 집계 기간에 같은 전환은 최초 시점·위치와 실제 변경 셀 수를 남긴다. */
function recordTransition(world: World, cell: number, cause: string) {
  const signals = world.ledger.details;
  const first = signals.find(signal => signal.kind === 'transition' && signal.cause === cause);
  if (first) first.amount++;
  else if (signals.length < b.signalLimit) {
    signals.push({ kind: 'transition', tick: world.tick, cell, species: -1, amount: 1, cause });
  }
}

function burn(world: World, cell: number, x: number, y: number, wetness: number, rng: () => number) {
  const { land, settings, climate } = world;
  const before = land.grass[cell] + land.shrub[cell] + land.forest[cell];
  const flame = land.fire[cell];
  land.grass[cell] *= 1 - flame * b.fireGrassLoss;
  land.shrub[cell] *= 1 - flame * b.fireShrubLoss;
  land.forest[cell] *= 1 - flame * b.fireForestLoss;
  const burnt = before - land.grass[cell] - land.shrub[cell] - land.forest[cell];
  recordLoss(world, '화재', burnt);
  land.loss[cell] = clamp(land.loss[cell] + burnt * b.fireScar);
  land.soil[cell] = clamp(land.soil[cell] + burnt * b.ashFertility);
  land.fire[cell] = Math.max(0, flame - b.fireDecay - wetness * b.rainExtinguish);
  if (burnt <= 0.01 || wetness > b.fireWetLimit) return;
  const wind = climate.wind < 0 ? -1 : 1;
  for (const [dx, dy, chance] of [[wind, 0, 1], [wind, 1, 0.43], [wind, -1, 0.43], [-wind, 0, 0.12]]) {
    if (y + dy < 0 || y + dy >= settings.height) continue;
    const target = (y + dy) * settings.width + wrap(x + dx, settings.width);
    if (land.water[target] !== 0 || land.fire[target] > 0 || land.loss[target] > b.reburnScarLimit) continue;
    const fuel = land.grass[target] + land.shrub[target] + land.forest[target];
    if (fuel > b.ignitionFuel && rng() < (1 - wetness) * chance * b.spreadRate) land.fire[target] = 1;
  }
}

function lightning(world: World, rng: () => number) {
  if (rng() >= b.lightningChance) return;
  const { land, climate } = world;
  const cell = Math.floor(rng() * land.water.length);
  if (land.water[cell] !== 0 || land.fire[cell] > 0 || land.loss[cell] > b.reburnScarLimit) return;
  if (land.rain[cell] * climate.rainFactor > b.ignitionRain || land.temperature[cell] + climate.tempDelta < b.ignitionTemp) return;
  if (land.grass[cell] + land.shrub[cell] + land.forest[cell] < b.ignitionFuel) return;
  land.fire[cell] = 1;
  if (world.ledger.details.length < b.signalLimit) {
    world.ledger.details.push({ kind: 'fire', tick: world.tick, cell, species: -1, amount: 1, cause: '번개' });
  }
}

/** 매일 서로 다른 격자를 갱신하며, 한 셀의 변화량은 실제 갱신 간격만큼 적분한다. */
export function growFlora(world: World, rng: () => number): void {
  const { land, settings, tick, climate } = world;
  const { width, height } = settings;
  lightning(world, rng);
  const dt = b.floraInterval;
  for (let y = 0; y < height; y++) {
    for (let x = (tick + y * 3) % dt; x < width; x += dt) {
      const cell = y * width + x;
      if (land.water[cell] === 1 || land.water[cell] === 2) continue;
      const moisture = clamp(land.rain[cell] * climate.rainFactor + (land.water[cell] === 3 ? b.riverIrrigation : 0));
      if (land.fire[cell] > 0) {
        burn(world, cell, x, y, moisture, rng);
        continue;
      }
      const temp = land.temperature[cell] + climate.tempDelta;
      const warmth = clamp((temp + 8) / 23) * clamp((48 - temp) / 14);
      const soil = land.soil[cell], scar = land.loss[cell];
      const waterSupply = clamp((moisture - b.wiltingPoint) / (b.fieldCapacity - b.wiltingPoint));
      const vigor = warmth * waterSupply * (0.25 + 0.75 * soil) * (1 - 0.82 * scar);
      const grass = land.grass[cell], shrub = land.shrub[cell], forest = land.forest[cell];
      const neighbor = y * width + wrap(x + ((Math.floor(tick / dt) & 1) ? -1 : 1), width);
      const grassGoal = clamp((0.24 + 0.83 * vigor) * warmth * (0.22 + 0.78 * waterSupply) * (1 - 0.61 * forest));
      const shrubGoal = (0.04 + vigor * 0.77) * clamp((grass - b.shrubPioneer) / 0.32);
      const seed = b.forestSeedRain + forest + land.forest[neighbor] * b.seedDispersal;
      const potential = classifyBiome(land.temperature[cell], land.rain[cell], land.elevation[cell], land.water[cell]);
      const forestGoal = b.woodland[potential] * vigor * clamp(shrub / b.forestPioneer);
      const cold = temp < b.coldStress;
      const dry = moisture < b.droughtStress;
      const stress = dry || cold ? b.stressDecay : b.turnover;
      const newGrass = clamp(grass + (grassGoal - grass) * dt * (grassGoal > grass ? b.grassGrowth : stress));
      const newShrub = clamp(shrub + (shrubGoal - shrub) * dt * (shrubGoal > shrub ? b.shrubGrowth : stress * 0.55));
      const newForest = clamp(forest + (forestGoal - forest) * dt
        * (forestGoal > forest ? b.forestGrowth * clamp(seed) : stress * 0.21));
      land.grass[cell] = newGrass;
      land.shrub[cell] = newShrub;
      land.forest[cell] = newForest;
      // 지대의 잠재 식생과 현재 피복을 나눠야 불탄 숲도 다시 숲이 된다.
      const biome = land.biome[cell];
      if (potential >= 3 && potential <= 7) {
        if (moisture < b.droughtStress && newGrass < b.desertGrassLimit && newForest < b.grasslandForestLimit) {
          land.biome[cell] = 5;
        } else if ((biome === 3 || biome === 6) && newForest < b.grasslandForestLimit && scar > 0.3) {
          land.biome[cell] = 4;
        } else if (biome === 5 && potential !== 5 && newGrass > b.recoveredGrass) {
          land.biome[cell] = 4;
        } else if (biome === 4 && newForest >= b.recoveredCanopy) {
          land.biome[cell] = potential;
        }
      }
      const nextBiome = land.biome[cell];
      if (nextBiome !== biome) {
        const wasForest = biome === 3 || biome === 6;
        const nowForest = nextBiome === 3 || nextBiome === 6;
        if (biome === 5 || nextBiome === 5) {
          recordTransition(world, cell, nextBiome === 5 ? '사막 확대' : '사막 후퇴');
        }
        if (wasForest !== nowForest) {
          recordTransition(world, cell, nowForest ? '숲 확대' : '숲 후퇴');
        }
      }
      const litter = Math.max(0, grass - land.grass[cell]) + Math.max(0, shrub - land.shrub[cell])
        + Math.max(0, forest - land.forest[cell]);
      recordLoss(world, dry ? '가뭄' : cold ? '한랭' : '자연고사', litter);
      land.soil[cell] = clamp(soil + litter * b.litterFertility
        + (b.soilBase + moisture * b.soilMoisture - soil) * b.soilRelaxation * dt, 0.04, 1);
      land.loss[cell] = Math.max(0, scar - dt * b.scarRecovery * (0.25 + vigor));
    }
  }
}
