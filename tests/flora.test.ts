import test from 'node:test';
import assert from 'node:assert/strict';
import { growFlora } from '../src/core/flora.ts';
import { landBalance as b } from '../src/core/land-balance.ts';
import type { World } from '../src/core/types.ts';

function plot(width = 8, height = 8) {
  const n = width * height;
  const layer = (value = 0) => new Float32Array(n).fill(value);
  return {
    settings: { width, height }, tick: 0,
    land: { grass: layer(), shrub: layer(), forest: layer(), fire: layer(), loss: layer(),
      water: new Uint8Array(n), biome: new Uint8Array(n).fill(3), temperature: layer(20), rain: layer(0.70),
      soil: layer(0.70), elevation: layer(0.35), downstream: new Int32Array(n) },
    ledger: { vegetation: {}, details: [] }, climate: { tempDelta: 0, rainFactor: 1, wind: 1 }
  } as unknown as World;
}

function days(w: World, count: number) {
  for (let j = 0; j < count; j++) {
    growFlora(w, () => 0.99);
    w.tick++;
  }
}

test('맨땅에 풀이 먼저 자라고 관목과 숲이 뒤따라오며 훼손된 땅은 회복이 느리다', () => {
  const w = plot(), scarred = plot();
  scarred.land.loss.fill(1);
  days(w, 8);
  assert.ok(w.land.grass[0] > 0);
  assert.equal(w.land.shrub[0], 0);
  assert.equal(w.land.forest[0], 0);
  days(w, 16);
  assert.ok(w.land.shrub[0] > w.land.forest[0]);
  days(scarred, 24);
  assert.ok(w.land.grass[0] > scarred.land.grass[0]);
  days(w, 1500);
  assert.ok(w.land.forest[0] > 0.24);
  assert.ok(w.land.grass.every(v => v >= 0 && v <= 1));
});

test('건조해지면 식생이 줄고 고사량만큼 가뭄 기록을 남긴다', () => {
  const w = plot();
  w.land.grass.fill(0.8);
  w.climate.rainFactor = 0.01;
  const before = w.land.grass.reduce((a, v) => a + v, 0);
  days(w, b.floraInterval);
  const after = w.land.grass.reduce((a, v) => a + v, 0);
  assert.ok(after < before);
  assert.ok(Math.abs(w.ledger.vegetation['가뭄'] - (before - after)) < 0.00001);
  assert.ok(w.land.soil[0] > 0.7);
});

test('마른 초지에 번개가 붙고 바람을 따라 번지며 실제로 탄 양을 기록한다', () => {
  const w = plot(16, 1);
  w.land.grass.fill(0.7);
  w.land.shrub.fill(0.4);
  w.land.forest.fill(0.3);
  w.land.rain.fill(0.15);
  w.land.water[15] = 3;
  const before = w.land.grass[0] + w.land.shrub[0] + w.land.forest[0];
  growFlora(w, () => 0);
  const after = w.land.grass[0] + w.land.shrub[0] + w.land.forest[0];
  assert.equal(w.ledger.details[0].cause, '번개');
  assert.ok(w.land.fire[1] > 0);
  assert.equal(w.land.fire[15], 0, '강은 불길을 막는다');
  assert.ok(w.land.loss[0] > 0);
  assert.ok(Math.abs(w.ledger.vegetation['화재'] - (before - after)) < 1e-6);
  days(w, 80);
  assert.equal(w.land.fire[0], 0);
});

test('수면에서는 풀이 자라지 않는다', () => {
  const w = plot();
  w.land.water.fill(1);
  days(w, 720);
  assert.ok(w.land.grass.every(v => v === 0));
  assert.ok(w.land.forest.every(v => v === 0));
});

test('다년 가뭄이 끝나면 건조지가 초원을 거쳐 다시 숲으로 돌아온다', () => {
  const w = plot();
  w.land.temperature.fill(18);
  w.land.grass.fill(0.6);
  w.land.shrub.fill(0.3);
  w.land.forest.fill(0.4);
  w.climate.rainFactor = 0.04;
  days(w, 1100);
  assert.ok(w.land.biome.every(v => v === 5));
  w.climate.rainFactor = 1;
  days(w, 40);
  assert.ok(w.land.biome.every(v => v === 4));
  days(w, 1600);
  assert.ok(w.land.biome.every(v => v === 3));
});

test('천이 신호는 실제 변경량과 첫 전환 시점·위치를 보존한다', () => {
  const w = plot();
  w.land.temperature.fill(18);
  w.climate.rainFactor = 0.04;
  days(w, 8);
  const signal = w.ledger.details.find(s => s.kind === 'transition' && s.cause === '사막 확대');
  assert.ok(signal);
  assert.equal(signal.amount, 64);
  assert.equal(signal.tick, 0);
  assert.equal(signal.cell, 0);
  assert.equal(w.ledger.details.filter(s => s.cause === '사막 확대').length, 1);
});
