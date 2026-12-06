const test = require('node:test');
const assert = require('node:assert/strict');
const { destination, webURL } = require('./navigation.cjs');

const query = url => new URL(url).searchParams.get('q');
test('Google search preserves special characters and trims outer whitespace', () => {
  assert.equal(query(destination(' Möbel & Holz + Öl # 😀 ')), 'Möbel & Holz + Öl # 😀');
  assert.equal(query(destination('example.com', true)), 'example.com');
});
test('address bar recognizes web URLs and bare hosts', () => {
  assert.equal(destination('example.com/test?q=1#top'), 'https://example.com/test?q=1#top');
  assert.equal(destination('http://localhost:3000'), 'http://localhost:3000/');
});
test('blank input does not navigate and non-web URLs are search text', () => {
  assert.equal(destination('   '), null);
  for (const address of ['file:///C:/Windows/', 'javascript:alert(1)', 'https://user:pass@example.com/']) {
    assert.equal(webURL(address), null);
    assert.equal(query(destination(address)), address);
  }
});
