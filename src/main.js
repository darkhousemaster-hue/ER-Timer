const { app, BrowserWindow, ipcMain, screen, dialog, shell, session } = require('electron')
const { autoUpdater } = require('electron-updater')
const path = require('path')
const fs   = require('fs')
const crypto = require('crypto')

let controlWin       = null
let minimizeBtnWin   = null
let timerWin1        = null
let timerWin2        = null

// Mirror windows per room: mirrorWins[roomIndex] = [BrowserWindow, ...]
const mirrorWins = { 0: [], 1: [] }

const USER_DATA = app.getPath('userData')
const DATA_PATH = path.join(USER_DATA, 'state.json')

// ── Remote control ────────────────────────────────────────────────────────
// A phone runs the real control window in its browser. It cannot use Electron
// IPC, so the remote server replays its calls through these two seams: every
// invoke handler is kept in a registry it can call, and everything pushed to
// the control window is pushed to it as well. With no phone connected both
// behave exactly as the plain ipcMain versions did.
const remote = require('./remote-server')
const invokeHandlers = {}

function handleInvoke(channel, fn) {
  invokeHandlers[channel] = fn
  ipcMain.handle(channel, fn)
}

function controlSend(channel, data) {
  if (controlWin && !controlWin.isDestroyed()) controlWin.webContents.send(channel, data)
  remote.broadcast(channel, data)
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(DATA_PATH, 'utf8')) }
  catch { return null }
}
const BACKUP_DIR = path.join(USER_DATA, 'state-backups')
const KEEP_BACKUPS = 20   // the most recent changes
const KEEP_DAYS    = 30   // plus the first of each day, going back a month

// The clock and the window position change constantly, so comparing the whole
// file would make a backup every few seconds and bury the useful ones.
function settingsFingerprint(text) {
  try {
    const o = JSON.parse(text)
    delete o.digits; delete o.windowBounds; delete o.timerRunning
    if (Array.isArray(o.rooms)) o.rooms.forEach(r => {
      delete r.currentTextHint; delete r.currentImageHint
    })
    return JSON.stringify(o)
  } catch { return text }
}

// Keep the recent ones, and the first of each day beyond that. Twenty alone
// covers only the last twenty edits, which during an afternoon of setting a
// room up can be a single hour: no use for going back to "how it was last
// week". The daily keepers make that possible without the folder growing.
function pruneBackups () {
  let files
  try {
    files = fs.readdirSync(BACKUP_DIR).filter(f => /^state-.*\.json$/.test(f)).sort()
  } catch { return }
  const keep = new Set(files.slice(-KEEP_BACKUPS))
  const firstOfDay = new Map()
  files.forEach(f => {
    const day = f.slice(6, 16)                    // state-YYYY-MM-DD...
    if (!firstOfDay.has(day)) firstOfDay.set(day, f)
  })
  ;[...firstOfDay.values()].slice(-KEEP_DAYS).forEach(f => keep.add(f))
  files.forEach(f => {
    if (!keep.has(f)) { try { fs.unlinkSync(path.join(BACKUP_DIR, f)) } catch {} }
  })
}

// A copy from before anything in this session touched it. Without it, a
// timer that is opened, wrecked and closed again leaves nothing to go back
// to, because backups are only written when something actually changes.
function snapshotState (why) {
  try {
    if (!fs.existsSync(DATA_PATH)) return
    const cur = fs.readFileSync(DATA_PATH, 'utf8')
    fs.mkdirSync(BACKUP_DIR, { recursive: true })
    const newest = fs.readdirSync(BACKUP_DIR)
      .filter(f => /^state-.*\.json$/.test(f)).sort().pop()
    if (newest) {
      const prev = fs.readFileSync(path.join(BACKUP_DIR, newest), 'utf8')
      if (settingsFingerprint(prev) === settingsFingerprint(cur)) return
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    fs.writeFileSync(path.join(BACKUP_DIR, `state-${stamp}.json`), cur)
    pruneBackups()
    require('electron-log').info(`[backup] snapshot taken (${why})`)
  } catch (err) { try { require('electron-log').warn('[backup] snapshot failed', err) } catch {} }
}

function saveState(state) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true })
  const next = JSON.stringify(state, null, 2)
  // This one file holds the GM's whole setup: the picture library, the
  // background, the sounds, the presets. It was written straight over itself
  // with nothing to go back to, so losing it lost everything. Keep the last
  // few versions from before each real change.
  try {
    const prev = fs.existsSync(DATA_PATH) ? fs.readFileSync(DATA_PATH, 'utf8') : null
    if (prev && settingsFingerprint(prev) !== settingsFingerprint(next)) {
      fs.mkdirSync(BACKUP_DIR, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      fs.writeFileSync(path.join(BACKUP_DIR, `state-${stamp}.json`), prev)
      pruneBackups()
    }
  } catch { /* a backup going wrong must never stop the save itself */ }
  fs.writeFileSync(DATA_PATH, next)
}

// ── Sounds ────────────────────────────────────────────────────────────────
// A sound is only remembered by where its file lies. Once that was moved,
// renamed or deleted, or the USB stick was out, the players heard nothing and
// nobody was told. So every sound of the setup is kept here as well. The file
// itself is still the one that plays, this is for when it does not.
const SOUND_DIR  = path.join(USER_DATA, 'sounds')
const SOUND_KEYS = { hint: 'hintSound', countdown: 'countdownSound', gameover: 'gameoverSound' }
// The same as resolveAssetPath in the control window.
const soundPath = p => path.resolve(
  p.startsWith('::userData::') ? USER_DATA + p.slice('::userData::'.length) : p)
const keptSound = file => path.join(SOUND_DIR,
  crypto.createHash('sha1').update(soundPath(file)).digest('hex') + path.extname(file))

const soundsSeen = new Set(), soundsBusy = new Set()
let keeping = Promise.resolve()
// Take a copy. There only is a new one once the file has played, so that one
// that was damaged since does not take its place. In the background and one
// after the other: a drive that is slow to answer must not hold up the clock.
function keepSound(file, played) {
  if (soundsBusy.has(file)) return
  soundsBusy.add(file)
  keeping = keeping.then(async () => {
    const to   = keptSound(file), part = `${to}.${process.pid}.part`
    const kept = await fs.promises.stat(to).catch(() => null)
    if (kept && !played) return
    const now  = await fs.promises.stat(file)
    if (kept && kept.size === now.size && kept.mtimeMs >= now.mtimeMs) return
    await fs.promises.mkdir(SOUND_DIR, { recursive: true })
    await fs.promises.copyFile(file, part)
    await fs.promises.chmod(part, 0o644)       // read only, it could never be replaced
    await fs.promises.rename(part, to)
  }).catch(() => {})            // not there right now: the one kept earlier stays
    .then(() => soundsBusy.delete(file))
}
// Every sound of a setup and its presets, as soon as it is in there.
function keepSounds(st) {
  for (const o of [st, ...((st && st.presets) || [])]) {
    for (const k of Object.values(SOUND_KEYS)) {
      const file = o && o.settings && o.settings[k] && soundPath(o.settings[k])
      if (!file || soundsSeen.has(file)) continue
      soundsSeen.add(file)
      keepSound(file)
    }
  }
}

// What a sound is set to right now, and the speakers of that room.
function soundNow(tag, roomIndex) {
  const s = (loadState() || {}).settings || {}, file = s[SOUND_KEYS[tag]]
  return {
    filePath:  file ? soundPath(file) : '',
    deviceIds: ((s.audioDeviceIds || [])[roomIndex] || [])
      .map(d => typeof d === 'string' ? { deviceId: d, label: '' } : d)
      .filter(d => d && d.deviceId)
  }
}

// Send to a specific room's main window + all its mirrors
function sendToRoom(roomIndex, channel, data) {
  const win = roomIndex === 0 ? timerWin1 : timerWin2
  if (win && !win.isDestroyed()) win.webContents.send(channel, data)
  mirrorWins[roomIndex].forEach(w => {
    if (w && !w.isDestroyed()) w.webContents.send(channel, data)
  })
}

// Send to ALL rooms and mirrors (timer-tick, apply-style)
function sendToAll(channel, data) {
  sendToRoom(0, channel, data)
  sendToRoom(1, channel, data)
}

function createTimerWindow(roomIndex, display, savedBounds, fullscreen) {
  const preload = path.join(__dirname, 'preload.js')
  const { x, y, width, height } = display.workArea
  const bounds = savedBounds || {
    width:  Math.floor(width  * 0.75),
    height: Math.floor(height * 0.85),
    x: x + Math.floor(width  * 0.12),
    y: y + Math.floor(height * 0.08),
  }
  const win = new BrowserWindow({
    ...bounds,
    title: `ER Timer — Room ${roomIndex + 1}`,
    icon: path.join(__dirname, '..', 'assets', 'icons', 'icon.png'),
    backgroundColor: '#0a0a12',
    webPreferences: { nodeIntegration: false, contextIsolation: true, preload }
  })
  win._askedBounds = { ...bounds }
  win.setMenuBarVisibility(false)
  win.setAutoHideMenuBar(true)
  if (fullscreen) win.setFullScreen(true)
  win.loadFile(path.join(__dirname, 'windows', 'timer.html'))
  win.webContents.on('did-finish-load', () => {
    win.webContents.send('init-room', { roomIndex })
  })
  return win
}

// Create a mirror window for a given room on a specific display.
// savedBounds is what this mirror was last sized to on this same screen; with
// none it fills the screen, which is what a player display usually wants.
function createMirrorWindow(roomIndex, display, savedBounds, fullscreen) {
  const preload = path.join(__dirname, 'preload.js')
  const { x, y, width, height } = display.workArea
  const bounds = boundsOnSomeDisplay(savedBounds) ? savedBounds : { x, y, width, height }
  const win = new BrowserWindow({
    ...bounds,
    title: `ER Timer — Room ${roomIndex + 1} (Mirror)`,
    icon: path.join(__dirname, '..', 'assets', 'icons', 'icon.png'),
    backgroundColor: '#0a0a12',
    webPreferences: { nodeIntegration: false, contextIsolation: true, preload }
  })
  // Remember which screen this mirror belongs to, so its size can be saved
  // and handed back to the mirror that reopens on the same screen.
  win._displayId = display.id
  win._askedBounds = { ...bounds }
  win.setMenuBarVisibility(false)
  win.setAutoHideMenuBar(true)
  if (fullscreen) win.setFullScreen(true)
  win.loadFile(path.join(__dirname, 'windows', 'timer.html'))
  win.webContents.on('did-finish-load', () => {
    // Init with roomIndex so hints are filtered correctly.
    // mirror:true → this window renders video only and never plays audio
    // (otherwise every mirror would double the room's sound).
    win.webContents.send('init-room', { roomIndex, mirror: true })
    // Push current styles from control window
    controlSend('sync-styles-to-room', { roomIndex })
  })
  win.on('closed', () => {
    // Remove from mirrorWins array when closed
    mirrorWins[roomIndex] = mirrorWins[roomIndex].filter(w => w !== win)
  })
  return win
}

function closeAllMirrors(roomIndex) {
  mirrorWins[roomIndex].forEach(w => { if (!w.isDestroyed()) w.close() })
  mirrorWins[roomIndex] = []
}

function openTimerWin2(savedBounds, fullscreen) {
  if (timerWin2 && !timerWin2.isDestroyed()) return
  const displays = screen.getAllDisplays()
  // Use saved bounds display if available, otherwise second display or first
  const display = displays[1] || displays[0]
  timerWin2 = createTimerWindow(1, display, savedBounds, fullscreen)
  timerWin2.on('closed', () => {
    timerWin2 = null
    closeAllMirrors(1)
  })
  timerWin2.webContents.once('did-finish-load', () => {
    controlSend('sync-styles-to-room', { roomIndex: 1 })
  })
}

function closeTimerWin2() {
  closeAllMirrors(1)
  if (timerWin2 && !timerWin2.isDestroyed()) timerWin2.close()
  timerWin2 = null
}

app.whenReady().then(() => {
  // Before this session touches anything, so there is always a way back to
  // how the timer was when it was opened.
  snapshotState('app start')
  const saved = loadState()
  const wb = saved?.windowBounds || {}
  minBtnPos = wb.icon || null
  const displays = screen.getAllDisplays()

  // Restore timer1 on saved display, default to first display
  const t1Display = displays[0]
  timerWin1 = createTimerWindow(0, t1Display, wb.timer1, wb.timer1Fullscreen)
  timerWin1.on('closed', () => {
    timerWin1 = null
    closeAllMirrors(0)
  })

  // Restore room 2 if it was open
  if (saved?.twoRooms) {
    openTimerWin2(wb.timer2, wb.timer2Fullscreen)
  }

  // Grant our own windows audio-capture permission so Chromium reveals real
  // output-device labels (e.g. DisplayLink/Wavlink HDMI audio) in
  // enumerateDevices instead of masked IDs. Everything else stays denied.
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    cb(permission === 'media')
  })

  // Display hotplug (USB/DisplayLink adapters come and go) — tell the
  // control window so its display pickers stay current.
  ;['display-added', 'display-removed', 'display-metrics-changed'].forEach(ev =>
    screen.on(ev, () => {
      controlSend('displays-changed')
      placeMinBtn()
      setTimeout(placeMinBtn, 1500)   // Windows can minimize it a moment later
    }))

  // Reopen the control window where the user left it (unless switched off)
  const rememberPos = saved?.rememberWindowPos !== false
  createControlWindow(
    rememberPos ? wb.control : null,
    rememberPos ? wb.controlMaximized : false)

  // Restore mirror windows after a short delay (so control window is ready to sync styles)
  setTimeout(() => {
    if (saved?.settings?.displayMirrors) {
      ;[0, 1].forEach(roomIdx => {
        const indices = saved.settings.displayMirrors[roomIdx] || []
        // Skip index 0 (that's the main window), open mirrors for indices 1+
        indices.slice(1).forEach(entry => {
          // entry may be a stable display id (new format) or a legacy array index
          let display = displays.find(d => d.id === entry)
          if (!display) display = displays[entry] || displays[0]
          if (roomIdx === 1 && (!timerWin2 || timerWin2.isDestroyed())) return
          const saved = wb.mirrors?.[roomIdx]?.[display.id]
          const win = createMirrorWindow(roomIdx, display, saved, saved?.fullscreen)
          mirrorWins[roomIdx].push(win)
        })
      })
    }
  }, 1500)

  // Auto-updater
  if (app.isPackaged) {
    const log = require('electron-log')
    autoUpdater.logger = log
    autoUpdater.logger.transports.file.level = 'info'
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true

    autoUpdater.on('checking-for-update', () =>
      controlSend('updater-status', 'Checking for updates...'))
    autoUpdater.on('update-not-available', () =>
      controlSend('updater-status', 'Up to date'))
    autoUpdater.on('error', () =>
      controlSend('updater-status', 'Update check failed'))
    autoUpdater.on('update-available', info => {
      controlSend('updater-status', '')
      dialog.showMessageBox(controlWin, {
        type: 'info', title: 'Update Available',
        message: `ER Timer v${info.version} is available. Download now?`,
        buttons: ['Yes, Download', 'Later']
      }).then(r => { if (r.response === 0) autoUpdater.downloadUpdate() })
    })
    autoUpdater.on('download-progress', p =>
      controlSend('updater-status', `Downloading... ${Math.round(p.percent)}%`))
    autoUpdater.on('update-downloaded', () => {
      controlSend('updater-status', '')
      dialog.showMessageBox(controlWin, {
        type: 'info', title: 'Update Ready',
        message: 'Update downloaded. Restart now to install?',
        buttons: ['Restart Now', 'Later']
      }).then(r => { if (r.response === 0) autoUpdater.quitAndInstall(false, true) })
    })
    setTimeout(() => autoUpdater.checkForUpdates().catch(() => {}), 3000)
  }
})

// Close all windows when control window closes
app.on('window-all-closed', () => app.quit())

// Where the control window sits when nothing is remembered yet
function defaultControlBounds() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  return {
    width:  Math.floor(width  * 0.34),
    height: Math.floor(height * 0.88),
    x: Math.floor(width * 0.01),
    y: Math.floor(height * 0.06),
  }
}

// Saved bounds are only usable if enough of the window still lands on a
// screen that exists — otherwise a since-removed monitor would strand it.
function boundsOnSomeDisplay(b) {
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return false
  if (b.width < 200 || b.height < 150) return false
  return screen.getAllDisplays().some(d => {
    const wa = d.workArea
    const ox = Math.min(b.x + b.width,  wa.x + wa.width)  - Math.max(b.x, wa.x)
    const oy = Math.min(b.y + b.height, wa.y + wa.height) - Math.max(b.y, wa.y)
    return ox > 120 && oy > 60
  })
}

function createControlWindow(savedBounds, savedMaximized) {
  const preload = path.join(__dirname, 'preload.js')
  const useSaved = boundsOnSomeDisplay(savedBounds)
  const bounds = useSaved ? savedBounds : defaultControlBounds()
  controlWin = new BrowserWindow({
    width:  bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    title: 'ER Timer — Control',
    icon: path.join(__dirname, '..', 'assets', 'icons', 'icon.png'),
    backgroundColor: '#f4f4f1',
    autoHideMenuBar: true,
    alwaysOnTop: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, preload }
  })
  controlWin._askedBounds = { ...bounds }
  controlWin.setMenuBarVisibility(false)
  if (useSaved && savedMaximized) controlWin.maximize()
  // Strongest level Electron exposes — keeps above other apps incl. most fullscreen windows.
  // Note: Electron resets the level whenever the window's visibility changes,
  // so we re-assert it on every show/restore via assertControlOnTop().
  assertControlOnTop()
  controlWin.loadFile(path.join(__dirname, 'windows', 'control.html'))

  // Intercept minimize: capture bounds, hide the window, show the icon-button.
  // Note: e.preventDefault() on 'minimize' is unreliable on Windows — the
  // window is already minimized by the time the event fires. We therefore:
  //   1. Force the taskbar entry off with setSkipTaskbar(true) so the user
  //      can't accidentally re-enter the window through a half-minimized
  //      taskbar button (which leaves it frozen/uninteractive).
  //   2. Hide the window so only the icon-button is visible.
  // The 'restore' handler below covers the race where the OS restores the
  // window via taskbar click before setSkipTaskbar takes effect.
  controlWin.on('minimize', () => {
    controlWinSavedBounds = controlWin.getBounds()
    controlWin.setSkipTaskbar(true)
    controlWin.hide()
    showMinimizeButton()
  })

  // Safety net: if the OS restores the control window through any path
  // other than the icon-button (e.g. taskbar click before setSkipTaskbar
  // took effect, Win+D toggle, Task View), funnel through the same
  // restore routine so the button is dismissed and state stays consistent.
  controlWin.on('restore', () => {
    if (minimizeBtnWin && !minimizeBtnWin.isDestroyed()) {
      restoreFromMinimizeButton()
    }
  })

  // Track bounds whenever the user resizes/moves so we can restore precisely.
  const trackBounds = () => {
    if (controlWin && !controlWin.isDestroyed() && controlWin.isVisible()) {
      controlWinSavedBounds = controlWin.getBounds()
    }
  }
  controlWin.on('resize', trackBounds)
  controlWin.on('move',   trackBounds)

  // Re-assert always-on-top whenever the OS may have demoted it.
  controlWin.on('show',  () => assertControlOnTop())
  controlWin.on('focus', () => assertControlOnTop())

  controlWin.on('closed', () => {
    controlWin = null
    if (minimizeBtnWin && !minimizeBtnWin.isDestroyed()) minimizeBtnWin.close()
    minimizeBtnWin = null
    // Close all timer windows and mirrors
    closeAllMirrors(0)
    closeAllMirrors(1)
    timerWin1?.close()
    timerWin2?.close()
  })
}

// ── Minimized-state icon button ──────────────────────────────────────────
const MIN_BTN_SIZE = 96 // px, roughly the size of a Windows desktop shortcut
let controlWinSavedBounds = null
let minBtnPos  = null // where the icon was moved to, null = bottom right
let minBtnGrab = null // the point it is being held by

// Force the control window above other apps. Electron resets the always-on-top
// LEVEL (not the flag) on visibility changes, so this must be called after
// every show/restore. 'screen-saver' is the highest level Electron exposes.
function assertControlOnTop() {
  if (!controlWin || controlWin.isDestroyed()) return
  controlWin.setAlwaysOnTop(true, 'screen-saver')
  controlWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  controlWin.moveTop()
}

function assertMinBtnOnTop() {
  if (!minimizeBtnWin || minimizeBtnWin.isDestroyed()) return
  minimizeBtnWin.setAlwaysOnTop(true, 'screen-saver')
  minimizeBtnWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  minimizeBtnWin.moveTop()
}

// Always whole on a screen that is there and clear of the taskbar: while the
// control window is hidden, the icon is the only way back to it.
function minBtnBounds(pos = minBtnPos) {
  const size = { width: MIN_BTN_SIZE, height: MIN_BTN_SIZE }
  if (![pos?.x, pos?.y].every(Number.isFinite)) {
    const { width, height } = screen.getPrimaryDisplay().workAreaSize
    return { x: width - MIN_BTN_SIZE - 24, y: height - MIN_BTN_SIZE - 24, ...size }
  }
  const at = { x: Math.round(pos.x), y: Math.round(pos.y), ...size }
  const wa = screen.getDisplayMatching(at).workArea
  const within = (v, from, room) => Math.max(from, Math.min(v, from + room - MIN_BTN_SIZE))
  return { ...at, x: within(at.x, wa.x, wa.width), y: within(at.y, wa.y, wa.height) }
}

// Put it where it belongs. Also when the screens change: one that is switched
// off takes the icon along, or minimizes it.
function placeMinBtn() {
  if (!minimizeBtnWin || minimizeBtnWin.isDestroyed()) return
  if (minimizeBtnWin.isMinimized()) minimizeBtnWin.showInactive()
  // With its size: moved without, it grows at 125% scaling.
  minimizeBtnWin.setBounds(minBtnBounds())
}

// The icon is being moved. Its page only says when: inside a window that moves
// along, the cursor is always a step behind, so that one is read here.
ipcMain.on('move-icon', (e, phase) => {
  if (e.remote || !minimizeBtnWin || minimizeBtnWin.isDestroyed()) return
  const cursor = screen.getCursorScreenPoint()
  if (phase === 'grab') {
    const [x, y] = minimizeBtnWin.getPosition()
    minBtnGrab = { x: cursor.x - x, y: cursor.y - y }
    return
  }
  if (phase === 'drag' && minBtnGrab) {
    const { x, y } = minBtnBounds({ x: cursor.x - minBtnGrab.x, y: cursor.y - minBtnGrab.y })
    minBtnPos = { x, y }
  }
  // Also on letting go: on the way to a screen with another scaling, Windows
  // is the last one to change its size.
  placeMinBtn()
})

function showMinimizeButton() {
  if (minimizeBtnWin && !minimizeBtnWin.isDestroyed()) {
    minimizeBtnWin.show()
    assertMinBtnOnTop()
    return
  }
  const preload = path.join(__dirname, 'preload.js')
  minimizeBtnWin = new BrowserWindow({
    ...minBtnBounds(),
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    title: 'ER Timer',
    icon: path.join(__dirname, '..', 'assets', 'icons', 'icon.png'),
    webPreferences: { nodeIntegration: false, contextIsolation: true, preload }
  })
  placeMinBtn()
  assertMinBtnOnTop()
  minimizeBtnWin.loadFile(path.join(__dirname, 'windows', 'minimize-button.html'))
  minimizeBtnWin.on('show',  () => assertMinBtnOnTop())
  minimizeBtnWin.on('focus', () => assertMinBtnOnTop())
  minimizeBtnWin.on('blur',  () => assertMinBtnOnTop())
  minimizeBtnWin.on('closed', () => { minimizeBtnWin = null })
}

// ── Annotation editor ────────────────────────────────────────────────────
let annotateWin = null

const MIME_BY_EXT = {
  '.png': 'image/png',   '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',   '.webp': 'image/webp', '.bmp': 'image/bmp',
}

// Read a picture off disk as a data URL. Loading it as file:// would taint
// the editor's canvas and block exporting the annotated result.
function imageToDataUrl(filePath) {
  const mime = MIME_BY_EXT[path.extname(filePath).toLowerCase()]
  if (!mime) return null
  return `data:${mime};base64,` + fs.readFileSync(filePath).toString('base64')
}

function openAnnotateWindow(data) {
  const { roomIndex, imagePath } = data
  let imageDataUrl
  try { imageDataUrl = imageToDataUrl(imagePath) } catch { imageDataUrl = null }
  if (!imageDataUrl) {
    dialog.showMessageBox(controlWin, {
      type: 'warning', title: 'Cannot open picture',
      message: 'That file could not be read as a picture (PNG, JPG, GIF, WEBP or BMP).'
    })
    return
  }

  if (annotateWin && !annotateWin.isDestroyed()) annotateWin.close()

  // Always open on whichever screen holds the control window, so the editor
  // can never appear on a player's timer screen.
  const host = controlWin && !controlWin.isDestroyed()
    ? screen.getDisplayMatching(controlWin.getBounds())
    : screen.getPrimaryDisplay()
  const wa = host.workArea
  const winW = Math.min(1280, Math.floor(wa.width  * 0.82))
  const winH = Math.min(860,  Math.floor(wa.height * 0.88))

  const preload = path.join(__dirname, 'preload.js')
  annotateWin = new BrowserWindow({
    x: wa.x + Math.floor((wa.width  - winW) / 2),
    y: wa.y + Math.floor((wa.height - winH) / 2),
    width:  winW,
    height: winH,
    minWidth: 640, minHeight: 480,
    title: `ER Timer — Draw on hint (Room ${roomIndex + 1})`,
    icon: path.join(__dirname, '..', 'assets', 'icons', 'icon.png'),
    backgroundColor: '#14141c',
    autoHideMenuBar: true,
    alwaysOnTop: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, preload }
  })
  annotateWin.setMenuBarVisibility(false)
  // Control window sits at 'screen-saver' level — match it or we'd open behind
  annotateWin.setAlwaysOnTop(true, 'screen-saver')
  annotateWin.loadFile(path.join(__dirname, 'windows', 'annotate.html'))
  annotateWin.webContents.on('did-finish-load', () => {
    annotateWin.webContents.send('annotate-init', { ...data, imageDataUrl })
    annotateWin.moveTop()
  })
  annotateWin.on('closed', () => { annotateWin = null })
}

ipcMain.on('open-annotate', (e, data) => openAnnotateWindow(data))

// A phone cannot be handed a second window, so it asks for what that window
// would have been given and draws in an overlay instead.
handleInvoke('annotate-payload', (e, data) => {
  try { return { ...data, imageDataUrl: imageToDataUrl(data.imagePath) } }
  catch { return null }
})

// Manager mode went on or off while a drawing is open. Its Save button follows.
ipcMain.on('annotate-manager', (e, on) => {
  if (annotateWin && !annotateWin.isDestroyed())
    annotateWin.webContents.send('annotate-manager', !!on)
})

// Editor finished — hand the flattened picture to the control window, which
// sends it exactly like a normal picture hint (and plays the hint sound).
ipcMain.on('annotate-send', (e, data) =>
  controlSend('annotate-result', data))

handleInvoke('save-annotated-image', (e, dataUrl) => {
  try {
    const dir = path.join(app.getPath('userData'), 'annotated')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `hint-${Date.now()}.png`)
    fs.writeFileSync(file, Buffer.from(String(dataUrl).split(',')[1], 'base64'))
    // Keep the folder from growing without bound
    const old = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort()
    old.slice(0, Math.max(0, old.length - 60))
       .forEach(f => { try { fs.unlinkSync(path.join(dir, f)) } catch {} })
    return file
  } catch { return null }
})

// Create a file that must not be there yet, whole or not at all.
function writeNewFile(file, bytes) {
  const fd = fs.openSync(file, 'wx')
  try { fs.writeFileSync(fd, bytes) }
  catch (err) { fs.closeSync(fd); fs.unlinkSync(file); throw err }
  fs.closeSync(fd)
}

const WHY_NOT_SAVED = {
  ENOENT: 'the folder of that picture is gone',
  EACCES: 'that folder cannot be written to',
  EPERM:  'that folder cannot be written to',
  EROFS:  'that folder cannot be written to',
  ENOSPC: 'the disk is full'
}

// Manager mode: keep a drawing as a picture of its own, beside the one it was
// drawn on. It goes into the folder that one lies in, so the library stays
// whole when it is moved or rebuilt from its folders. (The folder above is no
// place for it: that one only keeps the newest 60.)
//
// A phone can ask for this too, so it only ever adds: it never writes over a
// file, and only goes beside a picture the library already holds.
handleInvoke('save-drawing', (e, req) => {
  const { riddleId, imagePath, dataUrl, drawingId } = req || {}
  const st = loadState()
  const riddle = ((st && st.phases) || [])
    .flatMap(p => p.riddles || []).find(r => r.id === riddleId)
  if (!riddle || !(riddle.hints || []).includes(imagePath))
    return { ok: false, error: 'that picture is not in the library any more' }

  const url   = String(dataUrl || '')
  const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
  const isPng = bytes.subarray(0, 4).toString('hex') === '89504e47'
  const isJpg = bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
  if (!isPng && !isJpg) return { ok: false, error: 'there is no picture to save' }

  const dir  = path.dirname(imagePath)
  const stem = path.parse(imagePath).name
  for (let n = 2; ; n++) {
    const file = path.join(dir, `${stem} ${n}${isPng ? '.png' : '.jpg'}`)
    try { writeNewFile(file, bytes) }
    catch (err) {
      if (err.code === 'EEXIST') continue
      require('electron-log').warn('[draw] could not save beside the original', err)
      return { ok: false, error: WHY_NOT_SAVED[err.code] || `an error (${err.code || err.message})` }
    }
    // Into the library here and now. The control windows hold copies of their
    // own and are told, but may be closed before they get to write it down.
    riddle.hints.splice(riddle.hints.indexOf(imagePath) + 1, 0, file)
    saveState(st)
    remote.allowRoot(dir)
    controlSend('drawing-saved', { riddleId, original: imagePath, file, drawingId })
    return { ok: true, file }
  }
})

function restoreFromMinimizeButton() {
  if (minimizeBtnWin && !minimizeBtnWin.isDestroyed()) {
    minimizeBtnWin.close()
  }
  minimizeBtnWin = null
  if (controlWin && !controlWin.isDestroyed()) {
    // Re-enable the taskbar entry first so the OS tracks the window again.
    controlWin.setSkipTaskbar(false)
    if (controlWin.isMinimized()) controlWin.restore()
    controlWin.show()
    // Restore exact bounds (Windows can clobber size/position across hide→show)
    if (controlWinSavedBounds) controlWin.setBounds(controlWinSavedBounds)
    assertControlOnTop()
    controlWin.focus()
  }
}

ipcMain.on('restore-control', () => restoreFromMinimizeButton())

// IPC routing
// ── Node.js timer engine — runs in main process, never throttled ──────────
let nodeTimerInterval = null
let nodeTimerSeconds  = 0
let nodeTimerRunning  = false

function secondsToDigits(s) {
  const mm = Math.floor(s / 60), ss = s % 60
  return [String(Math.floor(mm/10)), String(mm%10),
          String(Math.floor(ss/10)), String(ss%10)]
}

// The clock lives here, and the control windows only mirror it for their
// Start/Pause button. A phone joining mid-game has no idea what is happening,
// and a desktop window must not be left showing Start while the clock runs,
// so every change is announced to all of them.
function broadcastTimerState() {
  controlSend('timer-state', {
    running: nodeTimerRunning,
    seconds: nodeTimerSeconds,
    digits:  secondsToDigits(Math.max(0, nodeTimerSeconds))
  })
}
handleInvoke('get-timer-state', () => ({
  running: nodeTimerRunning,
  seconds: nodeTimerSeconds,
  digits:  secondsToDigits(Math.max(0, nodeTimerSeconds))
}))

ipcMain.on('timer-start', (e, { seconds }) => {
  if (nodeTimerRunning) return
  nodeTimerSeconds = seconds
  nodeTimerRunning = true
  function tick() {
    if (!nodeTimerRunning) return
    if (nodeTimerSeconds <= 0) {
      nodeTimerRunning = false
      nodeTimerInterval = null
      sendToAll('timer-tick', { digits: secondsToDigits(0) })
      broadcastTimerState()
      setTimeout(() => controlSend('timer-gameover'), 500)
      return
    }
    nodeTimerSeconds--
    const digits = secondsToDigits(nodeTimerSeconds)
    sendToAll('timer-tick', { digits })
    controlSend('timer-tick-control', { digits, secs: nodeTimerSeconds })
    nodeTimerInterval = setTimeout(tick, 1000)
  }
  nodeTimerInterval = setTimeout(tick, 1000)
  broadcastTimerState()
})

ipcMain.on('timer-pause', () => {
  clearTimeout(nodeTimerInterval); nodeTimerInterval = null
  nodeTimerRunning = false
  broadcastTimerState()
})

ipcMain.on('timer-reset', (e, { seconds }) => {
  clearTimeout(nodeTimerInterval); nodeTimerInterval = null
  nodeTimerRunning = false
  nodeTimerSeconds = seconds
  const digits = secondsToDigits(seconds)
  sendToAll('timer-tick', { digits })
  controlSend('timer-tick-control', { digits, secs: seconds })
  broadcastTimerState()
})

// Legacy: renderer still sends timer-tick for digit display sync
ipcMain.on('timer-tick',  (e, data) => sendToAll('timer-tick', data))
// A hint can now come from the desktop window or from a phone, and both have
// to show the same thing: the same Clear screen button lit, the same picture
// ringed. So every hint is echoed to all of them, the sender included, which
// costs nothing because applying it twice lands on the same state.
ipcMain.on('hint-text',  (e, data) => {
  sendToRoom(data.roomIndex, 'hint-text',  data)
  controlSend('peer-hint', { roomIndex: data.roomIndex, kind: 'text', text: data.text })
})
ipcMain.on('play-sound', (e, data) => {
  // A phone only knows the sounds and speakers from when its page was loaded,
  // so whatever it plays is looked up here.
  if (e.remote) data = { ...data, ...soundNow(data.tag, data.roomIndex) }
  if (!data.filePath) return
  const kept = keptSound(data.filePath)
  sendToRoom(data.roomIndex, 'play-sound', { ...data, kept: fs.existsSync(kept) ? kept : '' })
})
// The file itself played, so this is the version to keep.
ipcMain.on('sound-played', (e, file) => {
  if (!e.remote && soundsSeen.has(soundPath(file))) keepSound(soundPath(file), true)
})
ipcMain.on('stop-sound', (e, data) => sendToRoom(data.roomIndex, 'stop-sound', data))
// Timer window failed to route a sound to its selected device — warn the GM
ipcMain.on('audio-error', (e, data) => controlSend('audio-error', data))
// A hint auto-hid itself after the timeout — the control window has to know,
// or it still thinks that room has something on screen.
ipcMain.on('hint-timed-out', (e, data) => controlSend('hint-timed-out', data))
ipcMain.on('hint-image', (e, data) => {
  sendToRoom(data.roomIndex, 'hint-image', data)
  controlSend('peer-hint', { roomIndex: data.roomIndex, kind: 'image', src: data.src })
})
ipcMain.on('hint-clear', (e, data) => {
  sendToRoom(data.roomIndex, 'hint-clear', data)
  controlSend('peer-hint', { roomIndex: data.roomIndex, kind: 'clear' })
})
ipcMain.on('apply-style', (e, data) => sendToAll('apply-style', data))

ipcMain.on('set-room-count', (e, { count, savedBounds, fullscreen }) => {
  if (count === 2) openTimerWin2(savedBounds, fullscreen)
  else closeTimerWin2()
})

ipcMain.on('toggle-fullscreen', (e, { roomIndex }) => {
  const win = roomIndex === 0 ? timerWin1 : timerWin2
  if (!win) return
  const going = !win.isFullScreen()
  win.setFullScreen(going)
  win.setMenuBarVisibility(false)
  win.setAutoHideMenuBar(true)
})

ipcMain.on('set-layout-mode', (e, data) => sendToAll('set-layout-mode', data))
ipcMain.on('save-layout', (e, data)      => controlSend('save-layout', data))
ipcMain.on('layout-mode-done', (e, data) => controlSend('layout-mode-done', data))

// Update display mirrors for a room
ipcMain.on('set-display-mirrors', (e, { roomIndex, displayIndices }) => {
  const sourceWin = roomIndex === 0 ? timerWin1 : timerWin2
  if (!sourceWin || sourceWin.isDestroyed()) return

  // Sizes of the mirrors about to be closed, so a mirror that stays on the
  // same screen comes back the same size instead of filling it again.
  const keep = mirrorBoundsForSave()[roomIndex] || {}
  closeAllMirrors(roomIndex)

  const displays = screen.getAllDisplays()

  displayIndices.forEach((di, i) => {
    const display = displays[di] || displays[0]
    const { x, y, width, height } = display.workArea
    if (i === 0) {
      // First selected display = the main window belongs there. Only move it
      // if it is somewhere else; resizing a window the GM has already sized
      // is never what they asked for. When it does have to move, carry its
      // size across rather than snapping back to a default box.
      const cur = sourceWin.getBounds()
      if (sourceWin.isFullScreen()) return
      if (screen.getDisplayMatching(cur).id === display.id) return
      const w = Math.min(cur.width,  width)
      const h = Math.min(cur.height, height)
      sourceWin.setBounds({
        x: x + Math.floor((width  - w) / 2),
        y: y + Math.floor((height - h) / 2),
        width: w, height: h
      })
    } else {
      // Additional displays = open mirror windows
      const saved = keep[display.id]
      const win = createMirrorWindow(roomIndex, display, saved, saved?.fullscreen)
      mirrorWins[roomIndex].push(win)
    }
  })
})

// Control asks us to push styles to a specific room (used after mirror opens)
ipcMain.on('push-styles-to-room', (e, { roomIndex, data }) => {
  sendToRoom(roomIndex, 'apply-style', data)
})

// While minimized to the icon button the control window is hidden, so read
// the bounds captured just before it was hidden. When maximized, remember the
// size it had before, so un-maximizing later gives a sensible window back.
function controlBoundsForSave() {
  if (!controlWin || controlWin.isDestroyed()) return controlWinSavedBounds || null
  if (!controlWin.isVisible() || controlWin.isMinimized())
    return controlWinSavedBounds || null
  return withoutDrift(controlWin,
    controlWin.isMaximized() ? controlWin.getNormalBounds() : controlWin.getBounds())
}

// Mirror sizes, keyed by room and then by the screen the mirror sits on, so
// reopening on the same screen gives back the same window.
//   { "0": { "<displayId>": { x, y, width, height, fullscreen } }, "1": {...} }
function mirrorBoundsForSave() {
  const out = {}
  ;[0, 1].forEach(roomIndex => {
    const perDisplay = {}
    mirrorWins[roomIndex].forEach(w => {
      if (w.isDestroyed() || w._displayId == null) return
      const b = withoutDrift(w, w.isFullScreen() ? w.getNormalBounds() : w.getBounds())
      perDisplay[w._displayId] = { ...b, fullscreen: w.isFullScreen() }
    })
    if (Object.keys(perDisplay).length) out[roomIndex] = perDisplay
  })
  return out
}

// Windows hands a window back a few pixels bigger than it was asked for, on a
// display with fractional scaling (125% here) and because of the invisible
// resize border. Saving what we read back and restoring that next launch grew
// the window every single time: 680 wide became 686, then 688, and kept going.
//
// So remember what we asked for. While a window is still within a few pixels
// of that, keep saving the number we asked for rather than the one reported
// back. Move or resize it for real and the new size is picked up as normal.
const DRIFT_SLACK = 12
function withoutDrift(win, cur) {
  const asked = win._askedBounds
  if (asked && ['x', 'y', 'width', 'height']
        .every(k => Math.abs(cur[k] - asked[k]) <= DRIFT_SLACK))
    return { ...asked }
  win._askedBounds = { ...cur }
  return cur
}

// A fullscreen window's getBounds() is the whole screen. Save what it was
// before it went fullscreen instead, so leaving fullscreen later gives back
// the size the GM had chosen rather than a screen-sized window.
function timerBoundsForSave(win) {
  if (!win || win.isDestroyed()) return null
  return withoutDrift(win, win.isFullScreen() ? win.getNormalBounds() : win.getBounds())
}

// Save window bounds for restoration on next launch
handleInvoke('get-window-bounds', () => ({
  timer1:           timerBoundsForSave(timerWin1),
  timer1Fullscreen: timerWin1?.isFullScreen() || false,
  timer2:           timerBoundsForSave(timerWin2),
  timer2Fullscreen: timerWin2?.isFullScreen() || false,
  mirrors:          mirrorBoundsForSave(),
  control:          controlBoundsForSave(),
  controlMaximized: (controlWin && !controlWin.isDestroyed() && controlWin.isMaximized()) || false,
  icon:             minBtnPos,
}))

// Put the control window back to its default size and place
ipcMain.on('reset-window-position', () => {
  if (!controlWin || controlWin.isDestroyed()) return
  if (controlWin.isMaximized()) controlWin.unmaximize()
  controlWin.setBounds(defaultControlBounds())
  assertControlOnTop()
})

handleInvoke('state-load', () => { const st = loadState(); keepSounds(st); return st })
handleInvoke('state-save', (e, s) => { saveState(s); keepSounds(s); return true })
handleInvoke('get-user-data-path',    ()      => app.getPath('userData'))
handleInvoke('get-app-version',       ()      => app.getVersion())

// ── Remote control ────────────────────────────────────────────────────────
// Off at every start, so a server is only ever listening because the GM asked
// for one in this session, and the key in the QR code is new every time.
const remoteLog = require('electron-log')
const REMOTE_REFUSES = new Set([
  'state-save', 'restore-state-backup', 'restart-app'
])
const remoteEvent = () => ({ remote: true, sender: controlWin && !controlWin.isDestroyed()
  ? controlWin.webContents : null })

const remoteHandlers = {
  // A phone's button press, replayed as if the desktop window had sent it.
  onSend: (channel, data) => ipcMain.emit(channel, remoteEvent(), data),
  onInvoke: (channel, args) => {
    // A phone must never write the config. Every control window saves the
    // whole thing every few seconds, and a phone only knows it as it was when
    // its page loaded: it learns about new pictures and settings never. Left
    // alone it quietly stamps that stale copy over the real one, and a tab
    // forgotten on a phone wipes the library again every five seconds.
    // Refused here, not just in the page, because a phone already open is
    // still running the old page and cannot be fixed by an update.
    // state-save: see above. The rest either reach into the setup or take
    // over the timer computer itself, and a native folder dialog opened from
    // a phone would simply hang the PC with nobody in front of it.
    const opensADialog = channel === 'scan-picture-tree' && !(args && args[0])
    if (REMOTE_REFUSES.has(channel) || opensADialog) {
      remoteLog.warn(`[remote] refused ${channel} from a phone`)
      return { refused: 'the remote cannot do that, use the timer computer' }
    }
    const fn = invokeHandlers[channel]
    if (!fn) throw new Error(`unknown channel ${channel}`)
    return fn(remoteEvent(), ...args)
  }
}

function allowSavedPictureFolders() {
  const st = loadState()
  if (!st) return
  const groups = [].concat(st.phases || [], ...(st.rooms || []).map(r => r.phases || []))
  groups.forEach(phase => (phase.riddles || []).forEach(riddle =>
    (riddle.hints || []).forEach(h => {
      if (typeof h === 'string') remote.allowRoot(path.dirname(h))
    })))
  // The draw editor can lay a hint over the room's background picture.
  if (st.settings && st.settings.bgImage) remote.allowRoot(path.dirname(st.settings.bgImage))
}

handleInvoke('remote-status', () => remote.info())

handleInvoke('remote-start', async () => {
  const info = await remote.start(remoteHandlers)
  // Hints the GM drew on live here, and the phone has to be able to show them.
  remote.allowRoot(path.join(app.getPath('userData'), 'annotated'))
  // The gallery is built from paths saved in state, not from a fresh folder
  // read, so on a cold start the server would not yet know any of them and
  // every thumbnail on the phone would come back refused.
  allowSavedPictureFolders()
  let qr = ''
  try { qr = await require('qrcode').toString(info.url, { type: 'svg', margin: 1, width: 260 }) }
  catch (err) { remoteLog.warn('[remote] QR failed', err) }
  remoteLog.info('[remote] listening on port', info.port)
  return { ...info, qr }
})

handleInvoke('remote-stop', () => { remote.stop(); remoteLog.info('[remote] stopped'); return { running: false } })

app.on('before-quit', () => remote.stop())
handleInvoke('get-displays', () => screen.getAllDisplays().map((d, i) => ({
  index: i, id: d.id,
  label: `Display ${i + 1} (${d.size.width}x${d.size.height})`,
  bounds: d.bounds, workArea: d.workArea
})))
handleInvoke('open-folder-dialog', async () => {
  const res = await dialog.showOpenDialog(controlWin, { properties: ['openDirectory'] })
  return res.canceled ? null : res.filePaths[0]
})
handleInvoke('reveal-folder',       (e, p)         => shell.openPath(p))
handleInvoke('check-folder-exists', (e, p)         => { try { return fs.existsSync(p) } catch { return false } })
handleInvoke('read-image-folder', (e, folderPath) => {
  try {
    // A phone may show these pictures, and the remote server serves nothing
    // it was not pointed at, so tell it this folder is part of the app.
    remote.allowRoot(folderPath)
    const exts = ['.png','.jpg','.jpeg','.gif','.webp','.bmp']
    return fs.readdirSync(folderPath)
      .filter(f => exts.includes(path.extname(f).toLowerCase()))
      .map(f => ({ name: path.basename(f, path.extname(f)), path: path.join(folderPath, f) }))
  } catch { return [] }
})
handleInvoke('create-named-folder', (e, base, name) => {
  const full = path.join(base, name)
  fs.mkdirSync(full, { recursive: true })
  return full
})
handleInvoke('rename-folder', (e, oldPath, newName) => {
  const dir  = path.dirname(oldPath)
  const newPath = path.join(dir, newName)
  fs.renameSync(oldPath, newPath)
  return newPath
})
// ── Getting a lost setup back ──────────────────────────────────────────
const IMG_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']
const newId = () => '_' + Math.random().toString(36).slice(2, 9)

function picturesIn (dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isFile() && IMG_EXT.includes(path.extname(d.name).toLowerCase()))
      .map(d => path.join(dir, d.name))
      // Without the ending. A drawing made on "clue.png" is "clue 2.png", and
      // as a whole name that one sorts in front of its original.
      .sort((a, b) =>
        path.parse(a).name.localeCompare(path.parse(b).name, undefined, { numeric: true }) ||
        a.localeCompare(b))
  } catch { return [] }
}
function foldersIn (dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.'))
      .map(d => path.join(dir, d.name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  } catch { return [] }
}

// Walk a whole tree for folders that hold pictures. The first version only
// looked two levels down, so a GM pointing at Pictures when the pictures sat
// in Pictures/ER Timer/Mafia/Phase 1/The safe was told there was nothing
// there at all.
function pictureFoldersUnder (root, maxDepth = 6, maxDirs = 9000) {
  const found = []
  let visited = 0
  const skip = new Set(['node_modules', 'AppData', 'Windows', 'Program Files',
                        'Program Files (x86)', '$Recycle.Bin', 'System Volume Information'])
  const walk = (dir, depth) => {
    if (depth > maxDepth || visited++ > maxDirs) return
    const imgs = picturesIn(dir)
    if (imgs.length) found.push({ dir, images: imgs })
    foldersIn(dir).forEach(sub => {
      if (!skip.has(path.basename(sub))) walk(sub, depth + 1)
    })
  }
  walk(root, 0)
  return found
}

// Turn those folders back into phases and riddles. Pictures are picked per
// riddle from a file dialog, so a GM's folders already follow the game: the
// folder holding the pictures is the riddle, the one above it the phase.
function scanPictureTree (root) {
  const found = pictureFoldersUnder(root)
  const groups = new Map()
  found.forEach(({ dir, images }) => {
    const parent = path.dirname(dir)
    const atRoot = path.resolve(dir) === path.resolve(root)
    // A folder sitting straight under the one chosen is a phase in its own
    // right, not a riddle of some phase named after whatever that folder was.
    const underRoot = path.resolve(parent) === path.resolve(root)
    const key = (atRoot || underRoot) ? dir : parent
    if (!groups.has(key)) groups.set(key, { name: path.basename(key), riddles: [] })
    groups.get(key).riddles.push({ id: newId(), name: path.basename(dir), hints: images })
  })
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([, g]) => ({ id: newId(), name: g.name, room: 0, riddles: g.riddles }))
}

function describeState (text) {
  const s = JSON.parse(text)
  return {
    phases:   (s.phases || []).length,
    pictures: (s.phases || []).reduce((n, p) =>
                 n + (p.riddles || []).reduce((m, r) => m + (r.hints || []).length, 0), 0),
    presets:  (s.presets || []).length,
    styles:   (s.numberFolders || []).length,
    bg:       !!(s.settings && s.settings.bgImage)
  }
}

handleInvoke('list-state-backups', () => {
  try {
    return fs.readdirSync(BACKUP_DIR)
      .filter(f => /^state-.*\.json$/.test(f))
      .sort().reverse()
      .map(f => {
        const full = path.join(BACKUP_DIR, f)
        let about = { phases: 0, pictures: 0, presets: 0, styles: 0, bg: false, broken: true }
        try { about = { ...describeState(fs.readFileSync(full, 'utf8')), broken: false } } catch {}
        return { file: f, when: fs.statSync(full).mtime.toISOString(), ...about }
      })
  } catch { return [] }
})

handleInvoke('restore-state-backup', (e, file) => {
  const full = path.join(BACKUP_DIR, path.basename(String(file || '')))
  if (!fs.existsSync(full)) return { ok: false, error: 'that backup is not there any more' }
  let text
  try { text = fs.readFileSync(full, 'utf8'); JSON.parse(text) }
  catch { return { ok: false, error: 'that backup cannot be read' } }
  // Putting one back is itself undoable: whatever it replaces becomes a backup.
  try {
    if (fs.existsSync(DATA_PATH)) {
      fs.mkdirSync(BACKUP_DIR, { recursive: true })
      fs.writeFileSync(path.join(BACKUP_DIR,
        'state-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'),
        fs.readFileSync(DATA_PATH, 'utf8'))
    }
  } catch {}
  fs.writeFileSync(DATA_PATH, text)
  // The windows still open are holding the setup that was just replaced, and
  // they save every few seconds. Without this they would put it straight back
  // over the restored one before the app has finished restarting.
  controlSend('state-frozen', true)
  return { ok: true }
})

// Restoring touches every window, so the app comes up fresh on the old setup.
handleInvoke('restart-app', () => {
  setTimeout(() => { app.relaunch(); app.exit(0) }, 150)
  return { ok: true }
})

handleInvoke('scan-picture-tree', async (e, folder) => {
  let root = folder
  if (!root) {
    const res = await dialog.showOpenDialog(controlWin, { properties: ['openDirectory'] })
    if (res.canceled || !res.filePaths.length) return null
    root = res.filePaths[0]
  }
  const phases = scanPictureTree(root)
  phases.forEach(ph => ph.riddles.forEach(r =>
    r.hints.forEach(h => remote.allowRoot(path.dirname(h)))))
  return { root, phases }
})

// The digit styles are the app's own files and outlive any lost setup.
// Looking for the pictures so nobody has to guess a path. Checks the places
// pictures actually live and reports the folders that hold some.
// Adding rebuilt phases goes through here rather than through a whole-state
// save. It only ever appends, so it is safe from a phone in a way that
// writing the entire setup never is, and the windows already open are told
// about it so their next save does not drop it again.
handleInvoke('add-phases', (e, phases) => {
  if (!Array.isArray(phases) || !phases.length) return { ok: false, error: 'nothing to add' }
  if (phases.length > 200) return { ok: false, error: 'too many phases at once' }
  const clean = []
  phases.forEach(p => {
    const riddles = (Array.isArray(p.riddles) ? p.riddles : []).map(r => ({
      id: String(r.id || newId()).slice(0, 40),
      name: String(r.name || 'Riddle').slice(0, 120),
      hints: (Array.isArray(r.hints) ? r.hints : [])
        .filter(h => typeof h === 'string' && IMG_EXT.includes(path.extname(h).toLowerCase()))
        .slice(0, 500)
    })).filter(r => r.hints.length)
    if (riddles.length) clean.push({
      id: String(p.id || newId()).slice(0, 40),
      name: String(p.name || 'Phase').slice(0, 120),
      room: p.room === 1 ? 1 : 0,
      riddles
    })
  })
  if (!clean.length) return { ok: false, error: 'no pictures in that' }
  const st = loadState() || {}
  st.phases = (st.phases || []).concat(clean)
  saveState(st)
  clean.forEach(p => p.riddles.forEach(r =>
    r.hints.forEach(h => remote.allowRoot(path.dirname(h)))))
  controlSend('phases-added', clean)
  const pics = clean.reduce((n, p) => n + p.riddles.reduce((m, r) => m + r.hints.length, 0), 0)
  return { ok: true, phases: clean.length, pictures: pics }
})

handleInvoke('find-picture-folders', (e, only) => {
  const tryPaths = Array.isArray(only) ? only.slice() : []
  const add = p => { if (p && !tryPaths.includes(p)) tryPaths.push(p) }
  if (!tryPaths.length) {
    ;['pictures', 'desktop', 'documents', 'downloads', 'home'].forEach(k => {
      try { add(app.getPath(k)) } catch {}
    })
    try {
      const home = app.getPath('home')
      foldersIn(home).filter(d => /onedrive/i.test(path.basename(d)))
        .forEach(od => foldersIn(od).forEach(add))
    } catch {}
  }
  const scanRoots = tryPaths.slice()

  const hits = new Map()
  tryPaths.forEach(root => {
    if (!fs.existsSync(root)) return
    // Shallow from home itself, deeper inside the picture places.
    const depth = root === app.getPath('home') ? 2 : 4
    pictureFoldersUnder(root, depth, 4000).forEach(({ dir, images }) => {
      // Offer the folder above, so one choice covers all its riddles.
      const parent = path.dirname(dir)
      const offer = path.resolve(parent) === path.resolve(root) ? dir : parent
      hits.set(offer, (hits.get(offer) || 0) + images.length)
    })
  })
  // A library is usually a folder of folders: six themes side by side, say.
  // Offer the one above them as well, so the whole lot can come back in one
  // go instead of six, without hiding the parts.
  const rolled = new Map()
  ;[...hits.keys()].forEach(dir => {
    const parent = path.dirname(dir)
    if (scanRoots.some(r => path.resolve(r) === path.resolve(parent))) return
    if (path.resolve(parent) === path.resolve(dir)) return
    const group = rolled.get(parent) || { kids: 0, pictures: 0 }
    group.kids++
    group.pictures += hits.get(dir)
    rolled.set(parent, group)
  })
  rolled.forEach((g, parent) => {
    if (g.kids >= 2 && !hits.has(parent)) hits.set(parent, g.pictures)
  })

  return [...hits.entries()]
    .filter(([p]) => !p.includes('state-backups'))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([p, n]) => ({ path: p, pictures: n }))
})

handleInvoke('scan-number-styles', () => {
  const dir = path.join(USER_DATA, 'number-styles')
  return foldersIn(dir)
    .filter(f => picturesIn(f).length)
    .map(f => ({ name: path.basename(f), path: '::userData::/number-styles/' + path.basename(f) }))
})

// Manual update check triggered from settings button
ipcMain.on('check-for-updates', () => {
  if (app.isPackaged) {
    autoUpdater.checkForUpdates().catch(err => {
      controlSend('updater-status', 'Update check failed')
    })
  } else {
    controlSend('updater-status', 'Updates only work in built app')
  }
})

handleInvoke('get-number-styles-dir', () => {
  const dir = path.join(app.getPath('userData'), 'number-styles')
  fs.mkdirSync(dir, { recursive: true })
  return dir
})
