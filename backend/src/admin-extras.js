// Settings, anonymous site events, statistics and health for the owner area.
// Every store works on Postgres when available and falls back to memory in development, like the contact messages.
const cal = require('./calendar')
const mail = require('./mailer')
const { errors, recordError } = require('./errors')

const EVENT_TYPES = ['visit', 'guide_start', 'guide_step', 'request_sent']
const EVENT_AUDIENCES = ['client', 'recruiter', 'unknown']
const WON_STATUSES = ['accepted', 'inprogress', 'delivered', 'maintenance']

const DEFAULT_SETTINGS = {
  signature: 'William Mahi',
  followUpDays: 3,
  availability: cal.sanitizeAvailability({
    duration: 30,
    noticeHours: 24,
    horizonDays: 30,
    days: Object.fromEntries([1, 2, 3, 4, 5].map((day) => [day, { start: '09:00', end: '17:00' }])),
    blocked: [],
  }),
}

const memory = { settings: null, events: [] }

async function initExtraTables(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value JSONB NOT NULL)
  `)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_events (
      id BIGSERIAL PRIMARY KEY,
      type TEXT NOT NULL,
      audience TEXT NOT NULL DEFAULT 'unknown',
      step TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await pool.query("DELETE FROM site_events WHERE created_at < NOW() - INTERVAL '400 days'")
  await pool.query(`
    CREATE TABLE IF NOT EXISTS rate_limits (
      bucket TEXT NOT NULL,
      client_key TEXT NOT NULL,
      window_started_at TIMESTAMPTZ NOT NULL,
      request_count INTEGER NOT NULL,
      PRIMARY KEY (bucket, client_key)
    )
  `)
  await pool.query("DELETE FROM rate_limits WHERE window_started_at < NOW() - INTERVAL '1 day'")
}

function sanitizeSettings(value) {
  if (!value || typeof value !== 'object') return null
  const signature = typeof value.signature === 'string' ? value.signature.trim().slice(0, 120) : null
  const followUpDays = value.followUpDays
  const availability = cal.sanitizeAvailability(value.availability)
  if (signature === null || !signature || !Number.isInteger(followUpDays) || followUpDays < 1 || followUpDays > 60 || !availability) return null
  return { signature, followUpDays, availability }
}

// ---------- settings ----------

async function loadSettings(pool) {
  let stored = memory.settings
  if (pool) {
    const result = await pool.query("SELECT value FROM site_settings WHERE key = 'main'")
    stored = result.rows[0]?.value ?? null
  }
  return sanitizeSettings(stored) ?? DEFAULT_SETTINGS
}

async function saveSettings(pool, settings) {
  if (pool) {
    await pool.query("INSERT INTO site_settings (key, value) VALUES ('main', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(settings)])
  } else {
    memory.settings = settings
  }
}

// ---------- events ----------

async function insertEvent(pool, event) {
  if (pool) {
    await pool.query('INSERT INTO site_events (type, audience, step) VALUES ($1, $2, $3)', [event.type, event.audience, event.step])
  } else {
    memory.events.push({ ...event, created_at: new Date().toISOString() })
    if (memory.events.length > 20000) memory.events.shift()
  }
}

async function listEvents(pool, days = 90) {
  if (pool) {
    return (await pool.query("SELECT type, audience, step, created_at FROM site_events WHERE created_at > NOW() - ($1::int * INTERVAL '1 day') ORDER BY created_at DESC LIMIT 50000", [days])).rows
  }
  const since = Date.now() - days * 24 * 3600 * 1000
  return memory.events.filter((event) => new Date(event.created_at).getTime() >= since)
}

// ---------- statistics ----------

const top = (counts, limit = 8) => [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([label, count]) => ({ label, count }))
const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1)

function mondayOf(timestamp) {
  const date = new Date(timestamp)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10)
}

function buildStats(items, events, now = Date.now()) {
  const projects = items.filter((item) => item.insights?.kind === 'project' && !item.archived)
  const since30 = now - 30 * 24 * 3600 * 1000
  const recent = events.filter((event) => new Date(event.created_at).getTime() >= since30)
  const count = (type, audience) => recent.filter((event) => event.type === type && (!audience || event.audience === audience)).length

  const steps = new Map()
  for (const event of recent) if (event.type === 'guide_step') bump(steps, Number(event.step) || 0)

  const weeks = new Map()
  for (let i = 7; i >= 0; i -= 1) weeks.set(mondayOf(now - i * 7 * 24 * 3600 * 1000), 0)
  for (const item of projects) {
    const week = mondayOf(new Date(item.created_at).getTime())
    if (weeks.has(week)) weeks.set(week, weeks.get(week) + 1)
  }

  const paths = new Map()
  const features = new Map()
  const budgets = new Map()
  const reasons = new Map()
  for (const item of projects) {
    bump(paths, item.insights.pathLabel)
    for (const label of item.insights.wanted ?? []) bump(features, label)
    bump(budgets, item.insights.budget || 'Non précisé')
    if (item.status === 'declined' && item.decline_reason) bump(reasons, item.decline_reason)
  }

  const won = projects.filter((item) => WON_STATUSES.includes(item.status))
  const declined = projects.filter((item) => item.status === 'declined')
  const quoted = projects.filter((item) => item.status === 'quoted')
  const sum = (rows) => rows.reduce((total, item) => total + (Number(item.amount) || 0), 0)

  const delays = []
  for (const item of items) {
    const first = (item.history ?? []).find((entry) => entry.type === 'status' && entry.from === 'new')
    if (first) delays.push((new Date(first.at).getTime() - new Date(item.created_at).getTime()) / 3600000)
  }

  const visits = count('visit')
  const started = count('guide_start')
  const sent = count('request_sent')
  return {
    funnel: { visits, guideStarts: started, requestsSent: sent, startRate: visits ? started / visits : 0, sendRate: started ? sent / started : 0 },
    audiences: { client: count('visit', 'client'), recruiter: count('visit', 'recruiter'), unknown: count('visit', 'unknown') },
    steps: [...steps.entries()].sort((a, b) => a[0] - b[0]).map(([step, total]) => ({ step, count: total })),
    perWeek: [...weeks.entries()].map(([week, total]) => ({ week, count: total })),
    paths: top(paths),
    features: top(features, 10),
    budgets: top(budgets, 6),
    declineReasons: top(reasons, 6),
    revenue: { signed: sum(won), pipeline: sum(quoted), wonCount: won.length, declinedCount: declined.length, winRate: won.length + declined.length ? won.length / (won.length + declined.length) : null },
    averageResponseHours: delays.length ? delays.reduce((a, b) => a + b, 0) / delays.length : null,
  }
}

// ---------- tiny in-memory limiter (serverless instances do not share it: best effort only) ----------

function createLimiter(max, windowMs) {
  const hits = new Map()
  return (key, now = Date.now()) => {
    for (const [k, entry] of hits) if (now > entry.resetAt) hits.delete(k)
    const entry = hits.get(key)
    if (!entry) { hits.set(key, { count: 1, resetAt: now + windowMs }); return true }
    entry.count += 1
    return entry.count <= max
  }
}

// Same limiter, but the counter lives in Postgres so every serverless instance shares it.
// Without a database (local development) or if the query fails, it falls back to the per-instance counter.
function createSharedLimiter(bucket, max, windowMs) {
  const local = createLimiter(max, windowMs)
  return async (pool, key) => {
    if (!pool) return local(key)
    try {
      const result = await pool.query(
        `INSERT INTO rate_limits (bucket, client_key, window_started_at, request_count)
         VALUES ($1, $2, NOW(), 1)
         ON CONFLICT (bucket, client_key) DO UPDATE SET
           window_started_at = CASE WHEN rate_limits.window_started_at < NOW() - ($3::int * INTERVAL '1 millisecond') THEN NOW() ELSE rate_limits.window_started_at END,
           request_count = CASE WHEN rate_limits.window_started_at < NOW() - ($3::int * INTERVAL '1 millisecond') THEN 1 ELSE rate_limits.request_count + 1 END
         RETURNING request_count`,
        [bucket, key, windowMs],
      )
      return result.rows[0].request_count <= max
    } catch (error) {
      recordError('database', error.message)
      return local(key)
    }
  }
}

// A visitor never sees the hidden "website" field; a bot that fills it gets a fake success and nothing is stored.
const isBotSubmission = (body) => typeof body?.website === 'string' && body.website.trim() !== ''

// ---------- routes ----------

function registerExtras(app, { requireAdmin, getPool, getClientIp, listRequests, isProduction }) {
  const eventLimiter = createSharedLimiter('events', 120, 10 * 60 * 1000)
  app.post('/api/events', async (req, res) => {
    const { type, audience, step } = req.body ?? {}
    if (!EVENT_TYPES.includes(type) || (audience !== undefined && !EVENT_AUDIENCES.includes(audience)) || (step !== undefined && !/^[a-z0-9_-]{1,40}$/i.test(String(step)))) {
      res.status(400).json({ message: 'Evenement invalide.' })
      return
    }
    if (!(await eventLimiter(getPool(), getClientIp(req)))) {
      res.status(429).json({ message: 'Trop de requetes.' })
      return
    }
    await insertEvent(getPool(), { type, audience: audience ?? 'unknown', step: step === undefined ? '' : String(step) })
    res.status(204).end()
  })

  app.get('/api/admin/settings', requireAdmin, async (_req, res) => {
    res.json({ settings: await loadSettings(getPool()) })
  })

  app.put('/api/admin/settings', requireAdmin, async (req, res) => {
    const settings = sanitizeSettings(req.body)
    if (!settings) {
      res.status(400).json({ message: 'Parametres invalides.' })
      return
    }
    await saveSettings(getPool(), settings)
    res.json({ settings })
  })

  app.get('/api/admin/stats', requireAdmin, async (_req, res) => {
    res.json({ stats: buildStats(await listRequests(), await listEvents(getPool())) })
  })

  app.get('/api/admin/health', requireAdmin, async (_req, res) => {
    const pool = getPool()
    let database = 'memory'
    if (pool) {
      try {
        await pool.query('SELECT 1')
        database = 'connected'
      } catch (error) {
        database = 'error'
        recordError('database', error.message)
      }
    }
    const items = await listRequests()
    res.json({
      database,
      production: isProduction,
      email: mail.ownerMailEnabled(),
      customSender: Boolean(process.env.CONTACT_NOTIFY_FROM?.trim()),
      google: Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.ADMIN_EMAIL?.trim() && process.env.SESSION_SECRET?.trim()),
      requests: items.length,
      lastRequestAt: items[0]?.created_at ?? null,
      clientEmail: mail.clientMailEnabled(),
      cron: Boolean(process.env.CRON_SECRET?.trim()),
      siteUrl: mail.siteUrl(),
      errors,
    })
  })
}

module.exports = { registerExtras, initExtraTables, loadSettings, saveSettings, recordError, sendOwnerMail: mail.sendOwnerMail, generateSlots: cal.generateSlots, zonedToUtc: cal.zonedToUtc, sanitizeAvailability: cal.sanitizeAvailability, sanitizeSettings, buildStats, createLimiter, createSharedLimiter, isBotSubmission, DEFAULT_SETTINGS, WON_STATUSES }
