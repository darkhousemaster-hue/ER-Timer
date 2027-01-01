// Stands in for preload.js when the control window runs in a phone browser.
//
// control-renderer.js is loaded here unchanged, so everything it needs from
// Electron has to exist by the time it runs: window.api with the same five
// methods, pictures it asks for by file path, and a draw editor that is a
// second window on the desktop but has to be an overlay on a phone.

(function () {
  'use strict'

  const TOKEN = new URLSearchParams(location.search).get('t')
             || (document.cookie.match(/(?:^|;\s*)ert=([^;]+)/) || [])[1]
             || ''
  const withToken = p => p + (p.indexOf('?') >= 0 ? '&' : '?') + 't=' + encodeURIComponent(TOKEN)
  const IN_FRAME  = window.parent !== window

  // Lets the shared renderer hide the bits that only make sense on the desktop.
  window.ERT_REMOTE = true

  const listeners = {}
  let sendQueue = Promise.resolve()
  function dispatch(channel, data) {
    (listeners[channel] || []).forEach(cb => {
      try { cb(data) } catch (err) { console.error('[remote]', channel, err) }
    })
  }

  async function post(route, body) {
    const res = await fetch(withToken(route), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    if (!res.ok) throw new Error('remote ' + res.status)
    return res.json()
  }

  // ── the bridge the renderer expects ─────────────────────────────────────
  window.api = {
    send (channel, data) {
      // The draw editor is a window on the desktop. Here it has to stay
      // inside this page, so this one channel never reaches the server.
      if (channel === 'open-annotate') return openEditor(data)
      // Manager mode on this phone is about the editor on this phone, and not
      // about one that happens to be open on the timer computer.
      if (channel === 'annotate-manager') {
        document.querySelectorAll('.ert-editor-overlay iframe').forEach(f =>
          f.contentWindow.postMessage({ ertManager: !!data }, location.origin))
        return
      }
      // The draw editor sends its finished picture and closes itself in the
      // same breath. Here it is a frame inside this page, and closing it
      // destroys the request along with it, so the drawing never arrived.
      // Hand it to the page instead, which is not going anywhere.
      if (IN_FRAME) return parent.postMessage({ ertRelay: { channel, data } }, location.origin)
      // Order matters and these are separate HTTP requests, which can land in
      // either order. Changing the time sends pause then start: if start got
      // there first it was ignored for already running, then pause stopped
      // the clock, and the game sat frozen at the new time. Queue them.
      sendQueue = sendQueue
        .then(() => post('/send', { channel, data }))
        .catch(err => console.error('[remote] send', channel, err))
    },
    async invoke (channel) {
      const args = Array.prototype.slice.call(arguments, 1)
      const r = await post('/invoke', { channel, args })
      if (!r.ok) throw new Error(r.error || 'remote invoke failed')
      return r.result
    },
    on (channel, cb) { (listeners[channel] = listeners[channel] || []).push(cb) },
    off (channel) { delete listeners[channel] },
    getVersion () { return window.api.invoke('get-app-version') }
  }

  // ── room for the gallery on a narrow screen ─────────────────────────────
  // The desktop window never scrolls: body is 100vh and the picture gallery
  // takes whatever height is left over. On a phone that leaves it a strip
  // barely one thumbnail tall. Let the whole page scroll instead, which is
  // what a phone expects anyway, and the gallery gets its full length.
  const layoutCss = document.createElement('style')
  layoutCss.textContent = `
    @media (max-width: 560px) {
      body { height: auto; min-height: 100vh; }
      .hint-pic-area { overflow: visible; }
      .phases-scroll { overflow-y: visible; min-height: 0; }
    }
  `
  document.addEventListener('DOMContentLoaded', () => document.head.appendChild(layoutCss))
  if (document.head) document.head.appendChild(layoutCss)

  // ── pictures ────────────────────────────────────────────────────────────
  // The renderer builds 'file:///' + path, which means nothing to a phone.
  // Patching the src setter catches every one of them without the renderer
  // needing a browser-specific branch.
  function toRemoteUrl(value) {
    if (typeof value !== 'string' || !/^file:\/\//i.test(value)) return value
    let p = value.replace(/^file:\/\//i, '').replace(/^\/+/, '/')
    try { p = decodeURIComponent(p) } catch (e) { /* already plain */ }
    if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1)          // /C:/pics -> C:/pics
    return withToken('/file?p=' + encodeURIComponent(p))
  }
  window.ertToLocalPath = function (fileUrl) {
    let p = String(fileUrl).replace(/^file:\/\//i, '').replace(/^\/+/, '/')
    try { p = decodeURIComponent(p) } catch (e) { /* already plain */ }
    if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1)
    return p
  }

  const srcProp = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true,
    enumerable: srcProp.enumerable,
    get () { return srcProp.get.call(this) },
    set (v) { srcProp.set.call(this, toRemoteUrl(v)) }
  })
  const setAttribute = Element.prototype.setAttribute
  Element.prototype.setAttribute = function (name, value) {
    if (name === 'src') value = toRemoteUrl(value)
    return setAttribute.call(this, name, value)
  }

  // ── draw editor as an overlay ───────────────────────────────────────────
  async function openEditor(data) {
    document.querySelectorAll('.ert-editor-overlay').forEach(el => el.remove())

    // Put the overlay up before asking for the picture. Reading a big hint
    // and sending it over wifi takes a moment, and a GM who sees nothing at
    // all assumes the drop did not work and tries again.
    const host = document.createElement('div')
    host.className = 'ert-editor-overlay'
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#14141c;' +
      'display:flex;align-items:center;justify-content:center;'
    const note = document.createElement('div')
    note.style.cssText = 'color:#cfd3dc;font:600 14px/1.5 system-ui,sans-serif;' +
      'text-align:center;padding:24px;max-width:300px;'
    note.textContent = 'Opening the picture\u2026'
    host.appendChild(note)
    document.body.appendChild(host)

    const fail = msg => {
      note.innerHTML = ''
      const p1 = document.createElement('p')
      p1.style.cssText = 'margin:0 0 16px'
      p1.textContent = msg
      const close = document.createElement('button')
      close.textContent = 'Close'
      close.style.cssText = 'padding:9px 20px;border:0;border-radius:8px;' +
        'background:#2b2b3c;color:#fff;font:600 13px system-ui;cursor:pointer'
      close.onclick = () => host.remove()
      note.appendChild(p1); note.appendChild(close)
    }

    let payload
    try { payload = await window.api.invoke('annotate-payload', data) }
    catch (err) { return fail('Could not reach the timer: ' + (err && err.message || err)) }
    if (!payload) return fail('That file could not be read as a picture (PNG, JPG, GIF, WEBP or BMP).')

    const frame = document.createElement('iframe')
    frame.setAttribute('title', 'Draw on hint')
    frame.style.cssText = 'width:100%;height:100%;border:0;display:block'
    frame.addEventListener('load', () => {
      frame.contentWindow.postMessage({ ertAnnotateInit: payload }, location.origin)
    })
    host.style.display = 'block'
    note.remove()
    host.appendChild(frame)
    frame.src = withToken('/annotate.html')
  }

  window.addEventListener('message', ev => {
    if (ev.origin !== location.origin || !ev.data) return
    if (ev.data.ertAnnotateInit && IN_FRAME) dispatch('annotate-init', ev.data.ertAnnotateInit)
    if (ev.data.ertManager !== undefined && IN_FRAME) dispatch('annotate-manager', ev.data.ertManager)
    // Something the editor wanted sent before it closed. Send it from here,
    // where the request will live long enough to arrive.
    if (ev.data.ertRelay && !IN_FRAME) {
      const { channel, data } = ev.data.ertRelay
      if (channel && channel !== 'open-annotate') window.api.send(channel, data)
    }
    if (ev.data.ertClose && !IN_FRAME) {
      document.querySelectorAll('.ert-editor-overlay').forEach(el => el.remove())
    }
  })

  if (IN_FRAME) {
    // annotate-renderer.js closes itself with window.close(), which a frame
    // cannot do. Tell the page holding it to take the overlay away instead.
    window.close = () => parent.postMessage({ ertClose: true }, location.origin)
  }

  // ── dragging a picture with a finger ────────────────────────────────────
  // Phone browsers fire no HTML5 drag events at all, so the drag the draw box
  // listens for has to be built by hand. Hold a picture until it lifts, drag
  // it, let go over the box. The box pins itself to the top while a drag is
  // running, so it is always reachable even from far down a long gallery.
  if (!IN_FRAME && 'ontouchstart' in window) {
    const HOLD = 320          // how long to hold before the picture lifts
    const SLOP = 12           // finger wobble that still counts as holding still
    let holdTimer = null, dragging = false, ghost = null, source = null
    let startX = 0, startY = 0

    const style = document.createElement('style')
    style.textContent = `
      .hint-thumb {
        -webkit-touch-callout: none;   /* no iOS "save image" sheet on a hold */
        -webkit-user-select: none; user-select: none;
      }
      .ert-drag-ghost {
        position: fixed; width: 92px; height: 92px; object-fit: cover;
        border-radius: 10px; pointer-events: none; z-index: 2147483000;
        transform: translate(-50%, -50%); opacity: .88;
        box-shadow: 0 12px 28px rgba(0,0,0,.45); border: 2px solid #fff;
      }
      .ert-dragging { overflow: hidden; }
      .ert-dragging .annotate-drop {
        position: fixed; top: 8px; left: 8px; right: 8px;
        z-index: 2147482000; margin: 0;
        box-shadow: 0 10px 30px rgba(0,0,0,.35);
      }
    `
    document.head.appendChild(style)

    const boxes = () => Array.from(document.querySelectorAll('.annotate-drop'))
    const boxUnder = (x, y) => boxes().find(b => {
      const r = b.getBoundingClientRect()
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
    }) || null

    function lift(thumb, x, y) {
      dragging = true
      source   = thumb
      document.documentElement.classList.add('ert-dragging')
      ghost = document.createElement('img')
      ghost.className = 'ert-drag-ghost'
      ghost.src = thumb.currentSrc || thumb.getAttribute('src')
      document.body.appendChild(ghost)
      place(x, y)
      if (navigator.vibrate) navigator.vibrate(18)
    }

    function place(x, y) {
      if (ghost) { ghost.style.left = x + 'px'; ghost.style.top = y + 'px' }
      const over = boxUnder(x, y)
      boxes().forEach(b => b.classList.toggle('drag-over', b === over))
    }

    function cleanup() {
      clearTimeout(holdTimer); holdTimer = null
      if (ghost) { ghost.remove(); ghost = null }
      dragging = false
      document.documentElement.classList.remove('ert-dragging')
      boxes().forEach(b => b.classList.remove('drag-over'))
    }

    function drop(x, y) {
      const box = dragging ? boxUnder(x, y) : null
      const thumb = source
      cleanup()
      source = null
      if (!box || !thumb) return
      // Call the app directly rather than building a drag event for it.
      // Phone browsers have no drag-and-drop, so a hand-made DragEvent
      // carrying a DataTransfer is not something they handle dependably,
      // and a silent nothing is what the GM sees when it is not.
      const p = thumb.dataset.path || window.ertToLocalPath(thumb.dataset.src || '')
      if (!p) return
      if (typeof window.openDrawEditorFor === 'function') {
        window.openDrawEditorFor(p, true, thumb.dataset.riddle)
      } else {
        // Older page, no direct way in: fall back to the drag event.
        try {
          const dt = new DataTransfer()
          dt.setData('text/er-timer-image', p)
          box.dispatchEvent(new DragEvent('drop', {
            dataTransfer: dt, bubbles: true, cancelable: true
          }))
        } catch (err) { console.error('[remote] drop failed', err) }
      }
    }

    document.addEventListener('touchstart', ev => {
      if (dragging) return
      const el = ev.target.closest && ev.target.closest('.hint-thumb, .hint-thumb-wrap')
      const thumb = !el ? null
        : el.classList.contains('hint-thumb') ? el : el.querySelector('.hint-thumb')
      if (!thumb || !thumb.dataset.src) return
      const t = ev.touches[0]
      startX = t.clientX; startY = t.clientY
      holdTimer = setTimeout(() => { holdTimer = null; lift(thumb, startX, startY) }, HOLD)
    }, { passive: true })

    // Not passive: once a picture is in the air the page must stop scrolling
    // under it, and that needs preventDefault.
    document.addEventListener('touchmove', ev => {
      const t = ev.touches[0]
      if (!t) return
      if (dragging) { ev.preventDefault(); place(t.clientX, t.clientY); return }
      if (holdTimer && (Math.abs(t.clientX - startX) > SLOP ||
                        Math.abs(t.clientY - startY) > SLOP)) {
        clearTimeout(holdTimer); holdTimer = null   // they are scrolling, not holding
      }
    }, { passive: false })

    document.addEventListener('touchend', ev => {
      const t = ev.changedTouches && ev.changedTouches[0]
      if (dragging && t) drop(t.clientX, t.clientY)
      else cleanup()
    }, { passive: true })

    document.addEventListener('touchcancel', cleanup, { passive: true })

    // A hold would otherwise also pop the browser's own image menu.
    document.addEventListener('contextmenu', ev => {
      if (ev.target.closest && ev.target.closest('.hint-thumb')) ev.preventDefault()
    })

    // The box says "Drag a picture here", which on a phone needs saying how.
    document.addEventListener('DOMContentLoaded', labelBoxes)
    labelBoxes()
    function labelBoxes() {
      boxes().forEach(b => {
        const small = b.querySelector('small')
        if (small && !small.dataset.ertTouch) {
          small.dataset.ertTouch = '1'
          small.textContent = 'Hold a picture, then drag it here'
        }
      })
    }
  }

  // ── everything the app pushes at the control window ──────────────────────
  if (!IN_FRAME) {
    let stream = null
    const connect = () => {
      stream = new EventSource(withToken('/events'))
      stream.onmessage = ev => {
        let msg
        try { msg = JSON.parse(ev.data) } catch (e) { return }
        dispatch(msg.channel, msg.data)
      }
      // A phone sleeps, loses wifi, changes cell. Reconnect quietly.
      stream.onerror = () => {
        stream.close()
        setTimeout(connect, 2000)
      }
    }
    connect()
  }
})()
