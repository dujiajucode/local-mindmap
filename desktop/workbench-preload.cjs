const { contextBridge, ipcRenderer } = require('electron')

const actions = new Set([
  'new', 'open', 'import', 'recent', 'reveal-recent', 'remove-recent', 'clear-recents', 'connect', 'list',
  'preferences', 'set-preferences', 'about'
])

contextBridge.exposeInMainWorld('mindmapWorkbench', {
  action(action, args) {
    if (!actions.has(action)) throw new Error('未知操作。')
    return ipcRenderer.invoke('mindmap:workbench-action', { action, args })
  },
  onRecents(callback) {
    ipcRenderer.on('mindmap:recents', (_event, items) => callback(items))
  },
  onPreferences(callback) {
    ipcRenderer.on('mindmap:preferences', (_event, preferences) => callback(preferences))
  }
})
