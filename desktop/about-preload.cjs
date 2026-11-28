const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('mindmapAbout', {
  info: () => ipcRenderer.invoke('mindmap:about', 'info'),
  projectLicense: () => ipcRenderer.invoke('mindmap:about', 'project-license'),
  list: () => ipcRenderer.invoke('mindmap:about', 'list'),
  read: (group, item, file) => ipcRenderer.invoke('mindmap:about', 'read', [group, item, file]),
  close: () => ipcRenderer.invoke('mindmap:about', 'close')
})
