const { randomUUID } = require('node:crypto');
const { parse } = require('parse5');
const { webURL } = require('./navigation.cjs');

const historyLimit = 2000;
const zoomSteps = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200];
const bookmarkLimit = 10000;
const cleanTitle = (value, limit = 200) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

function recordVisit(history, url, title, time = Date.now()) {
  const valid = webURL(url);
  if (!valid) return history;
  const previous = history.find(entry => entry.url === valid);
  return [{ url: valid, title: cleanTitle(title) || previous?.title || new URL(valid).hostname, time },
    ...history.filter(entry => entry.url !== valid)].slice(0, historyLimit);
}

const htmlEscape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

function exportBookmarks(folders, favorites) {
  const link = item => '<DT><A HREF="' + htmlEscape(item.url) + '">' + htmlEscape(item.title) + '</A>';
  return [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Favoriten</TITLE>', '<H1>Favoriten</H1>', '<DL><p>',
    ...favorites.filter(item => !item.folderId).map(link),
    ...folders.flatMap(folder => ['<DT><H3>' + htmlEscape(folder.title) + '</H3>', '<DL><p>',
      ...favorites.filter(item => item.folderId === folder.id).map(link), '</DL><p>']),
    '</DL><p>'
  ].join('\n') + '\n';
}

function importBookmarks(markup, existingFolders, existingFavorites) {
  const folders = [...existingFolders];
  const favorites = [...existingFavorites];
  const foldersByName = new Map(folders.map(folder => [folder.title, folder]));
  const known = new Set(favorites.map(item => JSON.stringify([item.folderId || null, item.url])));
  const document = parse(markup, { scriptingEnabled: false });
  // parse5 follows HTML rules for implied DT and P end tags used by browser exports.
  // Keep nested groups accessible in the single-level favorites bar via their full paths.
  const textOf = node => {
    const parts = [];
    const nodes = [node];
    while (nodes.length) {
      const current = nodes.pop();
      if (current.nodeName === '#text') parts.push(current.value);
      else nodes.push(...(current.childNodes || []).slice().reverse());
    }
    return parts.join('');
  };
  const walk = (parent, group, depth) => {
    if (depth > 60 || favorites.length >= bookmarkLimit || folders.length >= bookmarkLimit) return;
    let pending = group;
    for (const child of parent.childNodes || []) {
      if (favorites.length >= bookmarkLimit || folders.length >= bookmarkLimit) break;
      if (child.tagName === 'h3') {
        const name = cleanTitle(textOf(child), 80);
        pending = name ? (group ? group + ' › ' + name : name).slice(0, 80) : group;
        if (pending && !foldersByName.has(pending)) {
          const folder = { id: randomUUID(), title: pending };
          foldersByName.set(pending, folder);
          folders.push(folder);
        }
      } else if (child.tagName === 'a') {
        const url = webURL(child.attrs.find(attribute => attribute.name === 'href')?.value);
        const folderId = foldersByName.get(group)?.id || null;
        const key = JSON.stringify([folderId, url]);
        if (url && !known.has(key)) {
          favorites.push({ title: cleanTitle(textOf(child)) || new URL(url).hostname, url, folderId });
          known.add(key);
        }
      } else if (child.tagName === 'dl') {
        walk(child, pending, depth + 1);
        pending = group;
      } else if (child.tagName === 'dt') {
        // A DL may be inside the DT containing the H3, or follow that DT.
        pending = walk(child, group, depth + 1) || pending;
      } else if (!['script', 'style', 'head', 'template'].includes(child.tagName)) {
        walk(child, group, depth + 1);
      }
    }
    return pending;
  };
  walk(document, '', 0);
  return { folders, favorites };
}

module.exports = { cleanTitle, historyLimit, recordVisit, zoomSteps, exportBookmarks, importBookmarks };
