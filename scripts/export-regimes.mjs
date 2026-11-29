import { existsSync,mkdirSync,mkdtempSync,renameSync,writeFileSync } from 'node:fs'
import { dirname,join,resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { continentalAtlas } from '../src/core/continental.ts'
import { DAYS_PER_YEAR,EARTH_PLANET } from '../src/core/balance.ts'
import { observationKey } from '../src/core/annual-sections.ts'
import { EnvironmentRegimes,metricKeys,metrics } from '../src/core/environment-regimes.ts'

const [seed,destination,yearsText='2',widthText='256']=process.argv.slice(2)
const years=Number(yearsText),width=Number(widthText),height=width/2
if(!seed||!destination||!Number.isInteger(years)||years<1||years>50||!Number.isInteger(height)||width<32||width>512)
  throw Error('사용법: node scripts/export-regimes.mjs 시드 새출력폴더 [연수 1~50] [짝수 격자폭 32~512]')
const target=resolve(destination)
if(existsSync(target))throw Error('이미 존재하는 출력 폴더입니다.')
mkdirSync(dirname(target),{recursive:true})
const dir=mkdtempSync(join(dirname(target),'.regimes-')), atlas=continentalAtlas({...EARTH_PLANET,seed,width,height})
const study=new EnvironmentRegimes(atlas),records=[]
for(let day=1;day<=years*DAYS_PER_YEAR;day++){
  study.step()
  if(day%90===0)console.log(seed+' '+width+' × '+height+' · '+day+'일')
  if(day%DAYS_PER_YEAR)continue
  const {fields,...summary}=study.snapshot(),members=metricKeys.map(k=>Buffer.from(fields[k].buffer,fields[k].byteOffset,fields[k].byteLength))
  const blob=gzipSync(Buffer.concat(members)),binary=summary.year+'년-격자.f32.gz'
  writeFileSync(join(dir,binary),blob)
  records.push({...summary,binary})
  const rows=['cell,longitude_deg,latitude_deg,'+metricKeys.join(',')]
  for(let i=0;i<width*height;i++){
    const lon=((i%width+.5)/width-.5)*360,lat=(.5-(Math.floor(i/width)+.5)/height)*180
    rows.push([i,lon,lat,...metricKeys.map(k=>Number.isFinite(fields[k][i])?fields[k][i]:'')].join(','))
  }
  writeFileSync(join(dir,summary.year+'년-격자.csv.gz'),gzipSync(rows.join('\n')+'\n'))
  const monthly=['site,cell,month,wet_hours,upper_water_mm_end,lower_water_mm_end,frost_m_end,thaw_m_end,oxygen_mg_kg_end']
  for(const [name,i] of Object.entries(summary.sites))for(const r of summary.months[i]){
    monthly.push([name,i,r.month,r.wetHours,r.upperMm,r.lowerMm,r.frostM,r.thawM,r.oxygen].join(','))
  }
  writeFileSync(join(dir,summary.year+'년-월별지점.csv'),monthly.join('\n')+'\n')
}
const meta={version:1,key:observationKey(atlas.settings),seed,width,height,years,metrics,records,
 rules:{time:'각 연도는 360일. 3~24시의 3시간 마감 수심으로 여덟 구간을 추정한다. 기간 경계에서 최장 연속 일수·시간을 새로 센다.',
 depth:'대표 단면 수심 1 cm 기준. 하도·호수·바다 및 조석 침수 영역을 추적한다. 일반 사면을 통과하는 유출 장부는 웅덩이로 해석하지 않는다. 둑 높이는 초기 유출량과 경사로 구한 대표값이다.',
 model:'기존 행성 날씨·바다·물길이 연구 계산을 구동한다. 토층의 물, 바람에 이동한 모래, 해양 추적물질은 각각 별도의 수지를 갖는다. 기존 행성의 지형·강우·강물에 되먹임하지 않는다.',
 format:'binary는 metricKeys 선언 순서의 little-endian float32 전 격자 배열을 gzip 압축. CSV 빈칸은 유효한 영역/전환이 없음. 경도·위도는 칸 중심.',
 budgets:'water/salt/sediment는 기존 기준면적 단위 물·소금·토사의 최대 일별 수지 잔차, soilMm은 최대 국지 일별 물수지 오차 mm, oxygenMg/nitrateUmol은 기준면적 가중 장부의 최대 일별 잔차. sandNetM3는 연간 전구 모래의 부호 있는 잔차, sandMovedM3는 전구에서 이동한 누적량.'}}
writeFileSync(join(dir,'설명.json'),JSON.stringify(meta,null,2)+'\n')
renameSync(dir,target)
