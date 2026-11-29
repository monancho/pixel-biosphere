import {isPlanetVersion,validateSettings} from './balance.ts'
import type {Settings} from './types.ts'

export function encodeSettings(settings:Settings):string {
  const {neighborRule,terrainVersion, ...fields} = validateSettings(settings)
  const bytes = new TextEncoder().encode(JSON.stringify(fields))
  const ascii = Array.from(bytes, b => String.fromCharCode(b)).join('')
  return 'PB' + (terrainVersion??neighborRule) + '.' + btoa(ascii).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
export function decodeSettings(code:string):Settings {
  const input = code.trim()
  const header=/^PB([1-9]\d?)\./.exec(input)
  const version=Number(header?.[1])
  if (!header || !isPlanetVersion(version) || input.length>2048) throw Error('행성 공유 문자열을 확인하세요.')
  const binary=atob(input.slice(header[0].length).replaceAll('-','+').replaceAll('_','/'))
  return validateSettings(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(binary,c=>c.charCodeAt(0)))),version)
}
