import type { SupabaseClient } from '@supabase/supabase-js'
import { AppError } from '@/lib/api-error-handler'
import { loadSoapChart } from '@/lib/soap/load-soap-chart'
import { validateSoapNote, type SoapCheck, type SoapNoteText } from '@/lib/soap/soap-validation'

/** 422 with the failed block checks so the UI can list them. */
export class SoapBlockedError extends AppError {
  constructor(public blocks: SoapCheck[]) {
    super(`The note cannot be signed yet: ${blocks.map((b) => b.message).join('; ')}`, 422, 'SOAP_BLOCKED')
    this.name = 'SoapBlockedError'
  }
}

/**
 * Run the template's Block checks before a provider signs the note or the
 * encounter is completed. Throws SoapBlockedError when any check fails.
 */
export async function assertSoapSignable(
  admin: SupabaseClient,
  encounterId: number,
  args: { note: SoapNoteText; providerSigned: boolean }
): Promise<{ warnings: SoapCheck[] }> {
  const loaded = await loadSoapChart(admin, encounterId)
  const result = validateSoapNote({ chart: loaded.chart, note: args.note, providerSigned: args.providerSigned })
  if (result.blocks.length) throw new SoapBlockedError(result.blocks)
  return { warnings: result.warnings }
}
