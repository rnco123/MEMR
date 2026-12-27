import { addDaysIso, hoursOnDate, openSlots } from '@/lib/partner/slots'
import { partnerBookingSchema, partnerPricesSchema } from '@/lib/partner/validation'

const day = (closed: boolean, start = '09:00', end = '11:00') => ({ closed, start, end })
const weekly = JSON.stringify({
  v: 1,
  days: { mon: day(false), tue: day(false), wed: day(true), thu: day(false), fri: day(false), sat: day(true), sun: day(true) },
})
const MONDAY = '2026-12-28'
const base = {
  openingHours: weekly,
  specialHours: null,
  date: MONDAY,
  slotMinutes: 30,
  slotCapacity: 1,
  bookedTimes: [] as string[],
  today: '2026-12-27',
  nowTime: '12:00',
}

describe('openSlots', () => {
  test('fills the opening hours and ends before closing', () => {
    expect(openSlots(base)).toEqual(['09:00', '09:30', '10:00', '10:30'])
    expect(openSlots({ ...base, slotMinutes: 45 })).toEqual(['09:00', '09:45'])
  })
  test('hides taken times, including visits that start inside a slot', () => {
    expect(openSlots({ ...base, bookedTimes: ['09:00:00', '10:15:00'] })).toEqual(['09:30', '10:30'])
    expect(openSlots({ ...base, slotCapacity: 2, bookedTimes: ['09:00:00'] })).toContain('09:00')
  })
  test('closed days, holidays and unknown hours have no times', () => {
    expect(openSlots({ ...base, date: '2026-12-30' })).toEqual([])
    const holiday = JSON.stringify({ v: 1, days: [{ date: MONDAY, closed: true, source: 'manual' }] })
    expect(openSlots({ ...base, specialHours: holiday })).toEqual([])
    expect(openSlots({ ...base, openingHours: null })).toEqual([])
    expect(openSlots({ ...base, openingHours: 'Mon-Fri 9 to 5' })).toEqual([])
  })
  test('special hours replace the weekly ones', () => {
    const short = JSON.stringify({ v: 1, days: [{ date: '2026-12-30', closed: false, start: '10:00', end: '11:00', source: 'manual' }] })
    expect(hoursOnDate(weekly, short, '2026-12-30')).toEqual({ start: '10:00', end: '11:00' })
  })
  test('nothing in the past or too far ahead', () => {
    expect(openSlots({ ...base, today: MONDAY, nowTime: '09:30' })).toEqual(['10:00', '10:30'])
    expect(openSlots({ ...base, today: '2026-12-29' })).toEqual([])
    expect(openSlots({ ...base, date: addDaysIso(MONDAY, 70) })).toEqual([])
  })
})

const booking = {
  request_key: '3f0c2b1e-7a55-4d0e-9a3b-0b1c2d3e4f5a',
  location_id: 5,
  service_id: 3,
  date: MONDAY,
  time: '09:30',
  first_name: ' Ana ',
  last_name: 'Test',
  date_of_birth: '1990-02-28',
  sex: 'female',
  phone: '(214) 555-0100',
  email: '',
  reason: 'Sore throat',
}

describe('partner booking input', () => {
  test('cleans names and stores phones the way charts do', () => {
    const parsed = partnerBookingSchema.parse(booking)
    expect(parsed).toMatchObject({ first_name: 'Ana', phone: '+12145550100', email: null })
    expect(partnerBookingSchema.parse({ ...booking, phone: '+1 214 555 0100' }).phone).toBe('+12145550100')
  })
  test.each([
    { phone: '555-0100' },
    { date_of_birth: '1990-02-30' },
    { date_of_birth: '2999-01-01' },
    { time: '25:00' },
    { reason: ' ' },
    { tenant_id: 1 },
  ])('refuses %j', (patch) => {
    expect(partnerBookingSchema.safeParse({ ...booking, ...patch }).success).toBe(false)
  })
  test('a price list cannot name a service twice', () => {
    const row = { service_id: 1, price_cents: 100, coverage: 'covered', offered: true }
    expect(partnerPricesSchema.safeParse({ prices: [row] }).success).toBe(true)
    expect(partnerPricesSchema.safeParse({ prices: [row, row] }).success).toBe(false)
  })
})
