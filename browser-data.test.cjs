const test = require('node:test');
const assert = require('node:assert/strict');
const { recordVisit, importBookmarks, exportBookmarks } = require('./browser-data.cjs');

test('HTML export round-trips names, addresses and folders without creating duplicates', () => {
  const folders = [{ id: 'media', title: 'Filme & Serien' }];
  const favorites = [
    { title: '<Start>', url: 'https://example.com/?a=1&b=2' },
    { title: 'Video', url: 'https://example.org/', folderId: 'media' }
  ];
  const html = exportBookmarks(folders, favorites);
  const loaded = importBookmarks(html, [], []);
  assert.deepEqual(loaded.folders.map(folder => folder.title), ['Filme & Serien']);
  assert.deepEqual(loaded.favorites, [
    { ...favorites[0], folderId: null },
    { ...favorites[1], folderId: loaded.folders[0].id }
  ]);
  assert.deepEqual(importBookmarks(html, loaded.folders, loaded.favorites), loaded);
});

test('imports nested browser bookmarks and discards non-web links', () => {
  const result = importBookmarks(
    '<DL><DT><H3>Chrome</H3><DL><DT><H3>Musik</H3><DL>' +
    '<DT><A HREF="https://example.org">Album</A><DT><A HREF="file:///C:/test">File</A>' +
    '<DT><A HREF="javascript:void(0)">Script</A></DL></DL>' +
    '<DT><A HREF="https://example.com">Start</A></DL>', [], []);
  assert.deepEqual(result.folders.map(folder => folder.title), ['Chrome', 'Chrome › Musik']);
  assert.deepEqual(result.favorites.map(({ title, folderId }) => [title, folderId]), [
    ['Album', result.folders[1].id], ['Start', null]
  ]);
});

test('a repeated visit moves to the top without duplicating its URL', () => {
  const first = recordVisit([], 'https://example.com', ' Beispiel ', 1);
  const second = recordVisit(first, 'https://example.org/', '', 2);
  assert.deepEqual(recordVisit(second, 'https://example.com/', '', 3), [
    { url: 'https://example.com/', title: 'Beispiel', time: 3 },
    { url: 'https://example.org/', title: 'example.org', time: 2 }
  ]);
  assert.equal(recordVisit(second, 'file:///test', '', 3), second);
});
