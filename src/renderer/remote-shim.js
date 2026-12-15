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
      post('/send', { channel, data }).catch(err => console.error('[remote] send', channel, err))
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
    let payload
    try { payload = await window.api.invoke('annotate-payload', data) }
    catch (err) { payload = null }
    if (!payload) {
      alert('That file could not be read as a picture (PNG, JPG, GIF, WEBP or BMP).')
      return
    }
    document.querySelectorAll('.ert-editor-overlay').forEach(el => el.remove())

    const host = document.createElement('div')
    host.className = 'ert-editor-overlay'
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#14141c'
    const frame = document.createElement('iframe')
    frame.setAttribute('title', 'Draw on hint')
    frame.style.cssText = 'width:100%;height:100%;border:0;display:block'
    frame.src = withToken('/annotate.html')
    frame.addEventListener('load', () => {
      frame.contentWindow.postMessage({ ertAnnotateInit: payload }, location.origin)
    })
    host.appendChild(frame)
    document.body.appendChild(host)
  }

  window.addEventListener('message', ev => {
    if (ev.origin !== location.origin || !ev.data) return
    if (ev.data.ertAnnotateInit && IN_FRAME) dispatch('annotate-init', ev.data.ertAnnotateInit)
    if (ev.data.ertClose && !IN_FRAME) {
      document.querySelectorAll('.ert-editor-overlay').forEach(el => el.remove())
    }
  })

  if (IN_FRAME) {
    // annotate-renderer.js closes itself with window.close(), which a frame
    // cannot do. Tell the page holding it to take the overlay away instead.
    window.close = () => parent.postMessage({ ertClose: true }, location.origin)
  }

  // ── touch stands in for the drag ────────────────────────────────────────
  // Phone browsers fire no HTML5 drag events at all, so dragging a picture
  // into the draw box is impossible there. A long press on a picture does
  // the same job: it builds the drag the box is waiting for and hands it
  // over, so the room is worked out exactly as it is on the desktop.
  if (!IN_FRAME && 'ontouchstart' in window) {
    let timer = null, startY = 0, startX = 0

    const cancel = () => { clearTimeout(timer); timer = null }

    document.addEventListener('touchstart', ev => {
      const thumb = ev.target.closest && ev.target.closest('.hint-thumb')
      if (!thumb || !thumb.dataset.src) return
      startX = ev.touches[0].clientX
      startY = ev.touches[0].clientY
      timer = setTimeout(() => {
        timer = null
        thumb.classList.add('ert-longpress')
        setTimeout(() => thumb.classList.remove('ert-longpress'), 400)
        if (navigator.vibrate) navigator.vibrate(18)
        dropOnEditor(thumb)
      }, 500)
    }, { passive: true })

    document.addEventListener('touchmove', ev => {
      if (!timer) return
      const t = ev.touches[0]
      if (Math.abs(t.clientX - startX) > 12 || Math.abs(t.clientY - startY) > 12) cancel()
    }, { passive: true })

    document.addEventListener('touchend', cancel, { passive: true })
    document.addEventListener('touchcancel', cancel, { passive: true })

    function dropOnEditor(thumb) {
      const box = document.querySelector('.annotate-drop')
      if (!box) return
      const dt = new DataTransfer()
      dt.setData('text/er-timer-image', window.ertToLocalPath(thumb.dataset.src))
      box.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    }

    // A long press would otherwise also pop the browser's own image menu.
    document.addEventListener('contextmenu', ev => {
      if (ev.target.closest && ev.target.closest('.hint-thumb')) ev.preventDefault()
    })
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
