// Email through Resend's HTTP API, without SDK. A failed email never blocks the action that triggered it.
// - Mail to the owner needs RESEND_API_KEY and CONTACT_NOTIFY_TO.
// - Mail to a client also needs CONTACT_NOTIFY_FROM on a domain verified in Resend: the test sender only delivers to the account owner.
const { recordError } = require('./errors')

const TEST_SENDER = 'Portfolio <onboarding@resend.dev>'

const ownerAddresses = () => (process.env.CONTACT_NOTIFY_TO ?? '').split(',').map((a) => a.trim()).filter(Boolean)
const sender = () => process.env.CONTACT_NOTIFY_FROM?.trim() || TEST_SENDER
const ownerMailEnabled = () => Boolean(process.env.RESEND_API_KEY?.trim() && ownerAddresses().length)
const clientMailEnabled = () => Boolean(process.env.RESEND_API_KEY?.trim() && process.env.CONTACT_NOTIFY_FROM?.trim())

// Public address of the site, used in links sent by email.
function siteUrl() {
  const explicit = process.env.SITE_URL?.trim()
  if (explicit) return explicit.replace(/\/+$/, '')
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  return production ? `https://${production}` : 'http://localhost:5173'
}

async function sendMail({ to, subject, text, replyTo, attachments }) {
  const apiKey = process.env.RESEND_API_KEY?.trim()
  if (!apiKey || !to.length) return false
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: sender(), to, subject, text, ...(replyTo ? { reply_to: replyTo } : {}), ...(attachments?.length ? { attachments } : {}) }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) recordError('email', `Resend a refusé l’envoi (${response.status})`)
    return response.ok
  } catch (error) {
    recordError('email', error.message)
    return false
  }
}

const sendOwnerMail = ({ subject, text, replyTo, attachments }) => (ownerMailEnabled() ? sendMail({ to: ownerAddresses(), subject, text, replyTo, attachments }) : Promise.resolve(false))

// Replies from the client go to the owner.
const sendClientMail = ({ to, subject, text, attachments }) => (clientMailEnabled() ? sendMail({ to: [to], subject, text, replyTo: ownerAddresses()[0], attachments }) : Promise.resolve(false))

const icsAttachment = (content, filename = 'rendez-vous.ics') => ({ filename, content: Buffer.from(content).toString('base64'), content_type: 'text/calendar; charset=utf-8' })

module.exports = { sendMail, sendOwnerMail, sendClientMail, ownerMailEnabled, clientMailEnabled, ownerAddresses, siteUrl, icsAttachment }
