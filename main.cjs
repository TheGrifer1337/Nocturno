const { findUpdate, stageInstaller, pendingInstaller, alreadyOffered } = require('./updater.cjs');
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, clipboard, shell, dialog } = require('electron');
const { readFileSync, writeFileSync, renameSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { destination, webURL, searchEngines } = require('./navigation.cjs');
const { cleanTitle, historyLimit, recordVisit, zoomSteps, exportBookmarks, importBookmarks } = require('./browser-data.cjs');
const { installProtection, hostname, resolveRequestSource } = require('./protection.cjs');

const HOME = 'nocturno:home';
const UPDATES = 'https://github.com/TheGrifer1337/Nocturno/releases';
const partition = 'persist:nocturno-web';
const sandbox = { contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false };
let window, active, saveFile, updateDirectory;
let updateStatus = 'Bereit';
let updateCheck;
let updateProgress = null;
let updateReady = false;
let updateManual = false;
let updateRestarting = false;
let history = [];
let websiteZoom = new Map();
const privateZoom = new Map();
const runningDownloads = new Map();
let downloadMessage = '';
let bookmarkMessage = '';
let bookmarkDialogOpen = false;
let tabs = [];
const closedTabs = [];
const downloads = [];
let top = 143;
let panel = null;
let overlayOpen = false;
let fullScreenView = null;
let restoreWindowMode = false;
let prefs = { theme: 'dark', favoritesBar: true, discord: true, twitch: true, adblock: true, adblockExceptions: [], hudScale: 100, autoUpdates: true, searchEngine: 'google', compactToolbar: false };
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
    tabs: regularTabs.map(tab => ({ url: tab.showingHome ? HOME : tab.url, pinned: Boolean(tab.pinned) })),
    active: regularTabs.indexOf(active), prefs, favorites, favoriteFolders, history,
    websiteZoom: [...websiteZoom], downloads: downloads.filter(row => row.path && !row.privateTab).slice(0, 100)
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
    tabs: tabs.map(({ id, title, url, favicon, showingHome, privateTab, loading, loadError, pinned, audible, muted }) => ({
      id, title: showingHome ? (privateTab ? 'Privater Tab' : 'Startseite') : title, url: showingHome ? HOME : url,
      favicon: showingHome ? undefined : favicon, privateTab, loading: !showingHome && loading, loadError: !showingHome && loadError,
      pinned, audible: !showingHome && audible, muted
    })), active: active?.id,
    navigation: navigationState(active),
    favorites, favoriteFolders, prefs, searchEngines, history: active?.privateTab ? [] : history,
    zoom: active?.showingHome ? null : zoomFor(active),
    downloads: downloads.filter(row => !row.privateTab || active?.privateTab).map(({ path, ...row }) => ({ ...row, canOpen: Boolean(path) })),
    downloadMessage, bookmarkMessage, panel: panel?.name, version: app.getVersion(), updateStatus, updateProgress,
    updateReady: updateReady && !updateCheck && (updateManual || prefs.autoUpdates),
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
    if (selection) items.push(action('Mit ' + searchEngines[prefs.searchEngine].name + ' suchen', () =>
      add(destination(selection, true, prefs.searchEngine), true, privateTab)));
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

function zoomFor(tab) {
  const host = hostname(tab?.url);
  if (!host) return null;
  return (tab.privateTab ? privateZoom : websiteZoom).get(host) || 100;
}

function applyZoom(tab) {
  const contents = tab.view?.webContents;
  if (contents && !contents.isDestroyed()) contents.setZoomFactor((zoomFor(tab) || 100) / 100);
}

function changeZoom(direction) {
  const host = hostname(active?.url);
  if (!host || active.showingHome) return;
  const index = zoomSteps.indexOf(zoomFor(active));
  const zoom = direction === 0 ? 100 : zoomSteps[Math.max(0, Math.min(zoomSteps.length - 1, index + direction))];
  const values = active.privateTab ? privateZoom : websiteZoom;
  if (zoom === 100) values.delete(host);
  else values.set(host, zoom);
  for (const tab of tabs) {
    if (Boolean(tab.privateTab) === Boolean(active.privateTab) && hostname(tab.url) === host) applyZoom(tab);
  }
  sync(!active.privateTab);
}

function viewFor(tab) {
  if (tab.view) return tab.view;
  const view = remoteView(tab.privateTab);
  view.webContents.setZoomMode('isolated');
  tab.view = view;
  window.contentView.addChildView(view);
  const contents = view.webContents;
  const navigated = (_, url) => {
    if (!webURL(url)) return;
    if (hostname(tab.url) !== hostname(url)) tab.favicon = undefined;
    tab.url = url;
    tab.loadError = undefined;
    applyZoom(tab);
    if (!tab.privateTab) {
      const title = contents.getTitle();
      history = recordVisit(history, url, title);
    }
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
  contents.on('page-title-updated', (_, title) => {
    tab.title = title;
    const visited = !tab.privateTab && history.find(item => item.url === tab.url && item.url === contents.getURL());
    if (visited) visited.title = cleanTitle(title) || visited.title;
    sync(Boolean(visited));
  });
  contents.on('audio-state-changed', ({ audible }) => {
    tab.audible = audible === true;
    sync(false);
  });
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
    installDownloads(temporary, true);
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
    privateZoom.clear();
    for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].privateTab) downloads.splice(i, 1);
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

function editBookmark(value) {
  const title = cleanTitle(value?.title, value?.kind === 'folder' ? 80 : 200);
  if (!title) return;
  if (value.kind === 'folder') {
    const folder = favoriteFolders.find(entry => entry.id === value.folderId);
    if (!folder) return;
    folder.title = title;
  } else {
    const item = favorites.find(entry => entry.url === value.originalURL && (entry.folderId || null) === (value.folderId || null));
    const url = webURL(value.url);
    if (!item || !url) {
      window.webContents.send('bookmark-edit-result', item ? 'Gib eine gültige Webadresse ein.' : 'Der Favorit wurde inzwischen verändert.');
      return;
    }
    if (favorites.some(other => other !== item && other.url === url && (other.folderId || null) === (item.folderId || null))) {
      window.webContents.send('bookmark-edit-result', 'Diese Adresse ist hier bereits gespeichert.');
      return;
    }
    if (item.url !== url) delete item.favicon;
    Object.assign(item, { title, url });
  }
  sync();
  window.webContents.send('bookmark-edit-result', '');
}

function favoriteActions(item, openCurrent = false) {
  const items = [];
  if (openCurrent) items.push(action('Öffnen', () => navigate(active, item.url)));
  items.push(action('In neuem Tab öffnen', () => add(item.url, false, active?.privateTab)),
    action('Adresse kopieren', () => clipboard.writeText(item.url)));
  if (item.folderId) items.push(action('In die Favoritenleiste verschieben', () => moveFavorite(item)));
  items.push(separator,
    action('Favorit bearbeiten…', () => window.webContents.send('bookmark-edit', {
      kind: 'favorite', title: item.title, originalURL: item.url, folderId: item.folderId
    })),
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
    items.push(separator, action('Ordner umbenennen…', () => window.webContents.send('bookmark-edit', {
      kind: 'folder', title: folder.title, folderId: folder.id
    })), action('Ordner auflösen', () => {
      for (const entry of children) {
        if (favorites.some(other => other !== entry && !other.folderId && other.url === entry.url)) {
          favorites = favorites.filter(other => other !== entry);
        } else entry.folderId = null;
      }
      favoriteFolders = favoriteFolders.filter(entry => entry !== folder);
      sync();
    }));
  }
  items.push(separator,
    action('Favoriten importieren…', () => transferBookmarks(false)),
    action('Favoriten exportieren…', () => transferBookmarks(true)));
  popup(items);
}

function moveTab(id, beforeId) {
  const tab = tabs.find(entry => entry.id === id);
  const target = tabs.find(entry => entry.id === beforeId);
  if (!tab || tab === target || (target && Boolean(target.pinned) !== Boolean(tab.pinned))) return;
  tabs.splice(tabs.indexOf(tab), 1);
  const end = tab.pinned ? tabs.findIndex(entry => !entry.pinned) : -1;
  tabs.splice(target ? tabs.indexOf(target) : end === -1 ? tabs.length : end, 0, tab);
  sync();
}

function pinTab(tab) {
  tab.pinned = !tab.pinned;
  tabs.splice(tabs.indexOf(tab), 1);
  const firstRegular = tabs.findIndex(entry => !entry.pinned);
  tabs.splice(firstRegular === -1 ? tabs.length : firstRegular, 0, tab);
  sync();
}

function muteTab(tab) {
  const contents = tab?.view?.webContents;
  if (!contents || contents.isDestroyed()) return;
  tab.muted = !tab.muted;
  contents.setAudioMuted(tab.muted);
  sync(false);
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
    action(tab.pinned ? 'Tab lösen' : 'Tab anheften', () => pinTab(tab)),
    action(tab.muted ? 'Ton einschalten' : 'Tab stummschalten', () => muteTab(tab), Boolean(tab.view)),
    separator,
    action('Tab schließen', () => close(tab.id)),
    action('Andere Tabs schließen', () => {
      select(tab);
      for (const other of tabs.filter(entry => entry !== tab && !entry.pinned)) close(other.id);
    }, tabs.length > 1),
    action('Tabs rechts schließen', () => {
      for (const other of tabs.slice(tabs.indexOf(tab) + 1).filter(entry => !entry.pinned)) close(other.id);
    }, index < tabs.length - 1),
    action('Geschlossenen Tab wieder öffnen', reopenTab, closedTabs.length > 0)
  ]);
}

function browserShortcut(event, input) {
  if (input.type !== 'keyDown' || !input.control || input.alt || input.meta) return;
  const key = input.key.toLowerCase();
  if (key === 'tab' || (!input.shift && ['pageup', 'pagedown'].includes(key))) {
    const index = tabs.indexOf(active);
    const step = key === 'pageup' || input.shift ? -1 : 1;
    select(tabs[(index + step + tabs.length) % tabs.length]);
    if (!overlayOpen && !active?.showingHome && !active?.loadError) active?.view?.webContents.focus();
  } else if (key === 'a' && input.shift) openBrowserDialog('tab-search');
  else if (key === 'h' && !input.shift && !active?.privateTab) openBrowserDialog('history');
  else if (key === 'j' && !input.shift) openBrowserDialog('downloads');
  else if (/^[1-9]$/.test(key) && !input.shift) {
    select(key === '9' ? tabs.at(-1) : tabs[Number(key) - 1]);
    if (!overlayOpen && !active?.showingHome && !active?.loadError) active?.view?.webContents.focus();
  }
  else if (['+', '=', '-', '0'].includes(key) && !active?.showingHome && zoomFor(active) !== null) {
    changeZoom(key === '0' ? 0 : key === '-' ? -1 : 1);
  }
  else if (key === 't' && input.shift) reopenTab();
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

function openBrowserDialog(id) {
  requestFullScreenExit(fullScreenView);
  overlayOpen = true;
  updateViewVisibility();
  window.webContents.focus();
  window.webContents.send('open-dialog', id);
}

function installDownloads(browsing, privateTab = false) {
  browsing.on('will-download', (_, item) => {
    const row = { id: randomUUID(), name: item.getFilename(), status: 'Wird heruntergeladen', bytes: 0,
      total: item.getTotalBytes(), running: true, privateTab };
    downloadMessage = '';
    downloads.unshift(row);
    runningDownloads.set(row.id, item);
    item.on('updated', (_, status) => {
      row.bytes = item.getReceivedBytes();
      row.total = item.getTotalBytes();
      row.status = status === 'interrupted' ? 'Unterbrochen' : 'Wird heruntergeladen';
      sync(false);
    });
    item.once('done', (_, status) => {
      runningDownloads.delete(row.id);
      if (!downloads.includes(row)) return;
      row.running = false;
      row.status = ({ completed: 'Abgeschlossen', cancelled: 'Abgebrochen', interrupted: 'Unterbrochen' })[status] || 'Fehlgeschlagen';
      row.bytes = item.getReceivedBytes();
      row.path = status === 'completed' ? item.getSavePath() : undefined;
      sync(Boolean(row.path && !privateTab));
    });
    sync(false);
  });
}

async function openDownload(id, reveal = false) {
  const row = downloads.find(entry => entry.id === id && (!entry.privateTab || active?.privateTab));
  if (!row?.path) return;
  try {
    if (!(await fs.stat(row.path)).isFile()) throw new Error();
    if (reveal) shell.showItemInFolder(row.path);
    else if (await shell.openPath(row.path)) throw new Error();
    downloadMessage = '';
  } catch {
    downloadMessage = 'Die Datei konnte nicht geöffnet werden. Prüfe, ob sie noch am gespeicherten Ort liegt.';
  }
  sync(false);
}

async function transferBookmarks(exporting) {
  if (bookmarkDialogOpen) return;
  bookmarkDialogOpen = true;
  bookmarkMessage = '';
  const filters = [{ name: 'Favoriten (HTML)', extensions: ['html', 'htm'] }];
  try {
    if (exporting) {
      const result = await dialog.showSaveDialog(window, { title: 'Favoriten exportieren', defaultPath: 'Nocturno-Favoriten.html', filters });
      if (result.canceled) return;
      await fs.writeFile(result.filePath, exportBookmarks(favoriteFolders, favorites), 'utf8');
      bookmarkMessage = 'Favoriten wurden exportiert.';
    } else {
      const result = await dialog.showOpenDialog(window, { title: 'Favoriten importieren', properties: ['openFile'], filters });
      if (result.canceled) return;
      const file = await fs.open(result.filePaths[0], 'r');
      let markup;
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > 10 * 1024 * 1024) throw new Error('Invalid bookmark file');
        const buffer = Buffer.alloc(stat.size);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        markup = buffer.toString('utf8', 0, bytesRead);
      } finally { await file.close(); }
      const resultData = importBookmarks(markup, favoriteFolders, favorites);
      bookmarkMessage = (resultData.favorites.length - favorites.length) + ' neue Favoriten importiert.';
      favorites = resultData.favorites;
      favoriteFolders = resultData.folders;
      sync();
    }
  } catch {
    bookmarkMessage = exporting ? 'Favoriten konnten nicht exportiert werden.' : 'Die Favoritendatei konnte nicht importiert werden.';
  } finally {
    bookmarkDialogOpen = false;
    sync(false);
  }
}

async function checkUpdates(manual = false) {
  if (updateCheck || updateRestarting || (!manual && !prefs.autoUpdates)) return;
  if (process.platform !== 'win32' || !app.isPackaged) {
    if (manual) {
      updateStatus = 'Automatische Installation ist im installierten Windows-Build verfügbar.';
      sync(false);
    }
    return;
  }
  updateProgress = null;
  updateStatus = 'Suche nach Updates …';
  sync(false);
  updateCheck = (async () => {
    const update = await findUpdate(app.getVersion());
    if (!update) {
      updateReady = false;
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
    await stageInstaller(updateDirectory, update, manual, (bytes, total) => {
      const progress = Math.floor(bytes / total * 100);
      if (progress === updateProgress) return;
      updateProgress = progress;
      if (progress === 100) updateStatus = 'Installer wird geprüft …';
      sync(false);
    });
    updateReady = true;
    updateManual = manual;
    updateStatus = 'Update ' + update.version + ' ist für den nächsten Start bereit.';
  })();
  try { await updateCheck; }
  catch { updateStatus = 'Update konnte nicht geladen oder geprüft werden.'; }
  finally { updateCheck = null; updateProgress = null; sync(false); }
}

ipcMain.on('action', (event, type, value) => {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return;
  switch (type) {
    case 'ready': sync(false); break;
    case 'overlay':
      overlayOpen = Boolean(value);
      updateViewVisibility();
      if (value) sync(false);
      break;
    case 'height': top = Math.max(50, Math.min(Number(value) || 143, 400)); layout(); break;
    case 'new': add(); break;
    case 'new-private': add(HOME, true, true); break;
    case 'home': navigate(active, HOME); break;
    case 'select': select(tabs.find(tab => tab.id === value)); break;
    case 'close': close(value); break;
    case 'go': {
      if (typeof value?.query !== 'string') break;
      const url = destination(value.query, value.searchOnly === true, prefs.searchEngine);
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
    case 'tab-move': moveTab(value?.id, value?.before); break;
    case 'tab-mute': muteTab(tabs.find(tab => tab.id === value)); break;
    case 'bookmark-import': transferBookmarks(false); break;
    case 'bookmark-export': transferBookmarks(true); break;
    case 'bookmark-edit': editBookmark(value); break;
    case 'zoom-in': changeZoom(1); break;
    case 'zoom-out': changeZoom(-1); break;
    case 'zoom-reset': changeZoom(0); break;
    case 'history-clear':
      if (!active?.privateTab) { history = []; sync(); }
      break;
    case 'download-cancel': {
      const row = downloads.find(entry => entry.id === value && (!entry.privateTab || active?.privateTab));
      if (row?.running) runningDownloads.get(row.id)?.cancel();
      break;
    }
    case 'download-open': openDownload(value); break;
    case 'download-reveal': openDownload(value, true); break;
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
      if (value?.key === 'searchEngine' && typeof value.value === 'string' && Object.hasOwn(searchEngines, value.value)) {
        prefs.searchEngine = value.value;
      }
      if (['favoritesBar', 'discord', 'twitch', 'adblock', 'autoUpdates', 'compactToolbar'].includes(value?.key) && typeof value.value === 'boolean') {
        prefs[value.key] = value.value;
        if (value.key === 'adblock') startProtection?.();
        if (value.key === 'autoUpdates' && value.value) checkUpdates();
        if (panel?.name === value.key && !value.value) showPanel(null);
      }
      sync();
      break;
    case 'folder': shell.openPath(app.getPath('downloads')); break;
    case 'updates': openBrowserDialog('updates'); break;
    case 'update-check': checkUpdates(true); break;
    case 'update-restart':
      if (updateReady && (updateManual || prefs.autoUpdates) && !updateCheck && !updateRestarting) {
        updateRestarting = true;
        persist();
        app.relaunch();
        app.quit();
      }
      break;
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
  if (!Object.hasOwn(searchEngines, prefs.searchEngine)) prefs.searchEngine = 'google';
  if (Array.isArray(saved.history)) history = saved.history.filter(item => item && webURL(item.url)
    && typeof item.title === 'string' && Number.isFinite(new Date(item.time).getTime())).slice(0, historyLimit);
  if (Array.isArray(saved.websiteZoom)) websiteZoom = new Map(saved.websiteZoom.filter(entry =>
    Array.isArray(entry) && typeof entry[0] === 'string' && zoomSteps.includes(entry[1])));
  if (Array.isArray(saved.downloads)) downloads.push(...saved.downloads.filter(item => item
    && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.path === 'string'
    && path.isAbsolute(item.path) && item.status === 'Abgeschlossen').slice(0, 100).map(row => ({ ...row, running: false })));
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
  installDownloads(browsing);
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
  const restored = Array.isArray(saved.tabs) ? saved.tabs.map(entry => typeof entry === 'string' ? { url: entry } : entry) : [];
  tabs = restored.filter(entry => entry && (entry.url === HOME || webURL(entry.url))).map(({ url, pinned }) => ({
    id: randomUUID(), url, pinned: pinned === true, title: url === HOME ? 'Startseite' : new URL(url).hostname
  }));
  window.webContents.on('did-finish-load', () => {
    window.webContents.setZoomFactor(prefs.hudScale / 100);
    layout();
  });
  window.loadFile('index.html');
  if (process.platform === 'win32' && app.isPackaged) {
    setTimeout(() => checkUpdates(), 1500).unref();
    setInterval(() => checkUpdates(), 6 * 60 * 60 * 1000).unref();
  }
  const previous = tabs[saved.active] || tabs[0];
  tabs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  if (previous) select(previous);
  else add();
});
app.on('second-instance', () => {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.focus();
});
app.on('window-all-closed', () => app.quit());
