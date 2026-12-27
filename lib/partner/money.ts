/** Dollars typed by a person to whole cents, or null when it is not a valid amount. */
export function dollarsToCents(input: string): number | null {
  const clean = input.trim().replace(/^\$/, '').replace(/,/g, '')
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null
  const [whole = '0', fraction = ''] = clean.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2)
}

export function formatCents(cents: number, locale = 'en-US'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(cents / 100)
}
