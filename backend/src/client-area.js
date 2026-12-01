// Client area: a signed-in client (Google account) sees the requests, appointments, documents and messages tied to their email.
// The owner shares documents and talks with each client from the admin area.
const mail = require('./mailer')

const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024
const EMAIL_PATTERN = /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/
const memory = { documents: [], messages: [], nextDocumentId: 1, nextMessageId: 1 }

// Accepted files, checked against their first bytes so a renamed file cannot pass for another type.
const DOCUMENT_TYPES = {
  pdf: { mime: 'application/pdf', magic: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  png: { mime: 'image/png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  jpg: { mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  jpeg: { mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  webp: { mime: 'image/webp', magic: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  txt: { mime: 'text/plain; charset=utf-8', magic: (b) => !b.includes(0) },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: (b) => b.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: (b) => b.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004' },
  zip: { mime: 'application/zip', magic: (b) => b.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004' },
}

// Client-facing words for the owner's pipeline statuses (internal details such as amounts and notes never leave the admin).
const CLIENT_STATUS = {
  new: 'Reçue',
  discussing: 'En discussion',
  quoted: 'Devis envoyé',
  accepted: 'Acceptée',
  inprogress: 'En cours de réalisation',
  delivered: 'Livrée',
  maintenance: 'En maintenance',
  declined: 'Clôturée',
}

async function initClientTables(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS client_documents (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL,
      request_id INTEGER,
      filename TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL,
      content BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await pool.query('CREATE INDEX IF NOT EXISTS client_documents_email ON client_documents (email)')
  await pool.query(`
    CREATE TABLE IF NOT EXISTS client_messages (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL,
      author TEXT NOT NULL CHECK (author IN ('client', 'owner')),
      body TEXT NOT NULL,
      read_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await pool.query('CREATE INDEX IF NOT EXISTS client_messages_email ON client_messages (email, created_at)')
}

const iso = (value) => (value ? new Date(value).toISOString() : null)
const normalizeEmail = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '')
const validEmail = (email) => email.length <= 200 && EMAIL_PATTERN.test(email)

// ---------- documents ----------

const documentMeta = (row) => ({ id: row.id, email: row.email, request_id: row.request_id ?? null, filename: row.filename, mime: row.mime, size: row.size, created_at: iso(row.created_at) })

function cleanFilename(value) {
  const name = String(value ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').replace(/^\.+/, '').trim().slice(-120)
  return name || 'document'
}

// Returns { filename, mime, content } or an error message.
function readDocument(filename, base64) {
  const name = cleanFilename(filename)
  const extension = /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase()
  const type = extension ? DOCUMENT_TYPES[extension] : null
  if (!type) return { error: 'Format refusé. Formats acceptés : PDF, PNG, JPG, WEBP, TXT, DOCX, XLSX, ZIP.' }
  if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { error: 'Fichier invalide.' }
  const content = Buffer.from(base64, 'base64')
  if (!content.length) return { error: 'Fichier vide.' }
  if (content.length > MAX_DOCUMENT_BYTES) return { error: 'Fichier trop lourd (3 Mo maximum).' }
  if (!type.magic(content)) return { error: 'Le contenu du fichier ne correspond pas à son extension.' }
  return { filename: name, mime: type.mime, content }
}

async function listDocuments(pool, email) {
  if (pool) return (await pool.query('SELECT id, email, request_id, filename, mime, size, created_at FROM client_documents WHERE email = $1 ORDER BY created_at DESC', [email])).rows.map(documentMeta)
  return memory.documents.filter((row) => row.email === email).map(documentMeta).reverse()
}

async function findDocument(pool, id) {
  if (pool) return (await pool.query('SELECT * FROM client_documents WHERE id::text = $1', [String(id)])).rows[0] ?? null
  return memory.documents.find((row) => String(row.id) === String(id)) ?? null
}

async function insertDocument(pool, data) {
  if (pool) {
    const result = await pool.query('INSERT INTO client_documents (email, request_id, filename, mime, size, content) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, email, request_id, filename, mime, size, created_at', [data.email, data.requestId, data.filename, data.mime, data.content.length, data.content])
    return documentMeta(result.rows[0])
  }
  const row = { id: memory.nextDocumentId++, email: data.email, request_id: data.requestId, filename: data.filename, mime: data.mime, size: data.content.length, content: data.content, created_at: new Date().toISOString() }
  memory.documents.push(row)
  return documentMeta(row)
}

async function deleteDocument(pool, id) {
  if (pool) return (await pool.query('DELETE FROM client_documents WHERE id::text = $1', [String(id)])).rowCount > 0
  const index = memory.documents.findIndex((row) => String(row.id) === String(id))
  if (index < 0) return false
  memory.documents.splice(index, 1)
  return true
}

function sendFile(res, filename, mime, content) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  res.setHeader('Content-Type', mime)
  res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`)
  res.setHeader('Cache-Control', 'no-store')
  res.send(Buffer.from(content))
}

// ---------- messages ----------

const messageView = (row) => ({ id: row.id, author: row.author, body: row.body, read_at: iso(row.read_at), created_at: iso(row.created_at) })

async function listMessages(pool, email) {
  if (pool) return (await pool.query('SELECT id, author, body, read_at, created_at FROM client_messages WHERE email = $1 ORDER BY created_at ASC LIMIT 500', [email])).rows.map(messageView)
  return memory.messages.filter((row) => row.email === email).map(messageView)
}

async function insertMessage(pool, email, author, body) {
  if (pool) return messageView((await pool.query('INSERT INTO client_messages (email, author, body) VALUES ($1, $2, $3) RETURNING id, author, body, read_at, created_at', [email, author, body])).rows[0])
  const row = { id: memory.nextMessageId++, email, author, body, read_at: null, created_at: new Date().toISOString() }
  memory.messages.push(row)
  return messageView(row)
}

// Marks as read the messages written by the other side.
async function markRead(pool, email, author) {
  if (pool) {
    await pool.query('UPDATE client_messages SET read_at = NOW() WHERE email = $1 AND author = $2 AND read_at IS NULL', [email, author])
    return
  }
  for (const row of memory.messages) if (row.email === email && row.author === author && !row.read_at) row.read_at = new Date().toISOString()
}

async function listThreads(pool) {
  if (pool) {
    const result = await pool.query(`
      SELECT email, MAX(created_at) AS last_at,
        COUNT(*) FILTER (WHERE author = 'client' AND read_at IS NULL)::int AS unread,
        (ARRAY_AGG(body ORDER BY created_at DESC))[1] AS last_body,
        (ARRAY_AGG(author ORDER BY created_at DESC))[1] AS last_author
      FROM client_messages GROUP BY email ORDER BY last_at DESC LIMIT 300`)
    return result.rows.map((row) => ({ ...row, last_at: iso(row.last_at) }))
  }
  const threads = new Map()
  for (const row of memory.messages) {
    const thread = threads.get(row.email) ?? { email: row.email, unread: 0 }
    Object.assign(thread, { last_at: row.created_at, last_body: row.body, last_author: row.author })
    if (row.author === 'client' && !row.read_at) thread.unread += 1
    threads.set(row.email, thread)
  }
  return [...threads.values()].sort((a, b) => b.last_at.localeCompare(a.last_at))
}

const readBody = (value) => (typeof value === 'string' ? value.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '')

async function eraseClientData(pool, email) {
  if (pool) {
    const docs = await pool.query('DELETE FROM client_documents WHERE email = $1', [email])
    const messages = await pool.query('DELETE FROM client_messages WHERE email = $1', [email])
    return { documents: docs.rowCount, messages: messages.rowCount }
  }
  const before = { documents: memory.documents.length, messages: memory.messages.length }
  memory.documents = memory.documents.filter((row) => row.email !== email)
  memory.messages = memory.messages.filter((row) => row.email !== email)
  return { documents: before.documents - memory.documents.length, messages: before.messages - memory.messages.length }
}

// ---------- routes ----------

function registerClientArea(app, deps) {
  const { requireAdmin, requireClient, getPool, createSharedLimiter, listRequestsOf, deleteRequestsOf, buildProjectPdf, appointments, loadSettings } = deps
  const messageLimiter = createSharedLimiter('client-message', 20, 60 * 60 * 1000)

  const requestView = (row) => {
    const kind = row.insights?.kind ?? (row.project_data ? 'project' : 'message')
    return {
      id: row.id,
      kind,
      title: kind === 'project' ? (row.insights?.projectName || row.insights?.activity || row.insights?.pathLabel || 'Projet') : 'Message',
      status: row.status,
      statusLabel: CLIENT_STATUS[row.status] ?? row.status,
      created_at: iso(row.created_at),
      updated_at: iso(row.updated_at ?? row.created_at),
      steps: (row.history ?? []).filter((entry) => entry.type === 'status').map((entry) => ({ at: entry.at, status: entry.to, label: CLIENT_STATUS[entry.to] ?? entry.to })),
    }
  }

  // A Google account with no request and no appointment under its address is not a client yet: it can look, not write.
  async function isKnownClient(pool, email) {
    if ((await listRequestsOf(email)).length) return true
    return (await appointments.listAppointments(pool, { email })).length > 0
  }

  // ----- client -----

  app.get('/api/client/overview', requireClient, async (req, res) => {
    const pool = getPool()
    const email = req.clientEmail
    const { availability } = await loadSettings(pool)
    const requests = await listRequestsOf(email)
    const ownAppointments = await appointments.listAppointments(pool, { email })
    res.json({
      email,
      known: requests.length > 0 || ownAppointments.length > 0,
      requests: requests.map(requestView),
      appointments: ownAppointments.map((row) => appointments.clientView(row, availability)),
      documents: (await listDocuments(pool, email)).map(({ email: _email, ...meta }) => meta),
      messages: await listMessages(pool, email),
    })
  })

  app.get('/api/client/documents/:id', requireClient, async (req, res) => {
    const row = await findDocument(getPool(), req.params.id)
    if (!row || row.email !== req.clientEmail) {
      res.status(404).json({ message: 'Document introuvable.' })
      return
    }
    sendFile(res, row.filename, row.mime, row.content)
  })

  app.get('/api/client/requests/:id/pdf', requireClient, async (req, res) => {
    const row = (await listRequestsOf(req.clientEmail)).find((item) => String(item.id) === req.params.id)
    if (!row || !row.project_data) {
      res.status(404).json({ message: 'Demande introuvable.' })
      return
    }
    sendFile(res, `recap-projet-${row.id}.pdf`, 'application/pdf', await buildProjectPdf(row))
  })

  app.post('/api/client/messages', requireClient, async (req, res) => {
    const pool = getPool()
    const email = req.clientEmail
    const body = readBody(req.body?.body)
    if (body.length < 1 || body.length > 5000) {
      res.status(400).json({ message: 'Le message doit contenir entre 1 et 5000 caracteres.' })
      return
    }
    if (!(await isKnownClient(pool, email))) {
      res.status(403).json({ message: 'Faites d’abord une demande ou prenez rendez-vous avec cette adresse.' })
      return
    }
    if (!(await messageLimiter(pool, email))) {
      res.status(429).json({ message: 'Trop de messages. Reessaie plus tard.' })
      return
    }
    const message = await insertMessage(pool, email, 'client', body)
    await mail.sendOwnerMail({ subject: `Nouveau message de ${email}`, text: `${body}\n\nRépondre depuis l’admin : ${mail.siteUrl()}/admin`, replyTo: email })
    res.status(201).json({ item: message })
  })

  app.post('/api/client/messages/read', requireClient, async (req, res) => {
    await markRead(getPool(), req.clientEmail, 'owner')
    res.status(204).end()
  })

  // ----- owner -----

  const emailParam = (req, res) => {
    const email = normalizeEmail(req.query?.email ?? req.body?.email)
    if (!validEmail(email)) {
      res.status(400).json({ message: 'Email invalide.' })
      return null
    }
    return email
  }

  app.get('/api/admin/threads', requireAdmin, async (_req, res) => {
    res.json({ items: await listThreads(getPool()) })
  })

  app.get('/api/admin/client', requireAdmin, async (req, res) => {
    const email = emailParam(req, res)
    if (!email) return
    const pool = getPool()
    if (req.query?.markRead !== 'false') await markRead(pool, email, 'client')
    res.json({
      email,
      appointments: await appointments.listAppointments(pool, { email }),
      documents: await listDocuments(pool, email),
      messages: await listMessages(pool, email),
    })
  })

  app.post('/api/admin/messages', requireAdmin, async (req, res) => {
    const email = emailParam(req, res)
    if (!email) return
    const body = readBody(req.body?.body)
    if (body.length < 1 || body.length > 5000) {
      res.status(400).json({ message: 'Le message doit contenir entre 1 et 5000 caracteres.' })
      return
    }
    const message = await insertMessage(getPool(), email, 'owner', body)
    const emailed = req.body?.notify === false ? false : await mail.sendClientMail({
      to: email,
      subject: 'Nouveau message de William Mahi',
      text: `Bonjour,\n\nVous avez un nouveau message :\n\n${body}\n\nRépondre depuis votre espace client : ${mail.siteUrl()}/espace-client\n\nWilliam Mahi`,
    })
    res.status(201).json({ item: message, emailed })
  })

  app.post('/api/admin/documents', requireAdmin, async (req, res) => {
    const email = emailParam(req, res)
    if (!email) return
    const requestId = req.body?.requestId ?? null
    if (requestId !== null && !Number.isInteger(requestId)) {
      res.status(400).json({ message: 'Demande invalide.' })
      return
    }
    const file = readDocument(req.body?.filename, req.body?.data)
    if (file.error) {
      res.status(400).json({ message: file.error })
      return
    }
    const item = await insertDocument(getPool(), { email, requestId, ...file })
    const emailed = req.body?.notify === false ? false : await mail.sendClientMail({
      to: email,
      subject: 'Un nouveau document vous attend',
      text: `Bonjour,\n\nJ’ai déposé un document dans votre espace client : ${file.filename}\n\nLe consulter : ${mail.siteUrl()}/espace-client\n\nWilliam Mahi`,
    })
    res.status(201).json({ item, emailed })
  })

  app.get('/api/admin/documents/:id', requireAdmin, async (req, res) => {
    const row = await findDocument(getPool(), req.params.id)
    if (!row) {
      res.status(404).json({ message: 'Document introuvable.' })
      return
    }
    sendFile(res, row.filename, row.mime, row.content)
  })

  app.delete('/api/admin/documents/:id', requireAdmin, async (req, res) => {
    if (!(await deleteDocument(getPool(), req.params.id))) {
      res.status(404).json({ message: 'Document introuvable.' })
      return
    }
    res.status(204).end()
  })

  // Right to erasure: removes everything tied to one address (requests, appointments, documents, messages).
  app.delete('/api/admin/client', requireAdmin, async (req, res) => {
    const email = emailParam(req, res)
    if (!email) return
    const pool = getPool()
    const erased = await eraseClientData(pool, email)
    res.json({ ...erased, appointments: await appointments.deleteAppointmentsOf(pool, email), requests: await deleteRequestsOf(email) })
  })
}

module.exports = { initClientTables, registerClientArea, readDocument, cleanFilename, CLIENT_STATUS, MAX_DOCUMENT_BYTES }
