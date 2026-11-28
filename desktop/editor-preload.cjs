const { contextBridge, ipcRenderer } = require('electron')

const actions = new Set([
  'save', 'save-as', 'save-copy', 'export', 'reveal-output', 'close', 'workbench', 'open-link',
  'choose-attachment', 'open-attachment', 'import-replace', 'history-list', 'history-create', 'history-open',
  'history-restore', 'first-node-tip', 'dismiss-first-node-tip', 'about'
])

contextBridge.exposeInMainWorld('mindmapDesktop', {
  action(action, args) {
    if (!actions.has(action)) throw new Error('未知的编辑器操作。')
    return ipcRenderer.invoke('mindmap:editor-action', { action, args })
  },
  onRequest(callback) {
    ipcRenderer.on('mindmap:editor-request', (_event, request) => callback(request))
  },
  onFileResult(callback) {
    ipcRenderer.on('mindmap:file-result', (_event, result) => callback(result))
  },
  onFirstNodeTipSeen(callback) {
    ipcRenderer.on('mindmap:first-node-tip-seen', () => callback())
  },
  respond(response) {
    ipcRenderer.send('mindmap:editor-response', response)
  },
  reportState(state) {
    ipcRenderer.send('mindmap:editor-state', state)
  }
})
