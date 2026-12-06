const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, clipboard, shell } = require('electron');
const { readFileSync, writeFileSync, renameSync } = require('node:fs');
const path = require('node:path');
const { destination, webURL } = require('./navigation.cjs');
const { installProtection, hostname } = require('./protection.cjs');

const HOME = 'nocturno:home';
const UPDATES = 'https://github.com/TheGrifer1337/Nocturno/releases';
const partition = 'persist:nocturno-web';
const sandbox = { contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false };
let window, active, saveFile;
let tabs = [];
const downloads = [];
let top = 143;
let panel = null;
let prefs = { theme: 'dark', favoritesBar: true, discord: true, twitch: true, adblock: true, adblockExceptions: [] };
let startProtection;
let protectionStatus = '';
const blockedBySite = new Map();
let favorites = [
  { title: 'YouTube', url: 'https://www.youtube.com/' },
  { title: 'ChatGPT', url: 'https://chatgpt.com/' },
  { title: 'GitHub', url: 'https://github.com/' },
  { title: 'Netflix', url: 'https://www.netflix.com/' },
  { title: 'Prime Video', url: 'https://www.primevideo.com/' },
  { title: 'Twitch', url: 'https://www.twitch.tv/' }
];

function persist() {
  const draft = saveFile + '.tmp';
  writeFileSync(draft, JSON.stringify({
    tabs: tabs.map(tab => tab.url), active: tabs.indexOf(active), prefs, favorites
  }));
  renameSync(draft, saveFile);
}

function layout() {
  if (!window || window.isDestroyed()) return;
  const [width, height] = window.getContentSize();
  const panelWidth = panel ? Math.min(390, Math.floor(width / 2)) : 0;
  active?.view?.setBounds({ x: 74, y: top, width: Math.max(0, width - 74 - panelWidth), height: Math.max(0, height - top) });
  panel?.view.setBounds({ x: width - panelWidth, y: top, width: panelWidth, height: Math.max(0, height - top) });
}

function sync(save = true) {
  if (!window || window.isDestroyed()) return;
  if (save) persist();
  window.webContents.send('state', {
    tabs: tabs.map(({ id, title, url }) => ({ id, title, url })), active: active?.id,
    favorites, prefs, downloads, panel: panel?.name, version: app.getVersion(),
    protection: { status: protectionStatus, hostname: hostname(active?.url), blocked: blockedBySite.get(hostname(active?.url)) || 0 }
  });
}

function menu(contents, params) {
  const link = webURL(params.linkURL);
  const image = params.mediaType === 'image' && webURL(params.srcURL);
  const items = [];
  if (link) items.push({ label: 'Link in neuem Tab öffnen', click: () => add(link) },
    { label: 'Linkadresse kopieren', click: () => clipboard.writeText(link) });
  if (image) items.push({ label: 'Bild speichern', click: () => contents.downloadURL(image) },
    { label: 'Bild kopieren', click: () => contents.copyImageAt(params.x, params.y) },
    { label: 'Bildadresse kopieren', click: () => clipboard.writeText(image) },
    { label: 'Bild in neuem Tab öffnen', click: () => add(image) });
  if (params.isEditable) items.push({ role: 'cut', label: 'Ausschneiden' }, { role: 'copy', label: 'Kopieren' }, { role: 'paste', label: 'Einfügen' });
  else if (params.selectionText) items.push({ label: 'Auswahl kopieren', click: () => clipboard.writeText(params.selectionText) });
  if (!items.length) items.push({ label: 'Neu laden', click: () => contents.reload() });
  Menu.buildFromTemplate(items).popup({ window });
}

function remoteView() {
  const view = new WebContentsView({ webPreferences: { ...sandbox, partition } });
  const contents = view.webContents;
  for (const event of ['will-navigate', 'will-redirect', 'will-frame-navigate']) {
    contents.on(event, (e, url) => { if (!webURL(typeof url === 'string' ? url : e.url)) e.preventDefault(); });
  }
  contents.setWindowOpenHandler(({ url }) => {
    if (webURL(url)) setImmediate(() => add(url));
    return { action: 'deny' };
  });
  contents.on('context-menu', (_, params) => menu(contents, params));
  return view;
}

function viewFor(tab) {
  if (tab.view) return tab.view;
  const view = remoteView();
  tab.view = view;
  window.contentView.addChildView(view);
  const contents = view.webContents;
  const navigated = (_, url) => { if (webURL(url)) { tab.url = url; sync(); } };
  contents.on('did-navigate', navigated);
  contents.on('did-navigate-in-page', (event, url, main) => { if (main) navigated(event, url); });
  contents.on('page-title-updated', (_, title) => { tab.title = title; sync(false); });
  return view;
}

function navigate(tab, url) {
  tab.url = url;
  tab.title = url === HOME ? 'Startseite' : new URL(url).hostname;
  if (url !== HOME) {
    const view = viewFor(tab);
    view.webContents.loadURL(url).catch(() => {});
  } else if (tab.view) {
    window.contentView.removeChildView(tab.view);
    tab.view.webContents.close();
    tab.view = null;
  }
  tab.view?.setVisible(tab === active);
  layout();
  sync();
}

function select(tab) {
  if (!tab) return;
  active?.view?.setVisible(false);
  active = tab;
  if (tab.url !== HOME && !tab.view) navigate(tab, tab.url);
  tab.view?.setVisible(true);
  layout();
  sync();
}

function add(url = HOME) {
  if (url !== HOME && !webURL(url)) return;
  const tab = { id: require('node:crypto').randomUUID(), url, title: url === HOME ? 'Startseite' : new URL(url).hostname };
  tabs.push(tab);
  select(tab);
}

function close(id) {
  const index = tabs.findIndex(tab => tab.id === id);
  if (index < 0) return;
  const [tab] = tabs.splice(index, 1);
  if (tab.view) { window.contentView.removeChildView(tab.view); tab.view.webContents.close(); }
  if (active === tab) {
    active = null;
    if (tabs.length) select(tabs[Math.min(index, tabs.length - 1)]);
    else add();
  } else sync();
}

function showPanel(name) {
  const old = panel?.name;
  if (panel) {
    window.contentView.removeChildView(panel.view);
    panel.view.webContents.close();
    panel = null;
  }
  if (name !== old && ['discord', 'twitch'].includes(name) && prefs[name]) {
    const view = remoteView();
    panel = { name, view };
    window.contentView.addChildView(view);
    view.webContents.loadURL(name === 'discord' ? 'https://discord.com/app' : 'https://www.twitch.tv/').catch(() => {});
  }
  layout();
  sync(false);
}

ipcMain.on('action', (event, type, value) => {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return;
  switch (type) {
    case 'ready': sync(false); break;
    case 'overlay': active?.view?.setVisible(!value); panel?.view.setVisible(!value); if (value) sync(false); break;
    case 'height': top = Math.max(75, Math.min(Number(value) || 143, 180)); layout(); break;
    case 'new': add(); break;
    case 'home': navigate(active, HOME); break;
    case 'select': select(tabs.find(tab => tab.id === value)); break;
    case 'close': close(value); break;
    case 'go': {
      if (typeof value?.query !== 'string') break;
      const url = destination(value.query, value.searchOnly === true);
      if (url) navigate(active, url);
      break;
    }
    case 'back': if (active.view?.webContents.navigationHistory.canGoBack()) active.view.webContents.navigationHistory.goBack(); break;
    case 'forward': if (active.view?.webContents.navigationHistory.canGoForward()) active.view.webContents.navigationHistory.goForward(); break;
    case 'reload': active.view?.webContents.reload(); break;
    case 'panel': showPanel(value); break;
    case 'favorite':
      if (webURL(active.url)) {
        const exists = favorites.some(x => x.url === active.url);
        favorites = exists ? favorites.filter(x => x.url !== active.url) : [...favorites, { title: active.title, url: active.url }];
        sync();
      }
      break;
    case 'adblock-exception': {
      const host = hostname(active?.url);
      if (!host) break;
      prefs.adblockExceptions = prefs.adblockExceptions.includes(host)
        ? prefs.adblockExceptions.filter(value => value !== host)
        : [...prefs.adblockExceptions, host];
      sync();
      break;
    }
    case 'pref':
      if (value?.key === 'theme' && ['dark', 'light'].includes(value.value)) prefs.theme = value.value;
      if (['favoritesBar', 'discord', 'twitch', 'adblock'].includes(value?.key) && typeof value.value === 'boolean') {
        prefs[value.key] = value.value;
        if (value.key === 'adblock') startProtection?.();
        if (panel?.name === value.key && !value.value) showPanel(null);
      }
      sync();
      break;
    case 'folder': shell.openPath(app.getPath('downloads')); break;
    case 'updates': shell.openExternal(UPDATES); break;
  }
});

app.whenReady().then(() => {
  saveFile = path.join(app.getPath('userData'), 'session.json');
  let saved = {};
  try { saved = JSON.parse(readFileSync(saveFile, 'utf8')); } catch {}
  if (Array.isArray(saved.favorites)) favorites = saved.favorites.filter(item => item && webURL(item.url) && typeof item.title === 'string');
  if (saved.prefs) for (const key of Object.keys(prefs)) if (typeof saved.prefs[key] === typeof prefs[key]) prefs[key] = saved.prefs[key];
  if (!Array.isArray(prefs.adblockExceptions)) prefs.adblockExceptions = [];
  prefs.adblockExceptions = prefs.adblockExceptions.filter(value => typeof value === 'string');
  const browsing = session.fromPartition(partition);
  startProtection = installProtection(browsing, {
    getPreferences: () => prefs,
    topLevelURL: id => tabs.find(tab => tab.view?.webContents.id === id)?.url
      || (panel?.view.webContents.id === id ? panel.view.webContents.getURL() : ''),
    onBlocked: host => { if (host) blockedBySite.set(host, (blockedBySite.get(host) || 0) + 1); },
    onStatus: status => { protectionStatus = status; sync(false); }
  });
  startProtection();
  browsing.setPermissionRequestHandler((_, __, cb) => cb(false));
  browsing.setPermissionCheckHandler(() => false);
  browsing.on('will-download', (_, item) => {
    const row = { id: require('node:crypto').randomUUID(), name: item.getFilename(), status: 'Wird heruntergeladen', bytes: 0 };
    downloads.unshift(row);
    item.on('updated', () => { row.bytes = item.getReceivedBytes(); sync(false); });
    item.once('done', (_, state) => {
      row.status = ({ completed: 'Abgeschlossen', cancelled: 'Abgebrochen', interrupted: 'Unterbrochen' })[state] || state;
      row.bytes = item.getReceivedBytes();
      sync(false);
    });
    sync(false);
  });
  window = new BrowserWindow({ width: 1440, height: 900, minWidth: 780, minHeight: 560, title: 'Nocturno',
    autoHideMenuBar: true, backgroundColor: '#110d19', webPreferences: { ...sandbox, preload: path.join(__dirname, 'preload.cjs') } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.on('resize', layout);
  window.on('closed', () => {
    for (const view of [...tabs.map(tab => tab.view), panel?.view]) if (view && !view.webContents.isDestroyed()) view.webContents.close();
    window = null;
  });
  const restored = Array.isArray(saved.tabs) ? saved.tabs.filter(url => url === HOME || webURL(url)) : [];
  tabs = restored.map(url => ({ id: require('node:crypto').randomUUID(), url, title: url === HOME ? 'Startseite' : new URL(url).hostname }));
  window.loadFile('index.html');
  if (tabs.length) select(tabs[saved.active] || tabs[0]); else add();
});
app.on('window-all-closed', () => app.quit());
