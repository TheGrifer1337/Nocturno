const { FiltersEngine, Request } = require('@ghostery/adblocker');

function hostname(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function resolveRequestSource(id, tabs, panel) {
  if (!Number.isInteger(id) || id <= 0) return '';
  const matches = contents => contents != null && !contents.isDestroyed() && contents.id === id;
  const tab = tabs.find(entry => matches(entry.view?.webContents));
  if (tab) return tab.url;
  const contents = panel?.view?.webContents;
  return matches(contents) ? contents.getURL() : '';
}

function inspectRequest(engine, details, enabled, exceptions, fallbackSource) {
  if (!enabled || !engine || details.resourceType === 'mainFrame') return false;
  const sourceUrl = fallbackSource || details.referrer || '';
  if (exceptions.includes(hostname(sourceUrl))) return false;
  return engine.match(Request.fromRawDetails({
    url: details.url,
    sourceUrl,
    type: details.resourceType
  })).match;
}

function installProtection(session, { getPreferences, topLevelURL, onBlocked, onStatus }) {
  let engine;
  let loading;
  session.webRequest.onBeforeRequest((details, callback) => {
    const { adblock, adblockExceptions } = getPreferences();
    const source = topLevelURL(details.webContentsId);
    const cancel = inspectRequest(engine, details, adblock, adblockExceptions, source);
    if (cancel) onBlocked(hostname(source || details.referrer));
    callback({ cancel });
  });
  return () => {
    if (!getPreferences().adblock || engine || loading) return;
    onStatus('Filterlisten werden geladen');
    loading = FiltersEngine.fromPrebuiltAdsAndTracking((url, options) =>
      fetch(url, { ...options, signal: AbortSignal.timeout(15000) }))
      .then(result => { engine = result; onStatus('Filterlisten geladen'); })
      .catch(() => onStatus('Filterlisten konnten nicht geladen werden'))
      .finally(() => { loading = null; });
  };
}

module.exports = { installProtection, inspectRequest, hostname, resolveRequestSource };
