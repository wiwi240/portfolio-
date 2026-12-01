// Appointments: public booking, self-service management link, client area actions, owner management and day-before reminders.
// Works on Postgres, and on memory in development (like the contact messages).
const crypto = require('node:crypto')
const cal = require('./calendar')
const mail = require('./mailer')
const { recordError } = require('./errors')

const STATUSES = ['pending', 'confirmed', 'cancelled']
const STATUS_LABEL = { pending: 'en attente de confirmation', confirmed: 'confirmé', cancelled: 'annulé' }
const COLUMNS = `id, name, email, topic, type, starts_at, COALESCE(ends_at, starts_at + INTERVAL '30 minutes') AS ends_at, status, request_id, meeting_url, price_cents, offered, sequence, reminder_sent_at, created_at, updated_at`
const EMAIL_PATTERN = /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/
const memory = { rows: [], nextId: 1 }

async function initAppointmentTables(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS appointments (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT '',
      starts_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await pool.query('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ')
  await pool.query("ALTER TABLE appointments ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT ''")
  await pool.query('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS request_id INTEGER')
  await pool.query("ALTER TABLE appointments ADD COLUMN IF NOT EXISTS meeting_url TEXT NOT NULL DEFAULT ''")
  await pool.query('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS sequence INTEGER NOT NULL DEFAULT 0')
  await pool.query('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ')
  await pool.query('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()')
  await pool.query('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS price_cents INTEGER NOT NULL DEFAULT 0')
  await pool.query('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS offered BOOLEAN NOT NULL DEFAULT FALSE')
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS appointments_slot ON appointments (starts_at) WHERE status <> 'cancelled'")
  await pool.query('CREATE INDEX IF NOT EXISTS appointments_email ON appointments (email)')
}

// ---------- rows ----------

const iso = (value) => (value === null || value === undefined ? null : new Date(value).toISOString())

function normalize(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    topic: row.topic ?? '',
    type: row.type ?? '',
    starts_at: iso(row.starts_at),
    ends_at: iso(row.ends_at) ?? new Date(new Date(row.starts_at).getTime() + 30 * 60 * 1000).toISOString(),
    status: row.status,
    request_id: row.request_id ?? null,
    meeting_url: row.meeting_url ?? '',
    price_cents: row.price_cents ?? 0,
    offered: Boolean(row.offered),
    sequence: row.sequence ?? 0,
    reminder_sent_at: iso(row.reminder_sent_at),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at ?? row.created_at),
  }
}

async function listAppointments(pool, { email } = {}) {
  if (pool) {
    const result = email
      ? await pool.query(`SELECT ${COLUMNS} FROM appointments WHERE email = $1 ORDER BY starts_at DESC LIMIT 200`, [email])
      : await pool.query(`SELECT ${COLUMNS} FROM appointments ORDER BY starts_at DESC LIMIT 500`)
    return result.rows.map(normalize)
  }
  return memory.rows.filter((row) => !email || row.email === email).map(normalize).sort((a, b) => b.starts_at.localeCompare(a.starts_at))
}

async function findAppointment(pool, id) {
  if (pool) return normalize((await pool.query(`SELECT ${COLUMNS} FROM appointments WHERE id::text = $1`, [String(id)])).rows[0])
  return normalize(memory.rows.find((row) => String(row.id) === String(id)))
}

const toBusy = (rows, exceptId) => rows
  .filter((row) => row.status !== 'cancelled' && String(row.id) !== String(exceptId))
  .map((row) => ({ start: new Date(row.starts_at).getTime(), end: new Date(row.ends_at).getTime() }))

async function busyIntervals(pool, exceptId) {
  if (pool) {
    const result = await pool.query(`SELECT id, starts_at, COALESCE(ends_at, starts_at + INTERVAL '30 minutes') AS ends_at, status FROM appointments WHERE status <> 'cancelled' AND starts_at > NOW() - INTERVAL '1 day'`)
    return toBusy(result.rows.map((row) => ({ ...row, starts_at: iso(row.starts_at), ends_at: iso(row.ends_at) })), exceptId)
  }
  return toBusy(memory.rows.map(normalize), exceptId)
}

// Serializes every booking write so two visitors cannot take overlapping times (the check and the write happen under one lock).
async function withBookingLock(pool, fn) {
  if (!pool) return fn(null)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(731120)')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    if (error.code === '23505') return null
    throw error
  } finally {
    client.release()
  }
}

// `isFree(busy)` runs under the lock with the current busy intervals (the appointment itself excluded when it moves).
// Does this address already have an appointment that was not cancelled? (Decides the free first appointment.)
async function hasActiveAppointment(db, email) {
  if (db) return (await db.query("SELECT 1 FROM appointments WHERE email = $1 AND status <> 'cancelled' LIMIT 1", [email])).rowCount > 0
  return memory.rows.some((row) => row.email === email && row.status !== 'cancelled')
}

// Price fixed at booking time: free for the first appointment of an address (when enabled), else the daily rate prorated.
async function priceOf(db, email, pricing, minutes) {
  if (pricing.firstFree && !(await hasActiveAppointment(db, email))) return { priceCents: 0, offered: true }
  return { priceCents: cal.priceCents(pricing, minutes), offered: false }
}

async function insertAppointment(pool, data, isFree) {
  return withBookingLock(pool, async (db) => {
    if (!isFree(await busyIntervals(db))) return null
    const minutes = Math.round((new Date(data.endsAt) - new Date(data.startsAt)) / 60000)
    const { priceCents, offered } = data.priceCents !== undefined ? { priceCents: data.priceCents, offered: false } : await priceOf(db, data.email, data.pricing, minutes)
    if (db) {
      const result = await db.query(
        `INSERT INTO appointments (name, email, topic, type, starts_at, ends_at, status, request_id, meeting_url, price_cents, offered)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${COLUMNS}`,
        [data.name, data.email, data.topic, data.type, data.startsAt, data.endsAt, data.status, data.requestId ?? null, data.meetingUrl ?? '', priceCents, offered],
      )
      return normalize(result.rows[0])
    }
    const now = new Date().toISOString()
    const row = { id: memory.nextId++, name: data.name, email: data.email, topic: data.topic, type: data.type, starts_at: data.startsAt, ends_at: data.endsAt, status: data.status, request_id: data.requestId ?? null, meeting_url: data.meetingUrl ?? '', price_cents: priceCents, offered, sequence: 0, reminder_sent_at: null, created_at: now, updated_at: now }
    memory.rows.push(row)
    return normalize(row)
  })
}

const UPDATABLE = { price_cents: 'price_cents', offered: 'offered', status: 'status', starts_at: 'starts_at', ends_at: 'ends_at', request_id: 'request_id', meeting_url: 'meeting_url', topic: 'topic', sequence: 'sequence', reminder_sent_at: 'reminder_sent_at' }

async function updateAppointment(pool, id, changes, isFree) {
  const apply = async (db) => {
    if (isFree && !isFree(await busyIntervals(db, id))) return null
    const keys = Object.keys(changes)
    if (db) {
      const sets = keys.map((key, index) => `${UPDATABLE[key]} = $${index + 2}`)
      const result = await db.query(`UPDATE appointments SET ${[...sets, 'updated_at = NOW()'].join(', ')} WHERE id::text = $1 RETURNING ${COLUMNS}`, [String(id), ...keys.map((key) => changes[key])])
      return normalize(result.rows[0])
    }
    const row = memory.rows.find((item) => String(item.id) === String(id))
    if (!row) return null
    Object.assign(row, changes, { updated_at: new Date().toISOString() })
    return normalize(row)
  }
  return isFree ? withBookingLock(pool, apply) : apply(pool)
}

async function deleteAppointment(pool, id) {
  if (pool) return (await pool.query('DELETE FROM appointments WHERE id::text = $1', [String(id)])).rowCount > 0
  const index = memory.rows.findIndex((row) => String(row.id) === String(id))
  if (index < 0) return false
  memory.rows.splice(index, 1)
  return true
}

async function deleteAppointmentsOf(pool, email) {
  if (pool) return (await pool.query('DELETE FROM appointments WHERE email = $1', [email])).rowCount
  const before = memory.rows.length
  memory.rows = memory.rows.filter((row) => row.email !== email)
  return before - memory.rows.length
}

// ---------- self-service link ----------

// Signed, so nothing secret is stored: `<id>.<hmac(id, created_at)>`. It stays valid for the life of the appointment.
const fallbackSecret = crypto.randomBytes(32).toString('hex')
const linkSecret = () => {
  const secret = process.env.SESSION_SECRET?.trim()
  return secret && secret.length >= 32 ? secret : fallbackSecret
}
const tokenFor = (row) => `${row.id}.${crypto.createHmac('sha256', linkSecret()).update(`appointment:${row.id}:${row.created_at}`).digest('base64url')}`

async function findByToken(pool, token) {
  if (typeof token !== 'string' || token.length > 120 || !/^\d+\.[\w-]+$/.test(token)) return null
  const row = await findAppointment(pool, token.split('.')[0])
  if (!row) return null
  const expected = Buffer.from(tokenFor(row))
  const given = Buffer.from(token)
  return expected.length === given.length && crypto.timingSafeEqual(expected, given) ? row : null
}

const manageUrl = (row) => `${mail.siteUrl()}/rendez-vous/gerer#${tokenFor(row)}`

// ---------- emails ----------

const typeLabel = (availability, id) => availability.types.find((type) => type.id === id)?.label ?? 'Rendez-vous'
const meetingUrlOf = (row, availability) => row.meeting_url || availability.meetingUrl || ''
const euros = (cents) => `${(cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: cents % 100 ? 2 : 0 })} €`
const priceLine = (row) => (row.offered ? 'Tarif : offert (premier rendez-vous)' : row.price_cents ? `Tarif : ${euros(row.price_cents)}` : 'Tarif : offert')

function icsFor(row, availability, method = 'REQUEST') {
  const meeting = meetingUrlOf(row, availability)
  const owner = mail.ownerAddresses()[0]
  return cal.buildIcs({
    uid: `appointment-${row.id}@williammahi.dev`,
    start: row.starts_at,
    end: row.ends_at,
    summary: `${typeLabel(availability, row.type)} avec William Mahi`,
    description: [row.topic && `Sujet : ${row.topic}`, meeting && `Visio : ${meeting}`, `Gérer le rendez-vous : ${manageUrl(row)}`].filter(Boolean).join('\n'),
    location: meeting,
    method,
    sequence: row.sequence,
    organizer: owner ? { name: 'William Mahi', email: owner } : undefined,
    attendee: { name: row.name, email: row.email },
  })
}

const CLIENT_SUBJECT = {
  received: 'Votre demande de rendez-vous est bien reçue',
  confirmed: 'Votre rendez-vous est confirmé',
  moved: 'Votre rendez-vous a été déplacé',
  cancelled: 'Votre rendez-vous est annulé',
  reminder: 'Rappel : votre rendez-vous de demain',
}

function clientMailText(kind, row, availability) {
  const first = row.name.trim().split(/\s+/)[0]
  const when = cal.whenLabel(row.starts_at)
  const minutes = Math.round((new Date(row.ends_at) - new Date(row.starts_at)) / 60000)
  const meeting = meetingUrlOf(row, availability)
  const intro = {
    received: `j’ai bien reçu votre demande de rendez-vous pour le ${when}. Je vous confirme le créneau très vite par email.`,
    confirmed: `votre rendez-vous du ${when} est confirmé.`,
    moved: `votre rendez-vous est maintenant prévu le ${when}${row.status === 'pending' ? '. Je vous confirme ce nouveau créneau très vite.' : '.'}`,
    cancelled: `votre rendez-vous du ${when} est annulé. Vous pouvez en réserver un autre quand vous le souhaitez : ${mail.siteUrl()}/rendez-vous`,
    reminder: `petit rappel : nous avons rendez-vous demain, le ${when}.`,
  }[kind]
  return [
    `Bonjour ${first},`,
    '',
    intro,
    ...(kind === 'cancelled' ? [] : [
      '',
      `${typeLabel(availability, row.type)} · ${minutes} minutes`,
      ...(row.topic ? [`Sujet : ${row.topic}`] : []),
      ...(meeting && row.status === 'confirmed' ? [`Lien de la visio : ${meeting}`] : []),
      '',
      `Déplacer ou annuler : ${manageUrl(row)}`,
      `Votre espace client : ${mail.siteUrl()}/espace-client`,
    ]),
    '',
    'À bientôt,',
    'William Mahi',
  ].join('\n')
}

async function notifyClient(kind, row, availability) {
  const withInvite = ['confirmed', 'moved', 'reminder'].includes(kind) && row.status === 'confirmed'
  const attachments = kind === 'cancelled' ? [mail.icsAttachment(icsFor(row, availability, 'CANCEL'))] : withInvite ? [mail.icsAttachment(icsFor(row, availability))] : []
  return mail.sendClientMail({ to: row.email, subject: CLIENT_SUBJECT[kind], text: clientMailText(kind, row, availability), attachments })
}

async function notifyOwner(subject, row, availability, extra = '') {
  const lines = [`${row.name} <${row.email}>`, `${cal.whenLabel(row.starts_at)} · ${typeLabel(availability, row.type)} · ${STATUS_LABEL[row.status]}`, priceLine(row), row.topic, extra, `${mail.siteUrl()}/admin`].filter(Boolean)
  const attachments = row.status === 'cancelled' ? [] : [mail.icsAttachment(icsFor(row, availability))]
  return mail.sendOwnerMail({ subject, text: lines.join('\n\n'), replyTo: row.email, attachments })
}

// ---------- shared actions (visitor link, client area) ----------

const isUpcoming = (row, now = Date.now()) => row.status !== 'cancelled' && new Date(row.starts_at).getTime() > now

async function freeSlotsFor(pool, availability, row) {
  const type = availability.types.find((item) => item.id === row.type)
  const duration = type?.duration ?? Math.round((new Date(row.ends_at) - new Date(row.starts_at)) / 60000)
  return { duration, slots: cal.generateSlots(availability, await busyIntervals(pool, row.id), Date.now(), duration) }
}

async function cancelByClient(pool, row, availability) {
  const updated = await updateAppointment(pool, row.id, { status: 'cancelled', sequence: row.sequence + 1 })
  await notifyClient('cancelled', updated, availability)
  await notifyOwner(`Rendez-vous annulé par ${row.name}`, updated, availability)
  return updated
}

async function rescheduleByClient(pool, row, availability, startsAt) {
  const { duration } = await freeSlotsFor(pool, availability, row)
  const parsed = new Date(typeof startsAt === 'string' ? startsAt : '')
  if (Number.isNaN(parsed.getTime())) return { error: 400 }
  const start = parsed.toISOString()
  const end = new Date(parsed.getTime() + duration * 60000).toISOString()
  const updated = await updateAppointment(
    pool,
    row.id,
    { starts_at: start, ends_at: end, status: availability.autoConfirm ? 'confirmed' : 'pending', sequence: row.sequence + 1, reminder_sent_at: null },
    (busy) => cal.generateSlots(availability, busy, Date.now(), duration).includes(start),
  )
  if (!updated) return { error: 409 }
  await notifyClient('moved', updated, availability)
  await notifyOwner(`Rendez-vous déplacé par ${row.name}`, updated, availability, `Ancien créneau : ${cal.whenLabel(row.starts_at)}`)
  return { item: updated }
}

// What a client (link or account) may see of an appointment.
const clientView = (row, availability) => ({
  id: row.id,
  name: row.name,
  topic: row.topic,
  type: row.type,
  typeLabel: typeLabel(availability, row.type),
  starts_at: row.starts_at,
  ends_at: row.ends_at,
  status: row.status,
  meeting_url: row.status === 'confirmed' ? meetingUrlOf(row, availability) : '',
  canChange: isUpcoming(row),
})

// ---------- validation ----------

function readContact(body) {
  const name = typeof body?.name === 'string' ? body.name.trim().replace(/[\u0000-\u001f\u007f]/g, ' ') : ''
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  const topic = typeof body?.topic === 'string' ? body.topic.trim() : ''
  const errors = []
  if (name.length < 2 || name.length > 120) errors.push('Le nom doit contenir entre 2 et 120 caracteres.')
  if (email.length > 200 || !EMAIL_PATTERN.test(email)) errors.push("L'email est invalide.")
  if (topic.length > 1000) errors.push('Le sujet est trop long.')
  return { name, email, topic, errors }
}

const parseInstant = (value) => {
  const parsed = new Date(typeof value === 'string' ? value : '')
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

// ---------- reminders ----------

// Sends the day-before reminder to confirmed appointments starting in the next 32 hours (the cron runs once a day).
async function sendReminders(pool, availability, now = Date.now()) {
  const rows = (await listAppointments(pool)).filter((row) => {
    const start = new Date(row.starts_at).getTime()
    return row.status === 'confirmed' && !row.reminder_sent_at && start > now + 2 * 3600 * 1000 && start <= now + 32 * 3600 * 1000
  })
  let sent = 0
  for (const row of rows) {
    if (await notifyClient('reminder', row, availability)) {
      await updateAppointment(pool, row.id, { reminder_sent_at: new Date(now).toISOString() })
      sent += 1
    }
  }
  return { due: rows.length, sent }
}

// ---------- routes ----------

function registerAppointments(app, { requireAdmin, requireClient, getPool, getClientIp, loadSettings, createSharedLimiter, isBotSubmission, latestRequestId }) {
  const bookingLimiter = createSharedLimiter('booking', 5, 60 * 60 * 1000)
  const manageLimiter = createSharedLimiter('manage', 30, 10 * 60 * 1000)
  const availabilityOf = async (pool) => (await loadSettings(pool)).availability

  app.get('/api/slots', async (req, res) => {
    const pool = getPool()
    const availability = await availabilityOf(pool)
    const type = availability.types.find((item) => item.id === req.query?.type) ?? availability.types[0]
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      timeZone: cal.TIME_ZONE,
      types: availability.types,
      type: type.id,
      duration: type.duration,
      autoConfirm: availability.autoConfirm,
      slots: cal.generateSlots(availability, await busyIntervals(pool), Date.now(), type.duration),
    })
  })

  app.post('/api/appointments', async (req, res) => {
    if (isBotSubmission(req.body)) {
      res.status(201).json({ message: 'Demande de rendez-vous recue.', item: { id: 0, startsAt: '', status: 'pending' } })
      return
    }
    const { name, email, topic, errors } = readContact(req.body)
    if (errors.length) {
      res.status(400).json({ message: 'Payload invalide.', errors })
      return
    }
    if (!(await bookingLimiter(getPool(), getClientIp(req)))) {
      res.status(429).json({ message: 'Trop de tentatives. Reessaie plus tard.' })
      return
    }
    const pool = getPool()
    // One person cannot hold the whole calendar: at most 2 upcoming, non-cancelled bookings per address.
    if ((await listAppointments(pool, { email })).filter((row) => isUpcoming(row)).length >= 2) {
      res.status(429).json({ message: 'Tu as deja des rendez-vous a venir. Contacte-moi pour en changer.' })
      return
    }
    const availability = await availabilityOf(pool)
    const type = req.body?.type === undefined ? availability.types[0] : availability.types.find((item) => item.id === req.body.type)
    const parsed = parseInstant(req.body?.startsAt)
    if (!type || !parsed) {
      res.status(type ? 409 : 400).json({ message: type ? 'Ce creneau n’est plus disponible.' : 'Type de rendez-vous inconnu.' })
      return
    }
    const startsAt = parsed.toISOString()
    const row = await insertAppointment(
      pool,
      { name, email, topic, type: type.id, startsAt, endsAt: new Date(parsed.getTime() + type.duration * 60000).toISOString(), status: availability.autoConfirm ? 'confirmed' : 'pending', requestId: await latestRequestId(email), pricing: availability.pricing },
      (busy) => cal.generateSlots(availability, busy, Date.now(), type.duration).includes(startsAt),
    )
    if (!row) {
      res.status(409).json({ message: 'Ce creneau n’est plus disponible.' })
      return
    }
    // Awaited on purpose: serverless functions may be frozen once the response is sent.
    await notifyClient(row.status === 'confirmed' ? 'confirmed' : 'received', row, availability)
    await notifyOwner(`Rendez-vous ${row.status === 'confirmed' ? 'réservé' : 'demandé'} par ${name}`, row, availability)
    res.status(201).json({ message: 'Demande de rendez-vous recue.', item: { id: row.id, startsAt, status: row.status } })
  })

  // Self-service link from the emails: no account needed, the signed token is the key.
  app.post('/api/appointments/manage', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (!(await manageLimiter(getPool(), getClientIp(req)))) {
      res.status(429).json({ message: 'Trop de tentatives. Reessaie plus tard.' })
      return
    }
    const pool = getPool()
    const row = await findByToken(pool, req.body?.token)
    if (!row) {
      res.status(404).json({ message: 'Ce lien de rendez-vous n’est pas valide.' })
      return
    }
    const availability = await availabilityOf(pool)
    await runClientAction(res, pool, row, availability, req.body?.action, req.body?.startsAt)
  })

  async function runClientAction(res, pool, row, availability, action, startsAt) {
    if (action === 'view') {
      res.json({ item: clientView(row, availability), ...(isUpcoming(row) ? await freeSlotsFor(pool, availability, row) : { slots: [] }) })
      return
    }
    if (!['cancel', 'reschedule'].includes(action)) {
      res.status(400).json({ message: 'Action inconnue.' })
      return
    }
    if (!isUpcoming(row)) {
      res.status(409).json({ message: 'Ce rendez-vous ne peut plus être modifié.' })
      return
    }
    if (action === 'cancel') {
      res.json({ item: clientView(await cancelByClient(pool, row, availability), availability) })
      return
    }
    const result = await rescheduleByClient(pool, row, availability, startsAt)
    if (result.error) {
      res.status(result.error).json({ message: result.error === 409 ? 'Ce creneau n’est plus disponible.' : 'Creneau invalide.' })
      return
    }
    res.json({ item: clientView(result.item, availability) })
  }

  // ----- client area (signed-in client, own appointments only) -----

  async function ownAppointment(req, res) {
    const row = await findAppointment(getPool(), req.params.id)
    if (!row || row.email !== req.clientEmail) {
      res.status(404).json({ message: 'Rendez-vous introuvable.' })
      return null
    }
    return row
  }

  app.post('/api/client/appointments/:id', requireClient, async (req, res) => {
    const row = await ownAppointment(req, res)
    if (!row) return
    const pool = getPool()
    await runClientAction(res, pool, row, await availabilityOf(pool), req.body?.action, req.body?.startsAt)
  })

  app.get('/api/client/appointments/:id/ics', requireClient, async (req, res) => {
    const row = await ownAppointment(req, res)
    if (!row) return
    const availability = await availabilityOf(getPool())
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="rendez-vous.ics"')
    res.send(icsFor(row, availability, row.status === 'cancelled' ? 'CANCEL' : 'REQUEST'))
  })

  // ----- owner -----

  app.get('/api/admin/appointments', requireAdmin, async (_req, res) => {
    res.json({ items: await listAppointments(getPool()) })
  })

  app.post('/api/admin/appointments', requireAdmin, async (req, res) => {
    const pool = getPool()
    const availability = await availabilityOf(pool)
    const { name, email, topic, errors } = readContact(req.body)
    const type = availability.types.find((item) => item.id === req.body?.type)
    const duration = req.body?.duration ?? type?.duration
    const parsed = parseInstant(req.body?.startsAt)
    const status = req.body?.status ?? 'confirmed'
    const meetingUrl = req.body?.meetingUrl ?? ''
    const requestId = req.body?.requestId ?? null
    const fixedPrice = req.body?.priceCents
    if (fixedPrice !== undefined && (!Number.isInteger(fixedPrice) || fixedPrice < 0 || fixedPrice > 10000000)) errors.push('Prix invalide.')
    if (!type) errors.push('Type de rendez-vous inconnu.')
    if (!parsed) errors.push('Date invalide.')
    if (!Number.isInteger(duration) || duration < 15 || duration > 480) errors.push('Duree invalide.')
    if (!['pending', 'confirmed'].includes(status)) errors.push('Statut invalide.')
    if (typeof meetingUrl !== 'string' || (meetingUrl && !/^https:\/\/\S{3,290}$/.test(meetingUrl))) errors.push('Lien de visio invalide.')
    if (requestId !== null && !Number.isInteger(requestId)) errors.push('Demande invalide.')
    if (errors.length) {
      res.status(400).json({ message: 'Donnees invalides.', errors })
      return
    }
    const start = parsed.getTime()
    const end = start + duration * 60000
    const row = await insertAppointment(
      pool,
      { name, email, topic, type: type.id, startsAt: parsed.toISOString(), endsAt: new Date(end).toISOString(), status, requestId: requestId ?? await latestRequestId(email), meetingUrl, pricing: availability.pricing, priceCents: fixedPrice },
      (busy) => !cal.overlaps(start, end, busy),
    )
    if (!row) {
      res.status(409).json({ message: 'Un autre rendez-vous occupe deja ce creneau.' })
      return
    }
    if (req.body?.notify !== false) await notifyClient(status === 'confirmed' ? 'confirmed' : 'received', row, availability)
    res.status(201).json({ item: row })
  })

  app.patch('/api/admin/appointments/:id', requireAdmin, async (req, res) => {
    const pool = getPool()
    const row = await findAppointment(pool, req.params.id)
    if (!row) {
      res.status(404).json({ message: 'Rendez-vous introuvable.' })
      return
    }
    const body = req.body ?? {}
    const allowed = ['status', 'startsAt', 'requestId', 'meetingUrl', 'topic', 'notify', 'priceCents']
    const keys = Object.keys(body)
    const valid = keys.length > 0 && keys.every((key) => allowed.includes(key))
      && (body.status === undefined || STATUSES.includes(body.status))
      && (body.startsAt === undefined || parseInstant(body.startsAt))
      && (body.requestId === undefined || body.requestId === null || Number.isInteger(body.requestId))
      && (body.meetingUrl === undefined || (typeof body.meetingUrl === 'string' && (body.meetingUrl === '' || /^https:\/\/\S{3,290}$/.test(body.meetingUrl))))
      && (body.topic === undefined || (typeof body.topic === 'string' && body.topic.length <= 1000))
      && (body.notify === undefined || typeof body.notify === 'boolean')
      && (body.priceCents === undefined || (Number.isInteger(body.priceCents) && body.priceCents >= 0 && body.priceCents <= 10000000))
    if (!valid) {
      res.status(400).json({ message: 'Donnees invalides.' })
      return
    }
    const changes = {}
    if (body.status !== undefined && body.status !== row.status) changes.status = body.status
    if (body.requestId !== undefined) changes.request_id = body.requestId
    if (body.meetingUrl !== undefined) changes.meeting_url = body.meetingUrl
    if (body.topic !== undefined) changes.topic = body.topic.trim()
    // A price set by hand replaces the computed one (and is no longer "the free first appointment").
    if (body.priceCents !== undefined) Object.assign(changes, { price_cents: body.priceCents, offered: false })
    let check
    if (body.startsAt !== undefined) {
      const start = parseInstant(body.startsAt).getTime()
      const end = start + (new Date(row.ends_at) - new Date(row.starts_at))
      if (start !== new Date(row.starts_at).getTime()) {
        Object.assign(changes, { starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(), reminder_sent_at: null })
        check = (busy) => !cal.overlaps(start, end, busy)
      }
    }
    if (changes.status || changes.starts_at) changes.sequence = row.sequence + 1
    if (!Object.keys(changes).length) {
      res.json({ item: row })
      return
    }
    // Re-activating a cancelled appointment must not land on a taken slot either.
    if (!check && changes.status && row.status === 'cancelled') {
      const start = new Date(row.starts_at).getTime()
      const end = new Date(row.ends_at).getTime()
      check = (busy) => !cal.overlaps(start, end, busy)
    }
    const updated = await updateAppointment(pool, row.id, changes, check)
    if (!updated) {
      res.status(409).json({ message: 'Ce creneau est deja pris.' })
      return
    }
    if (body.notify !== false) {
      const availability = await availabilityOf(pool)
      if (changes.status === 'cancelled') await notifyClient('cancelled', updated, availability)
      else if (changes.starts_at) await notifyClient('moved', updated, availability)
      else if (changes.status === 'confirmed') await notifyClient('confirmed', updated, availability)
    }
    res.json({ item: updated })
  })

  app.delete('/api/admin/appointments/:id', requireAdmin, async (req, res) => {
    if (!(await deleteAppointment(getPool(), req.params.id))) {
      res.status(404).json({ message: 'Rendez-vous introuvable.' })
      return
    }
    res.status(204).end()
  })

  // Vercel Cron calls this once a day with "Authorization: Bearer <CRON_SECRET>".
  app.get('/api/cron/reminders', async (req, res) => {
    const secret = process.env.CRON_SECRET?.trim()
    const given = Buffer.from(req.headers.authorization ?? '')
    const expected = Buffer.from(`Bearer ${secret}`)
    if (!secret || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      res.status(401).json({ message: 'Acces refuse.' })
      return
    }
    const pool = getPool()
    try {
      res.json(await sendReminders(pool, await availabilityOf(pool)))
    } catch (error) {
      recordError('cron', error.message)
      throw error
    }
  })
}

module.exports = {
  initAppointmentTables,
  registerAppointments,
  listAppointments,
  deleteAppointmentsOf,
  sendReminders,
  tokenFor,
  clientView,
  isUpcoming,
}
