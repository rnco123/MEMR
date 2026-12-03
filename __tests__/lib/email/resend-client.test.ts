/** @jest-environment node */

const send = jest.fn()

jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({ emails: { send } })),
}))

const ENV_KEYS = ['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'RESEND_FROM_NAME'] as const

/** emailConfig reads env at import, so each test loads a fresh copy. */
function loadClient(env: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  for (const key of ENV_KEYS) delete process.env[key]
  Object.assign(process.env, env)
  let mod!: typeof import('@/lib/email/resend-client')
  jest.isolateModules(() => {
    mod = require('@/lib/email/resend-client')
  })
  return mod
}

const configured = { RESEND_API_KEY: 're_test', RESEND_FROM_EMAIL: 'no-reply@notify.myclinicmd.com' }
const message = { to: 'patient@example.com', subject: 'Your visit', html: '<p>Hi</p>', text: 'Hi' }

describe('sendEmail', () => {
  const saved = { ...process.env }

  beforeEach(() => send.mockReset())
  afterAll(() => {
    process.env = saved
  })

  it('refuses to send when Resend is not configured', async () => {
    const { sendEmail } = loadClient({ RESEND_FROM_EMAIL: 'no-reply@notify.myclinicmd.com' })
    await expect(sendEmail(message)).rejects.toMatchObject({ statusCode: 503, code: 'EMAIL_NOT_CONFIGURED' })
    expect(send).not.toHaveBeenCalled()
  })

  it('sends from the default sender and returns the message id', async () => {
    send.mockResolvedValue({ data: { id: 'msg_1' }, error: null })
    const { sendEmail } = loadClient(configured)

    await expect(sendEmail({ ...message, replyTo: 'clinic@example.com' })).resolves.toEqual({ id: 'msg_1' })
    expect(send).toHaveBeenCalledWith({
      from: 'MyClinicMD <no-reply@notify.myclinicmd.com>',
      to: 'patient@example.com',
      subject: 'Your visit',
      html: '<p>Hi</p>',
      text: 'Hi',
      replyTo: 'clinic@example.com',
    })
  })

  it('uses the SOAP sender on notify.myclinicmd.com when asked', async () => {
    send.mockResolvedValue({ data: { id: 'msg_2' }, error: null })
    const { sendEmail } = loadClient(configured)
    const { SOAP_EMAIL_SENDER } = require('@/lib/email/config') as typeof import('@/lib/email/config')

    await sendEmail({ ...message, ...SOAP_EMAIL_SENDER })
    expect(send.mock.calls[0][0].from).toBe('MyclinicMD Soap Service <emr@notify.myclinicmd.com>')
  })

  it('surfaces the Resend error as a 502', async () => {
    send.mockResolvedValue({ data: null, error: { message: 'The notify.myclinicmd.com domain is not verified.' } })
    const { sendEmail } = loadClient(configured)

    await expect(sendEmail(message)).rejects.toMatchObject({
      message: 'The notify.myclinicmd.com domain is not verified.',
      statusCode: 502,
      code: 'EMAIL_SEND_FAILED',
    })
  })

  it('treats a response without an id as a failure', async () => {
    send.mockResolvedValue({ data: {}, error: null })
    const { sendEmail } = loadClient(configured)
    await expect(sendEmail(message)).rejects.toMatchObject({ statusCode: 502, code: 'EMAIL_SEND_FAILED' })
  })
})
