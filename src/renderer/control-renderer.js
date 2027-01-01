// ════════════════════════════════════════════════════════
// STATE
// ════════════════════════════════════════════════════════
let state = {
  digits:        ['6','0','0','0'],  // live countdown digits
  resetDigits:   ['6','0','0','0'],  // what Reset returns to (set in settings)
  timerRunning:  false,
  twoRooms:      false,
  managerMode:   false,
  rooms: [
    { currentTextHint: '', currentImageHint: '', phases: [], hintSoundOn: true },
    { currentTextHint: '', currentImageHint: '', phases: [], hintSoundOn: true },
  ],
  presets: [],
  activePresetIndex: null,
  numberFolders: [],
  managerPassword: '',      // empty = not set yet
  roomNames: ['Room 1', 'Room 2'],
  // Machine preference, deliberately outside `settings` so switching a
  // style preset never changes where the control window opens.
  rememberWindowPos: true,
  // One picture-hint gallery for both rooms. Each phase carries `room`,
  // which decides the screen its pictures go to when 2 rooms are open.
  phases: [],
  settings: {
    imageMode:       false,
    activeNumFolder: '',
    fontFamily:      'Courier New',
    timerColor:      '#ffffff',
    bgImage:         '',
    hintSound:         '',
    gameoverSound:     '',
    countdownSound:    '',
    countdownTrigger:  0,
    audioDeviceIds:    [[], []],  // [room0 deviceIds, room1 deviceIds]
    displayIndex:      [0, 1],    // primary screen per room
    displayMirrors:    [[], []],  // all selected screens per room
    timerLayout:       null,      // saved digit positions { d0:{left,top}, ... }
    numberSize:        1.0,       // scale multiplier for digit images
    hintTimeoutEnabled: false,    // auto-hide hints after N seconds
    hintTimeout:        10,       // seconds
  }
}

// ════════════════════════════════════════════════════════
// PATH HELPERS — store relative paths, resolve at runtime
// This makes the app portable across PCs
// ════════════════════════════════════════════════════════
let userDataPath = ''

async function initPaths() {
  userDataPath = await window.api.invoke('get-user-data-path')
}

// Make a path relative to userData if it's inside userData, otherwise keep absolute
function makeRelative(absPath) {
  if (!absPath || !userDataPath) return absPath
  const norm = absPath.replace(/\\/g, '/')
  const base = userDataPath.replace(/\\/g, '/')
  if (norm.startsWith(base)) return '::userData::' + norm.slice(base.length)
  return absPath
}

// Resolve a stored path back to absolute
function resolveAssetPath(p) {
  if (!p) return p
  if (p.startsWith('::userData::'))
    return (userDataPath + p.slice('::userData::'.length)).replace(/\\/g, '/')
  return p
}

// Resolve a number folder path
function resolveNumFolder(p) { return resolveAssetPath(p) }

// ════════════════════════════════════════════════════════
// CUSTOM PROMPT MODAL
// ════════════════════════════════════════════════════════
function showPrompt(message) {
  return new Promise(resolve => {
    const overlay = document.createElement('div')
    overlay.style.cssText = [
      'position:fixed','inset:0','background:rgba(0,0,0,0.4)',
      'z-index:9999','display:flex','align-items:center','justify-content:center'
    ].join(';')
    const box = document.createElement('div')
    box.style.cssText = [
      'background:#fff','border-radius:10px','padding:20px',
      'min-width:280px','max-width:400px',
      'box-shadow:0 8px 32px rgba(0,0,0,0.2)',
      "font-family:'Segoe UI',system-ui,sans-serif"
    ].join(';')
    const label = document.createElement('p')
    label.textContent = message
    label.style.cssText = 'margin:0 0 12px;font-size:13px;color:#1a1a1a;font-weight:500'
    const input = document.createElement('input')
    input.type = 'text'
    input.style.cssText = [
      'width:100%','padding:8px 10px','border:1px solid #ddd','border-radius:7px',
      'font-size:13px','font-family:inherit','outline:none',
      'box-sizing:border-box','margin-bottom:14px'
    ].join(';')
    const btnRow = document.createElement('div')
    btnRow.style.cssText = 'display:flex;gap:8px;justify-content:flex-end'
    const btnCancel = document.createElement('button')
    btnCancel.textContent = 'Cancel'
    btnCancel.style.cssText = [
      'padding:7px 14px','border:1px solid #ddd','border-radius:7px',
      'background:#fff','font-size:12px','cursor:pointer','font-family:inherit'
    ].join(';')
    const btnOk = document.createElement('button')
    btnOk.textContent = 'OK'
    btnOk.style.cssText = [
      'padding:7px 14px','border:none','border-radius:7px',
      'background:#1a1a2e','color:#fff','font-size:12px','cursor:pointer','font-family:inherit'
    ].join(';')
    const finish = val => { document.body.removeChild(overlay); resolve(val) }
    btnCancel.onclick = () => finish(null)
    btnOk.onclick     = () => finish(input.value.trim() || null)
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter')  finish(input.value.trim() || null)
      if (e.key === 'Escape') finish(null)
    })
    btnRow.appendChild(btnCancel)
    btnRow.appendChild(btnOk)
    box.appendChild(label)
    box.appendChild(input)
    box.appendChild(btnRow)
    overlay.appendChild(box)
    document.body.appendChild(overlay)
    setTimeout(() => input.focus(), 30)
  })
}

// ════════════════════════════════════════════════════════
// CHOICE MODAL — two clear options, styled like the app
// ════════════════════════════════════════════════════════
function showChoice(title, detail, primaryLabel, secondaryLabel) {
  return new Promise(resolve => {
    const overlay = document.createElement('div')
    overlay.dataset.choiceOverlay = '1'
    overlay.style.cssText = [
      'position:fixed','inset:0','background:rgba(0,0,0,0.45)',
      'z-index:9999','display:flex','align-items:center','justify-content:center'
    ].join(';')
    const box = document.createElement('div')
    box.style.cssText = [
      'background:#fff','border-radius:12px','padding:22px',
      'min-width:320px','max-width:400px',
      'box-shadow:0 8px 40px rgba(0,0,0,0.25)',
      "font-family:'Segoe UI',system-ui,sans-serif"
    ].join(';')
    const h = document.createElement('p')
    h.textContent = title
    h.style.cssText = 'margin:0 0 8px;font-size:15px;font-weight:700;color:#1a1a2e'
    const d = document.createElement('p')
    d.textContent = detail
    d.style.cssText = 'margin:0 0 18px;font-size:12.5px;line-height:1.5;color:#5c6470'
    const row = document.createElement('div')
    row.style.cssText = 'display:flex;flex-direction:column;gap:8px'
    const mk = (label, primary) => {
      const b = document.createElement('button')
      b.textContent = label
      b.style.cssText = [
        'padding:12px 14px','border-radius:9px','font-size:13.5px','font-weight:600',
        'cursor:pointer','font-family:inherit','text-align:center',
        primary ? 'background:#0F6E56;color:#fff;border:1px solid #0d5e4a'
                : 'background:#fff;color:#33404f;border:1px solid #d8d8d0'
      ].join(';')
      return b
    }
    const a = mk(primaryLabel, true)
    const b2 = mk(secondaryLabel, false)
    const done = v => { document.body.removeChild(overlay); resolve(v) }
    a.onclick  = () => done(true)
    b2.onclick = () => done(false)
    row.appendChild(a); row.appendChild(b2)
    box.appendChild(h); box.appendChild(d); box.appendChild(row)
    overlay.appendChild(box)
    document.body.appendChild(overlay)
    setTimeout(() => a.focus(), 30)
  })
}

// ════════════════════════════════════════════════════════
// TRACK OPEN ACCORDIONS so re-render restores them
// ════════════════════════════════════════════════════════
// Stored as Set of phase.id and Set of riddle.id
const openPhases  = new Set()
const openRiddles = new Set()

// ════════════════════════════════════════════════════════
// BOOT
// ════════════════════════════════════════════════════════
async function boot() {
  await initPaths()
  const saved = await window.api.invoke('state-load')
  if (saved) {
    Object.assign(state, saved)
    if (!state.resetDigits) state.resetDigits = ['6','0','0','0']
    if (!state.numberFolders) state.numberFolders = []
    if (!state.roomNames) state.roomNames = ['Room 1', 'Room 2']
    if (!('managerPassword' in state)) state.managerPassword = ''
    if (!('rememberWindowPos' in state)) state.rememberWindowPos = true
    // Per-room looks. An older setup has none, so both rooms begin as
    // whatever was saved. A newer one is the record, and the panel always
    // opens on Room 1 whichever room was being edited when it closed.
    if (!Array.isArray(saved.roomStyles) || saved.roomStyles.length !== 2) {
      state.roomStyles = [styleOf(state.settings), styleOf(state.settings)]
    } else {
      Object.assign(state.settings, state.roomStyles[0])
    }
    styleRoom = 0
    if (typeof state.styleLinked !== 'boolean') state.styleLinked = true
    // One gallery for both rooms: merge the old per-room libraries into a
    // single list, each phase keeping the room it came from. The originals
    // are left in place untouched as a safety net.
    if (!Array.isArray(saved.phases)) {
      state.phases = []
      ;(state.rooms[0]?.phases || []).forEach(p => {
        p.room = 0; state.phases.push(p)
      })
      ;(state.rooms[1]?.phases || []).forEach(p => {
        p.room = 1; state.phases.push(p)
      })
    }
    state.phases.forEach(p => { if (p.room !== 1) p.room = 0 })
    // Migrate old state where numberFolders was inside settings
    if (state.settings.numberFolders) {
      state.numberFolders = state.settings.numberFolders
      delete state.settings.numberFolders
    }
    while (state.rooms.length < 2)
      state.rooms.push({ currentTextHint: '', currentImageHint: '', phases: [] })
  }
  state.timerRunning = false
  state.managerMode  = false   // always log out on app open
  // Clear all active hints on open — only settings persist
  state.rooms.forEach(r => {
    r.currentTextHint  = ''
    r.currentImageHint = ''
  })
  applyTwoRoomsMode(state.twoRooms)
  applyManagerMode(false)
  applyRoomNames()
  // Restore hint sound toggles
  document.querySelectorAll('.chk-hint-sound-on').forEach(chk => {
    const r = parseInt(chk.dataset.room)
    chk.checked = state.rooms[r].hintSoundOn !== false
  })
  const chkWin = document.getElementById('chk-remember-window')
  if (chkWin) chkWin.checked = state.rememberWindowPos !== false
  renderDigits()
  renderResetDigits()
  renderTransport()
  updateClearButton(0)
  updateClearButton(1)
  renderGallery()
  applyAllSettings()
  refreshPresetList()
  await unlockAudioLabels()
  populateAudioDevices()
  populateDisplayPickers()
  initDeviceHotplug()
  setupAnnotateDrops()
  validateNumberFolders()
  setTimeout(() => {
    // Everything below exists to prime timer windows that were just created
    // when the app opened. A phone opening this window joins a session that
    // is already under way, and running any of it would reset the clock mid
    // game, re-push styles, and put hints the GM had cleared back on the
    // players' screens. It takes what is already happening instead.
    if (window.ERT_REMOTE) { adoptTimerState(); return }
    window.api.send('timer-tick', { digits: state.digits })
    // Sync current time with main process timer engine
    window.api.send('timer-reset', { seconds: digitsToSeconds(state.digits) })
    // Each room's window gets its own look, which is the same look twice
    // unless the GM has split them.
    pushRoomStyles()
    ;[0, 1].forEach(r => {
      if (state.rooms[r].currentTextHint)
        window.api.send('hint-text', { roomIndex: r, text: state.rooms[r].currentTextHint })
      if (state.rooms[r].currentImageHint)
        window.api.send('hint-image', { roomIndex: r, src: state.rooms[r].currentImageHint })
    })
  }, 1200)
}

let saveTimer = null
function scheduleSave() {
  // Whatever is on screen belongs to the room being edited: put it back
  // there before anything is written, or the other room's copy goes stale.
  captureRoomStyle()
  // If a preset is active, sync current settings back into it automatically
  if (state.activePresetIndex !== null && state.presets[state.activePresetIndex]) {
    state.presets[state.activePresetIndex].settings = JSON.parse(JSON.stringify(state.settings))
  }
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    if (window.ERT_REMOTE || window.ertSavingFrozen) return   // see saveWithBounds
    const toSave = JSON.parse(JSON.stringify(state))
    toSave.timerRunning = false
    window.api.invoke('state-save', toSave)
  }, 600)
}

// ════════════════════════════════════════════════════════
// TIMER ENGINE
// ════════════════════════════════════════════════════════
// timerInterval removed — timer runs in main process now

function digitsToSeconds(d) {
  return (parseInt(d[0])*10 + parseInt(d[1])) * 60
       + (parseInt(d[2])*10 + parseInt(d[3]))
}
function secondsToDigits(s) {
  const mm = Math.floor(s / 60), ss = s % 60
  return [String(Math.floor(mm/10)), String(mm%10),
          String(Math.floor(ss/10)), String(ss%10)]
}

// All sounds (hint/countdown/gameover) now play inside the timer windows so
// they follow each room's selected output device(s) via setSinkId there.
// Stopping = telling every active room to halt that sound tag.
function stopSoundTag(tag) {
  const rooms = state.twoRooms ? [0, 1] : [0]
  rooms.forEach(r => window.api.send('stop-sound', { roomIndex: r, tag }))
}
function stopCountdownAudio() { stopSoundTag('countdown') }
function stopGameoverAudio()  { stopSoundTag('gameover') }
function stopAllSounds() {
  stopCountdownAudio()
  stopGameoverAudio()
}

// Timer runs in main process (Node.js) — immune to window throttling
// Renderer just sends commands and receives tick updates back

// Start and Pause are one button — it always shows the action you can take
// right now, so it doubles as the running/paused indicator.
function renderTransport() {
  const btn = document.getElementById('btn-playpause')
  if (!btn) return
  const running = !!state.timerRunning
  btn.classList.toggle('is-pause',  running)
  btn.classList.toggle('is-start', !running)
  const lbl = document.getElementById('playpause-label')
  if (lbl) lbl.textContent = running ? 'Pause' : 'Start'
  btn.setAttribute('aria-label', running ? 'Pause timer' : 'Start timer')
  btn.title = running ? 'Pause the countdown (Space)' : 'Start the countdown (Space)'
}

function startTimer() {
  if (state.timerRunning) return
  state.timerRunning = true
  renderTransport()
  window.api.send('timer-start', { seconds: digitsToSeconds(state.digits) })
  scheduleSave()
}

function pauseTimer() {
  state.timerRunning = false
  renderTransport()
  window.api.send('timer-pause')
  stopCountdownAudio()
}

function resetTimer() {
  state.timerRunning = false
  renderTransport()
  stopAllSounds()
  state.digits = [...state.resetDigits]
  renderDigits()
  window.api.send('timer-reset', { seconds: digitsToSeconds(state.resetDigits) })
  scheduleSave()
}

// A phone has no idea whether the clock is running until it asks.
async function adoptTimerState() {
  try {
    const t = await window.api.invoke('get-timer-state')
    if (!t) return
    state.timerRunning = !!t.running
    if (Array.isArray(t.digits)) { state.digits = t.digits; renderDigits() }
    renderTransport()
  } catch (err) { /* older timer, leave the button alone */ }
}

// Started, paused or reset, by this window or another one. Without this a
// phone would think the clock was stopped, and changing the time on it would
// leave the clock sitting at the new time instead of running on from it.
window.api.on('timer-state', data => {
  if (!data) return
  state.timerRunning = !!data.running
  renderTransport()
})

// Receive tick from main process — update display and handle countdown sound
window.api.on('timer-tick-control', data => {
  state.digits = data.digits
  renderDigits()
  const trigger = parseInt(state.settings.countdownTrigger) || 0
  const secs = data.secs
  if (trigger > 0 && secs < trigger && secs >= 0 && state.settings.countdownSound) {
    stopCountdownAudio()
    playSound(state.settings.countdownSound, -1, 'countdown')
  }
  scheduleSave()
})

// Gameover — fired by main process 500ms after hitting zero
window.api.on('timer-gameover', () => {
  state.timerRunning = false
  renderTransport()          // time is up — offer Start again
  stopCountdownAudio()
  if (state.settings.gameoverSound)
    playSound(state.settings.gameoverSound, -1, 'gameover')
  scheduleSave()
})

document.getElementById('btn-playpause').onclick = () => {
  if (state.timerRunning) pauseTimer()
  else                    startTimer()
  scheduleSave()
}
document.getElementById('btn-reset').onclick = resetTimer

// ── Live timer digits (top +/- controls) ─────────────
// These only change state.digits, NEVER state.resetDigits
function renderDigits() {
  state.digits.forEach((v, i) => {
    document.getElementById('disp' + i).textContent = v
  })
}
document.querySelectorAll('.dc-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const d   = parseInt(btn.dataset.d)
    const dir = parseInt(btn.dataset.dir)
    state.digits[d] = String((parseInt(state.digits[d]) + dir + 10) % 10)
    // NOTE: does NOT touch state.resetDigits
    renderDigits()
    window.api.send('timer-tick', { digits: state.digits })
    // Sync new time with main process timer engine
    const secs = digitsToSeconds(state.digits)
    if (state.timerRunning) {
      window.api.send('timer-pause')
      window.api.send('timer-start', { seconds: secs })
    }
    // Stop countdown sound if time is now above trigger
    const trigger = parseInt(state.settings.countdownTrigger) || 0
    if (trigger > 0 && secs >= trigger) stopCountdownAudio()
    scheduleSave()
  })
})

// ── Reset time text input (MM:SS) ────────────────────
function renderResetDigits() {
  const mm = state.resetDigits[0] + state.resetDigits[1]
  const ss = state.resetDigits[2] + state.resetDigits[3]
  const inp = document.getElementById('reset-time-input')
  if (inp) inp.value = mm + ':' + ss
  const lbl = document.getElementById('lbl-reset-current')
  if (lbl) lbl.textContent = 'current: ' + mm + ':' + ss
}

function applyResetTimeInput() {
  const inp = document.getElementById('reset-time-input')
  if (!inp) return
  const val = inp.value.trim()
  // Accept formats: MM:SS or MMSS or M:SS
  const match = val.match(/^(\d{1,2}):?(\d{2})$/)
  if (!match) {
    inp.style.borderColor = '#c44'
    return
  }
  inp.style.borderColor = ''
  const mm = match[1].padStart(2, '0')
  const ss = match[2]
  if (parseInt(ss) > 59) { inp.style.borderColor = '#c44'; return }
  state.resetDigits = [mm[0], mm[1], ss[0], ss[1]]
  renderResetDigits()
  scheduleSave()
}

const resetInput = document.getElementById('reset-time-input')
if (resetInput) {
  // Auto-insert colon for usability
  resetInput.addEventListener('input', e => {
    let v = e.target.value.replace(/[^0-9:]/g, '')
    if (v.length === 2 && !v.includes(':')) v = v + ':'
    e.target.value = v
  })
  resetInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') applyResetTimeInput()
  })
}
const resetApplyBtn = document.getElementById('btn-reset-apply')
if (resetApplyBtn) resetApplyBtn.onclick = applyResetTimeInput

// ════════════════════════════════════════════════════════
// 2-ROOM MODE
// ════════════════════════════════════════════════════════
function applyTwoRoomsMode(on) {
  state.twoRooms = on
  document.getElementById('chk-two-rooms').checked = on
  document.getElementById('rooms-container').className = on ? 'two-rooms' : 'one-room'
  // Drives the room badges and the manager switch on each phase
  document.body.classList.toggle('two-rooms-on', on)
  // Show/hide room-2 device rows in settings
  const r2rows = ['row-room2-audio', 'row-room2-display']
  r2rows.forEach(id => {
    const el = document.getElementById(id)
    if (el) el.style.display = on ? 'flex' : 'none'
  })
  // With one room there is nothing to choose between, so the switch goes.
  if (!on && styleRoom !== 0) switchStyleRoom(0)
  renderRoomStyleRow()
  const wb = state.windowBounds || {}
  window.api.send('set-room-count', {
    count: on ? 2 : 1,
    savedBounds: wb.timer2 || null,
    fullscreen: wb.timer2Fullscreen || false
  })
  // With one room everything goes to the one screen, so the badges and
  // any Room 2 pictures on screen have to be reconsidered.
  if (!on && state.rooms[1]) {
    state.rooms[1].currentTextHint = ''
    state.rooms[1].currentImageHint = ''
  }
  renderGallery()
  updateClearButton(0)
  updateClearButton(1)
}
document.getElementById('chk-two-rooms').onchange = e => {
  applyTwoRoomsMode(e.target.checked)
  scheduleSave()
}

// ════════════════════════════════════════════════════════
// MANAGER MODE — password protected
// ════════════════════════════════════════════════════════

// Auto-logout after 1 hour of manager mode
let managerLogoutTimer = null
function resetManagerLogoutTimer() {
  clearTimeout(managerLogoutTimer)
  managerLogoutTimer = setTimeout(() => {
    if (state.managerMode) {
      state.managerMode = false
      applyManagerMode()
      scheduleSave()
    }
  }, 60 * 60 * 1000) // 1 hour
}

function applyManagerMode(rerender = true) {
  const on = state.managerMode
  document.body.classList.toggle('manager-mode', on)
  const btn = document.getElementById('btn-manager-toggle')
  if (btn) {
    btn.textContent = on ? '🔓 Manager Mode' : '🔒 Manager Mode'
    btn.style.background = on ? '#0F6E56' : '#1a1a2e'
    btn.style.borderColor = on ? '#0F6E56' : '#1a1a2e'
  }
  // Settings section visibility
  const ss = document.getElementById('styles-sounds')
  if (ss) ss.style.display = on ? '' : 'none'
  // Add phase buttons
  document.querySelectorAll('.btn-add-phase').forEach(b => {
    b.style.display = on ? 'inline-block' : 'none'
  })
  // Room name inputs — show input, hide label in manager mode
  ;[0, 1].forEach(r => {
    const lbl = document.getElementById('room-name-' + r)
    const inp = document.getElementById('room-name-input-' + r)
    if (lbl) lbl.style.display = on ? 'none' : ''
    if (inp) inp.style.display = on ? 'block' : 'none'
  })
  window.api.send('annotate-manager', on)   // a draw editor that is open
  if (rerender) {
    renderGallery()
    // The pictures take more room now, and the button that was just pressed
    // sits below them.
    if (on) document.getElementById('settings-section').scrollIntoView({ block: 'nearest' })
  }
}

// Show password modal — returns entered value or null
function showPasswordPrompt(title, placeholder, extraBtn) {
  return new Promise(resolve => {
    const overlay = document.createElement('div')
    overlay.style.cssText = [
      'position:fixed','inset:0','background:rgba(0,0,0,0.5)',
      'z-index:9999','display:flex','align-items:center','justify-content:center'
    ].join(';')
    const box = document.createElement('div')
    box.style.cssText = [
      'background:#fff','border-radius:12px','padding:24px',
      'min-width:300px','max-width:420px',
      'box-shadow:0 8px 40px rgba(0,0,0,0.25)',
      "font-family:'Segoe UI',system-ui,sans-serif"
    ].join(';')
    const ttl = document.createElement('p')
    ttl.textContent = title
    ttl.style.cssText = 'margin:0 0 14px;font-size:14px;font-weight:600;color:#1a1a1a'
    const inp = document.createElement('input')
    inp.type = 'password'
    inp.placeholder = placeholder || 'Password'
    inp.style.cssText = [
      'width:100%','padding:9px 11px','border:1px solid #ddd','border-radius:7px',
      'font-size:14px','font-family:inherit','outline:none',
      'box-sizing:border-box','margin-bottom:16px'
    ].join(';')
    const btnRow = document.createElement('div')
    btnRow.style.cssText = 'display:flex;gap:8px;justify-content:flex-end'
    const btnCancel = document.createElement('button')
    btnCancel.textContent = 'Cancel'
    btnCancel.style.cssText = 'padding:8px 16px;border:1px solid #ddd;border-radius:7px;background:#fff;font-size:13px;cursor:pointer;font-family:inherit'
    const btnOk = document.createElement('button')
    btnOk.textContent = 'OK'
    btnOk.style.cssText = 'padding:8px 16px;border:none;border-radius:7px;background:#1a1a2e;color:#fff;font-size:13px;cursor:pointer;font-family:inherit'
    const finish = val => { document.body.removeChild(overlay); resolve(val) }
    btnCancel.onclick = () => finish(null)
    btnOk.onclick     = () => finish(inp.value)
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter')  finish(inp.value)
      if (e.key === 'Escape') finish(null)
    })
    btnRow.appendChild(btnCancel)
    if (extraBtn) btnRow.appendChild(extraBtn)
    btnRow.appendChild(btnOk)
    box.appendChild(ttl); box.appendChild(inp); box.appendChild(btnRow)
    overlay.appendChild(box)
    document.body.appendChild(overlay)
    setTimeout(() => inp.focus(), 30)
  })
}

async function changePassword() {
  const oldPw = await showPasswordPrompt('Enter current password:')
  if (oldPw === null) return
  if (oldPw !== state.managerPassword) {
    await showPrompt('Incorrect password.')
    return
  }
  const newPw = await showPasswordPrompt('Enter new password:')
  if (newPw === null) return
  if (!newPw.trim()) { await showPrompt('Password cannot be empty.'); return }
  const confirm = await showPasswordPrompt('Confirm new password:')
  if (confirm !== newPw) { await showPrompt('Passwords do not match.'); return }
  state.managerPassword = newPw
  scheduleSave()
  await showPrompt('Password changed successfully.')
}

document.getElementById('btn-manager-toggle').onclick = async () => {
  if (state.managerMode) {
    // Turn off manager mode
    state.managerMode = false
    applyManagerMode()
    scheduleSave()
    return
  }
  // Turn on — need password
  if (!state.managerPassword) {
    // First time — set a password
    const pw1 = await showPasswordPrompt('No password set. Create a manager password:')
    if (!pw1 || !pw1.trim()) return
    const pw2 = await showPasswordPrompt('Confirm password:')
    if (pw1 !== pw2) { await showPrompt('Passwords do not match.'); return }
    state.managerPassword = pw1
    scheduleSave()
    state.managerMode = true
    applyManagerMode()
    scheduleSave()
    return
  }
  // Password is set — show prompt with Change Password button
  const changePwBtn = document.createElement('button')
  changePwBtn.textContent = 'Change Password'
  changePwBtn.style.cssText = 'padding:8px 16px;border:1px solid #888;border-radius:7px;background:#fff;font-size:13px;cursor:pointer;font-family:inherit'
  let overlayRef = null
  // We need a way to close the current prompt before opening the change flow.
  // Attach a flag to the button so showPasswordPrompt can detect it.
  changePwBtn.dataset.action = 'change'
  const pw = await new Promise(resolve => {
    changePwBtn.onclick = async () => {
      // Remove the current overlay
      const overlays = document.querySelectorAll('[data-pw-overlay]')
      overlays.forEach(o => o.remove())
      resolve('__change__')
    }
    showPasswordPrompt('Enter manager password:', 'Password', changePwBtn).then(resolve)
  })
  if (pw === null) return
  if (pw === '__change__') { await changePassword(); return }
  if (pw !== state.managerPassword) {
    await showPrompt('Incorrect password.')
    return
  }
  state.managerMode = true
  applyManagerMode()
  resetManagerLogoutTimer()
  scheduleSave()
}

// ════════════════════════════════════════════════════════
// ROOM NAMES
// ════════════════════════════════════════════════════════
function applyRoomNames() {
  ;[0, 1].forEach(r => {
    const name = state.roomNames[r] || ('Room ' + (r + 1))
    const lbl  = document.getElementById('room-name-' + r)
    const inp  = document.getElementById('room-name-input-' + r)
    if (lbl) lbl.textContent = name
    if (inp) inp.value = name
  })
}

;[0, 1].forEach(r => {
  const inp = document.getElementById('room-name-input-' + r)
  if (!inp) return
  inp.addEventListener('input', () => {
    state.roomNames[r] = inp.value || ('Room ' + (r + 1))
    const lbl = document.getElementById('room-name-' + r)
    if (lbl) lbl.textContent = state.roomNames[r]
    scheduleSave()
  })
})

// ════════════════════════════════════════════════════════
// FULLSCREEN
// ════════════════════════════════════════════════════════
document.getElementById('btn-fs-0').onclick = () =>
  window.api.send('toggle-fullscreen', { roomIndex: 0 })
document.getElementById('btn-fs-1').onclick = () =>
  window.api.send('toggle-fullscreen', { roomIndex: 1 })

// ════════════════════════════════════════════════════════
// TEXT HINTS
// ════════════════════════════════════════════════════════

// Per-room hint history caches (last 20)
const hintHistory = [[], []]
const hintHistoryPos = [-1, -1]  // -1 = not browsing

document.querySelectorAll('.btn-hint-send').forEach(btn => {
  btn.onclick = () => sendTextHint(parseInt(btn.dataset.room))
})
document.querySelectorAll('.btn-hint-del').forEach(btn => {
  btn.onclick = () => deleteTextHint(parseInt(btn.dataset.room))
})
document.querySelectorAll('.hint-input').forEach(inp => {
  inp.addEventListener('keydown', e => {
    const r = parseInt(inp.dataset.room)
    if (e.key === 'Enter') {
      sendTextHint(r)
      hintHistoryPos[r] = -1  // reset position after sending
      return
    }
    // Arrow up — go back in history
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      const hist = hintHistory[r]
      if (!hist.length) return
      hintHistoryPos[r] = Math.min(hintHistoryPos[r] + 1, hist.length - 1)
      inp.value = hist[hintHistoryPos[r]]
      return
    }
    // Arrow down — go forward in history
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const hist = hintHistory[r]
      hintHistoryPos[r] = Math.max(hintHistoryPos[r] - 1, -1)
      inp.value = hintHistoryPos[r] === -1 ? '' : hist[hintHistoryPos[r]]
      return
    }
  })
})

// Global keyboard shortcuts (when hint input is NOT focused)
document.addEventListener('keydown', e => {
  if (state.managerMode) return
  const tag = document.activeElement?.tagName
  const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  // Space = start timer
  if (e.key === ' ' && !inInput) {
    e.preventDefault()
    if (!state.timerRunning) startTimer()
    else pauseTimer()
    scheduleSave()
    return
  }
  // Enter on hint input = delete hint from timer (handled above)
  // Enter globally (not in input) = clear text hint for room 0
  if (e.key === 'Enter' && !inInput) {
    deleteTextHint(0)
    if (state.twoRooms) deleteTextHint(1)
  }
})
function sendTextHint(roomIndex) {
  const inp  = document.querySelector(`.hint-input[data-room='${roomIndex}']`)
  const text = inp.value.trim()
  if (!text) return
  // Add to history (newest first, max 20)
  hintHistory[roomIndex] = [text, ...hintHistory[roomIndex].filter(h => h !== text)].slice(0, 20)
  hintHistoryPos[roomIndex] = -1
  state.rooms[roomIndex].currentTextHint = text
  window.api.send('hint-text', { roomIndex, text })
  if (state.rooms[roomIndex].hintSoundOn !== false) playHintSound(roomIndex)
  updateClearButton(roomIndex)
  scheduleSave()
}
function deleteTextHint(roomIndex) {
  const inp = document.querySelector(`.hint-input[data-room='${roomIndex}']`)
  inp.value = ''
  state.rooms[roomIndex].currentTextHint = ''
  window.api.send('hint-text', { roomIndex, text: '' })
  updateClearButton(roomIndex)
  scheduleSave()
}

// ════════════════════════════════════════════════════════
// HINT SOUND CONTROLS (per room, not behind manager mode)
// ════════════════════════════════════════════════════════
document.querySelectorAll('.chk-hint-sound-on').forEach(chk => {
  const r = parseInt(chk.dataset.room)
  chk.checked = state.rooms[r].hintSoundOn !== false
  chk.onchange = () => {
    state.rooms[r].hintSoundOn = chk.checked
    scheduleSave()
  }
})
document.querySelectorAll('.btn-test-hint-sound').forEach(btn => {
  btn.onclick = () => playHintSound(parseInt(btn.dataset.room))
})

// ════════════════════════════════════════════════════════
// REMOVE HINT
// ════════════════════════════════════════════════════════
// One button takes everything off the player screen. It stays disabled while
// that screen is already empty, so it doubles as "is anything showing?".
// Thumbnails for one room live all over the single gallery, so clear the
// highlight by matching the picture that room currently has on screen.
function clearRoomHighlight(roomIndex) {
  const live = state.rooms[roomIndex].currentImageHint
  if (!live) return
  document.querySelectorAll('#phases .hint-thumb.selected').forEach(el => {
    if (el.dataset.src === live) el.classList.remove('selected')
  })
}

document.querySelectorAll('.btn-clear-screen').forEach(btn => {
  btn.onclick = () => {
    const roomIndex = parseInt(btn.dataset.room)
    const inp = document.querySelector(`.hint-input[data-room='${roomIndex}']`)
    if (inp) inp.value = ''
    clearRoomHighlight(roomIndex)
    state.rooms[roomIndex].currentTextHint  = ''
    state.rooms[roomIndex].currentImageHint = ''
    window.api.send('hint-text',  { roomIndex, text: '' })
    window.api.send('hint-clear', { roomIndex })
    updateClearButton(roomIndex)
    scheduleSave()
  }
})

function updateClearButton(roomIndex) {
  const btn = document.querySelector(`.btn-clear-screen[data-room='${roomIndex}']`)
  if (!btn) return
  const r = state.rooms[roomIndex] || {}
  btn.disabled = !r.currentTextHint && !r.currentImageHint
}

// A hint can also leave the player screen on its own, through the hint
// timeout. The timer window says so when it happens, otherwise this window
// still believes something is showing and leaves Clear screen lit. The typed
// text stays in its box on purpose, so the GM can send it again.
window.api.on('hint-timed-out', ({ roomIndex, kind }) => {
  const r = state.rooms[roomIndex]
  if (!r) return
  if (kind === 'image') {
    clearRoomHighlight(roomIndex)      // reads currentImageHint, so run it first
    r.currentImageHint = ''
  } else {
    r.currentTextHint = ''
  }
  updateClearButton(roomIndex)
  scheduleSave()
})

// ════════════════════════════════════════════════════════
// PICTURE HINTS — Phase > Riddle > Images
// ════════════════════════════════════════════════════════
function genId() { return '_' + Math.random().toString(36).slice(2, 9) }

document.querySelector('.btn-add-phase').addEventListener('click', () => addPhase())

// There is one gallery for both rooms. Each phase carries the room it
// sends to, so a picture always goes to the same screen.
function phaseRoom(phase) {
  return (state.twoRooms && phase && phase.room === 1) ? 1 : 0
}

function roomLabel(r) {
  return ((state.roomNames && state.roomNames[r]) || ('Room ' + (r + 1))).toUpperCase()
}

// Find the phase and riddle a library picture belongs to, so a dragged
// thumbnail still knows which room it should end up on. Two rooms playing the
// same game have the same picture twice, so the thumbnail says which riddle it
// was in. Without that, the first one it is in.
function homeOfPicture(imgPath, riddleId) {
  let first = null
  for (const phase of state.phases) {
    for (const riddle of phase.riddles) {
      if (!(riddle.hints || []).includes(imgPath)) continue
      if (riddle.id === riddleId) return { phase, riddle }
      if (!first) first = { phase, riddle }
    }
  }
  return first
}

async function addPhase() {
  const name = await showPrompt('Phase name:')
  if (!name) return
  state.phases.push({ id: genId(), name, room: 0, riddles: [] })
  renderGallery()
  scheduleSave()
}

function renderGallery() {
  const container = document.getElementById('phases')
  if (!container) return
  container.innerHTML = ''
  state.phases.forEach(phase => container.appendChild(buildPhaseEl(phase)))
}

function managerBtn(label) {
  const btn = document.createElement('button')
  btn.textContent = label
  btn.style.cssText = [
    'padding:4px 9px','font-size:11px','border:1px solid #ddd',
    'border-radius:6px','background:#fff','cursor:pointer',
    'font-family:inherit','margin:5px 0',
    'display:' + (state.managerMode ? 'inline-block' : 'none')
  ].join(';')
  return btn
}

function buildPhaseEl(phase) {
  const wrap = document.createElement('div')
  wrap.className = 'phase-item'

  const hdr = document.createElement('div')
  hdr.className = 'phase-header'
  hdr.style.cursor = 'pointer'

  const toggle = document.createElement('span')
  toggle.className = 'phase-toggle'
  toggle.textContent = '▶'

  const nameEl = document.createElement('span')
  nameEl.className = 'phase-name'
  nameEl.textContent = phase.name

  // Where this phase sends. GMs see a badge; managers get a switch.
  const badge = document.createElement('span')
  badge.className = 'phase-room-badge room-' + phaseRoom(phase)
  badge.textContent = roomLabel(phaseRoom(phase))

  const seg = document.createElement('span')
  seg.className = 'phase-room-seg'
  seg.title = 'Which room this phase sends to'
  ;[0, 1].forEach(r => {
    const b = document.createElement('button')
    b.textContent = roomLabel(r)
    if (phaseRoom(phase) === r) b.classList.add('on-' + r)
    b.onclick = e => {
      e.stopPropagation()
      if (phaseRoom(phase) === r) return
      phase.room = r
      renderGallery()
      scheduleSave()
    }
    seg.appendChild(b)
  })

  const delBtn = managerBtn('✕')
  delBtn.style.color = '#c44'
  delBtn.onclick = async e => {
    e.stopPropagation()
    const confirmed = await showPrompt(`Type DELETE to confirm removing "${phase.name}":`)
    if (confirmed !== 'DELETE') return
    state.phases = state.phases.filter(p => p.id !== phase.id)
    openPhases.delete(phase.id)
    renderGallery()
    scheduleSave()
  }

  const body = document.createElement('div')
  body.className = 'phase-body'

  // Restore open state
  if (openPhases.has(phase.id)) {
    body.classList.add('open')
    toggle.classList.add('open')
  }

  hdr.addEventListener('click', e => {
    if (e.target === delBtn) return
    const open = body.classList.toggle('open')
    toggle.classList.toggle('open', open)
    if (open) openPhases.add(phase.id)
    else {
      openPhases.delete(phase.id)
      // Cascade: close all riddles under this phase (data + DOM)
      phase.riddles.forEach(r => {
        openRiddles.delete(r.id)
        // Also directly collapse any open riddle-body elements in the DOM
        body.querySelectorAll('.riddle-body.open').forEach(rb => rb.classList.remove('open'))
        body.querySelectorAll('.riddle-toggle.open').forEach(rt => rt.classList.remove('open'))
      })
    }
  })

  // Rename button — double-click name or click ✎
  const renamePhaseBtn = managerBtn('✎')
  renamePhaseBtn.title = 'Rename phase'
  renamePhaseBtn.onclick = async e => {
    e.stopPropagation()
    const newName = await showPrompt(`Rename phase "${phase.name}" to:`)
    if (!newName || !newName.trim()) return
    phase.name = newName.trim()
    nameEl.textContent = phase.name
    scheduleSave()
  }

  // Move up/down buttons
  const moveUpBtn = managerBtn('▲')
  moveUpBtn.title = 'Move phase up'
  moveUpBtn.onclick = e => {
    e.stopPropagation()
    const phases = state.phases
    const idx = phases.indexOf(phase)
    if (idx <= 0) return
    ;[phases[idx - 1], phases[idx]] = [phases[idx], phases[idx - 1]]
    renderGallery()
    scheduleSave()
  }
  const moveDownBtn = managerBtn('▼')
  moveDownBtn.title = 'Move phase down'
  moveDownBtn.onclick = e => {
    e.stopPropagation()
    const phases = state.phases
    const idx = phases.indexOf(phase)
    if (idx === -1 || idx >= phases.length - 1) return
    ;[phases[idx], phases[idx + 1]] = [phases[idx + 1], phases[idx]]
    renderGallery()
    scheduleSave()
  }

  hdr.appendChild(toggle)
  hdr.appendChild(nameEl)
  hdr.appendChild(renamePhaseBtn)
  hdr.appendChild(moveUpBtn)
  hdr.appendChild(moveDownBtn)
  hdr.appendChild(delBtn)
  hdr.appendChild(badge)
  hdr.appendChild(seg)

  const addRiddleBtn = managerBtn('+ Add Riddle')
  addRiddleBtn.onclick = async () => {
    const name = await showPrompt('Riddle name:')
    if (!name) return
    phase.riddles.push({ id: genId(), name, hints: [] })
    openPhases.add(phase.id)  // keep phase open after adding riddle
    renderGallery()
    scheduleSave()
  }
  body.appendChild(addRiddleBtn)

  phase.riddles.forEach(riddle => {
    body.appendChild(buildRiddleEl(riddle, phase))
  })

  wrap.appendChild(hdr)
  wrap.appendChild(body)
  return wrap
}

function buildRiddleEl(riddle, phase) {
  const wrap = document.createElement('div')
  wrap.className = 'riddle-item'

  const hdr = document.createElement('div')
  hdr.className = 'riddle-header'
  hdr.style.cursor = 'pointer'

  const toggle = document.createElement('span')
  toggle.className = 'riddle-toggle'
  toggle.textContent = '▶'

  const nameEl = document.createElement('span')
  nameEl.className = 'riddle-name'
  nameEl.textContent = riddle.name

  const delBtn = managerBtn('✕')
  delBtn.style.color = '#c44'
  delBtn.onclick = async e => {
    e.stopPropagation()
    const confirmed = await showPrompt(`Type DELETE to confirm removing "${riddle.name}":`)
    if (confirmed !== 'DELETE') return
    phase.riddles = phase.riddles.filter(r => r.id !== riddle.id)
    openRiddles.delete(riddle.id)
    renderGallery()
    scheduleSave()
  }

  const body = document.createElement('div')
  body.className = 'riddle-body'

  // Restore open state
  if (openRiddles.has(riddle.id)) {
    body.classList.add('open')
    toggle.classList.add('open')
  }

  hdr.addEventListener('click', e => {
    if (e.target === delBtn) return
    const open = body.classList.toggle('open')
    toggle.classList.toggle('open', open)
    if (open) openRiddles.add(riddle.id)
    else openRiddles.delete(riddle.id)
  })

  // Rename button
  const renameRiddleBtn = managerBtn('✎')
  renameRiddleBtn.title = 'Rename riddle'
  renameRiddleBtn.onclick = async e => {
    e.stopPropagation()
    const newName = await showPrompt(`Rename riddle "${riddle.name}" to:`)
    if (!newName || !newName.trim()) return
    riddle.name = newName.trim()
    nameEl.textContent = riddle.name
    scheduleSave()
  }

  // Move up/down buttons
  const moveRiddleUpBtn = managerBtn('▲')
  moveRiddleUpBtn.title = 'Move riddle up'
  moveRiddleUpBtn.onclick = e => {
    e.stopPropagation()
    const riddles = phase.riddles
    const idx = riddles.indexOf(riddle)
    if (idx <= 0) return
    ;[riddles[idx - 1], riddles[idx]] = [riddles[idx], riddles[idx - 1]]
    openPhases.add(phase.id)
    renderGallery()
    scheduleSave()
  }
  const moveRiddleDownBtn = managerBtn('▼')
  moveRiddleDownBtn.title = 'Move riddle down'
  moveRiddleDownBtn.onclick = e => {
    e.stopPropagation()
    const riddles = phase.riddles
    const idx = riddles.indexOf(riddle)
    if (idx === -1 || idx >= riddles.length - 1) return
    ;[riddles[idx], riddles[idx + 1]] = [riddles[idx + 1], riddles[idx]]
    openPhases.add(phase.id)
    renderGallery()
    scheduleSave()
  }

  hdr.appendChild(toggle)
  hdr.appendChild(nameEl)
  hdr.appendChild(renameRiddleBtn)
  hdr.appendChild(moveRiddleUpBtn)
  hdr.appendChild(moveRiddleDownBtn)
  hdr.appendChild(delBtn)

  // Add Hint — file picker, multiple selection allowed
  const addHintBtn = managerBtn('+ Add Hint')
  addHintBtn.onclick = () => {
    const inp = document.createElement('input')
    inp.type = 'file'
    inp.accept = 'image/*'
    inp.multiple = true
    inp.onchange = e => {
      Array.from(e.target.files).forEach(file => {
        if (!riddle.hints.includes(file.path)) riddle.hints.push(file.path)
      })
      // Keep both phase AND riddle open after adding images
      openPhases.add(phase.id)
      openRiddles.add(riddle.id)
      renderGallery()
      scheduleSave()
    }
    inp.click()
  }
  body.appendChild(addHintBtn)

  const thumbs = document.createElement('div')
  thumbs.className = 'hint-thumbs'

  // dragSrc at riddle scope — shared across all images
  let dragSrc = null

  riddle.hints.forEach((imgPath, idx) => {
    const src = 'file:///' + imgPath.replace(/\\/g, '/')

    // Wrapper div holds the image and the delete button
    const wrap = document.createElement('div')
    wrap.className = 'hint-thumb-wrap'
    wrap.dataset.idx = idx

    const img = document.createElement('img')
    img.loading = 'lazy'; img.decoding = 'async'
    img.className = 'hint-thumb'
    img.src = src
    img.dataset.idx = idx
    img.dataset.src = src
    // The path exactly as stored. A path rebuilt from the src would differ
    // by slash direction on Windows and match no phase in the gallery.
    img.dataset.path = imgPath
    img.dataset.riddle = riddle.id
    // The phase decides the room, so a picture always goes to the same screen
    if (state.rooms[phaseRoom(phase)].currentImageHint === src) img.classList.add('selected')

    // Every click sends the picture again and plays the hint sound again,
    // so clicking twice is how you get the players' attention twice.
    img.addEventListener('click', () => {
      const roomIndex = phaseRoom(phase)
      clearRoomHighlight(roomIndex)
      img.classList.add('selected')
      state.rooms[roomIndex].currentImageHint = src
      window.api.send('hint-image', { roomIndex, src })
      if (state.rooms[roomIndex].hintSoundOn !== false) playHintSound(roomIndex)
      updateClearButton(roomIndex)
      scheduleSave()
    })

    // Delete button (top-right corner, manager mode only via CSS)
    const delBtn = document.createElement('button')
    delBtn.className = 'hint-thumb-del'
    delBtn.textContent = '✕'
    delBtn.title = 'Delete image'
    delBtn.addEventListener('click', e => {
      e.stopPropagation()
      riddle.hints.splice(idx, 1)
      // If deleted image was the active hint, clear it
      const roomIndex = phaseRoom(phase)
      if (state.rooms[roomIndex].currentImageHint === src) {
        state.rooms[roomIndex].currentImageHint = ''
        window.api.send('hint-clear', { roomIndex })
        updateClearButton(roomIndex)
      }
      openPhases.add(phase.id)
      openRiddles.add(riddle.id)
      renderGallery()
      scheduleSave()
    })

    // Drag on the wrapper so the whole tile drags
    wrap.draggable = true
    wrap.addEventListener('dragstart', e => {
      // Always carry the file path so the picture can be dropped on the
      // "draw" box. Reordering stays manager-only (dragSrc drives it).
      e.dataTransfer.setData('text/er-timer-image', imgPath)
      e.dataTransfer.setData('text/er-timer-riddle', riddle.id)
      e.dataTransfer.effectAllowed = 'copyMove'
      if (!state.managerMode) return
      dragSrc = idx
      setTimeout(() => { wrap.style.opacity = '0.4' }, 0)
    })
    wrap.addEventListener('dragend', () => {
      wrap.style.opacity = '1'
      dropTargetEl = null
      thumbs.querySelectorAll('.drag-placeholder').forEach(el => el.remove())
    })

    wrap.appendChild(img)
    wrap.appendChild(delBtn)
    thumbs.appendChild(wrap)
  })

  // Attach dragover and drop to the CONTAINER, not individual images.
  // This way the placeholder div never steals the drop target.
  // Track drop target by element reference, set via dragenter on each wrap
  // This avoids hit-testing in dragover which breaks when placeholder shifts layout
  let dropTargetEl = null

  // dragover on container — just prevent default to allow dropping
  thumbs.addEventListener('dragover', e => {
    if (!state.managerMode || dragSrc === null) return
    e.preventDefault()
  })

  // dragenter on container — update placeholder when entering a new thumb
  thumbs.addEventListener('dragenter', e => {
    if (!state.managerMode || dragSrc === null) return
    e.preventDefault()
    // Walk up from event target to find the .hint-thumb-wrap
    const wrap = e.target.closest('.hint-thumb-wrap')
    if (!wrap || wrap === dropTargetEl) return  // no change
    if (parseInt(wrap.dataset.idx) === dragSrc) return  // same as source
    dropTargetEl = wrap
    // Remove old placeholder and insert new one
    thumbs.querySelectorAll('.drag-placeholder').forEach(el => el.remove())
    const ph = document.createElement('div')
    ph.className = 'drag-placeholder'
    const targetIdx = parseInt(wrap.dataset.idx)
    // Insert before or after based on direction
    if (targetIdx > dragSrc) thumbs.insertBefore(ph, wrap.nextSibling)
    else thumbs.insertBefore(ph, wrap)
  })

  thumbs.addEventListener('dragleave', e => {
    // Only clear when leaving the whole thumbs container
    if (!thumbs.contains(e.relatedTarget)) {
      thumbs.querySelectorAll('.drag-placeholder').forEach(el => el.remove())
      dropTargetEl = null
    }
  })

  thumbs.addEventListener('drop', e => {
    e.preventDefault()
    thumbs.querySelectorAll('.drag-placeholder').forEach(el => el.remove())
    if (dragSrc === null || dropTargetEl === null) { dragSrc = null; dropTargetEl = null; return }
    const dropIdx = parseInt(dropTargetEl.dataset.idx)
    dropTargetEl = null
    if (dropIdx === dragSrc) { dragSrc = null; return }
    const moved = riddle.hints.splice(dragSrc, 1)[0]
    riddle.hints.splice(dropIdx, 0, moved)
    dragSrc = null
    openPhases.add(phase.id)
    openRiddles.add(riddle.id)
    renderGallery()
    scheduleSave()
  })

  body.appendChild(thumbs)
  wrap.appendChild(hdr)
  wrap.appendChild(body)
  return wrap
}

// ════════════════════════════════════════════════════════
// SETTINGS
// ════════════════════════════════════════════════════════
const chkNumImages = document.getElementById('chk-num-images')
const numImgOn     = document.getElementById('num-img-on')
const numImgOff    = document.getElementById('num-img-off')
const selNumFolder = document.getElementById('sel-num-folder')

function normPath(p) { return (p || '').replace(/\\/g, '/').toLowerCase() }

function refreshNumFolderList() {
  selNumFolder.innerHTML = '<option value="">— choose folder —</option>'
  state.numberFolders.forEach(f => {
    const opt = document.createElement('option')
    opt.value = f.path  // store relative
    opt.textContent = f.name
    if (normPath(f.path) === normPath(state.settings.activeNumFolder)) opt.selected = true
    selNumFolder.appendChild(opt)
  })
}

chkNumImages.onchange = e => {
  state.settings.imageMode = e.target.checked
  numImgOn.style.display  = e.target.checked ? 'flex' : 'none'
  numImgOff.style.display = e.target.checked ? 'none' : 'flex'
  sendStyle({
    imageMode:    e.target.checked,
    numberFolder: e.target.checked ? resolveNumFolder(state.settings.activeNumFolder) : null,
    fontFamily:   e.target.checked ? null : state.settings.fontFamily
  })
  scheduleSave()
}
selNumFolder.onchange = e => {
  const val = e.target.value
  state.settings.activeNumFolder = val
  if (!val) {
    // No folder selected — turn image mode off, timer shows errors
    state.settings.imageMode = false
    chkNumImages.checked = false
    numImgOn.style.display  = 'none'
    numImgOff.style.display = 'flex'
    sendStyle({ imageMode: false, numberFolder: null })
  } else {
    sendStyle({ numberFolder: resolveNumFolder(val) })
  }
  scheduleSave()
}
document.getElementById('btn-new-num-folder').onclick = async () => {
  const name = await showPrompt('Name for this number style:')
  if (!name) return
  // Always create inside assets/number-styles — no folder picker needed
  const base = await window.api.invoke('get-number-styles-dir')
  const full = await window.api.invoke('create-named-folder', base, name)
  const relFull = makeRelative(full)
  state.numberFolders.push({ name, path: relFull })
  state.settings.activeNumFolder = relFull
  refreshNumFolderList()
  await window.api.invoke('reveal-folder', full)
  scheduleSave()
}
document.getElementById('btn-open-num-folder').onclick = async () => {
  if (state.settings.activeNumFolder)
    await window.api.invoke('reveal-folder', resolveAssetPath(state.settings.activeNumFolder))
}

// Rename active number folder
document.getElementById('btn-rename-num-folder').onclick = async () => {
  const active = state.settings.activeNumFolder
  if (!active) return
  const folder = state.numberFolders.find(f => f.path === active)
  if (!folder) return
  const newName = await showPrompt(`Rename "${folder.name}" to:`)
  if (!newName || !newName.trim()) return
  try {
    const resolvedPath = resolveAssetPath(active)
    const newPath = await window.api.invoke('rename-folder', resolvedPath, newName.trim())
    folder.name = newName.trim()
    folder.path = makeRelative(newPath)
    state.settings.activeNumFolder = folder.path
    refreshNumFolderList()
    scheduleSave()
  } catch (err) {
    await showPrompt('Rename failed: ' + err.message)
  }
}

// Move folder up/down in the list
document.getElementById('btn-folder-up').onclick = () => {
  const active = state.settings.activeNumFolder
  const idx = state.numberFolders.findIndex(f => f.path === active)
  if (idx <= 0) return
  ;[state.numberFolders[idx - 1], state.numberFolders[idx]] =
   [state.numberFolders[idx], state.numberFolders[idx - 1]]
  refreshNumFolderList()
  scheduleSave()
}
document.getElementById('btn-folder-down').onclick = () => {
  const active = state.settings.activeNumFolder
  const idx = state.numberFolders.findIndex(f => f.path === active)
  if (idx === -1 || idx >= state.numberFolders.length - 1) return
  ;[state.numberFolders[idx], state.numberFolders[idx + 1]] =
   [state.numberFolders[idx + 1], state.numberFolders[idx]]
  refreshNumFolderList()
  scheduleSave()
}

// Delete selected number folder from the list
document.getElementById('btn-del-num-folder').onclick = async () => {
  const active = state.settings.activeNumFolder
  if (!active) return
  const folder = state.numberFolders.find(f => f.path === active)
  if (!folder) return
  const confirmed = await showPrompt(`Type DELETE to remove folder "${folder.name}" from list:`)
  if (confirmed !== 'DELETE') return
  state.numberFolders = state.numberFolders.filter(f => f.path !== active)
  state.settings.activeNumFolder = ''
  state.settings.imageMode = false
  chkNumImages.checked = false
  numImgOn.style.display  = 'none'
  numImgOff.style.display = 'flex'
  sendStyle({ imageMode: false, numberFolder: null })
  refreshNumFolderList()
  scheduleSave()
}

// Validate number folders on boot — remove any whose path no longer exists
async function validateNumberFolders() {
  const valid = []
  for (const f of state.numberFolders) {
    const resolved = resolveAssetPath(f.path)
    const exists = await window.api.invoke('check-folder-exists', resolved)
    if (exists) valid.push(f)
  }
  if (valid.length !== state.numberFolders.length) {
    state.numberFolders = valid
    // If active folder was removed, clear it
    const stillActive = valid.find(f => f.path === state.settings.activeNumFolder)
    if (!stillActive) {
      state.settings.activeNumFolder = ''
      state.settings.imageMode = false
    }
    refreshNumFolderList()
    scheduleSave()
  }
}
document.getElementById('sel-font').onchange = e => {
  state.settings.fontFamily = e.target.value
  sendStyle({ fontFamily: e.target.value })
  scheduleSave()
}

// ── Number size +/- ──────────────────────────────────
function applyNumberSize(size) {
  state.settings.numberSize = Math.round(size * 10) / 10
  document.getElementById('lbl-numsize').textContent =
    state.settings.numberSize.toFixed(1) + '×'
  sendStyle({ numberSize: state.settings.numberSize })
  scheduleSave()
}
document.getElementById('btn-numsize-up').onclick = () =>
  applyNumberSize((state.settings.numberSize || 1.0) + 0.1)
document.getElementById('btn-numsize-down').onclick = () =>
  applyNumberSize(Math.max(0.1, (state.settings.numberSize || 1.0) - 0.1))

document.getElementById('btn-bg-image').onclick = () => {
  const inp = document.createElement('input')
  inp.type = 'file'; inp.accept = 'image/*'
  inp.onchange = e => {
    const file = e.target.files[0]
    if (!file) return
    state.settings.bgImage = makeRelative(file.path)
    sendStyle({ bgImage: resolveAssetPath(state.settings.bgImage) })
    scheduleSave()
  }
  inp.click()
}
document.getElementById('btn-bg-clear').onclick = () => {
  state.settings.bgImage = ''
  sendStyle({ clearBg: true })
  scheduleSave()
}
const colorPicker = document.getElementById('sel-timer-color')
const colorLabel  = document.getElementById('lbl-timer-color')
colorPicker.oninput = e => {
  const hex = e.target.value
  colorLabel.textContent = hex
  state.settings.timerColor = hex
  sendStyle({ timerColor: hex })
  scheduleSave()
}

const SOUND_CLEAR_BTNS = {
  hintSound: 'btn-hint-sound-clear',
  gameoverSound: 'btn-gameover-sound-clear',
  countdownSound: 'btn-countdown-sound-clear',
}
function pickSound(labelId, stateKey) {
  const inp = document.createElement('input')
  inp.type = 'file'; inp.accept = 'audio/*'
  inp.onchange = e => {
    const file = e.target.files[0]
    if (!file) return
    state.settings[stateKey] = makeRelative(file.path)
    document.getElementById(labelId).textContent = file.name
    const clearBtn = SOUND_CLEAR_BTNS[stateKey]
    if (clearBtn) document.getElementById(clearBtn).style.display = 'inline-block'
    scheduleSave()
  }
  inp.click()
}
document.getElementById('btn-hint-sound').onclick =
  () => pickSound('lbl-hint-sound', 'hintSound')
document.getElementById('btn-gameover-sound').onclick =
  () => pickSound('lbl-gameover-sound', 'gameoverSound')
document.getElementById('btn-countdown-sound').onclick =
  () => pickSound('lbl-countdown-sound', 'countdownSound')

// Sound clear buttons
function clearSound(labelId, clearBtnId, stateKey) {
  state.settings[stateKey] = ''
  document.getElementById(labelId).textContent = 'No file'
  document.getElementById(clearBtnId).style.display = 'none'
  scheduleSave()
}
document.getElementById('btn-hint-sound-clear').onclick =
  () => clearSound('lbl-hint-sound', 'btn-hint-sound-clear', 'hintSound')
document.getElementById('btn-gameover-sound-clear').onclick =
  () => clearSound('lbl-gameover-sound', 'btn-gameover-sound-clear', 'gameoverSound')
document.getElementById('btn-countdown-sound-clear').onclick =
  () => clearSound('lbl-countdown-sound', 'btn-countdown-sound-clear', 'countdownSound')

document.getElementById('inp-countdown-trigger').oninput = e => {
  state.settings.countdownTrigger = parseInt(e.target.value) || 0
  scheduleSave()
}

document.getElementById('chk-hint-timeout').onchange = e => {
  state.settings.hintTimeoutEnabled = e.target.checked
  document.getElementById('inp-hint-timeout').disabled = !e.target.checked
  window.api.send('apply-style', {
    hintTimeoutEnabled: e.target.checked,
    hintTimeout: state.settings.hintTimeout
  })
  scheduleSave()
}
document.getElementById('inp-hint-timeout').oninput = e => {
  const val = Math.max(1, parseInt(e.target.value) || 10)
  state.settings.hintTimeout = val
  window.api.send('apply-style', {
    hintTimeoutEnabled: state.settings.hintTimeoutEnabled,
    hintTimeout: val
  })
  scheduleSave()
}

// One-time: grab (and immediately release) an audio-capture stream so
// Chromium unmasks real output-device labels in enumerateDevices.
// On machines without a microphone this fails harmlessly — labels then
// stay masked and we fall back to short-id names, same as before.
async function unlockAudioLabels() {
  try {
    if (!navigator.mediaDevices) return
    const s = await navigator.mediaDevices.getUserMedia({ audio: true })
    s.getTracks().forEach(t => t.stop())
  } catch { /* no capture device — non-fatal */ }
}

// Refresh pickers automatically when devices are plugged in / removed
// (e.g. a DisplayLink adapter exposing HDMI audio as a USB endpoint).
function initDeviceHotplug() {
  let t = null
  const refresh = () => {
    clearTimeout(t)
    t = setTimeout(() => { populateAudioDevices(); populateDisplayPickers() }, 300)
  }
  // A phone reaching this window over plain http is not a secure context,
  // so it has no navigator.mediaDevices at all. Sound comes out of the timer
  // machine either way, so there is nothing here for a phone to pick.
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener)
    navigator.mediaDevices.addEventListener('devicechange', refresh)
  window.api.on('displays-changed', refresh)
  const btn = document.getElementById('btn-refresh-devices')
  if (btn) btn.onclick = () => { populateAudioDevices(); populateDisplayPickers() }
}

// Selections are stored as {deviceId, label} so they survive replug/reboot:
// resolved by deviceId first, then self-healed by label match.
// Legacy entries (raw deviceId strings) are migrated in place.
function normalizeAudioSelections() {
  if (!Array.isArray(state.settings.audioDeviceIds))
    state.settings.audioDeviceIds = [[], []]
  ;[0, 1].forEach(r => {
    const arr = state.settings.audioDeviceIds[r]
    state.settings.audioDeviceIds[r] = (Array.isArray(arr) ? arr : [])
      .map(s => typeof s === 'string' ? { deviceId: s, label: '' } : s)
      .filter(s => s && s.deviceId)
  })
}

async function populateAudioDevices() {
  normalizeAudioSelections()
  if (!navigator.mediaDevices) {
    // No device list to show. Say so rather than leaving an empty box.
    ;[0, 1].forEach(roomIdx => {
      const list = document.getElementById('audio-device-list-' + roomIdx)
      if (list && !list.dataset.noDevices) {
        list.dataset.noDevices = '1'
        list.textContent = 'Sound comes out of the timer computer. Choose the speakers there.'
        list.style.cssText += ';font-size:11px;color:#777;padding:4px 0;'
      }
    })
    return
  }
  const devices = await navigator.mediaDevices.enumerateDevices()
  const outputs = devices.filter(d => d.kind === 'audiooutput')

  ;[0, 1].forEach(roomIdx => {
    const list = document.getElementById('audio-device-list-' + roomIdx)
    if (!list) return
    const sels = state.settings.audioDeviceIds[roomIdx]

    // Self-heal: stored id no longer exists but a device with the same
    // label does (Chromium re-issued the id) → adopt the new id.
    let healed = false
    sels.forEach(sel => {
      if (sel.label && !outputs.some(d => d.deviceId === sel.deviceId)) {
        const byLabel = outputs.find(d => d.label === sel.label)
        if (byLabel) { sel.deviceId = byLabel.deviceId; healed = true }
      }
    })
    if (healed) scheduleSave()

    list.innerHTML = ''
    const addRow = (deviceId, label, checked, missing) => {
      const row = document.createElement('div')
      row.className = 'audio-device-item'
      const chk = document.createElement('input')
      chk.type = 'checkbox'; chk.value = deviceId
      chk.dataset.label = label
      chk.checked = checked
      chk.onchange = () => {
        state.settings.audioDeviceIds[roomIdx] =
          [...list.querySelectorAll('input:checked')]
            .map(i => ({ deviceId: i.value, label: i.dataset.label || '' }))
        scheduleSave()
      }
      const lbl = document.createElement('label')
      lbl.textContent = (label || 'Output ' + deviceId.slice(0, 6)) +
                        (missing ? ' (not connected)' : '')
      if (missing) lbl.style.color = '#c44'
      row.appendChild(chk); row.appendChild(lbl)
      list.appendChild(row)
    }

    outputs.forEach(dev => {
      const sel = sels.find(s => s.deviceId === dev.deviceId)
      if (sel && dev.label) sel.label = dev.label // keep stored label fresh
      addRow(dev.deviceId, dev.label, !!sel, false)
    })
    // Selections whose device is currently absent stay visible (checked,
    // marked red) so an unplugged device never silently loses its selection.
    sels.filter(s => !outputs.some(d => d.deviceId === s.deviceId))
        .forEach(s => addRow(s.deviceId, s.label, true, true))
  })
}

async function populateDisplayPickers() {
  const displays = await window.api.invoke('get-displays')
  if (!Array.isArray(state.settings.displayMirrors))
    state.settings.displayMirrors = [[], []]

  ;[0, 1].forEach(roomIdx => {
    const list = document.getElementById('display-device-list-' + roomIdx)
    if (!list) return

    // Selections are stored as stable display IDs; array indices shift when
    // a display is hotplugged. Migrate legacy index entries to IDs in place.
    const sel = (state.settings.displayMirrors[roomIdx] || []).map(v => {
      if (displays.some(d => d.id === v)) return v          // already an id
      return displays[v] ? displays[v].id : v               // legacy index
    })
    state.settings.displayMirrors[roomIdx] = sel

    list.innerHTML = ''
    displays.forEach(d => {
      const row = document.createElement('div')
      row.className = 'audio-device-item'
      const chk = document.createElement('input')
      chk.type = 'checkbox'
      chk.value = d.id
      chk.checked = sel.includes(d.id)
      chk.onchange = () => {
        const ids = [...list.querySelectorAll('input:checked')].map(i => parseInt(i.value))
        state.settings.displayMirrors[roomIdx] = ids
        // Main process places windows by array index — translate at send time
        const indices = ids.map(id => displays.findIndex(dd => dd.id === id))
                           .filter(i => i >= 0)
        if (indices.length) {
          window.api.send('set-display-mirrors', {
            roomIndex: roomIdx, displayIndices: indices
          })
        }
        scheduleSave()
      }
      const lbl = document.createElement('label')
      lbl.textContent = d.label
      row.appendChild(chk)
      row.appendChild(lbl)
      list.appendChild(row)
    })
  })
}

// ════════════════════════════════════════════════════════
// CONTROL WINDOW POSITION
// ════════════════════════════════════════════════════════
// Bounds are captured every few seconds by saveWithBounds(); this flag only
// decides whether the main process uses them at the next launch.
const chkRememberWin = document.getElementById('chk-remember-window')
if (chkRememberWin) chkRememberWin.onchange = e => {
  state.rememberWindowPos = e.target.checked
  scheduleSave()
}

const btnResetWinPos = document.getElementById('btn-reset-window-pos')
if (btnResetWinPos) btnResetWinPos.onclick = () => {
  window.api.send('reset-window-position')
  // Persist the new default placement instead of waiting for the next tick
  setTimeout(saveWithBounds, 400)
}

// ════════════════════════════════════════════════════════
// DRAW-ON-HINT — drop a picture to annotate it before sending
// ════════════════════════════════════════════════════════
const IMG_EXT = ['.png','.jpg','.jpeg','.gif','.webp','.bmp']

function setupAnnotateDrops() {
  // Without this, dropping a file anywhere makes Electron navigate to it
  window.addEventListener('dragover', e => e.preventDefault())
  window.addEventListener('drop',     e => e.preventDefault())

  document.querySelectorAll('.annotate-drop').forEach(box => {
    const carriesImage = dt => dt && Array.from(dt.types)
      .some(t => t === 'text/er-timer-image' || t === 'Files')

    box.addEventListener('dragover', e => {
      if (!carriesImage(e.dataTransfer)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      box.classList.add('drag-over')
    })
    box.addEventListener('dragleave', () => box.classList.remove('drag-over'))
    box.addEventListener('drop', e => {
      e.preventDefault()
      box.classList.remove('drag-over')
      // Either a thumbnail from the library, or a file from Explorer
      const fromLibrary = e.dataTransfer.getData('text/er-timer-image')
      let imagePath = fromLibrary
      if (!imagePath && e.dataTransfer.files.length)
        imagePath = e.dataTransfer.files[0].path
      openDrawEditorFor(imagePath, !!fromLibrary,
        e.dataTransfer.getData('text/er-timer-riddle'))
    })
  })
}

// Open the draw editor for a picture, however it arrived: dragged with a
// mouse here, or dragged with a finger on a phone, where there are no drag
// events to listen for and the gesture calls this straight out.
let myDrawing = ''   // the drawing this window opened last
async function openDrawEditorFor(imagePath, fromLibrary, riddleId) {
  if (!imagePath) return
  if (!IMG_EXT.some(x => imagePath.toLowerCase().endsWith(x))) return

  // A picture from the library goes to the room its phase belongs to.
  // A file from outside has no phase, so with two rooms open we ask.
  let roomIndex = 0
  const home = fromLibrary ? homeOfPicture(imagePath, riddleId) : null
  if (fromLibrary) {
    roomIndex = phaseRoom(home && home.phase)
  } else if (state.twoRooms) {
    const first = await showChoice(
      'Which room is this picture for?',
      'It came from outside the hint library, so it has no room of its own.',
      roomLabel(0), roomLabel(1))
    roomIndex = first ? 0 : 1
  }
  myDrawing = `${Date.now()}-${Math.random()}`
  window.api.send('open-annotate', {
    roomIndex, imagePath,
    drawingId: myDrawing,
    riddleId: home ? home.riddle.id : '',     // where a saved drawing goes
    manager:  state.managerMode,
    style: { bgImage: resolveAssetPath(styleSourceFor(roomIndex).bgImage) || '' }
  })
}
window.openDrawEditorFor = openDrawEditorFor

// Editor sent its finished picture — behave exactly like a normal picture hint
window.api.on('annotate-result', ({ roomIndex, filePath }) => {
  const src = 'file:///' + filePath.replace(/\\/g, '/')
  document.querySelectorAll(`#phases-${roomIndex} .hint-thumb.selected`)
    .forEach(el => el.classList.remove('selected'))
  state.rooms[roomIndex].currentImageHint = src
  window.api.send('hint-image', { roomIndex, src })
  if (state.rooms[roomIndex].hintSoundOn !== false)
    playSound(state.settings.hintSound, roomIndex)
  updateClearButton(roomIndex)
  scheduleSave()
})

// A drawing was saved into the library, from here or from a phone. Every open
// control window takes it, or this one's next save would drop it again.
window.api.on('drawing-saved', ({ riddleId, original, file, drawingId }) => {
  const riddle = state.phases.flatMap(p => p.riddles).find(r => r.id === riddleId)
  if (!riddle) return
  if (!riddle.hints.includes(file)) {
    const at = riddle.hints.indexOf(original)
    riddle.hints.splice(at < 0 ? riddle.hints.length : at + 1, 0, file)
  }
  renderGallery()
  scheduleSave()
  showNote(`Saved in "${riddle.name}", right after the original`)
  // Show it to whoever made it. Anybody else may be about to click a picture,
  // and theirs must not move.
  if (drawingId === myDrawing) {
    const made = [...document.querySelectorAll('.hint-thumb')]
      .find(t => t.dataset.riddle === riddleId && t.dataset.path === file)
    if (made) made.scrollIntoView({ block: 'nearest' })
  }
})

// A room's stored selections, normalised to {deviceId,label} objects.
// Handles both the legacy format (raw deviceId strings) and the new one.
function roomAudioSelections(roomIndex) {
  const arr = (state.settings.audioDeviceIds || [[], []])[roomIndex] || []
  return arr.map(s => typeof s === 'string' ? { deviceId: s, label: '' } : s)
            .filter(s => s && s.deviceId)
}

// Send sound to a room's timer window with ALL of its assigned devices.
// tag groups sounds (hint/countdown/gameover) so stop-sound can halt them.
function playSound(filePath, roomIndex = -1, tag = 'hint') {
  if (!filePath) return
  filePath = resolveAssetPath(filePath)
  const rooms = roomIndex >= 0 ? [roomIndex] : (state.twoRooms ? [0, 1] : [0])
  rooms.forEach(r => {
    window.api.send('play-sound', {
      roomIndex: r, filePath, tag, deviceIds: roomAudioSelections(r)
    })
  })
}

// The sound of a hint given in this window. A phone may not know of any: its
// page has the settings from when it was loaded. The timer computer does.
function playHintSound(roomIndex) {
  if (window.ERT_REMOTE) window.api.send('play-sound', { roomIndex, tag: 'hint' })
  else playSound(state.settings.hintSound, roomIndex)
}

// ════════════════════════════════════════════════════════
// PRESETS
// ════════════════════════════════════════════════════════

// Default blank settings — used when creating a new preset from scratch
const DEFAULT_SETTINGS = {
  imageMode:        false,
  activeNumFolder:  '',
  fontFamily:       'Courier New',
  timerColor:       '#ffffff',
  bgImage:          '',
  hintSound:        '',
  gameoverSound:    '',
  countdownSound:   '',
  countdownTrigger: 0,
  audioDeviceIds:   [[], []],
  displayIndex:     [0, 1],
  displayMirrors:   [[], []],
  timerLayout:        null,
  numberSize:         1.0,
  hintTimeoutEnabled: false,
  hintTimeout:        10,
}

function refreshPresetList() {
  const sel = document.getElementById('sel-preset')
  sel.innerHTML = '<option value="">— no preset —</option>'
  state.presets.forEach((p, i) => {
    const opt = document.createElement('option')
    opt.value = i
    opt.textContent = p.name
    if (i === state.activePresetIndex) opt.selected = true
    sel.appendChild(opt)
  })
  // Update the indicator showing which preset is active
  const lbl = document.getElementById('lbl-active-preset')
  if (lbl) {
    const p = state.presets[state.activePresetIndex]
    lbl.textContent = p ? `Editing: ${p.name}` : ''
  }
}

// Load a preset — copies its settings into state and applies them
document.getElementById('sel-preset').onchange = e => {
  const idx = parseInt(e.target.value)
  if (isNaN(idx)) {
    state.activePresetIndex = null
    // Reset to clean defaults so the UI reflects a blank state
    state.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS))
    applyAllSettings()
    populateAudioDevices()
    populateDisplayPickers()
    refreshPresetList()
    scheduleSave()
    return
  }
  state.activePresetIndex = idx
  Object.assign(state.settings, JSON.parse(JSON.stringify(state.presets[idx].settings)))
  // If the saved activeNumFolder path doesn't match any known folder exactly,
  // try to match by folder name (handles app being moved or reinstalled)
  if (state.settings.activeNumFolder) {
    const exact = state.numberFolders.find(
      f => normPath(f.path) === normPath(state.settings.activeNumFolder)
    )
    if (!exact) {
      const savedName = state.settings.activeNumFolder.replace(/\\/g,'/').split('/').pop()
      const byName = state.numberFolders.find(f => f.name === savedName)
      if (byName) state.settings.activeNumFolder = byName.path
    }
  }
  applyAllSettings()
  populateAudioDevices()
  populateDisplayPickers()
  validateNumberFolders()
  refreshPresetList()
  scheduleSave()
}

// Delete the currently active preset
document.getElementById('btn-delete-preset').onclick = async () => {
  if (state.activePresetIndex === null) return
  const p = state.presets[state.activePresetIndex]
  if (!p) return
  const confirmed = await showPrompt(`Type DELETE to confirm removing preset "${p.name}":`)
  if (confirmed !== 'DELETE') return
  state.presets.splice(state.activePresetIndex, 1)
  state.activePresetIndex = null
  refreshPresetList()
  scheduleSave()
}

// Create new preset — resets to defaults first so you build from a clean slate
document.getElementById('btn-create-preset').onclick = async () => {
  const name = await showPrompt('Preset name:')
  if (!name) return
  // Reset to clean defaults
  state.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS))
  const newIdx = state.presets.length
  state.presets.push({ name, settings: JSON.parse(JSON.stringify(state.settings)) })
  state.activePresetIndex = newIdx
  applyAllSettings()
  populateAudioDevices()
  populateDisplayPickers()
  validateNumberFolders()
  refreshPresetList()
  scheduleSave()
}

function applyAllSettings() {
  const s = state.settings
  chkNumImages.checked = s.imageMode
  numImgOn.style.display  = s.imageMode ? 'flex' : 'none'
  numImgOff.style.display = s.imageMode ? 'none' : 'flex'
  document.getElementById('sel-font').value = s.fontFamily
  const cp = document.getElementById('sel-timer-color')
  const cl = document.getElementById('lbl-timer-color')
  // Handle old keyword values from saved state
  const colorMap = { white:'#ffffff', red:'#ff4444', green:'#5DCAA5', yellow:'#f0c040' }
  const hex = colorMap[s.timerColor] || s.timerColor || '#ffffff'
  if (cp) cp.value = hex
  if (cl) cl.textContent = hex
  document.getElementById('lbl-hint-sound').textContent =
    s.hintSound ? s.hintSound.split(/[/\\]/).pop() : 'No file'
  document.getElementById('btn-hint-sound-clear').style.display =
    s.hintSound ? 'inline-block' : 'none'
  document.getElementById('lbl-gameover-sound').textContent =
    s.gameoverSound ? s.gameoverSound.split(/[/\\]/).pop() : 'No file'
  document.getElementById('btn-gameover-sound-clear').style.display =
    s.gameoverSound ? 'inline-block' : 'none'
  document.getElementById('lbl-countdown-sound').textContent =
    s.countdownSound ? s.countdownSound.split(/[/\\]/).pop() : 'No file'
  document.getElementById('btn-countdown-sound-clear').style.display =
    s.countdownSound ? 'inline-block' : 'none'
  const triggerInp = document.getElementById('inp-countdown-trigger')
  if (triggerInp) triggerInp.value = s.countdownTrigger || 0
  document.getElementById('lbl-numsize').textContent =
    (s.numberSize || 1.0).toFixed(1) + '×'
  const chkTO = document.getElementById('chk-hint-timeout')
  const inpTO = document.getElementById('inp-hint-timeout')
  if (chkTO) chkTO.checked = s.hintTimeoutEnabled !== false
  if (inpTO) {
    inpTO.value = s.hintTimeout || 10
    inpTO.disabled = s.hintTimeoutEnabled === false
  }
  refreshNumFolderList()
  renderRoomStyleRow()
  pushRoomStyles()
}

// ════════════════════════════════════════════════════════
// STYLE SYNC — main asks us to re-push styles when win2 loads
// ════════════════════════════════════════════════════════
// Sync styles to all timer windows (called when a new window opens)
// ════════════════════════════════════════════════════════
// PER-ROOM LOOK
// ════════════════════════════════════════════════════════
// Each room's timer is already its own window, so giving them separate
// looks is a matter of keeping two sets of these keys and sending each
// window its own. state.settings always holds the room being edited, so
// every control below goes on reading and writing it as it always did.
const STYLE_KEYS = ['bgImage', 'imageMode', 'activeNumFolder', 'fontFamily',
                    'timerColor', 'numberSize', 'timerLayout']
let styleRoom = 0

function styleOf (src) {
  const out = {}
  STYLE_KEYS.forEach(k => { out[k] = src[k] })
  return out
}
function ensureRoomStyles () {
  if (!Array.isArray(state.roomStyles) || state.roomStyles.length !== 2) {
    // An older setup, or a fresh one: both rooms start from what is there.
    state.roomStyles = [styleOf(state.settings), styleOf(state.settings)]
  }
  if (typeof state.styleLinked !== 'boolean') state.styleLinked = true
}
// Put what is on screen back into the room it belongs to.
function captureRoomStyle () {
  ensureRoomStyles()
  const cur = styleOf(state.settings)
  state.roomStyles[styleRoom] = cur
  if (state.styleLinked) state.roomStyles[styleRoom === 0 ? 1 : 0] = { ...cur }
}
function styleSourceFor (roomIndex) {
  ensureRoomStyles()
  if (roomIndex === styleRoom) return state.settings
  return { ...state.settings, ...state.roomStyles[roomIndex] }
}
// A change made while one room is selected goes to that room alone, unless
// the two are linked, in which case every timer window gets it.
function sendStyle (patch) {
  if (state.styleLinked) { window.api.send('apply-style', patch); return }
  window.api.send('push-styles-to-room', { roomIndex: styleRoom, data: patch })
}
function pushRoomStyles () {
  captureRoomStyle()
  ;[0, 1].forEach(r => window.api.send('push-styles-to-room',
    { roomIndex: r, data: buildStylePayload(r) }))
}
function switchStyleRoom (n) {
  if (n === styleRoom) return
  captureRoomStyle()
  styleRoom = n
  Object.assign(state.settings, state.roomStyles[n])
  applyAllSettings()
  renderRoomStyleRow()
  scheduleSave()
}
function renderRoomStyleRow () {
  const row = document.getElementById('row-room-style')
  if (!row) return
  row.style.display = state.twoRooms ? '' : 'none'
  const chk = document.getElementById('chk-link-rooms')
  if (chk) chk.checked = state.styleLinked !== false
  const tabs = document.getElementById('room-style-tabs')
  if (tabs) tabs.style.display = state.styleLinked === false ? 'inline-flex' : 'none'
  const r1 = document.getElementById('btn-style-r1')
  const r2 = document.getElementById('btn-style-r2')
  if (r1) r1.classList.toggle('is-on', styleRoom === 0)
  if (r2) r2.classList.toggle('is-on', styleRoom === 1)
}

function buildStylePayload(roomIndex) {
  const s = typeof roomIndex === 'number' ? styleSourceFor(roomIndex) : state.settings
  return {
    imageMode:    s.imageMode,
    numberFolder: s.imageMode ? resolveNumFolder(s.activeNumFolder) : null,
    fontFamily:   s.imageMode ? null : s.fontFamily,
    timerColor:   s.timerColor,
    bgImage:      s.bgImage ? resolveAssetPath(s.bgImage) : null,
    clearBg:      !s.bgImage,
    layout:             s.timerLayout || null,
    numberSize:         s.numberSize  || 1.0,
    hintTimeoutEnabled: s.hintTimeoutEnabled !== false,
    hintTimeout:        s.hintTimeout || 10,
  }
}

// Legacy: win2 sync (kept for compatibility)
window.api.on('sync-styles-to-win2', () => {
  window.api.send('apply-style', buildStylePayload())
})

// A room's window or mirror just opened: send that room its own look.
window.api.on('sync-styles-to-room', data => {
  const r = data && typeof data.roomIndex === 'number' ? data.roomIndex : null
  if (r === null) { pushRoomStyles(); return }
  window.api.send('push-styles-to-room', { roomIndex: r, data: buildStylePayload(r) })
})

// ════════════════════════════════════════════════════════
// LAYOUT MODE
// ════════════════════════════════════════════════════════
let layoutModeActive = false

document.getElementById('btn-layout').onclick = () => {
  layoutModeActive = true
  window.api.send('set-layout-mode', { on: true })
}

// Timer window Done button clicked — exit layout mode
window.api.on('layout-mode-done', () => {
  layoutModeActive = false
  window.api.send('set-layout-mode', { on: false })
})

// Timer window saved new positions — persist them
window.api.on('save-layout', data => {
  state.settings.timerLayout = data.positions
  scheduleSave()
})

// ════════════════════════════════════════════════════════
// SAVE WINDOW BOUNDS — save every 5s and on page hide
// (beforeunload can't await, so we save proactively)
// ════════════════════════════════════════════════════════
async function saveWithBounds() {
  // A phone never writes the config. It holds it as it was when its page
  // loaded and is never told about pictures or settings added afterwards, so
  // saving from here would put that stale copy back over the real one every
  // five seconds and wipe the GM's library. The timer computer owns the file.
  if (window.ERT_REMOTE) return
  // A setup was just restored and this window still holds the old one.
  if (window.ertSavingFrozen) return
  try {
    const bounds = await window.api.invoke('get-window-bounds')
    state.windowBounds = bounds
    const toSave = JSON.parse(JSON.stringify(state))
    toSave.timerRunning = false
    await window.api.invoke('state-save', toSave)
  } catch {}
}
setInterval(saveWithBounds, 5000)  // save every 5s
window.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveWithBounds()
})

// ════════════════════════════════════════════════════════
// BOOT
// ════════════════════════════════════════════════════════
window.api.getVersion().then(v => {
  const el = document.getElementById('lbl-version')
  if (el) el.textContent = 'ER Timer v' + v
})

document.getElementById('btn-check-update').onclick = () => {
  window.api.send('check-for-updates')
  const bar = document.getElementById('update-status')
  if (bar) { bar.textContent = '🔄 Checking for updates...'; bar.style.display = 'block' }
}

// The bottom bar. The updater and the notes below share it, and its timer with
// it: neither may take the other's line away early.
let barHideTimer = null
window.api.on('updater-status', msg => {
  const bar = document.getElementById('update-status')
  if (!bar) return
  clearTimeout(barHideTimer)
  if (msg) {
    bar.textContent = '🔄 ' + msg
    bar.style.display = 'block'
    // Auto-hide non-critical messages after 3 seconds
    const autoHide = ['Checking for updates...', 'Up to date', 'Update check failed']
    if (autoHide.some(s => msg.includes(s))) {
      barHideTimer = setTimeout(() => { bar.style.display = 'none' }, 3000)
    }
  } else {
    bar.style.display = 'none'
  }
})

// A timer window could not play a sound: neither its file nor the copy kept of
// it, or its selected device is off.
// Policy: stay silent on that device and warn the GM — never fall back
// to an output the GM did not select.
window.api.on('audio-error', d => showNote(d.file
  ? `⚠ The sound "${d.file}" did not play: the file is missing or not readable`
  : `⚠ Sound could not play on "${d.label}" (Room ${d.roomIndex + 1}): device not connected`))

// A line in the bottom bar for a few seconds.
function showNote(text) {
  const bar = document.getElementById('update-status')
  if (!bar) return
  clearTimeout(barHideTimer)
  bar.textContent = text
  bar.style.display = 'block'
  barHideTimer = setTimeout(() => { bar.style.display = 'none' }, 6000)
}

boot()

// ════════════════════════════════════════════════════════
// REMOTE CONTROL — run this same window on a phone
// ════════════════════════════════════════════════════════
;(function setupRemote () {
  const btn     = document.getElementById('btn-remote')
  const overlay = document.getElementById('remote-overlay')
  if (!btn || !overlay) return

  // On the phone this very button would offer a remote for the remote.
  if (window.ERT_REMOTE) { btn.style.display = 'none'; return }

  const step  = document.getElementById('remote-step')
  const qrBox = document.getElementById('remote-qr')
  const urlEl = document.getElementById('remote-url')

  const show = () => { overlay.style.display = 'flex' }
  const hide = () => { overlay.style.display = 'none' }

  function paint (info) {
    if (!info || !info.running) {
      step.textContent = 'Remote is off.'
      qrBox.innerHTML  = ''
      urlEl.textContent = ''
      btn.style.background = '#fff'
      btn.style.color      = '#1a1a2e'
      return
    }
    step.textContent = 'Scan this with the phone camera, then open the link.'
    if (info.qr) qrBox.innerHTML = info.qr
    urlEl.textContent = info.url
    btn.style.background = '#1a1a2e'
    btn.style.color      = '#fff'
  }

  btn.addEventListener('click', async () => {
    show()
    try {
      // Starting an already-running server just reports it, and either way
      // we get back the address plus a fresh QR of it.
      paint(await window.api.invoke('remote-start'))
    } catch (err) {
      step.textContent = 'Could not start the remote: ' + (err && err.message || err)
      qrBox.innerHTML = ''
    }
  })

  document.getElementById('btn-remote-close').addEventListener('click', hide)
  document.getElementById('btn-remote-stop').addEventListener('click', async () => {
    try { paint(await window.api.invoke('remote-stop')) } catch (err) { /* already off */ }
    hide()
  })
  overlay.addEventListener('click', e => { if (e.target === overlay) hide() })
})()

// A hint was sent, by this window or by a phone running this same window.
// Catch up so every control surface shows the same thing: the Clear screen
// button lit, and the picture that is on the players' screen ringed.
window.api.on('peer-hint', ({ roomIndex, kind, text, src }) => {
  const r = state.rooms[roomIndex]
  if (!r) return

  if (kind === 'text') {
    r.currentTextHint = text || ''
    // The text box is left alone on purpose: someone may be mid-sentence in it.
  } else if (kind === 'image') {
    r.currentImageHint = src || ''
    document.querySelectorAll(`#phases-${roomIndex} .hint-thumb`).forEach(el => {
      el.classList.toggle('selected', el.dataset.src === src)
    })
  } else {
    r.currentTextHint  = ''
    r.currentImageHint = ''
    clearRoomHighlight(roomIndex)
  }
  updateClearButton(roomIndex)
})

// ════════════════════════════════════════════════════════
// RESTORE: an earlier setup, or a gallery rebuilt from folders
// ════════════════════════════════════════════════════════
;(function setupRestore () {
  const btn = document.getElementById('btn-restore')
  const overlay = document.getElementById('restore-overlay')
  if (!btn || !overlay) return
  // Both of these reach into the timer computer's own files and restart it.
  if (window.ERT_REMOTE) { btn.style.display = 'none'; return }

  const listEl  = document.getElementById('restore-list')
  const foundEl = document.getElementById('rebuild-found')
  const show = on => { overlay.style.display = on ? 'flex' : 'none' }

  const when = iso => {
    const d = new Date(iso)
    const today = new Date()
    const sameDay = d.toDateString() === today.toDateString()
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    return sameDay ? `today ${time}` : `${d.toLocaleDateString()} ${time}`
  }
  const describe = b => {
    if (b.broken) return 'cannot be read'
    const bits = []
    bits.push(`${b.pictures} picture${b.pictures === 1 ? '' : 's'} in ${b.phases} phase${b.phases === 1 ? '' : 's'}`)
    if (b.bg) bits.push('background')
    if (b.presets) bits.push(`${b.presets} preset${b.presets === 1 ? '' : 's'}`)
    if (b.styles) bits.push(`${b.styles} number style${b.styles === 1 ? '' : 's'}`)
    return bits.join(', ')
  }

  async function loadList () {
    listEl.textContent = 'Looking\u2026'
    let backups = []
    try { backups = await window.api.invoke('list-state-backups') } catch {}
    if (!backups || !backups.length) {
      listEl.innerHTML = '<p style="margin:0;color:#777;">No backups yet. The timer starts keeping them from this version on, so the next change you make leaves one behind.</p>'
      return
    }
    listEl.innerHTML = ''
    backups.forEach(b => {
      const row = document.createElement('div')
      row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid #f0f0f5;'
      const txt = document.createElement('div')
      txt.style.cssText = 'flex:1;line-height:1.4;'
      txt.innerHTML = `<strong style="color:#1a1a2e;">${when(b.when)}</strong><br><span style="color:#777;font-size:11.5px;">${describe(b)}</span>`
      const put = document.createElement('button')
      put.textContent = 'Put this back'
      put.style.cssText = 'padding:6px 12px;border:1px solid #1a1a2e;border-radius:6px;background:#fff;color:#1a1a2e;font-size:11.5px;cursor:pointer;font-family:inherit;font-weight:600;white-space:nowrap;'
      put.disabled = !!b.broken
      if (b.broken) put.style.opacity = '.4'
      put.onclick = async () => {
        if (!confirm(`Put the setup from ${when(b.when)} back?\n\n${describe(b)}\n\nThe timer restarts. What you have now is kept as a backup, so this can be undone.`)) return
        put.textContent = 'Restoring\u2026'
        const res = await window.api.invoke('restore-state-backup', b.file)
        if (!res || !res.ok) { alert((res && res.error) || 'that did not work'); put.textContent = 'Put this back'; return }
        await window.api.invoke('restart-app')
      }
      row.appendChild(txt); row.appendChild(put)
      listEl.appendChild(row)
    })
  }

  // Nobody should have to guess which folder to point at, least of all when
  // their setup has just gone missing.
  async function findPictures () {
    foundEl.textContent = 'Looking through your pictures\u2026'
    let hits = []
    try { hits = await window.api.invoke('find-picture-folders') } catch {}
    if (!hits || !hits.length) {
      foundEl.innerHTML = '<span style="color:#c44;">No folders with pictures turned up. Use Choose a folder and point at them.</span>'
      return
    }
    foundEl.innerHTML = '<strong style="color:#1a1a2e;">Folders with pictures in them:</strong>'
    hits.forEach(h => {
      const row = document.createElement('div')
      row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid #f0f0f5;'
      const txt = document.createElement('div')
      txt.style.cssText = 'flex:1;line-height:1.35;word-break:break-all;'
      txt.innerHTML = `<span style="color:#1a1a2e;">${h.path}</span><br><span style="color:#777;font-size:11px;">${h.pictures} picture${h.pictures === 1 ? '' : 's'}</span>`
      const use = document.createElement('button')
      use.textContent = 'Use this'
      use.style.cssText = 'padding:5px 11px;border:1px solid #1a1a2e;border-radius:6px;background:#fff;color:#1a1a2e;font-size:11.5px;cursor:pointer;font-family:inherit;font-weight:600;white-space:nowrap;'
      use.onclick = () => showScan(h.path)
      row.appendChild(txt); row.appendChild(use)
      foundEl.appendChild(row)
    })
  }
  document.getElementById('btn-rebuild-find').onclick = findPictures

  async function showScan (folder) {
    foundEl.textContent = 'Reading the folder\u2026'
    let res = null
    try { res = await window.api.invoke('scan-picture-tree', folder) } catch {}
    if (!res) { foundEl.textContent = ''; return }
    const pics = res.phases.reduce((n, p) =>
      n + p.riddles.reduce((m, r) => m + r.hints.length, 0), 0)
    if (!pics) {
      foundEl.innerHTML = `<span style="color:#c44;">No pictures in that folder.</span>`
      return
    }
    const names = res.phases.map(p =>
      `${p.name} (${p.riddles.map(r => r.name).join(', ')})`).join('<br>')
    foundEl.innerHTML =
      `<strong style="color:#1a1a2e;">${pics} pictures in ${res.phases.length} phase${res.phases.length === 1 ? '' : 's'}:</strong><br>` +
      `<span style="color:#777;">${names}</span><br>`
    // A path is a poor way to recognise your own pictures. Show them.
    const strip = document.createElement('div')
    strip.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;margin-top:9px;'
    const sample = []
    res.phases.forEach(p => p.riddles.forEach(r => r.hints.forEach(h => sample.push(h))))
    const every = Math.max(1, Math.floor(sample.length / 12))
    sample.filter((_, i) => i % every === 0).slice(0, 12).forEach(src => {
      const im = document.createElement('img')
      im.src = src
      im.loading = 'lazy'; im.decoding = 'async'
      im.title = src
      im.style.cssText = 'width:52px;height:52px;object-fit:cover;border-radius:5px;border:1px solid #ddd;background:#f4f4f8;'
      strip.appendChild(im)
    })
    foundEl.appendChild(strip)

    const add = document.createElement('button')
    add.textContent = 'Add these to the gallery'
    add.style.cssText = 'margin-top:10px;padding:7px 14px;border:1px solid #2a7;border-radius:7px;background:#2a7;color:#fff;font-size:12px;cursor:pointer;font-family:inherit;font-weight:600;'
    add.onclick = async () => {
      add.disabled = true
      add.textContent = 'Adding\u2026'
      // The app writes this, not the window: it has to survive a phone doing
      // the rebuild, and a phone is not allowed to save the setup.
      const out = await window.api.invoke('add-phases', res.phases)
      if (!out || !out.ok) {
        foundEl.innerHTML = `<span style="color:#c44;">${(out && out.error) || 'that did not work'}</span>`
        return
      }
      foundEl.innerHTML = `<span style="color:#2a7;font-weight:600;">Added. ${out.pictures} pictures are back in the gallery.</span>`
    }
    foundEl.appendChild(add)
  }

  document.getElementById('btn-rebuild-pick').onclick = () => showScan(null)

  // The search runs on its own. Someone opening this has lost something and
  // should not have to ask the app to go looking.
  btn.onclick = () => { show(true); loadList(); findPictures() }
  document.getElementById('btn-restore-close').onclick = () => { show(false); showBackupCount() }
  overlay.onclick = e => { if (e.target === overlay) { show(false); showBackupCount() } }

  // Say so in the settings, so it is visible that the setup is being kept
  // without having to open anything.
  async function showBackupCount () {
    const lbl = document.getElementById('lbl-backup-count')
    if (!lbl) return
    try {
      const list = await window.api.invoke('list-state-backups')
      if (!list || !list.length) { lbl.textContent = ''; return }
      const newest = new Date(list[0].when)
      const today = newest.toDateString() === new Date().toDateString()
      lbl.textContent = `${list.length} saved, newest ` +
        (today ? newest.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
               : newest.toLocaleDateString())
    } catch { lbl.textContent = '' }
  }
  showBackupCount()
  window.api.on('phases-added', () => showBackupCount())
})()

// A restore has landed: stop writing, the app is about to come back up on it.
window.api.on('state-frozen', () => { window.ertSavingFrozen = true })

// The app added rebuilt phases. Take them, or this window's next save drops them.
window.api.on('phases-added', list => {
  if (!Array.isArray(list)) return
  list.forEach(p => { if (!state.phases.some(x => x.id === p.id)) state.phases.push(p) })
  renderGallery()
})

// ════════════════════════════════════════════════════════
// WHICH ROOM THE LOOK SETTINGS ARE EDITING
// ════════════════════════════════════════════════════════
;(function setupRoomStyleSwitch () {
  const chk = document.getElementById('chk-link-rooms')
  const r1  = document.getElementById('btn-style-r1')
  const r2  = document.getElementById('btn-style-r2')
  if (!chk || !r1 || !r2) return

  chk.onchange = e => {
    ensureRoomStyles()
    captureRoomStyle()
    state.styleLinked = e.target.checked
    if (state.styleLinked) {
      // Back to one look: whichever room is on screen wins, so the GM sees
      // the change they are looking at spread to both rather than vanish.
      const cur = styleOf(state.settings)
      state.roomStyles = [{ ...cur }, { ...cur }]
    }
    renderRoomStyleRow()
    pushRoomStyles()
    scheduleSave()
  }
  r1.onclick = () => switchStyleRoom(0)
  r2.onclick = () => switchStyleRoom(1)
  renderRoomStyleRow()
})()
