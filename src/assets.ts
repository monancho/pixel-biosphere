/** 개발 서버에서는 파일을, 정적 빌드에서는 HTML 안에 든 같은 바이트를 사용한다. */
let packed: Record<string, string> | undefined
export function spriteAsset(filename: string): string {
  if (!packed) {
    const data = document.getElementById('biosphere-assets')?.textContent
    packed = data ? JSON.parse(data) as Record<string, string> : {}
  }
  if (Object.hasOwn(packed, filename)) return packed[filename]
  return new URL(import.meta.env.BASE_URL + 'sprites/' + encodeURIComponent(filename), document.baseURI).href
}
