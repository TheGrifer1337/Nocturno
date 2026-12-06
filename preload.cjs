const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('nocturno', {
  act: (name, value) => ipcRenderer.send('action', name, value),
  listen: callback => ipcRenderer.on('state', (_, data) => callback(data))
});
