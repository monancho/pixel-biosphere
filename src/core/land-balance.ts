import { landBalance } from './balance.ts'
export { landBalance } from './balance.ts'

export function classifyBiome(temp: number, rain: number, altitude: number, water: number) {
  if (water === 1 || water === 2) return 0;
  if (altitude > landBalance.alpineHeight) return 8;
  if (temp < -1) return 1;
  if (temp < 7 && rain > landBalance.desertRain) return 2;
  if ((water === 3 || altitude < landBalance.wetlandHeight) && rain > 0.66) return 7;
  if (temp > 19 && rain > landBalance.rainforestRain) return 6;
  if (rain < landBalance.desertRain && temp > 6) return 5;
  if (rain > landBalance.forestRain && temp > 6) return 3;
  return 4;
}
