const test = require('node:test');
const assert = require('node:assert/strict');
const { FiltersEngine } = require('@ghostery/adblocker');
const { inspectRequest, resolveRequestSource } = require('./protection.cjs');

const engine = FiltersEngine.parse('||ads.example.net^');
const request = { url: 'https://ads.example.net/banner.js', resourceType: 'script' };

test('blocks a matching advertising request when active', () => {
  assert.equal(inspectRequest(engine, request, true, [], 'https://example.org'), true);
});
test('keeps main navigation, site exceptions, and the global off switch intact', () => {
  assert.equal(inspectRequest(engine, { ...request, resourceType: 'mainFrame' }, true, [], ''), false);
  assert.equal(inspectRequest(engine, request, true, ['example.org'], 'https://example.org'), false);
  assert.equal(inspectRequest(engine, request, false, [], ''), false);
  assert.equal(inspectRequest(null, request, true, [], ''), false);
});

test('requests with no WebContents ID work with no sidebar and an unloaded tab', () => {
  const tabs = [{ view: null, url: 'https://restored.example/' }];
  assert.equal(resolveRequestSource(undefined, tabs, null), '');
  assert.equal(resolveRequestSource(99, tabs, null), '');
});
test('request source resolves an open tab or sidebar and skips a destroyed sidebar', () => {
  const tabs = [{ view: { webContents: { id: 12, isDestroyed: () => false } }, url: 'https://example.org/' }];
  const contents = { id: 42, isDestroyed: () => false, getURL: () => 'https://www.twitch.tv/' };
  const panel = { view: { webContents: contents } };
  assert.equal(resolveRequestSource(12, tabs, panel), 'https://example.org/');
  assert.equal(resolveRequestSource(42, tabs, panel), 'https://www.twitch.tv/');
  contents.isDestroyed = () => true;
  assert.equal(resolveRequestSource(42, tabs, panel), '');
});

test('a closing tab with missing or destroyed webContents cannot interrupt filtering', () => {
  const tabs = [
    { view: {}, url: 'https://closing.example/' },
    { view: { webContents: { id: 42, isDestroyed: () => true } }, url: 'https://closed.example/' },
    { view: { webContents: { id: 42, isDestroyed: () => false } }, url: 'https://open.example/' }
  ];
  assert.equal(resolveRequestSource(42, tabs, { view: {} }), 'https://open.example/');
  assert.equal(resolveRequestSource(42, tabs.slice(0, 2), { view: {} }), '');
});
