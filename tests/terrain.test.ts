import test from 'node:test';
import assert from 'node:assert/strict';
import type { Settings } from '../src/core/types.ts';
import { generateTerrain } from '../src/core/terrain.ts';

function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
const cfg: Settings = { seed: '해류', width: 256, height: 128, baseTemp: 14, seaRatio: 0.52, species: Array(6).fill(true) };

test('해수면 비율과 좌우 이음매, 기후대가 지형에 반영된다', () => {
  const land = generateTerrain(cfg, random(3802));
  const { width, height } = cfg, n = width * height;
  assert.ok(Math.abs(land.water.filter(v => v === 1).length / n - cfg.seaRatio) < 0.001);
  assert.ok(land.water.includes(2) && land.water.includes(3), '내륙 호수와 누적 유출량이 큰 강');
  assert.equal(new Set(land.biome).size, 9);
  let cross = 0, horizontal = 0, pole = 0, equator = 0;
  for (let y = 0; y < height; y++) {
    cross += Math.abs(land.elevation[y * width] - land.elevation[(y + 1) * width - 1]);
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x;
      horizontal += Math.abs(land.elevation[i + 1] - land.elevation[i]);
    }
  }
  assert.ok(cross / height < horizontal / (n - height) * 2.5);
  for (let x = 0; x < width; x++) {
    pole += land.temperature[x];
    equator += land.temperature[Math.floor(height / 2) * width + x];
  }
  assert.ok((equator - pole) / width > 20);
  assert.ok(land.rain.every(v => v >= 0 && v <= 1));
  assert.ok(Math.max(...land.rain) - Math.min(...land.rain) > 0.4);
});

test('육지와 호수의 모든 흐름은 낮은 이웃으로 가며 유한한 길 끝에 바다로 빠진다', () => {
  const land = generateTerrain(cfg, random(400));
  const { width } = cfg, n = land.water.length;
  const drained = Uint8Array.from(land.water, w => Number(w === 1));
  for (let i = 0; i < n; i++) {
    const route: number[] = [];
    let cell = i;
    while (!drained[cell]) {
      const next = land.downstream[cell], dx = Math.abs(cell % width - next % width);
      assert.ok(next >= 0 && next < n && next !== cell);
      assert.ok(dx <= 1 || dx === width - 1);
      assert.ok(Math.abs(Math.floor(next / width) - Math.floor(cell / width)) <= 1);
      assert.ok(land.elevation[next] <= land.elevation[cell]);
      route.push(cell);
      assert.ok(route.length < n);
      cell = next;
    }
    for (const member of route) drained[member] = 1;
  }
  assert.ok(drained.every(Boolean));
});

test('같은 난수 상태에서 지형이 같고 기준 기온을 올리면 같은 땅이 따뜻해진다', () => {
  const small = { ...cfg, width: 64, height: 32 };
  const a = generateTerrain(small, random(17));
  const copy = generateTerrain(small, random(17));
  assert.deepEqual(a, copy);
  const warm = generateTerrain({ ...small, baseTemp: small.baseTemp + 4 }, random(17));
  assert.deepEqual(a.elevation, warm.elevation);
  assert.ok(warm.temperature.every((t, i) => Math.abs(t - a.temperature[i] - 4) < 0.00001));
});
