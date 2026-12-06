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

function renderFavorites() {
  const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const query = normalize($('favorite-search').value.trim());
  const matches = state.favorites.filter(item => normalize(item.title + ' ' + item.url).includes(query));
  $('favorite-links').replaceChildren(...matches.map(item => button(item.title, () => go(item.url))));
  if (query && !matches.length) $('favorite-links').textContent = 'Keine Treffer';
}

function render(next) {
  state = next;
  const active = state.tabs.find(tab => tab.id === state.active);
  if (document.activeElement !== $('address')) $('address').value = active?.url === 'nocturno:home' ? '' : active?.url || '';
  $('tab-list').replaceChildren(...state.tabs.map(tab => {
    const row = document.createElement('div');
    row.className = 'tab' + (state.active === tab.id ? ' active' : '');
    row.append(button(tab.title, () => send('select', tab.id)), button('×', () => send('close', tab.id)));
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
  $('adblock').checked = state.prefs.adblock;
  $('protection-status').textContent = state.prefs.adblock ? state.protection.status : 'Schutz ausgeschaltet';
  const site = state.protection.hostname;
  $('protection-count').textContent = site ? site + ' · ' + state.protection.blocked + ' blockierte Anfragen' : '';
  $('current-exception').hidden = !site;
  $('current-exception').textContent = state.prefs.adblockExceptions.includes(site)
    ? 'Schutz für diese Website wieder aktivieren' : 'Schutz für diese Website pausieren';
  renderFavorites();
  $('tiles').replaceChildren(...state.favorites.slice(0, 12).map(item => button(item.title, () => go(item.url))));
  $('download-list').replaceChildren(...state.downloads.map(row => {
    const li = document.createElement('li');
    li.textContent = row.name + ' · ' + row.status + ' · ' + new Intl.NumberFormat('de-DE', { notation: 'compact' }).format(row.bytes) + ' B';
    return li;
  }));
}

$('favorite-search').addEventListener('input', () => { if (state) renderFavorites(); });
$('address-form').addEventListener('submit', event => { event.preventDefault(); go($('address').value); $('address').blur(); });
$('search-form').addEventListener('submit', event => { event.preventDefault(); go($('search').value, true); });
$('theme').addEventListener('change', event => send('pref', { key: 'theme', value: event.target.value }));
for (const [id, key] of [['favoritesBar','favoritesBar'],['discord-setting','discord'],['twitch-setting','twitch'],['adblock','adblock']]) {
  $(id).addEventListener('change', event => send('pref', { key, value: event.target.checked }));
}
document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target) return;
  const { act, dialog, panel, query } = target.dataset;
  if (act) send(act);
  if (query) go(query);
  if (panel) send('panel', panel);
  if (dialog) {
    $('overlay').hidden = dialog === 'close';
    $('settings').hidden = dialog !== 'settings';
    $('downloads').hidden = dialog !== 'downloads';
    $('protection').hidden = dialog !== 'protection';
    send('overlay', dialog !== 'close');
  }
});
new ResizeObserver(() => {
  const height = $('chrome').offsetHeight;
  document.documentElement.style.setProperty('--top', height + 'px');
  send('height', height);
}).observe($('chrome'));
api.listen(render);
send('ready');
