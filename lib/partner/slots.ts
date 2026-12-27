import { isStructuredOpeningHours, parseOpeningHours, WEEKDAY_KEYS } from '@/lib/locations/hours'
import { parseSpecialHours } from '@/lib/locations/special-hours'

/** How far ahead a partner may book. */
export const PARTNER_BOOKING_DAYS_AHEAD = 60

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

export function addDaysIso(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** Opening and closing time on a date: special hours win over the weekly ones. Null means closed. */
export function hoursOnDate(
  openingHours: string | null,
  specialHours: string | null,
  date: string
): { start: string; end: string } | null {
  const special = parseSpecialHours(specialHours).find((day) => day.date === date)
  if (special) return special.closed || !special.start || !special.end ? null : { start: special.start, end: special.end }
  // A clinic with no saved hours is treated as closed: guessing could book a closed door.
  if (!isStructuredOpeningHours(openingHours)) return null
  const weekday = WEEKDAY_KEYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!
  const day = parseOpeningHours(openingHours)[weekday]
  return day.closed || day.start >= day.end ? null : { start: day.start, end: day.end }
}

/**
 * Start times that can still be booked, HH:MM clinic time. Counts visits the same way
 * partner_book does, which has the final word when two people pick the same time.
 */
export function openSlots(input: {
  openingHours: string | null
  specialHours: string | null
  date: string
  slotMinutes: number
  slotCapacity: number
  /** Start times of the visits already on that day. */
  bookedTimes: string[]
  /** Clinic-local now. */
  today: string
  nowTime: string
}): string[] {
  const { date, today, slotMinutes } = input
  if (date < today || date > addDaysIso(today, PARTNER_BOOKING_DAYS_AHEAD)) return []
  const hours = hoursOnDate(input.openingHours, input.specialHours, date)
  if (!hours) return []
  const booked = input.bookedTimes.map(toMinutes)
  const earliest = date === today ? toMinutes(input.nowTime) : -1
  const slots: string[] = []
  for (let start = toMinutes(hours.start); start + slotMinutes <= toMinutes(hours.end); start += slotMinutes) {
    if (start <= earliest) continue
    const taken = booked.filter((time) => time >= start && time < start + slotMinutes).length
    if (taken < input.slotCapacity) slots.push(toTime(start))
  }
  return slots
}
