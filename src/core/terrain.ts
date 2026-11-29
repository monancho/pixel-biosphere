import type { Land, Settings } from './types.ts';
import { seedFlora } from './flora.ts';
import { gridNeighbors } from './sphere.ts';
import { landBalance as b, classifyBiome } from './land-balance.ts';

const wrap = (n: number, extent: number) => ((n % extent) + extent) % extent;
const clamp = (n: number, low = 0, high = 1) => Math.min(high, Math.max(low, n));
const smooth = (x: number) => x * x * (3 - 2 * x);
const lerp = (a: number, c: number, t: number) => a + (c - a) * t;

export function noise(nx: number, ny: number, rng: () => number) {
  const knots = Float32Array.from({ length: nx * (ny + 1) }, rng);
  return (u: number, v: number) => {
    const x = wrap(u, 1) * nx;
    const y = clamp(v, 0, 0.9999999) * ny;
    const ix = Math.floor(x), iy = Math.floor(y);
    const a = iy * nx + ix, c = iy * nx + (ix + 1) % nx;
    const tx = smooth(x - ix), ty = smooth(y - iy);
    return lerp(lerp(knots[a], knots[c], tx), lerp(knots[a + nx], knots[c + nx], tx), ty);
  };
}

function createHeights(cfg: Settings, rng: () => number) {
  const { width, height } = cfg;
  const continental = noise(4, 3, rng), coastal = noise(9, 6, rng);
  const hills = noise(19, 11, rng), detail = noise(49, 25, rng);
  const driftX = noise(5, 3, rng), driftY = noise(5, 4, rng);
  const plates = Array.from({ length: b.plates }, () => ({ x: rng(), y: rng(), strength: 0.45 + 0.55 * rng() }));
  let elevation = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width, v = (y + 0.5) / height;
      const wx = wrap(u + (driftX(u, v) - 0.5) * 0.17, 1);
      const wy = clamp(v + (driftY(u, v) - 0.5) * 0.18);
      let nearest = Infinity, second = Infinity, strength = 0;
      for (const plate of plates) {
        const longitude = Math.abs(wx - plate.x);
        const dx = Math.min(longitude, 1 - longitude) * 1.6;
        const dy = wy - plate.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < nearest) {
          second = nearest;
          nearest = d;
          strength = plate.strength;
        } else if (d < second) second = d;
      }
      const ridge = Math.exp(-29 * (second - nearest));
      elevation[x + y * width] = 0.63 * continental(wx, wy) + 0.25 * coastal(wx, wy)
        + 0.10 * hills(wx, wy) + 0.045 * detail(u, v) + 0.18 * strength * ridge;
    }
  }
  let next = new Float32Array(elevation.length);
  for (let pass = 0; pass < b.erosionPasses; pass++) {
    next.set(elevation);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const east = y * width + (x + 1) % width;
        const south = y + 1 < height ? i + width : i;
        for (const neighbor of [east, south]) {
          const slope = elevation[i] - elevation[neighbor];
          const debris = Math.sign(slope) * Math.max(0, Math.abs(slope) - b.stableSlope) * b.erosionRate;
          next[i] -= debris;
          next[neighbor] += debris;
        }
      }
    }
    [elevation, next] = [next, elevation];
  }
  const ordered = elevation.slice().sort();
  const sea = ordered[clamp(Math.round(cfg.seaRatio * ordered.length) - 1, 0, ordered.length - 2)];
  const floor = Math.max(0.001, sea - ordered[0]);
  const summit = Math.max(0.001, ordered[ordered.length - 1] - sea);
  for (let i = 0; i < elevation.length; i++) {
    const relief = elevation[i] - sea;
    elevation[i] = relief / (relief < 0 ? floor : summit);
  }
  return elevation;
}

/** 낮은 배출구부터 확장해 분지의 실제 넘침 높이와 유출 방향을 함께 구한다. */
export function drainage(elevation: Float32Array, width: number, height: number, water: Uint8Array, marine?:Uint8Array,grade=b.drainageGrade,sphere=false) {
  const n = elevation.length;
  const downstream = new Int32Array(n).fill(-1), visited = new Uint8Array(n);
  const heap = new Int32Array(n), order = new Int32Array(n);
  let size = 0, count = 0;
  function push(cell: number) {
    let i = size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (elevation[heap[parent]] <= elevation[cell]) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = cell;
  }
  function pop() {
    const root = heap[0], last = heap[--size];
    let i = 0;
    while (i * 2 + 1 < size) {
      let child = i * 2 + 1;
      if (child + 1 < size && elevation[heap[child + 1]] < elevation[heap[child]]) child++;
      if (elevation[last] <= elevation[heap[child]]) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
    return root;
  }
  for (let i = 0; i < n; i++) {
    if (marine ? marine[i] : elevation[i] <= 0) {
      water[i] = visited[i] = 1;
      push(i);
    }
  }
  while (size > 0) {
    const outlet = pop();
    order[count++] = outlet;
    gridNeighbors(outlet,width,height,cell=>{
        if (visited[cell]) return;
        visited[cell] = 1;
        downstream[cell] = outlet;
        const depth = elevation[outlet] - elevation[cell];
        if (depth > b.lakeDepth) water[cell] = 2;
        const head=Math.max(elevation[cell],elevation[outlet]+grade);
        elevation[cell] = marine ? head : Math.min(1,head);
        push(cell);
    },sphere);
  }
  return { downstream, order };
}

export function generateTerrain(cfg: Settings, rng: () => number): Land {
  const { width, height } = cfg, n = width * height;
  const elevation = createHeights(cfg, rng), water = new Uint8Array(n), biome = new Uint8Array(n);
  const { downstream, order } = drainage(elevation, width, height, water);
  const {temperature,rain}=regionalClimate(cfg,elevation,water,rng);
  const runoff = rain.slice();
  const streamThreshold = b.riverCatchment * Math.sqrt(n / 32768);
  for (let k = n - 1; k >= 0; k--) {
    const i = order[k], out = downstream[i];
    if (out >= 0) runoff[out] += runoff[i];
    if (water[i] === 0 && runoff[i] >= streamThreshold) water[i] = 3;
  }
  return populateLand(cfg,{elevation,water,biome,downstream,temperature,rain},rng);
}

export function regionalClimate(cfg:Settings,elevation:Float32Array,water:Uint8Array,rng:()=>number,coast?:Uint16Array){
  const {width,height}=cfg,n=width*height;
  const temperature = new Float32Array(n), rain = new Float32Array(n);
  const moistureField = noise(10, 5, rng);
  for (let y = 0; y < height; y++) {
    const latitude = Math.abs(2 * (y + 0.5) / height - 1);
    const wind = latitude < 0.32 || latitude > 0.73 ? -1 : 1;
    const equatorialRain = 0.29 * Math.exp(-Math.pow(latitude / 0.19, 2));
    const dryBelt = 0.18 * Math.exp(-Math.pow((latitude - 0.32) / 0.14, 2));
    let humidity = 0.7, shadow = 0;
    // 첫 바퀴는 경계 바로 앞의 바다와 산맥에서 온 구름을 채운다.
    for (let step = 0; step < 2 * width; step++) {
      const x = wrap(step * wind, width), i = y * width + x;
      const h = Math.max(0, elevation[i]), prev = y * width + wrap(x - wind, width);
      const rise = h - Math.max(0, elevation[prev]);
      if (water[i] === 1 || water[i] === 2) {
        humidity += b.cloudRecharge * (1 - humidity);
        shadow *= 0.75;
      } else {
        humidity = Math.max(0.12, humidity * 0.985 - Math.max(0, rise) * 0.55);
        shadow = clamp(shadow * b.rainShadow + Math.max(0, -rise) * 1.8, 0, 0.57);
      }
      if (step < width) continue;
      temperature[i] = cfg.baseTemp + b.equatorWarmth - latitude ** 1.48 * b.polarCooling
        - h * b.mountainCooling + (moistureField(x / width, y / height) - 0.5) * 3;
      rain[i] = clamp(0.10 + 0.43 * humidity + equatorialRain - dryBelt
        + 0.22 * moistureField(x / width, y / height) + Math.max(0, rise) * b.mountainRain - shadow, 0.035, 1);
      if(coast){
        const interior=clamp(coast[i]/Math.max(1,width*.16));
        rain[i]=clamp(rain[i]*(1-.29*interior),.02,1);
        temperature[i]-=1.8*interior;
      }
    }
  }
  return {temperature,rain};
}
export function populateLand(cfg:Settings,base:Pick<Land,'elevation'|'downstream'|'water'|'biome'|'rain'|'temperature'>,rng:()=>number):Land{
  const {elevation,downstream,water,biome,rain,temperature}=base;
  const {width,height}=cfg,n=elevation.length;
  const soil=new Float32Array(n),grass=new Float32Array(n),shrub=new Float32Array(n),forest=new Float32Array(n);
  for (let i = 0; i < n; i++) {
    biome[i] = classifyBiome(temperature[i], rain[i], elevation[i], water[i]);
    if (biome[i] !== 0) {
      soil[i] = clamp(0.19 + rain[i] * 0.60 + (water[i] === 3 ? 0.19 : 0) - Math.max(0, elevation[i]) * 0.24, 0.06, 1);
    }
  }
  const land = { elevation, water, biome, downstream, temperature, rain, soil, grass, shrub, forest,
    loss: new Float32Array(n), fire: new Float32Array(n) };
  const age = noise(15, 9, rng);
  seedFlora(land, i => age((i % width) / width, Math.floor(i / width) / height));
  return land;
}
