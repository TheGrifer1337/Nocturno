const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('nocturno', {
  act: (name, value) => ipcRenderer.send('action', name, value),
  showUpdates: callback => ipcRenderer.on('show-updates', () => callback()),
  focusAddress: callback => ipcRenderer.on('focus-address', () => callback()),
  folderPrompt: callback => ipcRenderer.on('favorite-folder-prompt', () => callback()),
  listen: callback => ipcRenderer.on('state', (_, data) => callback(data))
});
