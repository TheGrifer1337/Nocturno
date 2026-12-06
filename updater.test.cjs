const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { selectUpdate, compareVersions, stageInstaller, pendingInstaller, alreadyOffered } = require('./updater.cjs');

const payload = Buffer.from('mock installer');
const digest = createHash('sha256').update(payload).digest('hex');
const release = (version, changes = {}) => ({
  draft: false,
  tag_name: 'v' + version,
  assets: [{
    name: 'Nocturno-Setup-' + version + '.exe',
    state: 'uploaded', size: payload.length, digest: 'sha256:' + digest,
    browser_download_url: 'https://github.com/TheGrifer1337/Nocturno/releases/download/v' + version + '/Nocturno-Setup-' + version + '.exe',
    ...changes
  }]
});

test('accepts only a newer official installer with a GitHub digest', () => {
  assert.ok(compareVersions('2.0', '1.9.9') > 0);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
  assert.equal(selectUpdate([release('0.4.1')], '0.5.0'), undefined);
  assert.equal(selectUpdate([
    release('0.6.1'),
    release('0.6.2', { digest: null }),
    release('0.6.3', { browser_download_url: 'https://example.org/setup.exe' }),
    { ...release('0.6.4'), draft: true }
  ], '0.5.0').version, '0.6.1');
});

test('stages and verifies the download again before offering it once', async context => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'nocturno-update-'));
  const originalFetch = global.fetch;
  const candidate = release('0.6.0');
  const update = selectUpdate([candidate], '0.5.0');
  const file = join(directory, update.name);
  context.after(async () => { global.fetch = originalFetch; await fs.rm(directory, { recursive: true, force: true }); });
  const assetResponse = data => ({ ok: true, url: update.url, body: new Response(data).body });
  global.fetch = async () => assetResponse(Buffer.alloc(payload.length));
  await assert.rejects(stageInstaller(directory, update, false), /integrity/);
  assert.equal(await pendingInstaller(directory, '0.5.0', true), null);
  global.fetch = async url => url.startsWith('https://api.github.com/')
    ? new Response(JSON.stringify([candidate])) : assetResponse(payload);
  const progress = [];
  await stageInstaller(directory, update, false, (received, total) => progress.push([received, total]));
  assert.deepEqual(progress, [[0, payload.length], [payload.length, payload.length]]);
  assert.equal(await pendingInstaller(directory, '0.5.0', false), null);
  await fs.writeFile(file, Buffer.alloc(payload.length));
  assert.equal(await pendingInstaller(directory, '0.5.0', true), null);
  await stageInstaller(directory, update, true);
  assert.equal(await pendingInstaller(directory, '0.5.0', false), file);
  assert.equal(await alreadyOffered(directory, '0.6.0'), true);
  assert.equal(await pendingInstaller(directory, '0.5.0', true), null);
});
