const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('nocturno', {
  act: (name, value) => ipcRenderer.send('action', name, value),
  openDialog: callback => ipcRenderer.on('open-dialog', (_, id) => callback(id)),
  editBookmark: callback => ipcRenderer.on('bookmark-edit', (_, data) => callback(data)),
  bookmarkEditResult: callback => ipcRenderer.on('bookmark-edit-result', (_, message) => callback(message)),
  focusAddress: callback => ipcRenderer.on('focus-address', () => callback()),
  folderPrompt: callback => ipcRenderer.on('favorite-folder-prompt', () => callback()),
  listen: callback => ipcRenderer.on('state', (_, data) => callback(data))
});
