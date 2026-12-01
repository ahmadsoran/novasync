const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Computes base64-encoded SHA-512 digest and byte size for a build artifact.
 *
 * @param {string} filePath - Absolute path to the installer/archive.
 * @returns {{ sha512: string; size: number }} Integrity metadata.
 */
function hashArtifact(filePath) {
  const buf = fs.readFileSync(filePath);
  const sha512 = crypto.createHash('sha512').update(buf).digest('base64');
  return { sha512, size: buf.byteLength };
}

/**
 * Formats an electron-updater `latest*.yml` channel manifest.
 *
 * @param {object} params - Manifest parameters.
 * @param {string} params.version - App semver version.
 * @param {string} params.filePath - Artifact path on disk.
 * @param {string} [params.releaseDate] - ISO release timestamp.
 * @returns {string} YAML manifest contents.
 */
function buildChannelYaml({ version, filePath, releaseDate = new Date().toISOString() }) {
  const fileName = path.basename(filePath);
  const { sha512, size } = hashArtifact(filePath);
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${fileName}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${fileName}`,
    `sha512: ${sha512}`,
    `releaseDate: '${releaseDate}'`,
    '',
  ].join('\n');
}

/**
 * Selects the primary OTA artifact and manifest filename for a Forge makeResult.
 *
 * @param {import('@electron-forge/shared-types').ForgeMakeResult} result - Forge make result.
 * @returns {{ artifactPath: string; manifestName: string } | null} Target artifact and YAML name.
 */
function resolveUpdateTarget(result) {
  const artifacts = Array.isArray(result.artifacts) ? result.artifacts : [];
  if (result.platform === 'win32') {
    // Only emit latest.yml for the NSIS Setup exe (not Squirrel's Setup.exe).
    const nsisExe = artifacts.find(
      (file) => file.endsWith('.exe') && path.basename(file).startsWith('NovaSync-Setup-'),
    );
    return nsisExe ? { artifactPath: nsisExe, manifestName: 'latest.yml' } : null;
  }
  if (result.platform === 'darwin') {
    const zip = artifacts.find((file) => file.endsWith('.zip'));
    return zip ? { artifactPath: zip, manifestName: 'latest-mac.yml' } : null;
  }
  if (result.platform === 'linux') {
    const appImage = artifacts.find((file) => file.endsWith('.AppImage'));
    if (!appImage) return null;
    const archSuffix = result.arch && result.arch !== 'x64' ? `-${result.arch}` : '';
    return { artifactPath: appImage, manifestName: `latest-linux${archSuffix}.yml` };
  }
  return null;
}

/**
 * Generates `latest.yml`, `latest-mac.yml`, and `latest-linux*.yml` alongside
 * Forge make artifacts so CI releases support `electron-updater`.
 *
 * @param {import('@electron-forge/shared-types').ForgeMakeResult[]} makeResults - Results from Electron Forge makers.
 * @returns {import('@electron-forge/shared-types').ForgeMakeResult[]} Updated make results.
 */
function writeUpdateManifests(makeResults) {
  const releaseDate = new Date().toISOString();
  for (const result of makeResults) {
    const target = resolveUpdateTarget(result);
    if (!target || !fs.existsSync(target.artifactPath)) continue;

    const version = result.packageJSON && result.packageJSON.version;
    if (!version) continue;

    const manifestPath = path.join(path.dirname(target.artifactPath), target.manifestName);
    const yaml = buildChannelYaml({
      version,
      filePath: target.artifactPath,
      releaseDate,
    });
    fs.writeFileSync(manifestPath, yaml, 'utf8');
    if (!result.artifacts.includes(manifestPath)) {
      result.artifacts.push(manifestPath);
    }
  }
  return makeResults;
}

module.exports = {
  buildChannelYaml,
  resolveUpdateTarget,
  writeUpdateManifests,
};
