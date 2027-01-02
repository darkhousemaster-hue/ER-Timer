const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  send: (channel, data) => {
    const allowed = [
      'timer-tick', 'hint-text', 'hint-image', 'hint-clear',
      'apply-style', 'set-room-count', 'toggle-fullscreen',
      'play-sound', 'set-window-display', 'set-display-mirrors',
      'save-layout', 'layout-mode-done', 'set-layout-mode',
      'push-styles-to-room', 'check-for-updates',
      'timer-start', 'timer-pause', 'timer-reset',
      'restore-control', 'move-icon', 'stop-sound', 'audio-error', 'sound-played',
      'open-annotate', 'annotate-send', 'annotate-manager', 'reset-window-position',
      'hint-timed-out'
    ]
    if (allowed.includes(channel)) ipcRenderer.send(channel, data)
  },
  invoke: (channel, ...args) => {
    const allowed = [
      'state-load', 'state-save', 'open-folder-dialog',
      'reveal-folder', 'read-image-folder', 'create-named-folder',
      'get-number-styles-dir', 'get-displays', 'get-user-data-path',
      'check-folder-exists', 'get-app-version', 'get-window-bounds',
      'rename-folder', 'save-annotated-image', 'save-drawing',
      // Remote control: turn the phone server on or off and read its address
      'remote-start', 'remote-stop', 'remote-status', 'get-timer-state',
  'list-state-backups', 'restore-state-backup', 'restart-app',
  'scan-picture-tree', 'scan-number-styles', 'find-picture-folders', 'add-phases'
    ]
    if (allowed.includes(channel)) return ipcRenderer.invoke(channel, ...args)
  },
  on: (channel, cb) => {
    const allowed = [
      'timer-tick', 'hint-text', 'hint-image', 'hint-clear',
      'apply-style', 'init-room', 'play-sound',
      'sync-styles-to-win2', 'sync-styles-to-room', 'set-layout-mode',
      'save-layout', 'layout-mode-done', 'updater-status',
      'timer-tick-control', 'timer-gameover',
      'stop-sound', 'audio-error', 'displays-changed',
      'annotate-init', 'annotate-manager', 'annotate-result', 'drawing-saved',
      'hint-timed-out',
      // A hint sent from a phone, so every control surface shows the same
      'peer-hint', 'timer-state', 'state-frozen', 'phases-added'
    ]
    if (allowed.includes(channel))
      ipcRenderer.on(channel, (event, data) => cb(data))
  },
  off: channel => ipcRenderer.removeAllListeners(channel),
  getVersion: () => ipcRenderer.invoke('get-app-version')
})
