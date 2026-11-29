import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const directory = resolve(process.argv[2] || 'dist')
const entry = resolve(directory, 'index.html')
let html = await readFile(entry, 'utf8')

function localAsset(url) {
  const file = fileURLToPath(new URL(url, pathToFileURL(entry)))
  if (!file.startsWith(directory + sep)) throw Error('빌드 폴더 밖의 주소가 포함되어 있습니다.')
  return file
}

const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/gi)]
if (scripts.length !== 1) throw Error('단일 Vite 진입 스크립트를 찾을 수 없습니다.')
const js = await readFile(localAsset(scripts[0][1]), 'utf8')
const links = html.matchAll(/<link\b[^>]*>/gi)
html = html.replace(scripts[0][0], () => '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script>')
for (const link of links) {
  if (!/\brel="stylesheet"/i.test(link[0])) continue
  const href = link[0].match(/\bhref="([^"]+)"/i)?.[1]
  if (!href) throw Error('스타일시트의 주소가 비어 있습니다.')
  const css = await readFile(localAsset(href), 'utf8')
  html = html.replace(link[0], () => '<style>' + css.replace(/<\/style/gi, '<\\/style') + '</style>')
}

const sprites = {}
const spriteDir = resolve(directory, 'sprites')
const entries = await readdir(spriteDir, {withFileTypes: true}).catch(error => {
  if (error.code === 'ENOENT') return []
  throw error
})
for (const file of entries.filter(x => x.isFile()).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
  const type = file.name.endsWith('.png') ? 'image/png' : file.name.endsWith('.json') ? 'application/json' : null
  if (!type) continue
  const bytes = await readFile(resolve(spriteDir, file.name))
  sprites[file.name] = 'data:' + type + ';base64,' + bytes.toString('base64')
}
const data = JSON.stringify(sprites).replace(/</g, '\\u003c')
html = html.replace('</head>', () => '<script id="biosphere-assets" type="application/json">' + data + '</script></head>')
await writeFile(entry, html, 'utf8')
console.log(`단일 HTML 생성 · 스프라이트 파일 ${Object.keys(sprites).length}개 · ${Buffer.byteLength(html, 'utf8')}바이트`)
