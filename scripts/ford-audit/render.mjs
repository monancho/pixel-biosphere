import {build} from 'vite'
import {chromium} from 'playwright-core'
import {mkdir, mkdtemp, writeFile, readdir, rename, rm, rmdir} from 'node:fs/promises'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

export function validate(sites) {
  if (!Array.isArray(sites) || !sites.length) throw Error('좌표 목록이 비었습니다.')
  const ids = new Set()
  for (const {id,seed,x,y} of sites) {
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(id) || ids.has(id.toLowerCase()) ||
      !seed || typeof seed !== 'string' || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) throw Error('중복 또는 잘못된 좌표 항목')
    ids.add(id.toLowerCase())
  }
}

export async function render(repo, sites, out) {
  validate(sites)
  await mkdir(dirname(resolve(out)),{recursive:true})
  const existing = await readdir(out).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (existing?.length) throw Error('렌더 출력에는 빈 폴더가 필요합니다.')
  const staging = await mkdtemp(join(dirname(resolve(out)),'.ford-render-'))
  try {
    await renderSites(repo,sites,staging)
    if (existing) await rmdir(out)
    await rename(staging,out)
  } finally {
    await rm(staging,{recursive:true,force:true})
  }
}

async function renderSites(repo, sites, out) {
  const result = await build({root:resolve(repo), configFile:false, logLevel:'error',
    resolve:{alias:{'@planet':resolve(repo,'src')}},
    build:{write:false, target:'es2022', lib:{entry:fileURLToPath(new URL('./sample.mjs',import.meta.url)), name:'Ford', formats:['iife']}}})
  const js = [result].flat().flatMap(r => r.output).find(item => item.type === 'chunk' && item.isEntry).code
  const browser = await chromium.launch({channel:process.env.FORD_BROWSER_CHANNEL || 'msedge'})
  const manifest = {version:1, width:320, height:232, day:91, azimuth:0, direct:.75, riverOffsetM:0, sites:[]}
  try {
    for (const point of sites) {
      const page = await browser.newPage({offline:true})
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      try {
        await page.addScriptTag({content:js})
        const {day,raw,sections,habitat,roots,depthM,bend} = await page.evaluate(p => globalThis.Ford.sample(p),point)
        if (errors.length) throw Error(errors.join('\n'))
        const dir = join(out,point.id)
        await mkdir(dir)
        for (const [name,b64] of Object.entries({'day.png':day,'raw.png':raw,'sections.bin':sections,'habitat.bin':habitat,'depth-m.bin':depthM,'bend.bin':bend})) {
          await writeFile(join(dir,name),Buffer.from(b64,'base64'))
        }
        manifest.sites.push({...point, roots})
        console.log(point.id,point.seed,point.x,point.y)
      } finally { await page.close() }
    }
    await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
  } finally { await browser.close() }
}
