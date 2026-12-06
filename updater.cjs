const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const repository = 'TheGrifer1337/Nocturno';
const releaseApi = 'https://api.github.com/repos/' + repository + '/releases';
const versionPattern = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})(?:\.(0|[1-9]\d{0,6}))?$/;
const maxInstallerSize = 512 * 1024 * 1024;

function compareVersions(a, b) {
  const versions = [a, b].map(version => {
    const parts = versionPattern.exec(version);
    return parts && [Number(parts[1]), Number(parts[2]), Number(parts[3] || 0)];
  });
  if (versions.some(version => !version)) return null;
  const [left, right] = versions;
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

function selectUpdate(releases, current) {
  if (!Array.isArray(releases)) throw new Error('Invalid release listing');
  let best;
  for (const release of releases) {
    if (release?.draft !== false || typeof release.tag_name !== 'string' || !release.tag_name.startsWith('v')) continue;
    const version = release.tag_name.slice(1);
    if (!(compareVersions(version, current) > 0) || (best && compareVersions(version, best.version) <= 0)) continue;
    const names = [version, ...(version.split('.').length === 2 ? [version + '.0'] : [])]
      .map(value => 'Nocturno-Setup-' + value + '.exe');
    for (const asset of Array.isArray(release.assets) ? release.assets : []) {
      if (!names.includes(asset?.name) || asset.state !== 'uploaded'
        || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest)
        || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > maxInstallerSize) continue;
      const url = 'https://github.com/' + repository + '/releases/download/' + release.tag_name + '/' + asset.name;
      if (asset.browser_download_url !== url) continue;
      best = { version, name: asset.name, url, bytes: asset.size, digest: asset.digest.slice(7).toLowerCase() };
      break;
    }
  }
  return best;
}

async function findUpdate(current, timeout = 12000) {
  const response = await fetch(releaseApi + '?per_page=30', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Nocturno-Updater' },
    signal: AbortSignal.timeout(timeout), redirect: 'error'
  });
  if (!response.ok) throw new Error('GitHub API HTTP ' + response.status);
  return selectUpdate(await response.json(), current);
}

async function verifyInstaller(file, update) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size !== update.bytes) return false;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex') === update.digest;
  } catch {
    return false;
  }
}

async function stageInstaller(directory, update, manual, onProgress = () => {}) {
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, update.name);
  if (!(await verifyInstaller(file, update))) {
    const response = await fetch(update.url, { signal: AbortSignal.timeout(240000) });
    if (!response.ok || !response.body || !['github.com', 'release-assets.githubusercontent.com'].includes(new URL(response.url).hostname)) {
      throw new Error('Installer download unavailable');
    }
    const partial = file + '.partial';
    let size = 0;
    onProgress(0, update.bytes);
    const limit = new Transform({
      transform(chunk, _, callback) {
        size += chunk.length;
        if (size > update.bytes) callback(new Error('Installer exceeds expected size'));
        else {
          onProgress(size, update.bytes);
          callback(null, chunk);
        }
      }
    });
    try {
      await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(partial, { flags: 'w' }));
      if (!(await verifyInstaller(partial, update))) throw new Error('Installer integrity check failed');
      await fs.rename(partial, file);
    } finally {
      await fs.rm(partial, { force: true });
    }
  }
  await fs.writeFile(path.join(directory, 'pending'), JSON.stringify({ version: update.version, manual }), 'utf8');
}

async function pendingInstaller(directory, current, autoUpdates) {
  const marker = path.join(directory, 'pending');
  let pending;
  try { pending = JSON.parse(await fs.readFile(marker, 'utf8')); }
  catch { return null; }
  if (!autoUpdates && pending?.manual !== true) return null;
  const version = pending?.version;
  if (typeof version !== 'string') return null;
  if (!(compareVersions(version, current) > 0)) return null;
  const update = await findUpdate(current, 5000);
  if (!update || update.version !== version) return null;
  const file = path.join(directory, update.name);
  if (!(await verifyInstaller(file, update))) return null;
  await fs.rm(marker, { force: true });
  await fs.writeFile(path.join(directory, 'attempted'), version, 'utf8');
  return file;
}

async function alreadyOffered(directory, version) {
  return (await fs.readFile(path.join(directory, 'attempted'), 'utf8').catch(() => '')) === version;
}

module.exports = { compareVersions, selectUpdate, verifyInstaller, findUpdate, stageInstaller, pendingInstaller, alreadyOffered };
