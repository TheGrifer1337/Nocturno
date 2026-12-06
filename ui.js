const api = window.nocturno;
const $ = id => document.getElementById(id);
let state;
let currentDialog = 'close';
let returnFocus;
let bookmarkEdit;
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
    : !item.privateTab && favicon && ['http:', 'https:'].includes(favicon.protocol) && favicon.origin === url?.origin ? favicon.href : '';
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
  $('tab-list').querySelector('.drop-tab')?.classList.remove('drop-tab');
}

function makeDraggable(element, kind, value) {
  element.draggable = true;
  element.addEventListener('dragstart', event => {
    drag = { kind, value };
    event.dataTransfer.setData(dragType, kind);
    event.dataTransfer.effectAllowed = kind === 'tab' ? 'copyMove' : 'move';
  });
  element.addEventListener('dragend', () => {
    drag = undefined;
    clearDropHighlight();
    if (state) { renderTabs(); renderFavorites(); }
  });
}

favoritesBar.addEventListener('dragover', event => {
  if (!drag || !event.dataTransfer.types.includes(dragType)
    || (drag.kind === 'tab' && !state.tabs.some(tab => tab.id === drag.value && /^https?:/.test(tab.url)))) return;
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

function tabDrop(event) {
  const target = event.target.closest('[data-tab-id]');
  if (!target || target.dataset.tabId === drag?.value) return null;
  const source = state.tabs.find(tab => tab.id === drag.value);
  const targetTab = state.tabs.find(tab => tab.id === target.dataset.tabId);
  return Boolean(source?.pinned) === Boolean(targetTab?.pinned) ? target : null;
}

$('tab-list').addEventListener('dragover', event => {
  if (drag?.kind !== 'tab' || !event.dataTransfer.types.includes(dragType)) return;
  const target = tabDrop(event);
  clearDropHighlight();
  if (!target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  target.classList.add('drop-tab');
});
$('tab-list').addEventListener('dragleave', event => {
  if (!$('tab-list').contains(event.relatedTarget)) clearDropHighlight();
});
$('tab-list').addEventListener('drop', event => {
  if (drag?.kind !== 'tab' || event.dataTransfer.getData(dragType) !== 'tab') return;
  const target = tabDrop(event);
  if (!target) return;
  event.preventDefault();
  const tabsInGroup = state.tabs.filter(tab => tab.id !== drag.value && Boolean(tab.pinned) === (target.dataset.pinned === 'true'));
  const index = tabsInGroup.findIndex(tab => tab.id === target.dataset.tabId);
  const bounds = target.getBoundingClientRect();
  const before = tabsInGroup[index + (event.clientX > bounds.left + bounds.width / 2 ? 1 : 0)]?.id;
  send('tab-move', { id: drag.value, before });
});

let addressChoices = [];
let addressIndex = -1;
let editingAddress = false;
let addressKey = '';
const address = $('address');
const suggestionList = $('address-suggestions');

function clearSuggestions() {
  addressChoices = [];
  addressIndex = -1;
  addressKey = '';
  suggestionList.hidden = true;
  address.setAttribute('aria-expanded', 'false');
  address.removeAttribute('aria-activedescendant');
}

function navigateFromAddress(query) {
  editingAddress = false;
  clearSuggestions();
  go(query);
  address.blur();
}

function renderSuggestions() {
  const query = address.value.trim().toLowerCase();
  if (!editingAddress || !query || document.activeElement !== address || !state) return clearSuggestions();
  const terms = query.split(/\s+/);
  const matches = new Map();
  for (const entry of [...state.favorites, ...state.history]) {
    const text = (entry.title + ' ' + entry.url).toLowerCase();
    if (terms.every(term => text.includes(term)) && !matches.has(entry.url)) matches.set(entry.url, entry);
    if (matches.size === 7) break;
  }
  const choices = [...matches.values()];
  const key = JSON.stringify(choices.map(({ title, url }) => [title, url]));
  if (key === addressKey) return;
  addressKey = key;
  addressChoices = choices;
  addressIndex = -1;
  suggestionList.hidden = !choices.length;
  address.setAttribute('aria-expanded', String(Boolean(choices.length)));
  address.removeAttribute('aria-activedescendant');
  suggestionList.replaceChildren(...choices.map((item, index) => {
    const row = document.createElement('li');
    row.id = 'suggestion-' + index;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.textContent = item.title;
    const url = document.createElement('small');
    url.textContent = item.url;
    row.append(url);
    row.addEventListener('mousedown', event => event.preventDefault());
    row.addEventListener('click', () => navigateFromAddress(item.url));
    return row;
  }));
}

address.addEventListener('input', () => { editingAddress = true; renderSuggestions(); });
address.addEventListener('blur', () => { editingAddress = false; clearSuggestions(); });
address.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !suggestionList.hidden) {
    event.preventDefault();
    editingAddress = false;
    clearSuggestions();
    return;
  }
  if (!addressChoices.length || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  const count = addressChoices.length;
  addressIndex = addressIndex === -1
    ? (event.key === 'ArrowDown' ? 0 : count - 1)
    : (addressIndex + count + (event.key === 'ArrowDown' ? 1 : -1)) % count;
  for (const [index, row] of [...suggestionList.children].entries()) row.setAttribute('aria-selected', String(index === addressIndex));
  address.setAttribute('aria-activedescendant', 'suggestion-' + addressIndex);
  suggestionList.children[addressIndex].scrollIntoView({ block: 'nearest' });
});

function resultItem(title, detail, click) {
  const li = document.createElement('li');
  const control = button(title, click);
  const small = document.createElement('small');
  small.textContent = detail;
  control.append(small);
  li.append(control);
  return li;
}

const matchesFilter = (item, query) => (item.title + ' ' + item.url).toLowerCase().includes(query);

function renderTabSearch() {
  const query = $('tab-filter').value.trim().toLowerCase();
  const matches = state.tabs.filter(tab => matchesFilter(tab, query));
  $('tab-results').replaceChildren(...matches.map(tab => resultItem(
    (tab.pinned ? '📌 ' : '') + (tab.privateTab ? 'Privat · ' : '') + tab.title,
    tab.url === 'nocturno:home' ? '' : tab.url, () => {
      showDialog('close');
      send('select', tab.id);
    })));
  if (!matches.length) $('tab-results').textContent = 'Keine passenden Tabs.';
}

const visitTime = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short' });
function renderHistory() {
  const query = $('history-filter').value.trim().toLowerCase();
  const matches = state.history.filter(entry => matchesFilter(entry, query));
  $('history-list').replaceChildren(...matches.slice(0, 100).map(entry => resultItem(
    entry.title, visitTime.format(entry.time) + ' · ' + entry.url, () => {
      showDialog('close');
      go(entry.url);
    })));
  if (!matches.length) $('history-list').textContent = query ? 'Keine passenden Seiten.' : 'Der Verlauf ist leer.';
  if (matches.length > 100) {
    const hint = document.createElement('li');
    hint.textContent = 'Die neuesten 100 Treffer werden angezeigt. Über die Suche findest du ältere Einträge.';
    $('history-list').append(hint);
  }
  document.querySelector('[data-dialog="clear-history"]').disabled = !state.history.length;
}

const formatBytes = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
function bytes(value) {
  if (value >= 1024 * 1024) return formatBytes.format(value / (1024 * 1024)) + ' MB';
  if (value >= 1024) return formatBytes.format(value / 1024) + ' KB';
  return formatBytes.format(value || 0) + ' B';
}

function renderDownloads() {
  const list = $('download-list');
  const currentIds = new Set(state.downloads.map(row => row.id));
  for (const li of [...list.children]) if (!currentIds.has(li.dataset.id)) li.remove();
  for (const row of state.downloads.slice().reverse()) {
    let li = [...list.children].find(entry => entry.dataset.id === row.id);
    if (!li) {
      li = document.createElement('li');
      li.dataset.id = row.id;
      li.className = 'download-row';
      const name = document.createElement('strong');
      const detail = document.createElement('small');
      const progress = document.createElement('progress');
      progress.setAttribute('aria-label', 'Downloadfortschritt');
      li.append(name, detail, progress,
        button('Abbrechen', () => send('download-cancel', row.id)),
        button('Öffnen', () => send('download-open', row.id)),
        button('Im Ordner anzeigen', () => send('download-reveal', row.id)));
      list.prepend(li);
    }
    const [name, detail, progress, cancel, open, reveal] = li.children;
    name.textContent = row.name;
    detail.textContent = row.status + ' · ' + bytes(row.bytes) + (row.running && row.total > 0 ? ' / ' + bytes(row.total) : '');
    progress.hidden = !row.running;
    if (row.total > 0) { progress.max = row.total; progress.value = row.bytes; }
    else progress.removeAttribute('value');
    cancel.hidden = !row.running;
    open.hidden = reveal.hidden = !row.canOpen;
  }
  $('download-message').textContent = state.downloads.length ? state.downloadMessage : 'Bisher keine Downloads.';
}

function render(next) {
  const previous = state;
  state = next;
  const active = state.tabs.find(tab => tab.id === state.active);
  if (previous?.active !== state.active) {
    editingAddress = false;
    clearSuggestions();
    if (active?.privateTab && ['history', 'clear-history'].includes(currentDialog)) showDialog('close');
  }
  $('start-page').hidden = active?.url !== 'nocturno:home';
  $('page-error').hidden = !active?.loadError;
  $('page-error-message').textContent = active?.loadError || '';
  for (const action of ['back', 'forward', 'reload']) {
    document.querySelector('.toolbar [data-act="' + action + '"]').disabled = !state.navigation[action];
  }
  document.querySelector('[data-dialog="history"]').hidden = Boolean(active?.privateTab);
  const engineName = state.searchEngines[state.prefs.searchEngine].name;
  if (!$('search-engine').options.length) {
    $('search-engine').append(...Object.entries(state.searchEngines).map(([id, engine]) => new Option(engine.name, id)));
  }
  $('search-engine').value = state.prefs.searchEngine;
  address.placeholder = active?.privateTab ? 'Privat suchen oder Adresse eingeben' : 'Adresse eingeben oder mit ' + engineName + ' suchen';
  $('search').placeholder = 'Mit ' + engineName + ' suchen';
  if (document.activeElement !== address || (previous && previous.active !== state.active)) {
    address.value = active?.url === 'nocturno:home' ? '' : active?.url || '';
  }
  renderSuggestions();
  if (!drag && (JSON.stringify(previous?.tabs) !== JSON.stringify(state.tabs) || previous?.active !== state.active)) renderTabs();
  document.documentElement.classList.toggle('light', state.prefs.theme === 'light');
  document.documentElement.classList.toggle('compact', state.prefs.compactToolbar);
  $('favorites-bar').hidden = !state.prefs.favoritesBar;
  $('discord').hidden = !state.prefs.discord;
  $('twitch').hidden = !state.prefs.twitch;
  $('theme').value = state.prefs.theme;
  $('favoritesBar').checked = state.prefs.favoritesBar;
  $('discord-setting').checked = state.prefs.discord;
  $('twitch-setting').checked = state.prefs.twitch;
  $('compact-toolbar').checked = state.prefs.compactToolbar;
  $('version').textContent = state.version;
  $('auto-updates').checked = state.prefs.autoUpdates;
  $('update-status').textContent = state.updateStatus;
  $('update-progress-row').hidden = state.updateProgress == null;
  $('update-progress').value = state.updateProgress ?? 0;
  $('update-percent').value = state.updateProgress + ' %';
  $('update-restart').hidden = !state.updateReady;
  $('zoom-button').hidden = state.zoom == null;
  $('zoom-button').textContent = (state.zoom || 100) + ' %';
  $('zoom-value').textContent = (state.zoom || 100) + ' %';
  $('bookmark-message').textContent = state.bookmarkMessage;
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
  const favoritesChanged = JSON.stringify(previous?.favorites) !== JSON.stringify(state.favorites)
    || JSON.stringify(previous?.favoriteFolders) !== JSON.stringify(state.favoriteFolders);
  if (!drag && (favoritesChanged || previous?.prefs.favoritesBar !== state.prefs.favoritesBar)) renderFavorites();
  if (favoritesChanged) $('tiles').replaceChildren(...state.favorites.filter(item => !item.folderId).slice(0, 12).map(item => favoriteButton(item)));
  if (currentDialog === 'downloads') renderDownloads();
  if (currentDialog === 'tab-search' && JSON.stringify(previous?.tabs) !== JSON.stringify(state.tabs)) renderTabSearch();
  if (currentDialog === 'history' && JSON.stringify(previous?.history) !== JSON.stringify(state.history)) renderHistory();
}

function renderTabs() {
  $('tab-list').replaceChildren(...state.tabs.map(tab => {
    const row = document.createElement('div');
    row.className = 'tab' + (tab.privateTab ? ' private' : '') + (state.active === tab.id ? ' active' : '') + (tab.pinned ? ' pinned' : '');
    row.dataset.tabId = tab.id;
    row.dataset.pinned = String(Boolean(tab.pinned));
    row.addEventListener('contextmenu', event => { event.preventDefault(); send('tab-context', tab.id); });
    row.addEventListener('auxclick', event => {
      if (event.button !== 1 || tab.pinned) return;
      event.preventDefault();
      send('close', tab.id);
    });
    const label = button(tab.title, () => send('select', tab.id));
    label.title = (tab.pinned ? 'Angeheftet · ' : '') + (tab.privateTab ? 'Privat · ' : '') + tab.title;
    label.setAttribute('aria-label', label.title);
    if (tab.id === state.active) label.setAttribute('aria-current', 'true');
    const text = document.createElement('span');
    text.className = 'tab-title';
    text.textContent = (tab.privateTab ? '◈ ' : '') + tab.title;
    label.replaceChildren(text);
    addIcon(label, tab);
    if (tab.loading) {
      const indicator = document.createElement('span');
      indicator.className = 'loading-indicator';
      indicator.setAttribute('role', 'status');
      indicator.setAttribute('aria-label', 'Seite lädt');
      label.prepend(indicator);
    }
    makeDraggable(label, 'tab', tab.id);
    row.append(label);
    if (tab.audible || tab.muted) {
      const audio = button(tab.muted ? '🔇' : '🔊', () => send('tab-mute', tab.id));
      audio.title = tab.muted ? 'Ton einschalten' : 'Tab stummschalten';
      audio.setAttribute('aria-label', audio.title);
      row.append(audio);
    }
    if (!tab.pinned) {
      const close = button('×', () => send('close', tab.id));
      close.setAttribute('aria-label', 'Tab schließen');
      row.append(close);
    }
    return row;
  }));
  $('tab-list').querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

document.addEventListener('keydown', event => {
  if (event.key === 'Tab' && currentDialog !== 'close') {
    const controls = [...$('overlay').querySelectorAll('input,button,select')].filter(el => el.offsetWidth && !el.disabled);
    if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus(); }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus(); }
  }
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (currentDialog !== 'close') { showDialog('close'); return; }
  if (!openFolder || drag) return;
  const folderId = openFolder;
  openFolder = undefined;
  renderFavorites();
  [...$('favorite-links').children].find(element => element.dataset.folderId === folderId)?.focus();
});
$('address-form').addEventListener('submit', event => { event.preventDefault(); navigateFromAddress(addressChoices[addressIndex]?.url || address.value); });
$('search-form').addEventListener('submit', event => { event.preventDefault(); go($('search').value, true); });
$('theme').addEventListener('change', event => send('pref', { key: 'theme', value: event.target.value }));
for (const [id, key] of [['favoritesBar','favoritesBar'],['discord-setting','discord'],['twitch-setting','twitch'],['adblock','adblock'],['auto-updates','autoUpdates'],['compact-toolbar','compactToolbar']]) {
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
  if (['history', 'clear-history'].includes(id) && state?.tabs.some(tab => tab.id === state.active && tab.privateTab)) return;
  if (id !== 'name-favorite') pendingFavorite = undefined;
  if (id !== 'edit-bookmark') bookmarkEdit = undefined;
  if (currentDialog === 'close' && id !== 'close') returnFocus = document.activeElement;
  currentDialog = id;
  $('overlay').hidden = id === 'close';
  for (const section of $('overlay').querySelectorAll('section')) section.hidden = id !== section.id;
  send('overlay', id !== 'close');
  if (id === 'close') {
    if (returnFocus && returnFocus !== address) returnFocus.focus();
    returnFocus = undefined;
    return;
  }
  const panel = $(id);
  const heading = panel.querySelector('h2');
  heading.id ||= id + '-heading';
  $('overlay').querySelector('.dialog').setAttribute('aria-labelledby', heading.id);
  if (id === 'tab-search' && state) { $('tab-filter').value = ''; renderTabSearch(); }
  if (id === 'history' && state) { $('history-filter').value = ''; renderHistory(); }
  if (id === 'downloads' && state) renderDownloads();
  (panel.querySelector('input:not([type=checkbox])') || $('overlay').querySelector('.dialog')).focus();
}

$('tab-filter').addEventListener('input', renderTabSearch);
$('history-filter').addEventListener('input', renderHistory);
$('history-clear').addEventListener('click', () => { send('history-clear'); showDialog('history'); });
$('search-engine').addEventListener('change', event => send('pref', { key: 'searchEngine', value: event.target.value }));
api.editBookmark(data => {
  bookmarkEdit = data;
  const isFolder = data.kind === 'folder';
  $('bookmark-heading').textContent = isFolder ? 'Ordner umbenennen' : 'Favorit bearbeiten';
  $('bookmark-title').maxLength = isFolder ? 80 : 200;
  $('bookmark-title').value = data.title;
  $('bookmark-url-label').hidden = isFolder;
  $('bookmark-url').required = !isFolder;
  $('bookmark-url').value = data.originalURL || '';
  $('bookmark-edit-message').textContent = '';
  showDialog('edit-bookmark');
  $('bookmark-title').select();
});
$('bookmark-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!bookmarkEdit) return;
  const title = $('bookmark-title').value.trim();
  const url = $('bookmark-url').value.trim();
  if (!title || (bookmarkEdit.kind === 'favorite' && !/^https?:\/\//i.test(url))) {
    $('bookmark-edit-message').textContent = 'Gib einen Namen und bei einem Favoriten eine HTTP- oder HTTPS-Adresse ein.';
    return;
  }
  send('bookmark-edit', { ...bookmarkEdit, title, url });
});
api.bookmarkEditResult(message => {
  if (currentDialog !== 'edit-bookmark') return;
  if (message) $('bookmark-edit-message').textContent = message;
  else showDialog('close');
});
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
api.openDialog(showDialog);
api.listen(render);
send('ready');
