/**
 * @jest-environment node
 */
import {
  canonicalSpecialHours,
  formatSpecialDateRange,
  formatSpecialDay,
  formatSpecialDayLabel,
  formatSpecialHoursLines,
  groupSpecialDays,
  isIsoDate,
  mergeGoogleSpecialDays,
  parseSpecialHours,
  sameSpecialHours,
  serializeSpecialHours,
  SPECIAL_HOURS_MAX_DAYS,
  SPECIAL_HOURS_MAX_LENGTH,
  upcomingSpecialDays,
  type SpecialDay,
} from '@/lib/locations/special-hours'

const TODAY = '2026-12-14'

const closed = (date: string, label?: string, source: SpecialDay['source'] = 'manual'): SpecialDay => ({
  date,
  closed: true,
  ...(label ? { label } : {}),
  source,
})
const open = (date: string, start: string, end: string, source: SpecialDay['source'] = 'manual'): SpecialDay => ({
  date,
  closed: false,
  start,
  end,
  source,
})

/** The client's example: closed Dec 24–25, short day Dec 31, late opening Jan 1. */
const EXAMPLE: SpecialDay[] = [
  closed('2026-12-24', 'Christmas Eve'),
  closed('2026-12-25', 'Christmas Day'),
  open('2026-12-31', '10:00', '17:00'),
  open('2027-01-01', '12:00', '19:00', 'google'),
]

const EXAMPLE_JSON =
  '{"v":1,"days":[' +
  '{"date":"2026-12-24","closed":true,"label":"Christmas Eve","source":"manual"},' +
  '{"date":"2026-12-25","closed":true,"label":"Christmas Day","source":"manual"},' +
  '{"date":"2026-12-31","closed":false,"start":"10:00","end":"17:00","source":"manual"},' +
  '{"date":"2027-01-01","closed":false,"start":"12:00","end":"19:00","source":"google"}]}'

const LABELS = { closed: 'Closed' }
const LABELS_ES = { closed: 'Cerrado' }

describe('isIsoDate', () => {
  it('accepts real calendar dates only', () => {
    expect(isIsoDate('2026-12-24')).toBe(true)
    expect(isIsoDate('2028-02-29')).toBe(true)
    expect(isIsoDate('2027-02-29')).toBe(false)
    expect(isIsoDate('2026-13-01')).toBe(false)
    expect(isIsoDate('12/24/2026')).toBe(false)
    expect(isIsoDate('2026-12-24T00:00')).toBe(false)
    expect(isIsoDate(20261224)).toBe(false)
  })
})

describe('parseSpecialHours', () => {
  it('reads the stored format', () => {
    expect(parseSpecialHours(EXAMPLE_JSON)).toEqual(EXAMPLE)
  })

  it('gives no entries for empty, unreadable or foreign values', () => {
    expect(parseSpecialHours(null)).toEqual([])
    expect(parseSpecialHours('')).toEqual([])
    expect(parseSpecialHours('   ')).toEqual([])
    expect(parseSpecialHours('Closed on holidays')).toEqual([])
    expect(parseSpecialHours('{"v":2,"days":[]}')).toEqual([])
    expect(parseSpecialHours('{"v":1,"days":{"mon":{}}}')).toEqual([])
    expect(parseSpecialHours('[]')).toEqual([])
  })

  it('drops entries that fail validation and keeps the rest', () => {
    const days = parseSpecialHours(
      JSON.stringify({
        v: 1,
        days: [
          { date: '2026-12-24', closed: true },
          { date: '24/12/2026', closed: true },
          { date: '2026-12-26', closed: false, start: '10:00' }, // no end
          { date: '2026-12-27', closed: false, start: '17:00', end: '10:00' }, // ends before it starts
          { date: '2026-12-28', closed: false, start: '9:00', end: '17:00' }, // not HH:mm
          { date: '2026-12-29', closed: 'yes' }, // not a boolean: read as open without times
          { date: '2026-12-30', closed: false, start: '10:00', end: '17:00', extra: 'ignored' },
          'not an object',
          null,
        ],
      })
    )
    expect(days).toEqual([closed('2026-12-24'), open('2026-12-30', '10:00', '17:00')])
  })

  it('defaults the source to manual and ignores unknown sources', () => {
    const days = parseSpecialHours('{"v":1,"days":[{"date":"2026-12-24","closed":true},{"date":"2026-12-25","closed":true,"source":"portal"}]}')
    expect(days.map((d) => d.source)).toEqual(['manual', 'manual'])
  })

  it('trims labels, caps them at 60 characters and drops empty ones', () => {
    const long = 'x'.repeat(70)
    const days = parseSpecialHours(
      JSON.stringify({ v: 1, days: [{ date: '2026-12-24', closed: true, label: '  Christmas  ' }, { date: '2026-12-25', closed: true, label: long }, { date: '2026-12-26', closed: true, label: '   ' }] })
    )
    expect(days[0]!.label).toBe('Christmas')
    expect(days[1]!.label).toBe('x'.repeat(60))
    expect(days[2]).toEqual(closed('2026-12-26'))
    expect('label' in days[2]!).toBe(false)
  })

  it('sorts by date and keeps one entry per date (the last one)', () => {
    const days = parseSpecialHours(
      JSON.stringify({ v: 1, days: [open('2026-12-31', '10:00', '17:00'), closed('2026-12-24'), closed('2026-12-31', 'Replaced')] })
    )
    expect(days).toEqual([closed('2026-12-24'), closed('2026-12-31', 'Replaced')])
  })
})

describe('serializeSpecialHours', () => {
  it('writes the canonical JSON, keys in order', () => {
    expect(serializeSpecialHours(EXAMPLE, TODAY)).toBe(EXAMPLE_JSON)
  })

  it('round-trips', () => {
    expect(parseSpecialHours(serializeSpecialHours(EXAMPLE, TODAY))).toEqual(EXAMPLE)
  })

  it('drops past dates and keeps today', () => {
    const days = [closed('2026-12-13'), closed('2026-12-14'), closed('2026-12-15')]
    expect(parseSpecialHours(serializeSpecialHours(days, TODAY)).map((d) => d.date)).toEqual(['2026-12-14', '2026-12-15'])
  })

  it('is null when nothing is left', () => {
    expect(serializeSpecialHours([], TODAY)).toBeNull()
    expect(serializeSpecialHours([closed('2026-01-01')], TODAY)).toBeNull()
    expect(serializeSpecialHours([{ date: 'soon', closed: true, source: 'manual' }], TODAY)).toBeNull()
  })

  it('sorts, dedupes and drops invalid entries like parse does', () => {
    const days: SpecialDay[] = [
      open('2026-12-31', '10:00', '17:00'),
      closed('2026-12-24'),
      { date: '2026-12-26', closed: false, start: '12:00', end: '09:00', source: 'manual' },
      closed('2026-12-24', 'Christmas Eve'),
    ]
    expect(parseSpecialHours(serializeSpecialHours(days, TODAY))).toEqual([closed('2026-12-24', 'Christmas Eve'), open('2026-12-31', '10:00', '17:00')])
  })

  it('keeps the first 60 dates', () => {
    const many = Array.from({ length: 70 }, (_, i) => closed(`2027-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`))
    const kept = parseSpecialHours(serializeSpecialHours(many, TODAY))
    expect(kept).toHaveLength(SPECIAL_HOURS_MAX_DAYS)
    expect(kept[0]!.date).toBe('2027-01-01')
    expect(kept[59]!.date).toBe('2027-03-04')
  })

  it('stays within 8000 characters by dropping the farthest dates', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      open(`2027-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, '10:00', '17:00')
    ).map((d) => ({ ...d, label: 'A rather long holiday name that uses up the whole allowance!!' }))
    const text = serializeSpecialHours(many, TODAY)!
    expect(text.length).toBeLessThanOrEqual(SPECIAL_HOURS_MAX_LENGTH)
    const kept = parseSpecialHours(text)
    expect(kept.length).toBeLessThan(60)
    expect(kept[0]!.date).toBe('2027-01-01')
  })
})

describe('canonicalSpecialHours', () => {
  it('rewrites whatever was sent in canonical form', () => {
    const loose = '{"v":1,"days":[{"source":"manual","closed":false,"end":"17:00","start":"10:00","date":"2026-12-31","note":"x"},{"date":"2026-12-24","closed":true}]}'
    expect(canonicalSpecialHours(loose, TODAY)).toBe(
      '{"v":1,"days":[{"date":"2026-12-24","closed":true,"source":"manual"},{"date":"2026-12-31","closed":false,"start":"10:00","end":"17:00","source":"manual"}]}'
    )
    expect(canonicalSpecialHours(null, TODAY)).toBeNull()
    expect(canonicalSpecialHours('garbage', TODAY)).toBeNull()
    expect(canonicalSpecialHours('{"v":1,"days":[{"date":"2020-01-01","closed":true}]}', TODAY)).toBeNull()
  })
})

describe('upcomingSpecialDays / sameSpecialHours', () => {
  it('hides past dates and sorts', () => {
    expect(upcomingSpecialDays([closed('2026-12-20'), closed('2026-12-01'), closed('2026-12-14')], TODAY).map((d) => d.date)).toEqual(['2026-12-14', '2026-12-20'])
  })

  it('compares what would be saved', () => {
    expect(sameSpecialHours([closed('2026-12-01'), ...EXAMPLE], [...EXAMPLE].reverse(), TODAY)).toBe(true)
    expect(sameSpecialHours(EXAMPLE, EXAMPLE.slice(1), TODAY)).toBe(false)
    expect(sameSpecialHours([], [closed('2026-12-01')], TODAY)).toBe(true)
  })
})

describe('mergeGoogleSpecialDays', () => {
  const google = [closed('2026-12-25', undefined, 'google'), open('2026-12-31', '09:00', '15:00', 'google')]

  it("replaces the saved entries for Google's dates and keeps typed entries for other dates", () => {
    const merged = mergeGoogleSpecialDays(EXAMPLE, google, TODAY)
    expect(merged.map((d) => d.date)).toEqual(['2026-12-24', '2026-12-25', '2026-12-31'])
    expect(merged[0]).toEqual(closed('2026-12-24', 'Christmas Eve'))
    expect(merged[2]).toEqual(open('2026-12-31', '09:00', '15:00', 'google'))
  })

  it('keeps the typed holiday name when Google replaces that date', () => {
    const merged = mergeGoogleSpecialDays(EXAMPLE, google, TODAY)
    expect(merged[1]).toEqual({ date: '2026-12-25', closed: true, label: 'Christmas Day', source: 'google' })
  })

  it('removes Google entries for dates Google no longer reports, but never typed ones', () => {
    // 2027-01-01 came from Google and is not in this answer: gone. 2026-12-24 was typed: kept.
    const merged = mergeGoogleSpecialDays(EXAMPLE, google, TODAY)
    expect(merged.some((d) => d.date === '2027-01-01')).toBe(false)
    expect(mergeGoogleSpecialDays(EXAMPLE, [], TODAY).map((d) => d.date)).toEqual(['2026-12-24', '2026-12-25', '2026-12-31'])
  })

  it('marks every incoming entry as from Google, drops past dates and sorts', () => {
    const merged = mergeGoogleSpecialDays([closed('2026-12-10'), closed('2026-12-30')], [closed('2026-12-20', undefined, 'manual'), closed('2026-12-12', undefined, 'google'), closed('2026-12-16')], TODAY)
    expect(merged).toEqual([closed('2026-12-16', undefined, 'google'), closed('2026-12-20', undefined, 'google'), closed('2026-12-30')])
  })

  it('leaves nothing to save when both sides are empty', () => {
    expect(mergeGoogleSpecialDays([], [], TODAY)).toEqual([])
    expect(serializeSpecialHours(mergeGoogleSpecialDays([], [], TODAY), TODAY)).toBeNull()
  })
})

describe('groupSpecialDays', () => {
  it('joins consecutive closed days with the same label', () => {
    const groups = groupSpecialDays([closed('2026-12-24', 'Christmas'), closed('2026-12-25', 'Christmas'), closed('2026-12-26', 'Christmas')])
    expect(groups).toEqual([{ from: '2026-12-24', to: '2026-12-26', closed: true, label: 'Christmas' }])
  })

  it('does not join open days, different labels or a gap', () => {
    const groups = groupSpecialDays([
      closed('2026-12-24', 'Christmas Eve'),
      closed('2026-12-25', 'Christmas Day'),
      open('2026-12-31', '10:00', '17:00'),
      open('2027-01-01', '10:00', '17:00'),
      closed('2027-01-18'),
      closed('2027-01-20'),
    ])
    expect(groups.map((g) => [g.from, g.to])).toEqual([
      ['2026-12-24', '2026-12-24'],
      ['2026-12-25', '2026-12-25'],
      ['2026-12-31', '2026-12-31'],
      ['2027-01-01', '2027-01-01'],
      ['2027-01-18', '2027-01-18'],
      ['2027-01-20', '2027-01-20'],
    ])
    expect(groups[2]).toEqual({ from: '2026-12-31', to: '2026-12-31', closed: false, start: '10:00', end: '17:00' })
  })

  it('joins across a month and a year end', () => {
    expect(groupSpecialDays([closed('2026-12-31'), closed('2027-01-01')])).toEqual([{ from: '2026-12-31', to: '2027-01-01', closed: true }])
  })
})

describe('formatSpecialDateRange', () => {
  it('writes English dates', () => {
    expect(formatSpecialDateRange('2026-12-24', '2026-12-24', 'en')).toBe('Dec 24, 2026')
    expect(formatSpecialDateRange('2026-12-24', '2026-12-25', 'en')).toBe('Dec 24–25, 2026')
    expect(formatSpecialDateRange('2027-01-30', '2027-02-02', 'en')).toBe('Jan 30 – Feb 2, 2027')
    expect(formatSpecialDateRange('2026-12-31', '2027-01-01', 'en')).toBe('Dec 31, 2026 – Jan 1, 2027')
  })

  it('writes Spanish dates', () => {
    expect(formatSpecialDateRange('2026-12-24', '2026-12-24', 'es')).toBe('24 dic 2026')
    expect(formatSpecialDateRange('2026-12-24', '2026-12-25', 'es')).toBe('24–25 dic 2026')
    expect(formatSpecialDateRange('2027-01-30', '2027-02-02', 'es')).toBe('30 ene – 2 feb 2027')
    expect(formatSpecialDateRange('2026-12-31', '2027-01-01', 'es')).toBe('31 dic 2026 – 1 ene 2027')
  })
})

describe('formatSpecialDayLabel / formatSpecialDay / formatSpecialHoursLines', () => {
  it('writes the client’s example in English', () => {
    expect(formatSpecialHoursLines(EXAMPLE, 'en', LABELS, TODAY)).toEqual([
      'Dec 24, 2026 · Closed · Christmas Eve',
      'Dec 25, 2026 · Closed · Christmas Day',
      'Dec 31, 2026 · 10:00 AM – 5:00 PM',
      'Jan 1, 2027 · 12:00 PM – 7:00 PM',
    ])
  })

  it('groups a closed stretch and writes Spanish times in lower case', () => {
    const days = [closed('2026-12-24'), closed('2026-12-25'), open('2026-12-31', '10:00', '17:00')]
    expect(formatSpecialHoursLines(days, 'en', LABELS, TODAY)).toEqual(['Dec 24–25, 2026 · Closed', 'Dec 31, 2026 · 10:00 AM – 5:00 PM'])
    expect(formatSpecialHoursLines(days, 'es', LABELS_ES, TODAY)).toEqual(['24–25 dic 2026 · Cerrado', '31 dic 2026 · 10:00 am – 5:00 pm'])
  })

  it('hides past dates', () => {
    expect(formatSpecialHoursLines([closed('2026-12-01'), closed('2026-12-14')], 'en', LABELS, TODAY)).toEqual(['Dec 14, 2026 · Closed'])
    expect(formatSpecialHoursLines([closed('2026-12-01')], 'en', LABELS, TODAY)).toEqual([])
  })

  it('formats one entry or one group on its own', () => {
    expect(formatSpecialDay(open('2026-12-31', '08:30', '12:00'), 'en', LABELS)).toBe('Dec 31, 2026 · 8:30 AM – 12:00 PM')
    expect(formatSpecialDay(closed('2026-12-25', 'Navidad'), 'es', LABELS_ES)).toBe('25 dic 2026 · Cerrado · Navidad')
    expect(formatSpecialDayLabel({ from: '2026-12-24', to: '2026-12-26', closed: true }, 'en', LABELS)).toBe('Dec 24–26, 2026 · Closed')
  })
})
