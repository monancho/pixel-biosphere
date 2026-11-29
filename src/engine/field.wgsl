struct Lighting {
  sun: vec4f,
  air: vec4f, // 간접광, 구름, 직달 비율, 저각 색온도
  weather: vec4f, // 소광, 안개, 적설량, 일 강수
  clock: vec4f, // 물 시간, 바람 시간, 시드 위상, 바람 사용 여부
  wind: vec4f, // 지표풍 동/북, 무늬 원점 동/남
  sunTint: vec4f, // rgb: 직달광 틴트, w: 관측 부유토사(탁도)
  ambientTint: vec4f, // rgb: 간접광 틴트, w: 관측 적설 피복
  skyTint: vec4f,
  fordSkyTint: vec4f,
  glintTint: vec4f,
  haze: vec4f,
  pointerMeta: vec4f, // x: 활성 포인터 수(0..8), y: 비 애니메이션 시간, z/w: 예비
  pokePos: array<vec4f, 8>, // x, y: 화면 픽셀 좌표, z: 경과(초), w: 세기
  pokeDir: array<vec4f, 8>, // x, y: 이동 단위 벡터, z: 속도 계수, w: 예비
}

@group(0) @binding(1) var material: texture_2d_array<f32>;
@group(0) @binding(2) var<uniform> light: Lighting;
@group(0) @binding(3) var patterns: texture_2d_array<f32>;
@group(0) @binding(4) var repeatSampler: sampler;

const tau = 6.28318530718;
const pad = vec2i(32);
const viewDir = vec3f(0, .682, .731);
const luma = vec3f(.2126, .7152, .0722);
const sunNeutral = vec3f(.72, .67, .56);
const ambientNeutral = vec3f(.68, .71, .74);
const moonDir = vec3f(-.40, .70, -.59);

fn sat(x: f32) -> f32 { return clamp(x, 0., 1.); }
fn nightWeight() -> f32 { return 1. - smoothstep(-.18, .14, light.sun.y); }
fn rainAmount() -> f32 { return smoothstep(.10, .75, light.weather.w / 9.); }
fn wrapFreq(k: f32) -> f32 { return round(k * 262144. / tau) * tau / 262144.; }
fn square(x: f32) -> f32 { return x * x; }
fn harmonic(x: vec2f, k: vec2f) -> f32 { return x.x * wrapFreq(k.x) + x.y * k.y; }

fn loadMaterial(p: vec2i, base: i32, layer: i32) -> vec4f {
  return textureLoad(material, clamp(p, vec2i(0), vec2i(319)), base + layer, 0);
}
fn crown(p: vec2f, base: i32) -> vec4f {
  let q = clamp((p + vec2f(192.)) * .5, vec2f(0.), vec2f(318.999));
  return textureSampleLevel(material, repeatSampler, (q + .5) / 320., base + 3, 0);
}

fn hash21(c: vec2i, seed: f32) -> f32 {
  let p = fract(vec2f(c) * vec2f(.1031, .1030) + seed * .017);
  let q = p + dot(p, p.yx + 33.33);
  return fract((q.x + q.y) * q.x);
}
fn valueNoise(pos: vec2f, spacing: f32, seed: f32) -> f32 {
  let cols = max(1., round(262144. / spacing));
  let g = vec2f(pos.x * cols / 262144., pos.y / spacing);
  let f = floor(g);
  let t = g - f;
  let s = t * t * (3. - 2. * t);
  let ci = i32(cols);
  let ix = i32(f.x);
  let iy = i32(f.y);
  let x0 = ((ix % ci) + ci) % ci;
  let x1 = (x0 + 1) % ci;
  let a = hash21(vec2i(x0, iy), seed);
  let b = hash21(vec2i(x1, iy), seed);
  let c = hash21(vec2i(x0, iy + 1), seed);
  let d = hash21(vec2i(x1, iy + 1), seed);
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
}

// 잎·관목·침엽수 원화 실루엣(layer 4)과 수직 접지 그림자(layer 2.a)를 태양 광선으로 역추적해 1px 단위 그림자를 복원한다.
fn leafShadow(p: vec2i, base: i32, sun: vec3f) -> f32 {
  let d = vec2f(.76 * sun.x, .55 * sun.z) / (.72 + .54 * max(0., sun.y));
  let stepVec = vec2f(d.x, d.y - 1.);
  let maxRate = max(.75, max(abs(d.x), max(abs(d.y), abs(stepVec.y))));
  let maxH = min(44., 31. / maxRate);
  let dh = clamp(1.15 / maxRate, .85, 1.8);
  var shade = 0.;
  var h = 1.;
  for (var i = 0; i < 30; i++) {
    if (h > maxH) { break; }
    let foot = p + vec2i(round(d * h));
    let c = loadMaterial(foot, base, 2).a;
    if (c > .07) {
      let leaf = p + vec2i(round(stepVec * h));
      let ov = loadMaterial(leaf, base, 4);
      if (ov.a > .15) {
        let fl = loadMaterial(leaf, base, 7);
        let isGrass = abs(fl.b - 235. / 255.) < .014 && fl.g <= 58. / 255.;
        let minFrac = max(0., h / 86. - .03);
        if (!isGrass && fl.g >= minFrac) {
          let isTree = crown(vec2f(foot - pad), base).x > .015;
          let midHit = h <= 7. || loadMaterial(leaf + vec2i(0, i32(round(h * .5))), base, 4).a > .1;
          let bushWeight = select(0., sat((18. - h) / 4.), h <= 18. && midHit);
          let kindWeight = select(bushWeight, 1., isTree);
          if (kindWeight > 0.) {
            let edgeFade = sat((maxH - h) / 4. + .25);
            let cWeight = smoothstep(.07, .34, c);
            let s = ov.a * min(.74, c * 1.25) * cWeight * edgeFade * kindWeight;
            shade = max(shade, s);
            if (shade >= .72) { break; }
          }
        }
      }
    }
    h += dh;
  }
  return shade;
}

// 반환값 x: 빛틈(canopyGaps)이 열린 수관 차폐, y: 흐린 날 연화용 수관 차폐
fn canopyShadow(p: vec2f, base: i32, sun: vec3f, w: vec2f) -> vec2f {
  let d = vec2f(.76 * sun.x, .55 * sun.z) / (.72 + .54 * max(0., sun.y));
  let a = crown(p + d * 11., base);
  let b = crown(p + d * 35., base);
  let c = crown(p + d * 73., base);
  let e = crown(p + d * 124., base);
  let raw = sat(max(0., a.x - a.y) + max(0., b.y - b.z) + max(0., c.z - c.w) + e.w);
  let q = w + vec2f(17. * sun.x, 10. * sun.z);
  let broad = valueNoise(q + vec2f(39., 31.), 48., light.clock.z + 11.3);
  let fine = valueNoise(q - vec2f(7., 0.), 21., light.clock.z + 47.7);
  let gap = smoothstep(.38, .58, .7 * broad + .3 * fine);
  return vec2f(raw * .80 * (1. - gap), (.7 * raw + .3 * a.x) * (1. - .35 * gap));
}

fn sunEdge(p: vec2i, base: i32, sun: vec3f) -> f32 {
  let dir = vec2f(sun.x, -max(.18, sun.y) - .32 * sun.z);
  let len = max(1e-4, length(dir));
  let step = dir / len;
  let a1 = loadMaterial(p + vec2i(round(step * 2.)), base, 4).a;
  let a2 = loadMaterial(p + vec2i(round(step * 4.)), base, 4).a;
  return sat((1. - a1) * .65 + (1. - a2) * .35);
}

fn foliageNeutral(rgb: vec3f, cover: f32, flex: vec4f, sky: f32, rawEdge: f32) -> vec3f {
  let sun = light.sun;
  let isGrass = abs(flex.b - 235. / 255.) < .014 && flex.g <= 58. / 255.;
  let edge = select(rawEdge, sat(flex.g * 3.5) * .50, isGrass);
  let direct = sun.w * (1. - .92 * sat(cover));
  let thin = sat((flex.b - .18) / .82);
  let open = .45 + .55 * sat(.30 + .45 * edge + .35 * flex.g);
  let dotSun = sat(.14 + .38 * sun.y + .26 * edge + .14 * flex.g + .12 * sun.z);
  let diffuse = (.66 * dotSun + .34 * round(dotSun * 6.) / 6.) * open;
  let albedo = rgb / max(.55, .74 * (1. - .20 * sky));
  let backDir = max(pow(max(0., -sun.z), 1.35), .52 * light.air.w * edge * sat(1. - sun.y * 2.2));
  let back = direct * thin * backDir * (.38 + .62 * open) * (.44 + .56 * edge);
  let backAdd = (albedo * vec3f(.22, .24, .13) + vec3f(29., 31., 7.) / 255.) * back;
  let spec = direct * (.015 + .105 * thin) * pow(sat(.35 + .45 * edge + .20 * sun.y), 8.) * open;
  let specAdd = vec3f(218., 210., 167.) / 255. * spec;
  let nw = nightWeight();
  let moonFoliage = nw * (1. - .30 * light.air.y) * (1. - .25 * light.weather.y);
  let moonAdd = albedo * ((.11 + .17 * flex.g + .12 * edge) * moonFoliage * (1. - .28 * sky));
  return rgb * light.air.x + albedo * (direct * .46 * diffuse) + backAdd + specAdd + moonAdd;
}

fn tintPlant(col: vec3f) -> vec3f {
  let sunRatio = light.sunTint.rgb / sunNeutral;
  let skyRatio = light.ambientTint.rgb / ambientNeutral;
  let yNorm = dot(col, luma);
  let litFrac = select(0., sat((yNorm - .13 * light.air.x) / max(.08, .26 * light.air.x + .20 * light.sun.w)), light.sun.w > 0.);
  return col * mix(skyRatio, sunRatio, litFrac);
}

fn surfaceWet(p: vec2i, base: i32) -> f32 {
  return loadMaterial(p, base, 8).r;
}

fn wetCardinal(p: vec2i, base: i32, d: i32) -> f32 {
  return surfaceWet(p + vec2i(d, 0), base) + surfaceWet(p + vec2i(-d, 0), base)
    + surfaceWet(p + vec2i(0, d), base) + surfaceWet(p + vec2i(0, -d), base);
}

fn shoreClearance(p: vec2i, base: i32) -> f32 {
  let near3 = wetCardinal(p, base, 3);
  if (near3 > 0.) { return 0.; }
  let near6 = wetCardinal(p, base, 6) + surfaceWet(p + vec2i(4, 4), base) + surfaceWet(p + vec2i(-4, 4), base)
    + surfaceWet(p + vec2i(4, -4), base) + surfaceWet(p + vec2i(-4, -4), base);
  if (near6 > 0.) { return .42; }
  return 1.;
}

fn applyKnee(rgb: vec3f) -> vec3f {
  let y = dot(rgb, luma);
  let knee = 188. / 255.;
  let width = 46. / 255.;
  if (y > knee) { return rgb * ((knee + width * (y - knee) / (width + y - knee)) / y); }
  return rgb;
}

fn groundShade(p: vec2i, base: i32, sun: vec3f, cover: f32, skyCover: f32, soft: f32, isWet: bool, beamAtten: f32, world: vec2f) -> vec3f {
  let color = loadMaterial(p, base, 0);
  let normals = loadMaterial(p, base, 1);
  let surfaceData = loadMaterial(p, base, 2);
  var n = (normals.xy * 255. - 128.) / 127.;
  let fogSnowDamp = 1. - .92 * smoothstep(.18, .40, light.weather.y);
  let rain = select(smoothstep(4., 6., light.weather.w), 0., isWet);
  let bankWet = color.a;
  let wet = max(bankWet, .73 * rain);
  var snow = 0.;
  if (!isWet && light.weather.z > .5) {
    let shore = shoreClearance(p, base) * (1. - smoothstep(.35, .75, bankWet));
    let snowCover = 1. - exp(-max(0., light.weather.z) / 20.);
    let drift = valueNoise(world, 22., light.clock.z + 73.) - .5;
    let scour = valueNoise(world + vec2f(9., -9.), 9., light.clock.z + 91.);
    let windLen = length(light.wind.xy);
    let lee = select(0., dot(n, light.wind.xy) / windLen, windLen > .5);
    let steep = smoothstep(.16, .52, length(n));
    let local = snowCover + min(1., 2. * snowCover) * (.45 * drift + .16 * lee + .10 * (surfaceData.b - .5) - .24 * steep - .26 * skyCover - .09 * surfaceData.g);
    let hold = max(0., 1. + .30 * drift + .20 * lee - .35 * steep - .35 * skyCover - .20 * surfaceData.g);
    let stage = smoothstep(4., 22., light.weather.z * hold);
    let exposed = smoothstep(.44, .83, scour);
    var alpha = smoothstep(.12, .51, local) * (1. - (1. - stage) * .69 * exposed) * shore;
    if (surfaceData.g >= .74) {
      let top = 1. - smoothstep(.18, .55, length(n));
      alpha *= (.35 + .55 * top) * stage;
    }
    snow = alpha;
  }
  if (snow > 0.) {
    n *= 1. - select(.8, .6, surfaceData.g >= .74) * snow;
  }
  let rockMat = surfaceData.g * (1. - .8 * snow);
  let soilMat = surfaceData.r * (1. - .89 * snow);
  let snowTone = vec3f(202., 207., 203.) / 255.;
  let pigment = mix(color.rgb * (1. - rain * (.17 + .08 * surfaceData.r)), snowTone, snow) * (1. - .07 * wet);
  let normal = vec3f(n.x, sqrt(max(0., 1. - dot(n, n))), -n.y);
  let incoming = select(sun, vec3f(.75 * sun.x, sqrt(max(0., 1. - .5625 * dot(sun.xz, sun.xz))), .75 * sun.z), isWet);
  let half = normalize(incoming + viewDir);
  let inc = sat(dot(normal, incoming));
  let low = select(0., sat((.35 - sun.y) / .30), light.sun.w > 0.);
  let grazing = pow(inc, select(1. - .45 * low, 1., isWet));
  let rough = mix(mix(normals.z, .78, snow), .66, rain);
  let refl = max(mix(normals.w, .063, snow), .12 * rain);
  let gloss = 1. - rough;
  let shine = refl * pow(sat(dot(normal, half)), 7. + 34. * gloss * gloss) * inc * (1. - .55 * low);
  let direct = light.sun.w;
  let sunStrength = sat(direct / .75) * (1. - .75 * soft);
  let air = max(.34, 1. - mix(.24, .30, soft) * skyCover - .40 * surfaceData.a);
  let sky = light.air.x * select(air * (1. - .38 * cover * sunStrength), 1. - .20 * skyCover, isWet);
  let soil = sunStrength * soilMat * (1. - snow) * select(1., 0., isWet);
  let shade = cover * sunStrength * select(1., 0., isWet);
  let tint = (vec3f(1.) + vec3f(-.09, -.02, .09) * shade) * light.ambientTint.rgb;
  let ambient = pigment * tint * sky;
  let exposed = 1. - cover * select(mix(.95, .50, soft), .93, isWet);
  let diffuse = (pigment * light.sunTint.rgb * grazing + shine * light.glintTint.rgb)
    * direct * exposed * select(1., beamAtten, isWet) * (1. + .34 * soil) * (vec3f(1.) + soil * vec3f(.04, .05, -.05));
  let scattering = .827 * fogSnowDamp * max(0., .96 - (.71 * light.air.x + .68 * direct * sun.y)) * sat((sun.y - .06) / .10)
    * snow * (.36 + .64 * exposed) * (1. - .60 * skyCover) * select(0., 1., direct > 0.);
  var out = ambient + diffuse + scattering * (vec3f(1.) + vec3f(-.11, 0., .11) * (1. - exposed))
    + vec3f(0.) * rockMat;
  let nw = nightWeight();
  if (nw > .001) {
    let moonPower = nw * (1. - .28 * light.air.y) * (1. - .30 * light.weather.y);
    let moonInc = sat(dot(normal, moonDir));
    let moonRelief = pigment * vec3f(.42, .58, .92) * (.08 + .17 * moonInc) * moonPower * (1. - .32 * skyCover);
    let starFill = vec3f(.010, .016, .030) * nw * (1. - .45 * skyCover) * select(1., .65, isWet);
    out += moonRelief + starFill;
  }
  let rainAmt = select(rainAmount(), 0., isWet);
  if (rainAmt > .001 && snow < .6) {
    let dampNoise = valueNoise(world + vec2f(17., -13.), 14., light.clock.z + 53.);
    let flatMask = 1. - smoothstep(.18, .48, length(n));
    let wetPatch = smoothstep(.28, .76, dampNoise * .62 + surfaceData.b * .38 + bankWet * .35) * flatMask;
    let rockGlint = rockMat * sat(dot(normal, viewDir)) * .09;
    let skySheen = light.skyTint.rgb * max(.42, light.air.x) * rainAmt * (1. - snow)
      * (1. - .36 * skyCover) * (.035 + .155 * wetPatch + rockGlint);
    out += skySheen;
  }
  return out;
}

fn pattern(map: i32, point: vec2f) -> vec4f {
  return textureSampleLevel(patterns, repeatSampler, (point + .5) / 256., map, 0);
}
struct Advection { a: vec2f, b: vec2f, weight: f32 }
fn advection(point: vec2f, flow: vec2f, stagger: f32, period: f32, caustic: bool) -> Advection {
  let clock = light.clock.x / period + stagger;
  let epoch = i32(floor(clock));
  let phase = fract(clock);
  let second = epoch + select(0, 1, phase >= .5);
  let phase2 = fract(phase + .5);
  let stride = select(vec2i(71, 37), vec2i(27, 45), caustic);
  let stride2 = select(vec2i(47, 83), vec2i(35, 21), caustic);
  let offset = select(vec2i(129, 53), vec2i(67, 41), caustic);
  let wrap = select(vec2i(255), vec2i(127), caustic);
  let a = point + vec2f((epoch * stride) & wrap) - flow * (phase * period);
  let b = point + vec2f((second * stride2 + offset) & wrap) - flow * (phase2 * period);
  return Advection(a, b, smoothstep(0., 1., 1. - abs(phase * 2. - 1.)));
}
fn baseColumn(d: f32) -> f32 { return -log(1. - .97 * d) * (30. + 52. * smoothstep(0., .40, d)); }
fn fordColumn(d: f32) -> f32 {
  return baseColumn(d) + 1.6 * (1. - exp(-d / .034)) + 3.6 * smoothstep(0., .044, d) * exp(-d / .14);
}

fn rainRippleGrid(w: vec2f, cellSize: f32, t: f32, seed: f32, rainAmt: f32) -> f32 {
  let cell = vec2i(floor(w / cellSize));
  let h0 = hash21(cell, seed);
  if (h0 >= (.22 + .34 * rainAmt) * rainAmt) { return 0.; }
  let h1 = hash21(cell, seed + 17.3);
  let h2 = hash21(cell, seed + 37.9);
  let h3 = hash21(cell, seed + 71.1);
  let center = (vec2f(cell) + vec2f(.27 + .46 * h1, .27 + .46 * h2)) * cellSize;
  let cyc = fract(t * .82 + h3);
  let d = length((w - center) * vec2f(1., 1.38));
  let r = 1.0 + cyc * 4.5;
  let outer = 1. - smoothstep(.32, .92, abs(d - r));
  let inner = (1. - smoothstep(.28, .82, abs(d - r * .55))) * smoothstep(.18, .38, cyc) * .55;
  let fade = smoothstep(0., .12, cyc) * pow(1. - cyc, 1.3);
  return sat(outer + inner) * fade;
}

fn pointerWater(screenPos: vec2f) -> vec3f {
  let count = min(8, i32(light.pointerMeta.x + .5));
  if (count <= 0) { return vec3f(0.); }
  var slope = vec2f(0.);
  var crest = 0.;
  for (var i = 0; i < count; i++) {
    let p = light.pokePos[i];
    if (p.w <= 0.) { continue; }
    let delta = screenPos - p.xy;
    let d = length(delta * vec2f(1., 1.34));
    let age = p.z;
    let front = 2.0 + age * 25.0;
    if (abs(d - front) > 13.) { continue; }
    let band = exp(-square((d - front) / 4.2));
    let env = band * exp(-age * 2.4) * smoothstep(0., .035, age + .015) * p.w;
    let phase = (d - front) * 1.18;
    let dir = delta / max(1., length(delta));
    slope += dir * (cos(phase) * env * .48);
    crest = max(crest, max(0., sin(phase)) * env * .68);
  }
  return vec3f(slope, sat(crest));
}

fn pointerSway(screenPos: vec2f) -> vec2f {
  let count = min(8, i32(light.pointerMeta.x + .5));
  if (count <= 0) { return vec2f(0.); }
  var acc = vec2f(0.);
  for (var i = 0; i < count; i++) {
    let p = light.pokePos[i];
    if (p.w <= 0.) { continue; }
    let d = length(screenPos - p.xy);
    if (d >= 24.) { continue; }
    let dir = light.pokeDir[i];
    let falloff = smoothstep(24., 2., d);
    let age = p.z;
    let env = exp(-age * 2.7) * smoothstep(0., .035, age + .018);
    let osc = cos(age * 11.2);
    acc += vec2f(dir.x, dir.y * .45) * (env * osc * p.w * falloff * 4.8);
  }
  let len = length(acc);
  if (len > 5.2) { acc *= 5.2 / len; }
  return acc;
}

fn rainLayer(pos: vec2i, cellW: i32, cellH: i32, slope: f32, fallPx: i32, minLen: i32, maxLen: i32, density: f32, seed: f32) -> f32 {
  let sx = pos.x - i32(round(f32(pos.y) * slope));
  let sy = pos.y - fallPx;
  let cx = i32(floor(f32(sx) / f32(cellW)));
  let cy = i32(floor(f32(sy) / f32(cellH)));
  let lx = sx - cx * cellW;
  let ly = sy - cy * cellH;
  let cell = vec2i(cx, cy);
  let h0 = hash21(cell, seed);
  if (h0 >= density) { return 0.; }
  let col = i32(floor(hash21(cell, seed + 13.7) * f32(cellW)));
  if (lx != col) { return 0.; }
  let streakLen = minLen + i32(floor(hash21(cell, seed + 29.3) * f32(maxLen - minLen + 1)));
  let maxStart = max(0, cellH - streakLen - 1);
  let startY = i32(floor(hash21(cell, seed + 53.1) * f32(maxStart + 1)));
  let along = ly - startY;
  if (along < 0 || along >= streakLen) { return 0.; }
  return .28 + .72 * (f32(along + 1) / f32(streakLen));
}

fn applyRainStreaks(rgb: vec3f, world: vec2f, screenPos: vec2f, camScale: f32, fade: f32) -> vec3f {
  let rainAmt = rainAmount() * fade;
  if (rainAmt <= .001) { return rgb; }
  let t = light.pointerMeta.y;
  let windSlope = clamp(light.wind.x * .065, -.40, .40);
  let slope = select(windSlope, select(-.26, .26, windSlope >= 0.), abs(windSlope) < .24);
  let sp = vec2i(floor(screenPos));
  let camOrigin = world - screenPos * camScale;
  let farPos = sp + vec2i(floor(camOrigin * .82));
  let nearPos = sp + vec2i(floor(camOrigin * 1.24));
  let farDrop = rainLayer(farPos, 15, 25, slope, i32(floor(t * 175.)), 5, 7, .44 * rainAmt, light.clock.z + 101.);
  let nearDrop = rainLayer(nearPos, 22, 36, slope, i32(floor(t * 275.)), 9, 13, .40 * rainAmt, light.clock.z + 211.);
  let farTint = mix(light.skyTint.rgb, vec3f(.78, .86, .93), .58) * max(.42, light.air.x);
  let nearTint = mix(light.skyTint.rgb, vec3f(.90, .95, 1.0), .68) * max(.48, light.air.x);
  var out = rgb;
  if (farDrop > 0.) { out = mix(out, farTint, farDrop * (.22 + .12 * rainAmt) * fade); }
  if (nearDrop > 0.) { out = mix(out, nearTint, nearDrop * (.38 + .18 * rainAmt) * fade); }
  return out;
}

fn waterShade(p: vec2i, base: i32, w: vec2f, screenPos: vec2f, riverData: vec4f, sun: vec3f, cover: f32, skyCover: f32, soft: f32) -> vec3f {
  let packed = u32(round(riverData.b * 255.));
  let river = f32(packed & 127u) / 127.;
  let peat = packed >= 128u;
  let depth = square(riverData.r);
  let channelDepth = square(riverData.g);
  let silt = riverData.a;
  let flowData = loadMaterial(p, base, 9);
  let edgeData = loadMaterial(p, base, 10);
  let f = (flowData.xy * 255. - 128.) / 127.;
  let fLen = length(f);
  let fUnit = select(vec2f(0.), f / fLen, fLen > .02);
  let energy = flowData.b;
  let t = light.clock.x;
  let phase = light.clock.z;
  let bend = vec2f(w.y * .009 + phase, w.x * wrapFreq(.012) - phase);
  let point = w + light.wind.zw + 4. * sin(bend);
  let speed = (2.8 + 6. * energy) * vec2f(f.x + f.y * .036 * cos(bend.x), f.y + 4. * f.x * wrapFreq(.012) * cos(bend.y));
  let stagger = .31 * sin(harmonic(w, vec2f(.012, .013)) + phase) + .23 * cos(harmonic(w, vec2f(.014, -.016)));
  let offset = phase + 1.55 * sin(harmonic(w, vec2f(.037, .041))) + 1.42 * cos(harmonic(w, vec2f(.014, -.055)));
  let dx = .30 + energy * (f.x * .78 + f.y * 1.24);
  let dy = .36 + energy * (f.x * 1.31 - f.y * .51);
  var wave = sin(vec4f(harmonic(w, vec2f(.097, .157)) + offset - t * 1.28 * dx,
    harmonic(w, vec2f(.23, -.077)) + offset * .85 + 1.8 * sin(w.y * .041 + phase) - t * .81 * dy,
    harmonic(w, vec2f(.067, .47)) + offset + 2.1 * sin(harmonic(w, vec2f(.16, .12))) + 1.8 * cos(harmonic(w, vec2f(.033, -.04))) - t * 1.85,
    harmonic(w, vec2f(.028, .049)) + phase + .57 * sin(harmonic(w, vec2f(.033, .032))) + t * .52));
  if (river > 0.) {
    let uv = advection(point, speed, stagger, 8., false);
    let moved = dot(speed, speed) > 0.;
    let advected = (mix(pattern(0, uv.b), pattern(0, uv.a), uv.weight) * 2. - 1.) * (1. + .65 * uv.weight * (1. - uv.weight));
    let current = select(pattern(0, point) * 2. - 1., advected, moved);
    wave = mix(wave, current, river);
  }
  let wakeCos = cos(flowData.a * tau - t * 4.1);
  let wake = edgeData.a * (.88 * square(max(0., wakeCos)) + .12 * wakeCos - .27 * max(0., -wakeCos));
  let structure = sat(.25 + .51 * energy + .14 * loadMaterial(p, base, 2).g);
  let pokeW = pointerWater(screenPos);
  let wetMask = sat(depth * 22.);
  let slopes = vec2f(.49 * wave.y - .25 * wave.x + .13 * wave.w, -(.48 * wave.x + .29 * wave.y + .12 * wave.z)) * (.73 + .27 * structure)
    + f * wake * .23 + pokeW.xy * wetMask;
  let normal = normalize(vec3f(slopes.x, 1., slopes.y));
  var receiver = p + vec2i(round(normal.xz * depth * vec2f(2.4, 2.1)));
  if (surfaceWet(receiver, base) == 0.) { receiver = p; }
  let hasFord = river > 0. && !peat;
  let column = select(baseColumn(depth) * select(1., 1.15, peat), fordColumn(depth), hasFord);
  let channelColumn = select(column, fordColumn(channelDepth), hasFord);
  let deep = select(sat(column / 26.), smoothstep(24., 62., channelColumn), hasFord);
  let shallow = smoothstep(0., 1., 1. - channelDepth / .20);
  let openTone = select(select(vec3f(40., 107., 125.), vec3f(35., 126., 130.), river == 1.), vec3f(71., 85., 61.), peat && river == 0.);
  let riverTone = select(vec3f(20. - 20. * deep - 18. * shallow, 146. - 54. * deep + 66. * shallow, 154. - 42. * deep + 62. * shallow),
    vec3f(61. - 9. * deep, 90. - 11. * deep, 64. - 5. * deep), peat);
  let tint = mix(mix(openTone, riverTone, river), vec3f(121., 111., 78.), square(silt) * .65) / 255.;
  let absorption = vec3f(.080, .047, .043);
  let openOptical = (2.75 + select(0., .56, peat && river == 0.) + .34 * structure) * depth * vec3f(1.27, 1., .9);
  let optical = mix(openOptical, column * absorption, river) * (1. + 1.30 * silt);
  let path = mix(openOptical.g, channelColumn * absorption.g, river) * (1. + 1.30 * silt);
  let avgLight = (1. - exp(-max(path, 1e-4))) / max(path, 1e-4);
  let transmission = exp(-optical);
  let frondRise = mix(.26, .16, river);
  let leafTransmission = exp(-optical * (1. - frondRise));
  let bedBeam = exp(-.58 * optical.g);
  let leafBeam = exp(-.58 * optical.g * (1. - frondRise));
  let bedShift = (vec2f(6. * sun.x, 5. * sun.z) + vec2f(2.7, 2.4) * normal.xz) * depth;
  var bedCover = 0.;
  if (light.sun.w > 0.) {
    let bedCanopy = canopyShadow(vec2f(receiver - pad) + bedShift, base, sun, w + vec2f(receiver - p));
    let bedLeaf = leafShadow(receiver + vec2i(round(bedShift)), base, sun);
    bedCover = mix(max(bedLeaf, bedCanopy.x), bedCanopy.y, max(soft, depth));
  }
  let baseColor = groundShade(receiver, base, sun, bedCover, skyCover, soft, true, bedBeam, w + vec2f(receiver - p));
  let leaf = loadMaterial(receiver, base, 5);
  let plantDirect = .43 * light.sun.w / (.43 * light.sun.w + .71 * light.air.x + 1e-4);
  let plantScale = 1. - plantDirect * (1. - leafBeam);
  let submerged = foliageNeutral(leaf.rgb, bedCover, vec4f(0., 0., .82, 1.), skyCover, .5) * plantScale;
  let causticDepth = mix(depth, channelDepth, select(river, 0., peat));
  let causticEnv = smoothstep(.010, .034, depth) * (1. - smoothstep(.13, .38, causticDepth))
    * (1. - .85 * silt) * (1. - .35 * silt) * mix(.74, select(1., .22, peat), river);
  let cusp = sin(harmonic(w, vec2f(.072, .082)) + phase) + .52 * cos(harmonic(w, vec2f(.094, -.108)) - .7 * phase);
  let fine = .5 + .5 * sin(harmonic(w, vec2f(.53, -.41)) + phase + wave.z * 2.60 - t * 2.6)
    * cos(harmonic(w, vec2f(.39, .57)) - .6 * phase + wave.w * 2.31 + t * 1.9);
  let ledge = edgeData.r * sat(.56 + .44 * sin(harmonic(w, vec2f(.53, -.41)) + phase + cusp * 1.30));
  let sunlit = light.sun.w * (1. - .93 * cover);
  let directToBed = select(bedBeam, leafBeam, leaf.a > .5) * (1. - .93 * bedCover);
  var focus = 0.;
  if (causticEnv > .07 && light.sun.w > 0. && directToBed > .03) {
    let scale = mix(.42, .50, river);
    let uv = advection(point * scale, mix(vec2f(1.35, .95), speed * .44, river) * scale, stagger, 9., true);
    let facets = mix(pattern(1, uv.b + fUnit * 1.6 * river), pattern(1, uv.a), uv.weight);
    let bands = min(facets.x, facets.y);
    let cell = .34 * smoothstep(.27, .38, bands) + .36 * smoothstep(.47, .59, bands) + .30 * smoothstep(.67, .79, bands);
    let rn = (loadMaterial(receiver, base, 1).xy * 255. - 128.) / 127.;
    let rNorm = vec3f(rn.x, sqrt(max(0., 1. - dot(rn, rn))), -rn.y);
    let refrSun = vec3f(.75 * sun.x, sqrt(max(0., 1. - .5625 * dot(sun.xz, sun.xz))), .75 * sun.z);
    let facing = mix(sat(dot(rNorm, refrSun)), .78, leaf.a);
    focus = cell * causticEnv * directToBed * light.sun.w * sat(sun.y / .30) * facing * (1. - .82 * ledge);
  }
  let ndl = sat(dot(normal, sun));
  let half = normalize(sun + viewDir);
  let ndh = sat(dot(normal, half));
  let back = sat((1. - dot(viewDir, half)) / .48);
  let fresnel = .06 + .94 * back * back;
  let crest = sat((wave.z + .16 * wave.y - .66) * 3.2) * sat((wave.w + .19 * wave.x - .22) * 1.9);
  let pin = sat((.58 * wave.z + .44 * wave.w + .22 * wave.x - .62) * 3.8);
  let peaks = smoothstep(.56, .82, pin * (.52 + .48 * fine) + .22 * max(0., wake));
  let glint = select(0., (pow(ndh, 32.) * (.006 + .028 * crest + .05 * max(0., wake)) * (.25 + .75 * fresnel)
    + pow(ndh, 128.) * peaks * (.16 + 1.26 * fresnel)) * ndl * sunlit * sat(depth * 18.) * (1. - .82 * ledge),
    ndh > .80 && ndl > 0. && sunlit > 0.);
  let lace = .5 + .32 * wave.z + .24 * wave.w + .22 * (fine - .5);
  let riffle = smoothstep(.008, .034, depth) * (1. - smoothstep(.09, .17, depth)) * sat((energy - .16) / .45);
  let foamWake = sat(wake * 2.1) * sat((lace + .36 * edgeData.a - .38) * 3.2) * .82;
  let collarRiver = edgeData.b * sat((lace + .28 * edgeData.b - .44) * 3.1) * .62;
  let collarCoast = edgeData.b * smoothstep(.32, .64, lace + .28 * edgeData.b) * .54;
  let foamRiffle = riffle * sat((.58 * wave.z + .42 * wave.w - .54) * 3.6) * sat((fine - .35) * 2.4) * .34;
  let foamEdge = select(0., edgeData.g * sat(1. - ledge * 2.) * (.22 + .64 * energy) * sat((lace + .14 * cusp - .60) * 3.6) * .44, ledge < .38);
  let swashLimit = .018 + .015 * (.5 + .5 * sin(t * 1.32 + cusp));
  let edgeBand = smoothstep(0., 1., 1. - (depth - .002) / (swashLimit + .012)) * select(0., 1., depth < .046);
  let swash = .58 * edgeBand * smoothstep(.36, .64, lace + .24 * edgeBand);
  let crestBand = smoothstep(.72, .91, sin(16. * sqrt(depth) + t * 1.32 + cusp * .85))
    * smoothstep(.015, .041, depth) * (1. - smoothstep(.11, .20, depth));
  let shoal = .44 * crestBand * smoothstep(.40, .68, lace + .14 * crestBand);
  let foam = mix(min(.72, collarCoast + swash + shoal), max(max(foamWake, collarRiver), max(foamRiffle, foamEdge)), river);
  let access = 1. - .47 * skyCover;
  let grazing = pow(1. - sat(dot(normal, viewDir)), 4.);
  let wetSurface = wetMask;
  let nw = nightWeight();
  let edgeSheen = select(0., river * .05 * sat(depth / .022) * exp(-channelDepth / .048), hasFord);
  let nightSkyBoost = nw * (.10 + .16 * grazing) * wetSurface * (1. - .35 * skyCover);
  let skyReflection = (.020 + .047 * grazing) * wetSurface + edgeSheen * (1. - ledge) + nightSkyBoost;
  let mirror = loadMaterial(p + vec2i(round(normal.xz * vec2f(3.6, 3.0))), base, 6);
  let treeReflection = (.052 + .18 * grazing) * wetSurface * mirror.a;
  let skyShare = skyReflection * (1. - mirror.a);
  let ledgeDim = (1. - .36 * ledge) * (1. + .22 * min(0., wake));
  let lit = (.62 * light.air.x * access + sunlit * (.10 + .42 * avgLight) * (.73 + .49 * ndl)
    + nw * .12 * access * (1. - .28 * light.air.y)) * ledgeDim;
  let foamLight = min(1.08, .56 * light.air.x * access + .58 * sunlit + nw * .10 * access);
  let causticTint = mix(vec3f(.88, 1.08, 1.), vec3f(.92, 1.24, 1.12), river);
  let reflectColor = foliageNeutral(mirror.rgb, cover * .28, vec4f(0., .5, .72, 1.), skyCover, .45);
  let receiverAlbedo = mix(loadMaterial(receiver, base, 0).rgb, submerged, leaf.a);
  let bedOut = mix(baseColor, submerged, leaf.a) + focus * receiverAlbedo * causticTint;
  let trans = mix(transmission, leafTransmission, leaf.a);
  let skyBase = mix(light.skyTint.rgb, light.fordSkyTint.rgb, river);
  let skyGain = mix(light.air.x, max(light.air.x, .68), nw);
  var waterColor = (bedOut * ledgeDim * trans + tint * lit * (1. - trans)) * (1. - skyShare - treeReflection)
    + skyBase * access * skyGain * skyShare + reflectColor * treeReflection;
  if (nw > .001) {
    let moonHalf = normalize(moonDir + viewDir);
    let mndh = sat(dot(normal, moonHalf));
    let moonShimmer = pow(mndh, 28.) * (.035 + .075 * crest + .05 * max(0., wake)) * nw * (1. - .35 * light.air.y) * access * wetSurface * (1. - .82 * ledge);
    waterColor += vec3f(.56, .74, 1.0) * moonShimmer;
  }
  let rainAmt = rainAmount();
  if (rainAmt > .001) {
    let rt = light.pointerMeta.y;
    let r1 = rainRippleGrid(w, 19., rt, light.clock.z + 31., rainAmt);
    let r2 = rainRippleGrid(w + vec2f(11., 7.), 25., rt + .43, light.clock.z + 67., rainAmt);
    let ring = max(r1, r2) * wetSurface * (1. - .52 * skyCover) * (1. - .65 * ledge);
    if (ring > .001) {
      let ringCol = mix(skyBase, vec3f(.84, .91, .97), .48) * max(.42, skyGain);
      waterColor = mix(waterColor, ringCol, sat(ring * (.28 + .20 * rainAmt)));
    }
  }
  if (pokeW.z > .001) {
    let pokeCol = mix(skyBase, vec3f(.88, .94, .98), .48) * max(.48, skyGain);
    let modCrest = pokeW.z * (.78 + .22 * wave.z);
    waterColor = mix(waterColor, pokeCol, sat(modCrest * wetSurface * .32));
  }
  return mix(waterColor, vec3f(232., 240., 236.) / 255. * foamLight, min(.78, foam * (.45 + .55 * foamLight))) + glint * light.glintTint.rgb;
}

fn atmosphere(color: vec3f, w: vec2f, screenY: f32, basin: f32, plant: f32, wet: f32) -> vec3f {
  let sun = light.sun;
  let lowSun = sat((.28 - sun.y) / .25) * sat((sun.y + .02) / .05) * select(0., 1., sun.w > 0.);
  let warm = light.air.w * (1. - .68 * light.air.y) * sat((sun.y + .03) / .07) * sat(sun.w / .25) * .11;
  var rgb = (color + dot(color, luma) * warm * wet * (1. - plant) * vec3f(1.15, .18, -.42))
    * (1. + .44 * lowSun * (.45 + .55 * sat((.15 - sun.y) / .10)));
  rgb = applyKnee(rgb);
  let extinction = light.weather.x;
  if (extinction > .0018) {
    let cap = 1. - exp(-extinction * 340.);
    let k = (extinction - .0018) * (1. + 7.6 * square(sat((extinction - .0031) / .002)));
    let q = w + vec2f(light.clock.x * 1.4, 0.);
    let phase = light.haze.a;
    let warp = vec2f(28. * sin(harmonic(q, vec2f(.008, .015)) + phase),
      24. * cos(harmonic(q, vec2f(.011, -.018)) + 1.3 * phase));
    let band1 = .5 + .5 * sin(harmonic(q + warp, vec2f(.018, .022)) + phase);
    let band2 = .5 + .5 * cos(harmonic(q + warp * vec2f(-.6, .8), vec2f(.029, -.016)) - .7 * phase);
    let ribbon = .46 + 1.12 * (.62 * band1 + .38 * band2);
    let row = 1. - clamp(screenY / 231., 0., 1.);
    let path = (62. + 96. * row * (.68 + .32 * row)) * (.58 + .92 * sat(basin)) * ribbon * mix(1., mix(.66, .92, row), plant);
    rgb = mix(rgb, light.haze.rgb, cap * (1. - exp(-k * path / max(.05, cap))));
  }
  return rgb;
}

fn fieldColor(q: vec2i, base: i32, world: vec2f, screenPos: vec2f) -> vec3f {
  let p = q + pad;
  let water = loadMaterial(p, base, 8);
  let isWet = water.r > 0.;
  let land = loadMaterial(p, base, 2);
  let sun = light.sun.xyz;
  let soft = max(sat((.74 - light.air.z) / .42), sat((light.air.y - .30) / .55));
  let skyCover = crown(vec2f(q), base).x;
  var canopy = vec2f(0.);
  var cover = 0.;
  if (light.sun.w > 0.) {
    canopy = canopyShadow(vec2f(q), base, sun, world);
    let sharp = max(leafShadow(p, base, sun), canopy.x);
    cover = mix(sharp, canopy.y, soft);
  }
  var rgb: vec3f;
  if (isWet) { rgb = waterShade(p, base, world, screenPos, water, sun, cover, skyCover, soft); }
  else { rgb = groundShade(p, base, sun, cover, skyCover, soft, false, 1., world); }
  var plant = loadMaterial(p, base, 4);
  var flex = loadMaterial(p, base, 7);
  var plantPos = p;
  let poke = pointerSway(screenPos);
  let pokeMag = length(poke);
  var windFloat = 0.;
  if (light.clock.w > 0.) {
    let phase = harmonic(world, vec2f(.041, .031)) + light.clock.z;
    let t = light.clock.y;
    let gust = .64 * sin(t * 1.17 - phase) + .25 * sin(t * .62 + phase * 2.) + .11 * sin(t * 1.95 + phase * .73);
    windFloat = gust * (2.2 + .11 * min(8., length(light.wind.xy)));
  }
  if (pokeMag > .12) {
    let total = vec2f(windFloat, 0.) + poke;
    let steps = min(5, max(1, i32(ceil(length(total)))));
    var hit = false;
    for (var s = steps; s >= 1; s--) {
      let d = vec2i(round(total * (f32(s) / f32(steps))));
      if (d.x == 0 && d.y == 0) { continue; }
      let pos = p - d;
      let moved = loadMaterial(pos, base, 7);
      if (moved.a > 0.) {
        let bend = select(0., pow(moved.r, .72), moved.r > .04);
        let actual = vec2i(round(total * bend));
        if (actual.x == d.x && actual.y == d.y) {
          plant = loadMaterial(pos, base, 4);
          flex = moved;
          plantPos = pos;
          hit = true;
          break;
        }
      }
    }
    if (!hit && flex.a > 0.) {
      let selfBend = select(0., pow(flex.r, .72), flex.r > .04);
      let selfMove = vec2i(round(total * selfBend));
      if (selfMove.x != 0 || selfMove.y != 0) { plant = vec4f(0.); }
    }
  } else if (light.clock.w > 0.) {
    let delta = i32(round(windFloat));
    if (delta != 0) {
      let pos = p - vec2i(delta, 0);
      let moved = loadMaterial(pos, base, 7);
      if (moved.a > 0. && abs(f32(delta)) * moved.r >= .55) {
        plant = loadMaterial(pos, base, 4);
        flex = moved;
        plantPos = pos;
      } else if (abs(f32(delta)) * flex.r >= .55) { plant = vec4f(0.); }
    }
  }
  if (plant.a > 0.) {
    let edge = sunEdge(plantPos, base, sun);
    let plantCol = tintPlant(foliageNeutral(plant.rgb, canopy.x * (1. - .77 * flex.g), flex, skyCover, edge));
    rgb = mix(rgb, plantCol, plant.a);
  }
  let basin = land.b + select(.22 * loadMaterial(p, base, 0).a, .32, isWet);
  let shaded = atmosphere(rgb, world, screenPos.y, basin, plant.a, select(0., 1., isWet));
  return applyRainStreaks(shaded, world, screenPos, exp2(light.skyTint.w), 1.);
}

fn mipColor(rgb: vec3f, aux: vec4f, castOcc: f32, world: vec2f, screenPos: vec2f, isL1: bool) -> vec3f {
  let sun = light.sun.xyz;
  let direct = light.sun.w;
  let camLevel = light.skyTint.w;
  let soft = max(sat((.74 - light.air.z) / .42), sat((light.air.y - .30) / .55));
  let skyRatio = light.ambientTint.rgb / ambientNeutral;
  let sunRatio = light.sunTint.rgb / sunNeutral;
  let localOcc = aux.g;
  let shadowMix = sat(mix(max(castOcc, localOcc * .72), (castOcc + localOcc) * .5, soft));
  let depthByteVal = aux.r;
  let plantMask = aux.b;
  if (depthByteVal > .002) {
    let depth = square(depthByteVal);
    let energy = aux.a;
    let access = 1. - .38 * localOcc;
    let sunlit = direct * (1. - .72 * shadowMix);
    let levelWater = smoothstep(2.5, .8, camLevel);
    // 9-B 물: L2 깊이색·절제된 반짝임(25%) → L1 반짝임·나무 반사·약한 물결/커스틱(40%)
    let t = light.clock.x;
    let wSample = pattern(0, world * select(.36, .58, isL1) + vec2f(t * 2.4, t * 1.1)) * 2. - 1.;
    let slopes = vec2f(.42 * wSample.y - .22 * wSample.x, -(.40 * wSample.x + .26 * wSample.y)) * (.55 + .45 * energy);
    let wn = normalize(vec3f(slopes.x, 1., slopes.y));
    let ndl = sat(dot(wn, sun));
    let half = normalize(sun + viewDir);
    let ndh = sat(dot(wn, half));
    let glintStage = select(.26, .82, isL1) * (.55 + .45 * levelWater);
    let glintPeak = smoothstep(.50, .82, .60 * wSample.z + .40 * wSample.w + .22 * energy);
    let glint = select(0.,
      (pow(ndh, 40.) * .030 + pow(ndh, 112.) * glintPeak * .68) * ndl * sunlit * sat(depth * 18.) * glintStage,
      ndh > .80 && ndl > 0. && sunlit > 0.);
    let waveStage = select(0., .75, isL1) * smoothstep(1.9, .9, camLevel);
    let ripple = 1. + waveStage * (.055 * wSample.z * (.4 + .6 * energy));
    var caustic = 0.;
    if (waveStage > .02 && sunlit > .02) {
      let cEnv = smoothstep(.012, .042, depth) * (1. - smoothstep(.14, .34, depth)) * energy;
      if (cEnv > .05) {
        let facets = pattern(1, world * .32 + vec2f(t * 1.2, -t * .8));
        let bands = min(facets.x, facets.y);
        let cell = .35 * smoothstep(.30, .42, bands) + .40 * smoothstep(.52, .65, bands);
        caustic = cell * cEnv * sunlit * sat(sun.y / .30) * waveStage * .36;
      }
    }
    let nw = nightWeight();
    let lit = (.62 * light.air.x * access + sunlit * (.32 + .26 * max(0., sun.y))
      + nw * .13 * access * (1. - .28 * light.air.y)) * mix(.78, .84, levelWater);
    let toneRatio = mix(skyRatio, sunRatio, .34 * sat(sunlit / .75));
    var waterCol = rgb * lit * toneRatio * ripple + rgb * caustic * vec3f(.90, 1.20, 1.10) + glint * light.glintTint.rgb;
    if (nw > .001) {
      let skySheen = nw * .12 * access * sat(depth * 18.);
      waterCol = mix(waterCol, light.skyTint.rgb * max(.55, light.air.x), skySheen);
    }
    let shaded = atmosphere(waterCol, world, screenPos.y, .56, 0., 1.);
    return applyRainStreaks(shaded, world, screenPos, exp2(camLevel), smoothstep(1.8, .2, camLevel));
  }
  // 육지·수관: L2는 갈색·검은 테두리 없이 L3 숲/빈터 명암에서 L1 실루엣·방향 그림자로 연속 연결한다.
  let nearScale = mix(.83, 1.0, smoothstep(2.4, 1.0, camLevel));
  let soil = aux.a;
  let sunStrength = sat(direct / .75) * (1. - .70 * soft);
  let groundShadow = shadowMix * select(.45, 1., isL1);
  let groundSky = light.air.x * max(.48, 1. - .20 * localOcc - .26 * groundShadow * sunStrength);
  let shadeTint = (vec3f(1.) + vec3f(-.09, -.01, .09) * groundShadow * sunStrength) * light.ambientTint.rgb;
  let exposed = 1. - groundShadow * mix(.84, .44, soft);
  let inc = max(.08, sun.y);
  let groundLit = rgb * shadeTint * groundSky
    + rgb * light.sunTint.rgb * inc * direct * exposed * (1. + .22 * soil * nearScale);
  // 수목 수관은 L0 foliageNeutral + tintPlant와 같은 명암·색온도를 따르며, L2 군집은 차가운 녹색 그늘을 유지한다.
  let foliageShade = shadowMix * select(.24, .46, isL1);
  let foliageGain = select(.94, 1., isL1);
  let foliageLit = rgb * (.75 * light.air.x * skyRatio + direct * (.26 + .34 * inc) * (1. - foliageShade) * sunRatio) * foliageGain;
  var out = mix(groundLit, foliageLit, plantMask) * nearScale;
  let nw = nightWeight();
  if (nw > .001) {
    let moonLift = nw * (1. - .28 * light.air.y) * (1. - .30 * light.weather.y);
    out += rgb * vec3f(.42, .58, .92) * (.14 * moonLift * (1. - .30 * localOcc)) + vec3f(.008, .013, .025) * nw;
  }
  if (light.weather.z > .5) {
    let snowCover = 1. - exp(-max(0., light.weather.z) / 20.);
    let snowAlpha = smoothstep(.16, .62, snowCover * (1. - .48 * localOcc)) * (1. - .70 * plantMask);
    let snowCol = vec3f(202., 207., 203.) / 255. * (light.ambientTint.rgb * light.air.x + light.sunTint.rgb * direct * inc);
    out = mix(out, snowCol, snowAlpha * .85);
  }
  let shaded = atmosphere(out, world, screenPos.y, .48, plantMask, 0.);
  return applyRainStreaks(shaded, world, screenPos, exp2(camLevel), smoothstep(1.8, .2, camLevel));
}
