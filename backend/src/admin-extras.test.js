const test = require('node:test')
const assert = require('node:assert/strict')
const { analyze, buildReplyTemplates, buildProposal } = require('./request-insights')
const { generateSlots, zonedToUtc, sanitizeAvailability, sanitizeSettings, buildStats, createLimiter, createSharedLimiter, DEFAULT_SETTINGS } = require('./admin-extras')

const project = (overrides = {}) => ({
  path: 'create', activity: 'Atelier de luminaires', projectName: 'Atelier Sillage', namePending: false,
  choices: { catalog: 'wanted', cart: 'wanted', payment: 'wanted', booking: 'discuss' },
  answers: {}, priorityNow: ['catalog'], priorityLater: ['payment'], selfEdit: [], materials: [],
  importantDate: '', budget: '', constraints: '', ...overrides,
})
const row = (data, extra = {}) => ({ id: 1, name: 'Marie Martin', email: 'marie@example.com', company: '', project_data: data, status: 'new', ...extra })

test('analyze: a plain message has no project insights', () => {
  assert.deepEqual(analyze(row(null)), { kind: 'message', alerts: [], questions: [] })
})

test('analyze: size grows with the heavy features and alerts flag missing information', () => {
  const small = analyze(row(project({ choices: { about: 'wanted', faq: 'wanted' }, priorityNow: [], priorityLater: [] })))
  assert.equal(small.size, 'small')
  const big = analyze(row(project()))
  assert.notEqual(big.size, 'small')
  assert.ok(big.alerts.some((a) => a.id === 'no-budget'))
  assert.ok(big.questions.some((q) => /paiement/i.test(q)))
  const heavy = analyze(row(project({ choices: Object.fromEntries(['payment', 'cart', 'clientArea', 'documents', 'messages', 'tracking', 'automation'].map((id) => [id, 'wanted'])), priorityNow: [], priorityLater: [] })))
  assert.equal(heavy.size, 'large')
  assert.ok(heavy.alerts.some((a) => a.id === 'large-no-budget'))
})

test('analyze: urgency comes from keywords or from a near date', () => {
  const now = Date.UTC(2026, 10, 13)
  assert.equal(analyze(row(project({ importantDate: 'Dès que possible' })), now).urgent, true)
  assert.equal(analyze(row(project({ importantDate: '01/12/2026' })), now).urgent, true)
  assert.equal(analyze(row(project({ importantDate: '01/06/2027' })), now).urgent, false)
  assert.equal(analyze(row(project({ budget: '3000 €' })), now).alerts.some((a) => a.id === 'no-budget'), false)
})

test('templates and proposal are built from the request and leave prices to the owner', () => {
  const item = row(project({ importantDate: 'Fin mars' }))
  const insights = analyze(item)
  const templates = buildReplyTemplates(item, insights, 'William')
  assert.deepEqual(templates.map((t) => t.id), ['ack', 'questions', 'quote', 'followup'])
  assert.match(templates[0].body, /^Bonjour Marie,/)
  assert.match(templates[1].body, /paiement/i)
  assert.match(templates[0].body, /William$/)
  const proposal = buildProposal(item, insights)
  assert.match(proposal, /PHASE 1[^]*Catalogue/)
  assert.match(proposal, /PHASE 2[^]*Paiement en ligne/)
  assert.match(proposal, /Phase 1 : à compléter/)
})

test('zonedToUtc handles winter and summer time in Paris', () => {
  assert.equal(new Date(zonedToUtc(2026, 1, 15, 9, 0)).toISOString(), '2026-01-15T08:00:00.000Z')
  assert.equal(new Date(zonedToUtc(2026, 7, 15, 9, 0)).toISOString(), '2026-07-15T07:00:00.000Z')
})

test('generateSlots respects notice, blocked days, weekends and booked slots', () => {
  const availability = { duration: 60, noticeHours: 24, horizonDays: 7, days: { 1: { start: '09:00', end: '11:00' } }, blocked: ['2026-11-23'] }
  const now = Date.UTC(2026, 10, 13, 10, 0) // Friday
  const slots = generateSlots(availability, [], now)
  assert.deepEqual(slots, ['2026-11-16T08:00:00.000Z', '2026-11-16T09:00:00.000Z'])
  const booked = [{ start: Date.parse('2026-11-16T08:00:00.000Z'), end: Date.parse('2026-11-16T09:00:00.000Z') }]
  assert.deepEqual(generateSlots(availability, booked, now), ['2026-11-16T09:00:00.000Z'])
  assert.deepEqual(generateSlots({ ...availability, noticeHours: 100 }, [], now), [])
})

test('generateSlots keeps a buffer around appointments, honours partial blocks and the duration of each type', () => {
  const availability = { duration: 30, noticeHours: 0, horizonDays: 3, days: { 1: { start: '09:00', end: '11:00' } }, blocked: [], buffer: 0, blockedRanges: [] }
  const now = Date.UTC(2026, 10, 15, 12, 0) // Sunday; Monday 16 Nov, Paris = UTC+1
  const busy = [{ start: Date.parse('2026-11-16T08:30:00.000Z'), end: Date.parse('2026-11-16T09:00:00.000Z') }] // 9:30-10:00 Paris
  assert.deepEqual(generateSlots(availability, busy, now).map((s) => s.slice(11, 16)), ['08:00', '09:00', '09:30'])
  assert.deepEqual(generateSlots({ ...availability, buffer: 15 }, busy, now).map((s) => s.slice(11, 16)), ['09:30'])
  assert.deepEqual(generateSlots({ ...availability, blockedRanges: [{ date: '2026-11-16', start: '10:00', end: '11:00' }] }, [], now).map((s) => s.slice(11, 16)), ['08:00', '08:30'])
  assert.deepEqual(generateSlots(availability, [], now, 60).map((s) => s.slice(11, 16)), ['08:00', '09:00'])
})

test('availability and settings validation', () => {
  assert.ok(sanitizeAvailability(DEFAULT_SETTINGS.availability))
  assert.equal(sanitizeAvailability({ ...DEFAULT_SETTINGS.availability, duration: 7 }), null)
  assert.equal(sanitizeAvailability({ ...DEFAULT_SETTINGS.availability, days: { 1: { start: '17:00', end: '09:00' } } }), null)
  assert.equal(sanitizeAvailability({ ...DEFAULT_SETTINGS.availability, days: { 9: { start: '09:00', end: '10:00' } } }), null)
  assert.equal(sanitizeAvailability({ ...DEFAULT_SETTINGS.availability, blocked: ['demain'] }), null)
  assert.ok(sanitizeSettings(DEFAULT_SETTINGS))
  assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, signature: '   ' }), null)
  assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, followUpDays: 0 }), null)
})

test('settings saved before appointment types existed still load, with defaults for the new fields', () => {
  const legacy = { duration: 45, noticeHours: 24, horizonDays: 30, days: { 1: { start: '09:00', end: '17:00' } }, blocked: [] }
  const clean = sanitizeAvailability(legacy)
  assert.deepEqual([clean.buffer, clean.autoConfirm, clean.meetingUrl, clean.blockedRanges], [0, false, '', []])
  assert.deepEqual(clean.types, [{ id: 'decouverte', label: 'Échange découverte', duration: 45 }])
  const base = DEFAULT_SETTINGS.availability
  assert.equal(sanitizeAvailability({ ...base, types: [] }), null)
  assert.equal(sanitizeAvailability({ ...base, types: [{ id: 'A B', label: 'x', duration: 30 }] }), null)
  assert.equal(sanitizeAvailability({ ...base, types: [{ id: 'a', label: 'x', duration: 30 }, { id: 'a', label: 'y', duration: 60 }] }), null)
  assert.equal(sanitizeAvailability({ ...base, buffer: 7 }), null)
  assert.equal(sanitizeAvailability({ ...base, meetingUrl: 'http://meet.example' }), null)
  assert.equal(sanitizeAvailability({ ...base, blockedRanges: [{ date: '2026-12-01', start: '14:00', end: '12:00' }] }), null)
  const custom = sanitizeAvailability({ ...base, types: [{ id: 'point', label: 'Point projet', duration: 60 }], meetingUrl: 'https://meet.example/abc', autoConfirm: true })
  assert.deepEqual([custom.duration, custom.autoConfirm, custom.meetingUrl], [60, true, 'https://meet.example/abc'])
})

test('buildIcs escapes text, folds long lines and marks cancellations', () => {
  const { buildIcs } = require('./calendar')
  const ics = buildIcs({ uid: 'appointment-1@x', start: '2026-12-01T09:00:00.000Z', end: '2026-12-01T09:30:00.000Z', summary: 'Échange; découverte, test', description: 'Ligne 1\n' + 'é'.repeat(80), sequence: 2, now: Date.UTC(2026, 10, 30) })
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/)
  assert.match(ics, /DTSTART:20261201T090000Z/)
  assert.match(ics, /SUMMARY:Échange\\; découverte\\, test/)
  assert.match(ics, /SEQUENCE:2/)
  assert.ok(ics.split('\r\n').every((line) => Buffer.byteLength(line) <= 75))
  assert.match(buildIcs({ uid: 'u', start: 0, end: 1, summary: 's', method: 'CANCEL' }), /METHOD:CANCEL[^]*STATUS:CANCELLED/)
})

test('readDocument accepts known formats only when the content matches the extension', () => {
  const { readDocument, cleanFilename } = require('./client-area')
  const pdf = Buffer.from('%PDF-1.7 test').toString('base64')
  assert.equal(readDocument('devis.pdf', pdf).mime, 'application/pdf')
  assert.match(readDocument('devis.exe', pdf).error, /Format/)
  assert.match(readDocument('image.png', pdf).error, /ne correspond pas/)
  assert.match(readDocument('devis.pdf', 'pas du base64 !').error, /invalide/)
  assert.match(readDocument('devis.pdf', Buffer.alloc(3 * 1024 * 1024 + 1, 37).toString('base64')).error, /trop lourd/)
  assert.equal(cleanFilename('../../etc/passwd'), '_.._etc_passwd')
  assert.equal(cleanFilename('a"b<c>.pdf'), 'a_b_c_.pdf')
})

test('buildStats: funnel, revenue, win rate and decline reasons', () => {
  const now = Date.UTC(2026, 10, 13)
  const mk = (status, extra = {}) => ({ ...row(project()), status, created_at: new Date(now - 24 * 3600 * 1000).toISOString(), archived: false, history: [], insights: analyze(row(project())), ...extra })
  const items = [mk('accepted', { amount: 3000 }), mk('quoted', { amount: 1000 }), mk('declined', { decline_reason: 'Budget' }), mk('new', { archived: true })]
  const at = new Date(now - 3600 * 1000).toISOString()
  const events = [
    { type: 'visit', audience: 'client', step: '', created_at: at }, { type: 'visit', audience: 'recruiter', step: '', created_at: at },
    { type: 'guide_start', audience: 'client', step: '', created_at: at }, { type: 'guide_step', audience: 'client', step: '2', created_at: at },
    { type: 'request_sent', audience: 'client', step: '', created_at: at },
  ]
  const stats = buildStats(items, events, now)
  assert.deepEqual([stats.funnel.visits, stats.funnel.guideStarts, stats.funnel.requestsSent], [2, 1, 1])
  assert.equal(stats.funnel.sendRate, 1)
  assert.deepEqual(stats.revenue, { signed: 3000, pipeline: 1000, wonCount: 1, declinedCount: 1, winRate: 0.5 })
  assert.deepEqual(stats.declineReasons, [{ label: 'Budget', count: 1 }])
  assert.equal(stats.perWeek.reduce((sum, w) => sum + w.count, 0), 3)
  assert.deepEqual(stats.steps, [{ step: 2, count: 1 }])
})

test('createLimiter blocks after the maximum within the window', () => {
  const limit = createLimiter(2, 1000)
  assert.deepEqual([limit('a', 0), limit('a', 1), limit('a', 2), limit('b', 2), limit('a', 1500)], [true, true, false, true, true])
})

test('createSharedLimiter counts in the database so instances share it, and falls back to memory if it fails', async () => {
  const rows = new Map()
  const fakePool = { query: async (_sql, [bucket, key]) => { const id = `${bucket}:${key}`; rows.set(id, (rows.get(id) ?? 0) + 1); return { rows: [{ request_count: rows.get(id) }] } } }
  const a = createSharedLimiter('t', 2, 1000)
  const b = createSharedLimiter('t', 2, 1000) // another "instance"
  assert.equal(await a(fakePool, 'ip'), true)
  assert.equal(await b(fakePool, 'ip'), true)
  assert.equal(await a(fakePool, 'ip'), false)
  assert.equal(await b(fakePool, 'other'), true)
  const broken = { query: async () => { throw new Error('db down') } }
  const c = createSharedLimiter('t', 1, 1000)
  assert.equal(await c(broken, 'ip'), true)
  assert.equal(await c(broken, 'ip'), false)
})

test('pricing: the daily rate is spread over the working day and rounded to the euro', () => {
  const { priceCents, DEFAULT_PRICING } = require('./calendar')
  assert.deepEqual(DEFAULT_PRICING, { dailyRate: 380, hoursPerDay: 7, firstFree: true })
  assert.equal(priceCents(DEFAULT_PRICING, 30), 2700)
  assert.equal(priceCents(DEFAULT_PRICING, 60), 5400)
  assert.equal(priceCents({ dailyRate: 400, hoursPerDay: 8, firstFree: false }, 30), 2500)
  const base = DEFAULT_SETTINGS.availability
  assert.deepEqual(sanitizeAvailability({ ...base, pricing: undefined }).pricing, DEFAULT_PRICING)
  assert.equal(sanitizeAvailability({ ...base, pricing: { dailyRate: -1, hoursPerDay: 7, firstFree: true } }), null)
  assert.equal(sanitizeAvailability({ ...base, pricing: { dailyRate: 380, hoursPerDay: 0, firstFree: true } }), null)
  assert.equal(sanitizeAvailability({ ...base, pricing: { dailyRate: 380, hoursPerDay: 7, firstFree: 'oui' } }), null)
})
