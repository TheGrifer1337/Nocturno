const webURL = value => {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
};

function destination(raw, searchOnly = false) {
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
  return 'https://www.google.com/search?' + new URLSearchParams({ q: value });
}

module.exports = { destination, webURL };
