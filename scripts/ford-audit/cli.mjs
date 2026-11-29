import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {dirname} from 'node:path'
import {findSites} from './find.mjs'
import {render} from './render.mjs'
import {compare} from './report.mjs'

const [cmd,...args] = process.argv.slice(2)
try {
  if(cmd === 'suite' && args.length === 1){
    const sites=[]
    for(const name of ['sites/sol','sites/eun','fixed','pointbars']){
      const list=JSON.parse(await readFile(new URL('./'+name+'.json',import.meta.url),'utf8')).sites
      for(const p of list) sites.push(name.startsWith('sites/')?{...p,id:name.slice(6)+'-'+p.id}:p)
    }
    await mkdir(dirname(args[0]),{recursive:true})
    await writeFile(args[0],JSON.stringify({version:2,sites},null,2)+'\n')
  } else if (cmd === 'find' && [3,4].includes(args.length)) {
    const [repo,seed,file,count='12'] = args
    const coords = await findSites(repo,seed,Number(count))
    await mkdir(dirname(file),{recursive:true})
    await writeFile(file,JSON.stringify(coords,null,2)+'\n')
  } else if (cmd === 'render' && args.length === 3) {
    const [repo,file,out] = args
    await render(repo,JSON.parse(await readFile(file,'utf8')).sites,out)
  } else if (cmd === 'compare' && [3,5].includes(args.length)) {
    await compare(...args)
  } else {
    throw Error('사용법\n  ford-audit suite <통합 좌표.json>\n  ford-audit find <저장소> <시드> <좌표.json> [개수]\n  ford-audit render <저장소> <좌표.json> <빈 출력 폴더>\n  ford-audit compare <기준 렌더> <변경 렌더> <보고서 폴더> [기준 라벨 변경 라벨]')
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
