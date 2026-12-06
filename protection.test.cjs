const test = require('node:test');
const assert = require('node:assert/strict');
const { FiltersEngine } = require('@ghostery/adblocker');
const { inspectRequest } = require('./protection.cjs');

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
