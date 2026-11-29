import { STORY } from '../core/balance.ts'
import type { Entry, World } from '../core/types.ts'
import { coordinate, dateLabel, h, icon } from './pixels.ts'
import { renderIcon } from './sprites.ts'

function entryIcon(kind:string){
  if(kind==='migration-route')return 'icon/migration'
  if(kind==='fire')return 'fx/fire/1'
  if(['climate','birth','migration','recovery','hunt','flora'].includes(kind))return 'icon/'+kind
  return 'icon/density'
}

export class ChroniclePanel {
  readonly element = h('section', 'panel log-panel')
  private readonly era = h('span', 'era-name')
  private readonly count = h('span', 'small-label')
  private readonly order = h('select', 'compact-select chronicle-order')
  private readonly pages = h('label', 'chronicle-pages')
  private readonly pageSelect = h('select', 'compact-select')
  private collectionSize = -1
  private readonly list = h('div', 'log-list')
  private readonly jump: (entry: Entry) => void
  private world: World | null = null
  private lastScroll = 0
  private scrollRemainder = 0
  private rows = new Map<string, HTMLButtonElement[]>()

  constructor(jump: (entry: Entry) => void) {
    this.jump = jump
    this.element.id = 'chronicle'
    this.order.setAttribute('aria-label', '연대기 정렬')
    this.order.add(new Option('최신순', 'latest'))
    this.order.add(new Option('오래된 순', 'earliest'))
    this.order.addEventListener('change', () => {
      this.pageSelect.selectedIndex = 0
      if (this.world) this.render(this.world, true)
    })
    this.pageSelect.setAttribute('aria-label', '연대기 표시 범위')
    this.pageSelect.addEventListener('change', () => { if (this.world) this.render(this.world, true) })
    this.pages.append(h('span', '', '표시 범위'), this.pageSelect)
    this.pages.hidden = true
    const heading = h('div', 'panel-heading'), title = h('div', 'chronicle-heading')
    title.append(h('h2', '', '행성 연대기'), this.count)
    heading.append(title, this.era, this.order)
    this.element.append(heading, this.pages, this.list)
  }

  update(world: World) {
    const previous = this.world
    this.world = world
    if (this.era.textContent !== world.era) this.era.textContent = world.era
    if (previous?.chronicle === world.chronicle) return
    const newMap = previous?.land.elevation !== world.land.elevation
    if (previous && (previous.settings.width !== world.settings.width || previous.settings.height !== world.settings.height))
      this.rows.clear()
    if (newMap) this.pageSelect.selectedIndex = 0
    this.render(world, newMap)
  }

  private row(world: World, entry: Entry) {
    const b = h('button', 'log-entry')
    b.type = 'button'
    const symbol = icon('gearleaf')
    renderIcon(symbol, entryIcon(entry.kind))
    const label = entry.witnessTick === undefined ? dateLabel(entry.tick)
      : dateLabel(entry.tick) + ' 판정 · 첫 통과 ' + dateLabel(entry.witnessTick)
    const place = entry.cell < 0 ? '위치 미기록 · 날짜만 이동' : coordinate(world, entry.cell)
    const t = h('span', 'log-text')
    t.append(h('small', 'log-time', label + ' · ' + place),
      h('strong', '', entry.title), h('span', 'log-detail', entry.text))
    b.append(symbol, t)
    b.addEventListener('click', () => this.jump(entry))
    return b
  }

  private render(world: World, resetPosition: boolean) {
    const sorted = [...world.chronicle].sort((a, b) => a.tick - b.tick)
    if (this.order.value === 'latest') sorted.reverse()
    const pageSize = STORY.maxEntries
    if (this.collectionSize !== sorted.length) {
      this.collectionSize = sorted.length
      this.count.textContent = sorted.length + '건'
      this.order.disabled = sorted.length < 2
      this.pages.hidden = sorted.length <= pageSize
      const previousPage = Math.max(0, this.pageSelect.selectedIndex)
      this.pageSelect.replaceChildren()
      if (!this.pages.hidden) {
        for (let first = 0; first < sorted.length; first += pageSize) {
          const last = Math.min(first + pageSize, sorted.length)
          this.pageSelect.add(new Option((first + 1) + '–' + last + '건'))
        }
        this.pageSelect.selectedIndex = Math.min(previousPage, this.pageSelect.length - 1)
      }
    }
    const first = Math.max(this.pageSelect.selectedIndex, 0) * pageSize
    const events = sorted.slice(first, first + pageSize)
    const previous = this.rows
    const next = new Map<string, HTMLButtonElement[]>()
    const carry = this.list.scrollTop === this.lastScroll ? this.scrollRemainder : 0
    const pinned = resetPosition || this.list.scrollTop <= 1
    const top = this.list.getBoundingClientRect().top
    const anchor = pinned ? undefined : Array.from(this.list.children).find(b => b.getBoundingClientRect().bottom > top)
    const anchorY = anchor?.getBoundingClientRect().top
    const focused = document.activeElement
    const focusIndex = focused instanceof HTMLButtonElement && this.list.contains(focused)
      ? Array.from(this.list.children).indexOf(focused) : -1
    const ordered: HTMLButtonElement[] = []

    if (!previous.size) this.list.replaceChildren()
    for (const entry of events) {
      const key = JSON.stringify(entry)
      const row = previous.get(key)?.shift() ?? this.row(world, entry)
      const group = next.get(key)
      if (group) group.push(row)
      else next.set(key, [row])
      ordered.push(row)
    }
    for (const group of previous.values()) for (const row of group) row.remove()
    let cursor = this.list.firstElementChild
    for (const row of ordered) {
      if (row !== cursor) this.list.insertBefore(row, cursor)
      cursor = row.nextElementSibling
    }
    this.rows = next
    if (!events.length) this.list.replaceChildren(h('p','empty-small','큰 변화가 감지되면 원인과 장소를 여기에 기록합니다.'))
    this.scrollRemainder = 0
    if (pinned) this.list.scrollTop = 0
    else if (anchorY !== undefined && anchor?.parentElement === this.list) {
      const desired = this.list.scrollTop + anchor.getBoundingClientRect().top - anchorY + carry
      this.list.scrollTop = desired
      // 브라우저가 반올림한 분수 픽셀을 다음 갱신에서 한 번 보상한다.
      if (Math.abs(desired - this.list.scrollTop) < 1) this.scrollRemainder = desired - this.list.scrollTop
    }
    this.lastScroll = this.list.scrollTop
    if (focusIndex >= 0 && !this.list.contains(document.activeElement)) {
      const target = focused instanceof HTMLButtonElement && this.list.contains(focused)
        ? focused : ordered[Math.min(focusIndex, ordered.length - 1)]
      target?.focus({preventScroll:true})
    }
  }
}
