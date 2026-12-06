const webURL = value => {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
};

const searchEngines = Object.freeze({
  google: { name: 'Google', url: 'https://www.google.com/search' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/sp/search', parameter: 'query' }
});

function destination(raw, searchOnly = false, engine = 'google') {
  const value = raw.trim();
  if (!value) return null;
  if (!searchOnly) {
    const direct = webURL(value);
    if (direct) return direct;
    if (/^(?:localhost|(?:[^\s/:@]+\.)+[^\s/:@]+)(?::\d+)?(?:[/?#].*)?$/iu.test(value)) {
      const guessed = webURL('https://' + value);
      if (guessed) return guessed;
    }
  }
  const search = Object.hasOwn(searchEngines, engine) ? searchEngines[engine] : searchEngines.google;
  return search.url + '?' + new URLSearchParams({ [search.parameter || 'q']: value });
}

module.exports = { destination, webURL, searchEngines };
