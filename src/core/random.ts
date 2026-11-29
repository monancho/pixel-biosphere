export function seedHash(text: string): number {
  let hash = 2166136261
  for (const c of new TextEncoder().encode(text)) hash = Math.imul(hash ^ c, 16777619)
  return hash >>> 0
}
export function randomSource(state: {rngState:number}): () => number {
  return () => {
    state.rngState = (state.rngState + 0x6d2b79f5) >>> 0
    let x = Math.imul(state.rngState ^ (state.rngState >>> 15), 1 | state.rngState)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}
