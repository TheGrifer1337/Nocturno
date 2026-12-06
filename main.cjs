const { findUpdate, stageInstaller, pendingInstaller, alreadyOffered } = require('./updater.cjs');
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, clipboard, shell } = require('electron');
const { readFileSync, writeFileSync, renameSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { destination, webURL } = require('./navigation.cjs');
const { installProtection, hostname, resolveRequestSource } = require('./protection.cjs');

const HOME = 'nocturno:home';
const UPDATES = 'https://github.com/TheGrifer1337/Nocturno/releases';
const partition = 'persist:nocturno-web';
const sandbox = { contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false };
let window, active, saveFile, updateDirectory;
let updateStatus = 'Bereit';
let updateCheck;
let tabs = [];
const closedTabs = [];
const downloads = [];
let top = 143;
let panel = null;
let overlayOpen = false;
let fullScreenView = null;
let restoreWindowMode = false;
let prefs = { theme: 'dark', favoritesBar: true, discord: true, twitch: true, adblock: true, adblockExceptions: [], hudScale: 100, autoUpdates: true };
let startProtection;
let protectionStatus = '';
const blockedBySite = new Map();
let favoriteFolders = [];
let favorites = [
  { title: 'YouTube', url: 'https://www.youtube.com/' },
  { title: 'ChatGPT', url: 'https://chatgpt.com/' },
  { title: 'GitHub', url: 'https://github.com/' },
  { title: 'Netflix', url: 'https://www.netflix.com/' },
  { title: 'Prime Video', url: 'https://www.primevideo.com/' },
  { title: 'Twitch', url: 'https://www.twitch.tv/' }
];

function updateViewVisibility() {
  active?.view?.setVisible(!overlayOpen && !active.showingHome && !active.loadError);
  panel?.view.setVisible(!overlayOpen);
}

function persist() {
  const regularTabs = tabs.filter(tab => !tab.privateTab);
  const draft = saveFile + '.tmp';
  writeFileSync(draft, JSON.stringify({
    tabs: regularTabs.map(tab => tab.showingHome ? HOME : tab.url), active: regularTabs.indexOf(active), prefs, favorites, favoriteFolders
  }));
  renameSync(draft, saveFile);
}

function layout() {
  if (!window || window.isDestroyed()) return;
  const [width, height] = window.getContentSize();
  if (fullScreenView) {
    fullScreenView.setBounds({ x: 0, y: 0, width, height });
    return;
  }
  const left = Math.round(74 * prefs.hudScale / 100);
  const chromeHeight = Math.round(top * prefs.hudScale / 100);
  const panelWidth = panel ? Math.min(390, Math.floor(width / 2)) : 0;
  active?.view?.setBounds({ x: left, y: chromeHeight, width: Math.max(0, width - left - panelWidth), height: Math.max(0, height - chromeHeight) });
  panel?.view.setBounds({ x: width - panelWidth, y: chromeHeight, width: panelWidth, height: Math.max(0, height - chromeHeight) });
}

function navigationState(tab) {
  const contents = tab?.view?.webContents;
  const history = contents && !contents.isDestroyed() ? contents.navigationHistory : null;
  const home = tab?.showingHome || tab?.url === HOME;
  return {
    back: home ? Boolean(history) : (history?.canGoBack() || false),
    forward: !home && (history?.canGoForward() || Boolean(tab?.forwardHome)),
    reload: !home && Boolean(history)
  };
}

function sync(save = true) {
  if (!window || window.isDestroyed()) return;
  if (save) persist();
  const host = active?.showingHome ? '' : hostname(active?.url);
  window.webContents.send('state', {
    tabs: tabs.map(({ id, title, url, favicon, showingHome, privateTab, loading, loadError }) =>
      showingHome ? { id, title: privateTab ? 'Privater Tab' : 'Startseite', url: HOME, privateTab } : { id, title, url, favicon, privateTab, loading, loadError }), active: active?.id,
    navigation: navigationState(active),
    favorites, favoriteFolders, prefs, downloads, panel: panel?.name, version: app.getVersion(), updateStatus,
    protection: { status: protectionStatus, hostname: host, blocked: blockedBySite.get(host) || 0 }
  });
}

function popup(items) {
  Menu.buildFromTemplate(items).popup({ window });
}

const separator = { type: 'separator' };
const action = (label, click, enabled = true) => ({ label, click, enabled });

function editActions(contents, params) {
  const flags = params.editFlags || {};
  return [
    action('Rückgängig', () => contents.undo(), flags.canUndo === true),
    action('Wiederholen', () => contents.redo(), flags.canRedo === true),
    separator,
    action('Ausschneiden', () => contents.cut(), flags.canCut === true),
    action('Kopieren', () => contents.copy(), flags.canCopy === true),
    action('Einfügen', () => contents.paste(), flags.canPaste === true),
    action('Alles auswählen', () => contents.selectAll(), flags.canSelectAll === true)
  ];
}

function menu(contents, params, privateTab) {
  const link = webURL(params.linkURL);
  const image = params.mediaType === 'image' && webURL(params.srcURL);
  const selection = params.selectionText?.trim();
  const items = [];
  if (link) items.push(action('Link in neuem Tab öffnen', () => add(link, false, privateTab)),
    action('Linkadresse kopieren', () => clipboard.writeText(link)));
  if (image) {
    if (items.length) items.push(separator);
    items.push(action('Bild speichern unter…', () => contents.downloadURL(image)),
      action('Bild kopieren', () => contents.copyImageAt(params.x, params.y)),
      action('Bildadresse kopieren', () => clipboard.writeText(image)),
      action('Bild in neuem Tab öffnen', () => add(image, false, privateTab)));
  }
  if (params.isEditable || selection) {
    if (items.length) items.push(separator);
    if (params.isEditable) items.push(...editActions(contents, params));
    else items.push(action('Kopieren', () => clipboard.writeText(params.selectionText)));
    if (selection) items.push(action('Mit Google suchen', () => add(destination(selection, true), true, privateTab)));
  }
  if (!items.length) {
    const history = contents.navigationHistory;
    const url = webURL(contents.getURL());
    items.push(action('Zurück', () => history.goBack(), history.canGoBack()),
      action('Vorwärts', () => history.goForward(), history.canGoForward()),
      action('Neu laden', () => contents.reload()),
      separator,
      action('Seitenadresse kopieren', () => clipboard.writeText(url), !!url),
      action('Drucken…', () => contents.print()));
  }
  popup(items);
}

function leaveVideoFullScreen(view) {
  if (fullScreenView !== view) return;
  fullScreenView = null;
  if (!window || window.isDestroyed()) return;
  if (restoreWindowMode) window.setFullScreen(false);
  restoreWindowMode = false;
  updateViewVisibility();
  layout();
}

function requestFullScreenExit(view) {
  if (!view || fullScreenView !== view) return;
  const contents = view.webContents;
  if (contents && !contents.isDestroyed()) {
    contents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {});
  }
  leaveVideoFullScreen(view);
}

const allowPermission = (contents, permission) => permission === 'fullscreen' && contents != null
    && ((!active?.showingHome && contents === active?.view?.webContents) || contents === panel?.view?.webContents);

let privatePartition;

function remoteView(privateTab = false) {
  const view = new WebContentsView({ webPreferences: { ...sandbox, partition: privateTab ? privatePartition : partition, disableHtmlFullscreenWindowResize: true } });
  const contents = view.webContents;
  for (const event of ['will-navigate', 'will-redirect', 'will-frame-navigate']) {
    contents.on(event, (e, url) => { if (!webURL(typeof url === 'string' ? url : e.url)) e.preventDefault(); });
  }
  contents.setWindowOpenHandler(({ url, disposition }) => {
    if (webURL(url)) setImmediate(() => add(url, disposition !== 'background-tab', privateTab));
    return { action: 'deny' };
  });
  contents.on('enter-html-full-screen', () => {
    if (!window || window.isDestroyed() || fullScreenView) return;
    if (view !== panel?.view && (view !== active?.view || active.showingHome)) return;
    fullScreenView = view;
    restoreWindowMode = !window.isFullScreen();
    if (view !== active?.view) active?.view?.setVisible(false);
    if (view !== panel?.view) panel?.view.setVisible(false);
    if (restoreWindowMode) window.setFullScreen(true);
    layout();
  });
  contents.on('leave-html-full-screen', () => leaveVideoFullScreen(view));
  contents.on('destroyed', () => leaveVideoFullScreen(view));
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape' || fullScreenView !== view) return;
    event.preventDefault();
    requestFullScreenExit(view);
  });
  contents.on('before-input-event', browserShortcut);
  contents.on('context-menu', (_, params) => menu(contents, params, privateTab));
  return view;
}

function viewFor(tab) {
  if (tab.view) return tab.view;
  const view = remoteView(tab.privateTab);
  tab.view = view;
  window.contentView.addChildView(view);
  const contents = view.webContents;
  const navigated = (_, url) => {
    if (!webURL(url)) return;
    if (hostname(tab.url) !== hostname(url)) tab.favicon = undefined;
    tab.url = url;
    tab.loadError = undefined;
    if (active === tab) updateViewVisibility();
    sync();
  };
  contents.on('did-start-loading', () => {
    tab.loading = true;
    sync(false);
  });
  contents.on('did-stop-loading', () => {
    tab.loading = false;
    sync(false);
  });
  contents.on('did-fail-load', (_, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !webURL(url)) return;
    tab.url = url;
    tab.loading = false;
    tab.loadError = ({
      '-105': 'Die Adresse wurde nicht gefunden.',
      '-106': 'Die Internetverbindung ist unterbrochen.',
      '-102': 'Die Website hat die Verbindung abgelehnt.',
      '-7': 'Die Website hat zu lange nicht geantwortet.'
    })[code] || 'Die Website konnte nicht geladen werden.';
    if (active === tab) updateViewVisibility();
    sync();
  });
  contents.on('did-navigate', navigated);
  contents.on('did-navigate-in-page', (event, url, main) => { if (main) navigated(event, url); });
  contents.on('page-favicon-updated', (_, icons) => {
    tab.favicon = icons.map(webURL).find(icon => icon && new URL(icon).origin === new URL(tab.url).origin);
    if (tab.privateTab) return sync(false);
    for (const item of favorites) if (item.url === tab.url) item.favicon = tab.favicon;
    sync(favorites.some(item => item.url === tab.url));
  });
  contents.on('page-title-updated', (_, title) => { tab.title = title; sync(false); });
  return view;
}

function navigate(tab, url) {
  requestFullScreenExit(tab.view);
  tab.showingHome = url === HOME;
  if (!tab.showingHome) {
    tab.loadError = undefined;
    tab.forwardHome = false;
    if (hostname(tab.url) !== hostname(url)) tab.favicon = undefined;
    tab.url = url;
    tab.title = new URL(url).hostname;
    viewFor(tab).webContents.loadURL(url).catch(() => {});
  }
  updateViewVisibility();
  layout();
  sync();
}

function select(tab) {
  if (!tab) return;
  if (active !== tab) requestFullScreenExit(fullScreenView);
  active?.view?.setVisible(false);
  active = tab;
  if (!tab.showingHome && tab.url !== HOME && !tab.view) navigate(tab, tab.url);
  updateViewVisibility();
  layout();
  sync();
}

function add(url = HOME, foreground = true, privateTab = false) {
  if (url !== HOME && !webURL(url)) return;
  if (privateTab && !privatePartition) {
    privatePartition = 'nocturno-private-' + randomUUID();
    const temporary = session.fromPartition(privatePartition, { cache: false });
    temporary.setPermissionRequestHandler((contents, permission, callback) => callback(allowPermission(contents, permission)));
    temporary.setPermissionCheckHandler(allowPermission);
    installProtection(temporary, {
      getPreferences: () => prefs,
      topLevelURL: id => resolveRequestSource(id, tabs, null),
      onBlocked() {},
      onStatus() {}
    })();
  }
  const tab = { id: randomUUID(), url, privateTab, title: url === HOME ? 'Startseite' : new URL(url).hostname };
  tabs.push(tab);
  if (foreground || !active) select(tab);
  else sync();
}

function close(id) {
  const index = tabs.findIndex(tab => tab.id === id);
  if (index < 0) return;
  const [tab] = tabs.splice(index, 1);
  if (!tab.privateTab && webURL(tab.url)) {
    closedTabs.push(tab.url);
    if (closedTabs.length > 30) closedTabs.shift();
  }
  requestFullScreenExit(tab.view);
  if (tab.view) { window.contentView.removeChildView(tab.view); tab.view.webContents.close(); }
  if (tab.privateTab && !tabs.some(entry => entry.privateTab)) {
    const temporary = session.fromPartition(privatePartition);
    privatePartition = undefined;
    temporary.clearStorageData().catch(() => {});
    temporary.clearCache().catch(() => {});
  }
  if (active === tab) {
    active = null;
    if (tabs.length) select(tabs[Math.min(index, tabs.length - 1)]);
    else add();
  } else sync();
}

function showPanel(name) {
  const old = panel?.name;
  if (panel) {
    requestFullScreenExit(panel.view);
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
  updateViewVisibility();
  layout();
  sync(false);
}

function saveFavorite(tab, folderId, title = tab?.title) {
  if (!tab || tab.showingHome || !webURL(tab.url)) return;
  const folder = favoriteFolders.find(entry => entry.id === folderId);
  if (folderId && !folder) return;
  const target = folder?.id || null;
  if (favorites.some(item => item.url === tab.url && (item.folderId || null) === target)) return;
  favorites.push({ title, url: tab.url, favicon: tab.favicon, folderId: target });
  sync();
}

function moveFavorite(item, folderId, beforeUrl) {
  if (!item || (folderId && !favoriteFolders.some(folder => folder.id === folderId))) return;
  const target = folderId || null;
  const before = !target && favorites.find(entry => !entry.folderId && entry.url === beforeUrl);
  if (before === item || favorites.some(entry => entry !== item && entry.url === item.url && (entry.folderId || null) === target)) return;
  if ((item.folderId || null) === target && (target || !beforeUrl)) return;

  favorites.splice(favorites.indexOf(item), 1);
  item.folderId = target;
  favorites.splice(before ? favorites.indexOf(before) : favorites.length, 0, item);
  sync();
}

function removeFavorite(item) {
  favorites = favorites.filter(entry => entry !== item);
  sync();
}

function favoriteActions(item, openCurrent = false) {
  const items = [];
  if (openCurrent) items.push(action('Öffnen', () => navigate(active, item.url)));
  items.push(action('In neuem Tab öffnen', () => add(item.url, false)),
    action('Adresse kopieren', () => clipboard.writeText(item.url)));
  if (item.folderId) items.push(action('In die Favoritenleiste verschieben', () => moveFavorite(item)));
  items.push(separator,
    action('Favorit entfernen', () => removeFavorite(item)));
  return items;
}

function favoriteContext(value) {
  const item = favorites.find(entry => entry.url === value?.url && (entry.folderId || null) === (value?.folderId || null));
  if (item) return popup(favoriteActions(item, true));
  const folder = favoriteFolders.find(entry => entry.id === value?.folderId);
  const items = [action('Neuer Ordner…', () => window.webContents.send('favorite-folder-prompt'))];
  if (folder) {
    const children = favorites.filter(entry => entry.folderId === folder.id);
    if (children.length) items.push({ label: 'Favoriten im Ordner verwalten', submenu: children.map(entry => ({
      label: entry.title, submenu: favoriteActions(entry, true)
    })) });
    items.push(separator, action('Ordner auflösen', () => {
      for (const entry of children) {
        if (favorites.some(other => other !== entry && !other.folderId && other.url === entry.url)) {
          favorites = favorites.filter(other => other !== entry);
        } else entry.folderId = null;
      }
      favoriteFolders = favoriteFolders.filter(entry => entry !== folder);
      sync();
    }));
  }
  popup(items);
}

function reopenTab() {
  const url = closedTabs.pop();
  if (url) add(url);
}

function tabContext(id) {
  const index = tabs.findIndex(tab => tab.id === id);
  const tab = tabs[index];
  if (!tab) return;
  const web = !tab.showingHome && !!webURL(tab.url);
  popup([
    action('Neuer Tab', () => add()),
    action('Neu laden', () => { select(tab); tab.view?.webContents.reload(); }, web),
    action('Tab duplizieren', () => add(tab.showingHome ? HOME : tab.url, true, tab.privateTab)),
    action('Als Favorit speichern', () => saveFavorite(tab), web),
    separator,
    action('Tab schließen', () => close(tab.id)),
    action('Andere Tabs schließen', () => {
      select(tab);
      for (const other of tabs.filter(entry => entry !== tab)) close(other.id);
    }, tabs.length > 1),
    action('Tabs rechts schließen', () => {
      for (const other of tabs.slice(tabs.indexOf(tab) + 1)) close(other.id);
    }, index < tabs.length - 1),
    action('Geschlossenen Tab wieder öffnen', reopenTab, closedTabs.length > 0)
  ]);
}

function browserShortcut(event, input) {
  if (input.type !== 'keyDown' || !input.control || input.alt || input.meta) return;
  const key = input.key.toLowerCase();
  if (key === 't' && input.shift) reopenTab();
  else if (key === 'p' && input.shift) add(HOME, true, true);
  else if (input.shift) return;
  else if (key === 't') add();
  else if (key === 'w' && active) close(active.id);
  else if (key === 'l') {
    requestFullScreenExit(fullScreenView);
    window.webContents.focus();
    window.webContents.send('focus-address');
  } else return;
  event.preventDefault();
}

async function checkUpdates(manual = false) {
  if (process.platform !== 'win32' || !app.isPackaged || updateCheck || (!manual && !prefs.autoUpdates)) return;
  updateStatus = 'Suche nach Updates …';
  sync(false);
  updateCheck = (async () => {
    const update = await findUpdate(app.getVersion());
    if (!update) {
      updateStatus = 'Nocturno ist auf dem neuesten Stand.';
      return;
    }
    if (!manual && await alreadyOffered(updateDirectory, update.version)) {
      updateStatus = 'Update ' + update.version + ' verfügbar. Erneut auf „Nach Updates suchen“ klicken.';
      return;
    }
    if (!manual && !prefs.autoUpdates) return;
    updateStatus = 'Update ' + update.version + ' wird heruntergeladen …';
    sync(false);
    await stageInstaller(updateDirectory, update, manual);
    updateStatus = 'Update ' + update.version + ' ist für den nächsten Start bereit.';
  })();
  try { await updateCheck; }
  catch { updateStatus = 'Update konnte nicht geladen oder geprüft werden.'; }
  finally { updateCheck = null; sync(false); }
}

ipcMain.on('action', (event, type, value) => {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return;
  switch (type) {
    case 'ready': sync(false); break;
    case 'overlay': overlayOpen = Boolean(value); updateViewVisibility(); if (value) sync(false); break;
    case 'height': top = Math.max(50, Math.min(Number(value) || 143, 300)); layout(); break;
    case 'new': add(); break;
    case 'new-private': add(HOME, true, true); break;
    case 'home': navigate(active, HOME); break;
    case 'select': select(tabs.find(tab => tab.id === value)); break;
    case 'close': close(value); break;
    case 'go': {
      if (typeof value?.query !== 'string') break;
      const url = destination(value.query, value.searchOnly === true);
      if (url) navigate(active, url);
      break;
    }
    case 'back':
      if (!navigationState(active).back) break;
      if (active.showingHome) {
        active.showingHome = false;
        active.forwardHome = true;
        updateViewVisibility();
        sync();
      } else active.view.webContents.navigationHistory.goBack();
      break;
    case 'forward':
      if (!navigationState(active).forward) break;
      if (active.view.webContents.navigationHistory.canGoForward()) active.view.webContents.navigationHistory.goForward();
      else navigate(active, HOME);
      break;
    case 'reload':
      if (!navigationState(active).reload) break;
      if (active.loadError) navigate(active, active.url);
      else active.view.webContents.reload();
      break;
    case 'panel': showPanel(value); break;
    case 'favorite':
      if (!active.showingHome && webURL(active.url)) {
        if (favorites.some(item => item.url === active.url && !item.folderId)) {
          favorites = favorites.filter(item => item.url !== active.url || item.folderId);
          sync();
        } else saveFavorite(active);
      }
      break;
    case 'favorite-drop': {
      const title = typeof value?.title === 'string' ? value.title.trim().slice(0, 200) : '';
      const tab = tabs.find(entry => entry.id === value?.tabId);
      if (title && tab?.url === value.url) saveFavorite(tab, value.folderId, title);
      break;
    }
    case 'favorite-move': {
      const item = favorites.find(entry => entry.url === value?.url && (entry.folderId || null) === (value?.folderId || null));
      moveFavorite(item, value?.targetFolderId, value?.beforeUrl);
      break;
    }
    case 'favorite-context': favoriteContext(value); break;
    case 'tab-context': tabContext(value); break;
    case 'favorite-create-folder': {
      const title = typeof value === 'string' ? value.trim().slice(0, 80) : '';
      if (!title) break;
      favoriteFolders.push({ id: randomUUID(), title });
      sync();
      break;
    }
    case 'adblock-exception': {
      const host = active?.showingHome ? '' : hostname(active?.url);
      if (!host) break;
      prefs.adblockExceptions = prefs.adblockExceptions.includes(host)
        ? prefs.adblockExceptions.filter(value => value !== host)
        : [...prefs.adblockExceptions, host];
      sync();
      break;
    }
    case 'pref':
      if (value?.key === 'hudScale' && Number.isInteger(value.value) && value.value >= 75 && value.value <= 150) {
        prefs.hudScale = value.value;
        window.webContents.setZoomFactor(prefs.hudScale / 100);
        layout();
      }
      if (value?.key === 'theme' && ['dark', 'light'].includes(value.value)) prefs.theme = value.value;
      if (['favoritesBar', 'discord', 'twitch', 'adblock', 'autoUpdates'].includes(value?.key) && typeof value.value === 'boolean') {
        prefs[value.key] = value.value;
        if (value.key === 'adblock') startProtection?.();
        if (value.key === 'autoUpdates' && value.value) checkUpdates();
        if (panel?.name === value.key && !value.value) showPanel(null);
      }
      sync();
      break;
    case 'folder': shell.openPath(app.getPath('downloads')); break;
    case 'updates': window.webContents.send('show-updates'); break;
    case 'update-check': checkUpdates(true); break;
    case 'update-releases': shell.openExternal(UPDATES); break;
  }
});

if (!app.requestSingleInstanceLock()) app.quit();

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  updateDirectory = path.join(app.getPath('userData'), 'updates');
  saveFile = path.join(app.getPath('userData'), 'session.json');
  let saved = {};
  try { saved = JSON.parse(readFileSync(saveFile, 'utf8')); } catch {}
  if (Array.isArray(saved.favoriteFolders)) {
    favoriteFolders = saved.favoriteFolders.filter(item => item && typeof item.id === 'string' && typeof item.title === 'string');
  }
  if (Array.isArray(saved.favorites)) {
    favorites = saved.favorites.filter(item => item && webURL(item.url) && typeof item.title === 'string');
    for (const item of favorites) if (!favoriteFolders.some(folder => folder.id === item.folderId)) item.folderId = null;
  }
  if (saved.prefs) for (const key of Object.keys(prefs)) if (typeof saved.prefs[key] === typeof prefs[key]) prefs[key] = saved.prefs[key];
  if (!Array.isArray(prefs.adblockExceptions)) prefs.adblockExceptions = [];
  prefs.adblockExceptions = prefs.adblockExceptions.filter(value => typeof value === 'string');
  if (!Number.isInteger(prefs.hudScale) || prefs.hudScale < 75 || prefs.hudScale > 150) prefs.hudScale = 100;
  if (process.platform === 'win32' && app.isPackaged) {
    try {
      const file = await pendingInstaller(updateDirectory, app.getVersion(), prefs.autoUpdates);
      if (file) {
        const error = await shell.openPath(file);
        if (!error) { app.quit(); return; }
        updateStatus = 'Vorbereitetes Update konnte nicht gestartet werden.';
      }
    } catch { updateStatus = 'Vorbereitetes Update konnte nicht gestartet werden.'; }
  }
  const browsing = session.fromPartition(partition);
  startProtection = installProtection(browsing, {
    getPreferences: () => prefs,
    topLevelURL: id => resolveRequestSource(id, tabs, panel),
    onBlocked: host => { if (host) blockedBySite.set(host, (blockedBySite.get(host) || 0) + 1); },
    onStatus: status => { protectionStatus = status; sync(false); }
  });
  startProtection();
  // Electron checks fullscreen permission before emitting the HTML fullscreen event.
  browsing.setPermissionRequestHandler((contents, permission, callback) => callback(allowPermission(contents, permission)));
  browsing.setPermissionCheckHandler(allowPermission);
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
  window.webContents.on('before-input-event', browserShortcut);
  window.webContents.on('context-menu', (_, params) => {
    if (params.isEditable) popup(editActions(window.webContents, params));
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.on('resize', layout);
  window.on('enter-full-screen', layout);
  window.on('leave-full-screen', () => {
    if (fullScreenView) requestFullScreenExit(fullScreenView);
    else layout();
  });
  window.on('closed', () => {
    for (const view of [...tabs.map(tab => tab.view), panel?.view]) if (view && !view.webContents.isDestroyed()) view.webContents.close();
    window = null;
  });
  const restored = Array.isArray(saved.tabs) ? saved.tabs.filter(url => url === HOME || webURL(url)) : [];
  tabs = restored.map(url => ({ id: require('node:crypto').randomUUID(), url, title: url === HOME ? 'Startseite' : new URL(url).hostname }));
  window.webContents.on('did-finish-load', () => {
    window.webContents.setZoomFactor(prefs.hudScale / 100);
    layout();
  });
  window.loadFile('index.html');
  if (process.platform === 'win32' && app.isPackaged) {
    setTimeout(() => checkUpdates(), 1500).unref();
    setInterval(() => checkUpdates(), 6 * 60 * 60 * 1000).unref();
  }
  if (tabs.length) select(tabs[saved.active] || tabs[0]); else add();
});
app.on('second-instance', () => {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.focus();
});
app.on('window-all-closed', () => app.quit());
