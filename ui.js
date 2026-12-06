const api = window.nocturno;
const $ = id => document.getElementById(id);
let state;
const send = (name, value) => api.act(name, value);
const go = (query, searchOnly = false) => send('go', { query, searchOnly });

function button(title, click) {
  const element = document.createElement('button');
  element.textContent = title;
  element.addEventListener('click', click);
  return element;
}

const brands = {
  'youtube.com': 'youtube', 'youtu.be': 'youtube', 'chatgpt.com': 'openai',
  'openai.com': 'openai', 'github.com': 'github', 'netflix.com': 'netflix',
  'primevideo.com': 'primevideo', 'twitch.tv': 'twitch',
  'discord.com': 'discord', 'tiktok.com': 'tiktok'
};

function addIcon(element, item) {
  let url, favicon;
  try { url = new URL(item.url); favicon = new URL(item.favicon); } catch {}
  const host = url?.hostname || '';
  const domain = Object.keys(brands).find(key => host === key || host.endsWith('.' + key));
  const placeholder = document.createElement('span');
  placeholder.className = 'site-icon site-fallback';
  placeholder.setAttribute('aria-hidden', 'true');
  placeholder.textContent = host.replace(/^www\./, '').charAt(0).toUpperCase() || '◈';
  const src = domain ? 'icons/' + brands[domain] + '.png'
    : favicon && ['http:', 'https:'].includes(favicon.protocol) && favicon.origin === url?.origin ? favicon.href : '';
  if (!src) return element.prepend(placeholder);
  const icon = document.createElement('img');
  icon.className = 'site-icon';
  icon.alt = '';
  icon.draggable = false;
  icon.referrerPolicy = 'no-referrer';
  icon.addEventListener('error', () => icon.replaceWith(placeholder), { once: true });
  icon.src = src;
  element.prepend(icon);
}

function favoriteButton(item, folderTitle, movable = false) {
  const element = button(item.title, () => go(item.url));
  addIcon(element, item);
  element.addEventListener('contextmenu', event => {
    event.preventDefault();
    event.stopPropagation();
    send('favorite-context', { url: item.url, folderId: item.folderId });
  });
  if (movable) {
    element.dataset.favoriteUrl = item.url;
    makeDraggable(element, 'favorite', { url: item.url, folderId: item.folderId });
  }
  element.title = folderTitle ? folderTitle + ' › ' + item.title : item.title;
  return element;
}

let openFolder;

function renderFavorites() {
  const links = state.favorites.filter(item => !item.folderId).map(item => favoriteButton(item, null, true));
  for (const folder of state.favoriteFolders) {
    const element = button('📁 ' + folder.title + ' ▾', () => {
      openFolder = openFolder === folder.id ? undefined : folder.id;
      renderFavorites();
      $('favorite-links').querySelector('[aria-expanded="true"]')?.focus();
    });
    element.dataset.folderId = folder.id;
    element.setAttribute('aria-expanded', String(openFolder === folder.id));
    links.push(element);
  }
  $('favorite-links').replaceChildren(...links);
  const folder = state.favoriteFolders.find(entry => entry.id === openFolder);
  const row = $('folder-links');
  row.hidden = !folder || !state.prefs.favoritesBar;
  const items = folder ? state.favorites.filter(item => item.folderId === folder.id) : [];
  row.replaceChildren(...items.map(item => favoriteButton(item, folder.title, true)));
  if (folder && !items.length) row.textContent = 'Ordner ist leer';
}

let drag;
let pendingFavorite;
const favoritesBar = $('favorites-bar');
const dragType = 'application/x-nocturno-item';

function clearDropHighlight() {
  favoritesBar.classList.remove('drop-active');
  favoritesBar.querySelector('.drop-folder')?.classList.remove('drop-folder');
}

function makeDraggable(element, kind, value) {
  element.draggable = true;
  element.addEventListener('dragstart', event => {
    drag = { kind, value };
    event.dataTransfer.setData(dragType, kind);
    event.dataTransfer.effectAllowed = kind === 'tab' ? 'copy' : 'move';
  });
  element.addEventListener('dragend', () => {
    drag = undefined;
    clearDropHighlight();
    render(state);
  });
}

favoritesBar.addEventListener('dragover', event => {
  if (!drag || !event.dataTransfer.types.includes(dragType)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = drag.kind === 'tab' ? 'copy' : 'move';
  clearDropHighlight();
  favoritesBar.classList.add('drop-active');
  event.target.closest('[data-folder-id]')?.classList.add('drop-folder');
});
favoritesBar.addEventListener('dragleave', event => {
  if (!favoritesBar.contains(event.relatedTarget)) clearDropHighlight();
});
favoritesBar.addEventListener('drop', event => {
  if (!drag || drag.kind !== event.dataTransfer.getData(dragType)) return;
  event.preventDefault();
  clearDropHighlight();
  const folderId = event.target.closest('[data-folder-id]')?.dataset.folderId;
  if (drag.kind === 'favorite') {
    const beforeUrl = event.target.closest('[data-favorite-url]')?.dataset.favoriteUrl;
    send('favorite-move', { ...drag.value, targetFolderId: folderId, beforeUrl });
    return;
  }

  const tab = state.tabs.find(entry => entry.id === drag.value);
  if (!tab || !/^https?:/.test(tab.url)) return;
  pendingFavorite = { tabId: tab.id, url: tab.url, folderId };
  const input = $('favorite-name');
  input.value = (tab.title || tab.url).slice(0, input.maxLength);
  showDialog('name-favorite');
  input.focus();
  input.select();
});
favoritesBar.addEventListener('contextmenu', event => {
  if (event.target.closest('input')) return;
  event.preventDefault();
  send('favorite-context', { folderId: event.target.closest('[data-folder-id]')?.dataset.folderId });
});

function render(next) {
  state = next;
  const active = state.tabs.find(tab => tab.id === state.active);
  $('start-page').hidden = active?.url !== 'nocturno:home';
  $('page-error').hidden = !active?.loadError;
  $('page-error-message').textContent = active?.loadError || '';
  for (const action of ['back', 'forward', 'reload']) {
    document.querySelector('.toolbar [data-act="' + action + '"]').disabled = !state.navigation[action];
  }
  $('address').placeholder = active?.privateTab ? 'Privat suchen oder Adresse eingeben' : 'Adresse eingeben oder mit Google suchen';
  if (document.activeElement !== $('address')) $('address').value = active?.url === 'nocturno:home' ? '' : active?.url || '';
  if (!drag) $('tab-list').replaceChildren(...state.tabs.map(tab => {
    const row = document.createElement('div');
    row.className = 'tab' + (tab.privateTab ? ' private' : '') + (state.active === tab.id ? ' active' : '');
    row.addEventListener('contextmenu', event => { event.preventDefault(); send('tab-context', tab.id); });
    row.addEventListener('auxclick', event => {
      if (event.button !== 1) return;
      event.preventDefault();
      send('close', tab.id);
    });
    const label = button((tab.privateTab ? '◈ ' : '') + tab.title, () => send('select', tab.id));
    label.title = tab.title;
    addIcon(label, tab);
    if (tab.loading) {
      const indicator = document.createElement('span');
      indicator.className = 'loading-indicator';
      indicator.setAttribute('role', 'status');
      indicator.setAttribute('aria-label', 'Seite lädt');
      label.prepend(indicator);
    }
    if (/^https?:/.test(tab.url)) makeDraggable(label, 'tab', tab.id);
    row.append(label, button('×', () => send('close', tab.id)));
    return row;
  }));
  document.documentElement.classList.toggle('light', state.prefs.theme === 'light');
  $('favorites-bar').hidden = !state.prefs.favoritesBar;
  $('discord').hidden = !state.prefs.discord;
  $('twitch').hidden = !state.prefs.twitch;
  $('theme').value = state.prefs.theme;
  $('favoritesBar').checked = state.prefs.favoritesBar;
  $('discord-setting').checked = state.prefs.discord;
  $('twitch-setting').checked = state.prefs.twitch;
  $('version').textContent = state.version;
  $('auto-updates').checked = state.prefs.autoUpdates;
  $('update-status').textContent = state.updateStatus;
  if (document.activeElement !== $('hud-scale')) {
    $('hud-scale').value = state.prefs.hudScale;
    $('hud-value').value = state.prefs.hudScale + ' %';
  }
  $('adblock').checked = state.prefs.adblock;
  $('protection-status').textContent = state.prefs.adblock ? state.protection.status : 'Schutz ausgeschaltet';
  const site = state.protection.hostname;
  $('protection-count').textContent = site ? site + ' · ' + state.protection.blocked + ' blockierte Anfragen' : '';
  $('current-exception').hidden = !site;
  $('current-exception').textContent = state.prefs.adblockExceptions.includes(site)
    ? 'Schutz für diese Website wieder aktivieren' : 'Schutz für diese Website pausieren';
  if (!drag) renderFavorites();
  $('tiles').replaceChildren(...state.favorites.filter(item => !item.folderId).slice(0, 12).map(item => favoriteButton(item)));
  $('download-list').replaceChildren(...state.downloads.map(row => {
    const li = document.createElement('li');
    li.textContent = row.name + ' · ' + row.status + ' · ' + new Intl.NumberFormat('de-DE', { notation: 'compact' }).format(row.bytes) + ' B';
    return li;
  }));
}

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !openFolder || drag) return;
  const folderId = openFolder;
  openFolder = undefined;
  renderFavorites();
  [...$('favorite-links').children].find(element => element.dataset.folderId === folderId)?.focus();
});
$('address-form').addEventListener('submit', event => { event.preventDefault(); go($('address').value); $('address').blur(); });
$('search-form').addEventListener('submit', event => { event.preventDefault(); go($('search').value, true); });
$('theme').addEventListener('change', event => send('pref', { key: 'theme', value: event.target.value }));
for (const [id, key] of [['favoritesBar','favoritesBar'],['discord-setting','discord'],['twitch-setting','twitch'],['adblock','adblock'],['auto-updates','autoUpdates']]) {
  $(id).addEventListener('change', event => send('pref', { key, value: event.target.checked }));
}
document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target) return;
  const { act, dialog, panel, query } = target.dataset;
  if (act) send(act);
  if (query) go(query);
  if (panel) send('panel', panel);
  if (dialog) showDialog(dialog);
});
function showDialog(id) {
  if (id !== 'name-favorite') pendingFavorite = undefined;
  $('overlay').hidden = id === 'close';
  for (const section of ['settings', 'downloads', 'protection', 'new-folder', 'name-favorite', 'updates']) $(section).hidden = id !== section;
  send('overlay', id !== 'close');
}
$('favorite-name-form').addEventListener('submit', event => {
  event.preventDefault();
  const title = $('favorite-name').value.trim();
  if (!title || !pendingFavorite) return;
  send('favorite-drop', { ...pendingFavorite, title });
  showDialog('close');
});
api.folderPrompt(() => {
  $('folder-name').value = '';
  showDialog('new-folder');
  $('folder-name').focus();
});
$('folder-form').addEventListener('submit', event => {
  event.preventDefault();
  const title = $('folder-name').value.trim();
  if (!title) return;
  send('favorite-create-folder', title);
  showDialog('close');
});
for (const [selector, url] of [['[data-query]', 'https://chatgpt.com/'], ['#discord', 'https://discord.com/'], ['#twitch', 'https://twitch.tv/']]) {
  const element = document.querySelector(selector);
  if (selector === '[data-query]') element.textContent = 'ChatGPT';
  addIcon(element, { url });
}
$('hud-scale').addEventListener('input', event => {
  $('hud-value').value = event.target.value + ' %';
});
$('hud-scale').addEventListener('change', event => send('pref', { key: 'hudScale', value: Number(event.target.value) }));
$('hud-reset').addEventListener('click', () => send('pref', { key: 'hudScale', value: 100 }));
new ResizeObserver(() => {
  const height = $('chrome').offsetHeight;
  document.documentElement.style.setProperty('--top', height + 'px');
  send('height', height);
}).observe($('chrome'));
api.focusAddress(() => { $('address').focus(); $('address').select(); });
api.showUpdates(() => showDialog('updates'));
api.listen(render);
send('ready');
