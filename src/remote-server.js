// Remote control: the real control window, running in a phone's browser.
//
// The phone is served the very same control.html, control.css and
// control-renderer.js the desktop window uses. The only thing swapped out is
// the window.api bridge: in Electron it is contextBridge over IPC, here it is
// remote-shim.js talking HTTP to this server, which replays the calls into the
// same ipcMain handlers. So the UI code does not know the difference and does
// not need a mobile copy that would drift out of step.
//
// Nothing listens until the GM turns Remote on, and every request needs the
// token from the QR code.

const http = require('http')
const fs   = require('fs')
const os   = require('os')
const path = require('path')
const crypto = require('crypto')

const SRC   = __dirname
const PORT  = 8710          // first choice; we walk upwards if it is taken
const TRIES = 12

let server   = null
let token    = null
let clients  = []           // open SSE responses
let onSend   = null         // (channel, data) => void
let onInvoke = null         // (channel, args) => Promise<any>

// Folders the app itself has read pictures from. /file serves nothing else,
// so the token does not turn into a read-anything hole on the GM's machine.
const allowedRoots = new Set()

function allowRoot(dir) {
  if (typeof dir === 'string' && dir) allowedRoots.add(path.resolve(dir))
}

function isAllowed(file) {
  const f = path.resolve(file)
  if (!/\.(png|jpe?g|gif|webp|bmp|mp3|wav|ogg|m4a)$/i.test(f)) return false
  for (const root of allowedRoots) {
    const rel = path.relative(root, f)
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return true
  }
  return false
}

function lanAddress() {
  const nets = os.networkInterfaces()
  const candidates = []
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family !== 'IPv4' && ni.family !== 4) continue
      if (ni.internal) continue
      candidates.push(ni.address)
    }
  }
  // Ordinary home/venue LANs first; a 169.254 link-local is a last resort.
  candidates.sort((a, b) => {
    const score = ip => (ip.startsWith('169.254') ? 2 : 0) + (ip.startsWith('172.') ? 1 : 0)
    return score(a) - score(b)
  })
  return candidates[0] || '127.0.0.1'
}

// ── request helpers ───────────────────────────────────────────────────────

function tokenOf(req, url) {
  const q = url.searchParams.get('t')
  if (q) return q
  const cookie = req.headers.cookie || ''
  const m = /(?:^|;\s*)ert=([^;]+)/.exec(cookie)
  return m ? decodeURIComponent(m[1]) : null
}

function authed(req, url) {
  const given = tokenOf(req, url)
  if (!given || !token) return false
  const a = Buffer.from(given), b = Buffer.from(token)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function send(res, status, type, body, extraHeaders) {
  res.writeHead(status, Object.assign({
    'Content-Type': type,
    'Cache-Control': 'no-store',
    // The page is only ever this app's own; stop anything else embedding it.
    'X-Content-Type-Options': 'nosniff'
  }, extraHeaders || {}))
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    // Whole letters only: a path with an umlaut can be cut in two between
    // one piece of the request and the next.
    req.setEncoding('utf8')
    req.on('data', c => {
      data += c
      // A drawing on a large PNG is well past 8 MB once it is base64.
      if (data.length > 48 * 1024 * 1024) { reject(new Error('body too large')); req.destroy() }
    })
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}) } catch (e) { reject(e) }
    })
    req.on('error', reject)
  })
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.png':  'image/png',  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif':  'image/gif',  '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.mp3':  'audio/mpeg', '.wav': 'audio/wav',  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4'
}

// control.html and annotate.html are written for Electron's folder layout and
// load the shim nowhere. Rewrite their asset paths and slip the shim in ahead
// of the renderer, so the file on disk stays the single source of truth.
function pageWithShim(file) {
  let html = fs.readFileSync(file, 'utf8')
  html = html.replace(/\.\.\/styles\//g, '/styles/')
             .replace(/\.\.\/renderer\//g, '/renderer/')
  // These pages were only ever Electron windows, so they carry no viewport
  // tag. Without one a phone lays the page out at about 980px and zooms the
  // whole thing out: unreadably small, and fixed positioning stops lining up
  // with the screen. Add it on the way out rather than in the file, which the
  // desktop windows would not benefit from.
  if (!/name=["']viewport["']/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i,
      '<head$1>\n  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">')
  }
  html = html.replace(/<script src="\/renderer\//,
                      '<script src="/remote-shim.js"></script>\n<script src="/renderer/')
  return html
}

// ── the server ────────────────────────────────────────────────────────────

function handle(req, res) {
  const url = new URL(req.url, 'http://localhost')
  const p = url.pathname

  if (!authed(req, url)) return send(res, 403, 'text/plain', 'Wrong or missing key.')

  // Landing: hand over the cookie so the page's own asset requests pass.
  if (p === '/' || p === '/control' || p === '/control.html') {
    return send(res, 200, MIME['.html'], pageWithShim(path.join(SRC, 'windows', 'control.html')), {
      'Set-Cookie': `ert=${encodeURIComponent(token)}; Path=/; SameSite=Strict; Max-Age=86400`
    })
  }
  if (p === '/annotate.html') {
    return send(res, 200, MIME['.html'], pageWithShim(path.join(SRC, 'windows', 'annotate.html')))
  }
  if (p === '/remote-shim.js') {
    return send(res, 200, MIME['.js'], fs.readFileSync(path.join(SRC, 'renderer', 'remote-shim.js')))
  }

  // The app's own stylesheets and renderers, straight off disk.
  if (p.startsWith('/styles/') || p.startsWith('/renderer/')) {
    const file = path.join(SRC, p.replace(/^\//, ''))
    if (path.relative(SRC, file).startsWith('..')) return send(res, 403, 'text/plain', 'no')
    if (!fs.existsSync(file)) return send(res, 404, 'text/plain', 'not found')
    return send(res, 200, MIME[path.extname(file)] || 'application/octet-stream',
                fs.readFileSync(file))
  }

  // A picture or sound from a folder the app has actually read.
  if (p === '/file') {
    const f = url.searchParams.get('p') || ''
    if (!isAllowed(f)) return send(res, 403, 'text/plain', 'not shared')
    if (!fs.existsSync(f)) return send(res, 404, 'text/plain', 'not found')
    return send(res, 200, MIME[path.extname(f).toLowerCase()] || 'application/octet-stream',
                fs.readFileSync(f))
  }

  // Everything the app pushes at the control window, streamed to the phone.
  if (p === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
    res.write(': connected\n\n')
    clients.push(res)
    const ping = setInterval(() => { try { res.write(': ping\n\n') } catch {} }, 25000)
    req.on('close', () => {
      clearInterval(ping)
      clients = clients.filter(c => c !== res)
    })
    return
  }

  if (req.method === 'POST' && (p === '/send' || p === '/invoke')) {
    return readBody(req).then(async body => {
      const channel = String(body.channel || '')
      if (p === '/send') {
        onSend && onSend(channel, body.data)
        return send(res, 200, 'application/json', '{"ok":true}')
      }
      try {
        const result = await onInvoke(channel, body.args || [])
        send(res, 200, 'application/json', JSON.stringify({ ok: true, result }))
      } catch (err) {
        send(res, 200, 'application/json', JSON.stringify({ ok: false, error: String(err && err.message || err) }))
      }
    }).catch(() => send(res, 400, 'text/plain', 'bad request'))
  }

  send(res, 404, 'text/plain', 'not found')
}

function listen(port, attempt) {
  return new Promise((resolve, reject) => {
    const s = http.createServer(handle)
    s.on('error', err => {
      if (err.code === 'EADDRINUSE' && attempt < TRIES) resolve(listen(port + 1, attempt + 1))
      else reject(err)
    })
    s.listen(port, '0.0.0.0', () => resolve(s))
  })
}

async function start(handlers) {
  if (server) return info()
  onSend   = handlers.onSend
  onInvoke = handlers.onInvoke
  token    = crypto.randomBytes(16).toString('hex')
  server   = await listen(PORT, 0)
  return info()
}

function stop() {
  clients.forEach(c => { try { c.end() } catch {} })
  clients = []
  if (server) { try { server.close() } catch {} }
  server = null
  token  = null
}

function broadcast(channel, data) {
  if (!clients.length) return
  let payload
  try { payload = JSON.stringify({ channel, data }) }
  catch { return }                       // non-cloneable payloads are desktop-only
  const frame = `data: ${payload}\n\n`
  clients.forEach(c => { try { c.write(frame) } catch {} })
}

function info() {
  if (!server) return { running: false }
  const port = server.address().port
  return {
    running: true,
    port,
    token,
    url: `http://${lanAddress()}:${port}/?t=${token}`,
    clients: clients.length
  }
}

module.exports = { start, stop, broadcast, info, allowRoot, isRunning: () => !!server }
