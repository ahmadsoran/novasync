#!/usr/bin/env node
/**
 * Derives app icons and installer bitmaps from painted brand masters in assets/brand.
 * Uses macOS `sips` + `iconutil` when available; otherwise keeps committed outputs.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BRAND = path.join(ROOT, 'assets/brand');
const ICONS = path.join(ROOT, 'assets/icons');
const INSTALLER = path.join(ROOT, 'assets/installer');

const MASTER_ICON = path.join(BRAND, 'icon.png');
const MASTER_DMG = path.join(BRAND, 'dmg-background.png');
const MASTER_SIDEBAR = path.join(BRAND, 'installer-sidebar.png');
const MASTER_HEADER = path.join(BRAND, 'installer-header.png');

fs.mkdirSync(ICONS, { recursive: true });
fs.mkdirSync(INSTALLER, { recursive: true });

/**
 * Returns whether a CLI tool exists on PATH.
 *
 * @param {string} bin - Executable name.
 * @returns {boolean} True when the binary can be spawned.
 */
function hasBin(bin) {
  const r = spawnSync('which', [bin], { encoding: 'utf8' });
  return r.status === 0;
}

/**
 * Runs sips and throws on failure.
 *
 * @param {string[]} args - sips arguments.
 * @returns {void}
 * @throws When sips exits non-zero.
 */
function sips(args) {
  const r = spawnSync('sips', args, { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`sips ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  }
}

/**
 * Rewrites an image as a real PNG (masters from the generator may be JPEG bytes).
 *
 * @param {string} src - Source image.
 * @param {string} dest - Destination PNG path.
 * @returns {void}
 */
function toPng(src, dest) {
  sips(['-s', 'format', 'png', src, '--out', dest]);
}

/**
 * Reads pixel size of a PNG via sips.
 *
 * @param {string} file - Image path.
 * @returns {{ width: number, height: number }} Pixel size.
 */
function imageSize(file) {
  const r = spawnSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], {
    encoding: 'utf8',
  });
  const width = Number(/pixelWidth:\s+(\d+)/.exec(r.stdout)?.[1]);
  const height = Number(/pixelHeight:\s+(\d+)/.exec(r.stdout)?.[1]);
  if (!width || !height) throw new Error(`Could not read size of ${file}`);
  return { width, height };
}

/**
 * Scales an image with cover semantics, then crops to an exact size.
 *
 * @param {string} src - Source PNG.
 * @param {string} dest - Destination PNG.
 * @param {number} tw - Target width.
 * @param {number} th - Target height.
 * @param {{ vertical?: 'top' | 'center' | 'bottom' }} [opts] - Crop gravity.
 * @returns {void}
 */
function coverCrop(src, dest, tw, th, opts = {}) {
  const vertical = opts.vertical ?? 'center';
  const { width: sw, height: sh } = imageSize(src);
  const scale = Math.max(tw / sw, th / sh);
  const rw = Math.max(tw, Math.round(sw * scale));
  const rh = Math.max(th, Math.round(sh * scale));
  const tmp = `${dest}.cover.png`;
  sips(['-s', 'format', 'png', '-z', String(rh), String(rw), src, '--out', tmp]);
  const ox = Math.max(0, Math.round((rw - tw) / 2));
  const extraY = rh - th;
  const oy =
    vertical === 'top'
      ? 0
      : vertical === 'bottom'
        ? extraY
        : Math.max(0, Math.round(extraY / 2));
  sips([
    '-s',
    'format',
    'png',
    '--cropOffset',
    String(oy),
    String(ox),
    '--cropToHeightWidth',
    String(th),
    String(tw),
    tmp,
    '--out',
    dest,
  ]);
  fs.unlinkSync(tmp);
}

/**
 * Writes a 24-bit BGR BMP (bottom-up) from an RGBA buffer.
 *
 * @param {number} width - Pixel width.
 * @param {number} height - Pixel height.
 * @param {Buffer} rgba - Row-major RGBA pixels.
 * @returns {Buffer} BMP bytes.
 */
function encodeBmp24(width, height, rgba) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixels = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y += 1) {
    const srcY = height - 1 - y;
    for (let x = 0; x < width; x += 1) {
      const s = (srcY * width + x) * 4;
      const i = y * rowSize + x * 3;
      pixels[i] = rgba[s + 2];
      pixels[i + 1] = rgba[s + 1];
      pixels[i + 2] = rgba[s];
    }
  }
  const header = Buffer.alloc(54);
  header.write('BM', 0);
  header.writeUInt32LE(54 + pixels.length, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(pixels.length, 34);
  return Buffer.concat([header, pixels]);
}

/**
 * Decodes a 24-bit or 32-bit BMP into RGBA (opaque if 24-bit).
 *
 * @param {Buffer} buf - BMP file bytes.
 * @returns {{ width: number, height: number, rgba: Buffer }} Pixels.
 * @throws When the BMP is compressed or uses an unsupported depth.
 */
function decodeBmp(buf) {
  if (buf.toString('ascii', 0, 2) !== 'BM') throw new Error('Not a BMP');
  const off = buf.readUInt32LE(10);
  const width = buf.readInt32LE(18);
  const heightAbs = buf.readInt32LE(22);
  const height = Math.abs(heightAbs);
  const bpp = buf.readUInt16LE(28);
  const compression = buf.readUInt32LE(30);
  if (compression !== 0) throw new Error('Compressed BMP not supported');
  if (bpp !== 24 && bpp !== 32) throw new Error(`Unsupported BMP depth ${bpp}`);
  const bytes = bpp / 8;
  const rowSize = Math.ceil((width * bytes) / 4) * 4;
  const rgba = Buffer.alloc(width * height * 4);
  const bottomUp = heightAbs > 0;
  for (let y = 0; y < height; y += 1) {
    const srcY = bottomUp ? height - 1 - y : y;
    for (let x = 0; x < width; x += 1) {
      const s = off + srcY * rowSize + x * bytes;
      const d = (y * width + x) * 4;
      rgba[d] = buf[s + 2];
      rgba[d + 1] = buf[s + 1];
      rgba[d + 2] = buf[s];
      rgba[d + 3] = bpp === 32 ? buf[s + 3] : 255;
    }
  }
  return { width, height, rgba };
}

/**
 * Converts a PNG to 24-bit BMP using sips then a lossless re-encode.
 *
 * @param {string} pngPath - Source PNG.
 * @param {string} bmpPath - Destination BMP.
 * @returns {void}
 */
function pngToBmp24(pngPath, bmpPath) {
  const tmp = `${bmpPath}.sips.bmp`;
  sips(['-s', 'format', 'bmp', pngPath, '--out', tmp]);
  const { width, height, rgba } = decodeBmp(fs.readFileSync(tmp));
  fs.writeFileSync(bmpPath, encodeBmp24(width, height, rgba));
  fs.unlinkSync(tmp);
}

/**
 * Packs PNG images into a multi-resolution ICO (PNG-in-ICO, Vista+).
 *
 * @param {Array<{ size: number, png: Buffer }>} images - Square PNG layers.
 * @returns {Buffer} ICO bytes.
 */
function encodeIcoFromPngs(images) {
  const count = images.length;
  const headerSize = 6 + count * 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const chunks = [header];
  let offset = headerSize;
  images.forEach((img, i) => {
    const entry = 6 + i * 16;
    header[entry] = img.size >= 256 ? 0 : img.size;
    header[entry + 1] = img.size >= 256 ? 0 : img.size;
    header[entry + 2] = 0;
    header[entry + 3] = 0;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(img.png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    chunks.push(img.png);
    offset += img.png.length;
  });
  return Buffer.concat(chunks);
}

/**
 * Builds a macOS .iconset and compiles it with iconutil.
 *
 * @param {string} src - 1024px master icon.
 * @param {string} icnsPath - Destination .icns.
 * @returns {void}
 */
function writeIcns(src, icnsPath) {
  const iconset = path.join(ICONS, 'NovaSync.iconset');
  fs.rmSync(iconset, { recursive: true, force: true });
  fs.mkdirSync(iconset, { recursive: true });
  const slots = [
    ['icon_16x16.png', 16],
    ['icon_16x16@2x.png', 32],
    ['icon_32x32.png', 32],
    ['icon_32x32@2x.png', 64],
    ['icon_128x128.png', 128],
    ['icon_128x128@2x.png', 256],
    ['icon_256x256.png', 256],
    ['icon_256x256@2x.png', 512],
    ['icon_512x512.png', 512],
    ['icon_512x512@2x.png', 1024],
  ];
  for (const [name, size] of slots) {
    sips([
      '-s',
      'format',
      'png',
      '-z',
      String(size),
      String(size),
      src,
      '--out',
      path.join(iconset, name),
    ]);
  }
  const r = spawnSync('iconutil', ['-c', 'icns', iconset, '-o', icnsPath], {
    encoding: 'utf8',
  });
  fs.rmSync(iconset, { recursive: true, force: true });
  if (r.status !== 0) {
    throw new Error(`iconutil failed: ${r.stderr || r.stdout}`);
  }
}

/**
 * Writes Windows ICO with several PNG sizes from the master icon.
 *
 * @param {string} src - 1024px master icon.
 * @param {string} icoPath - Destination .ico.
 * @returns {void}
 */
function writeIco(src, icoPath) {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = sizes.map((size) => {
    const pngPath = path.join(ICONS, `.ico-${size}.png`);
    sips(['-s', 'format', 'png', '-z', String(size), String(size), src, '--out', pngPath]);
    const png = fs.readFileSync(pngPath);
    fs.unlinkSync(pngPath);
    return { size, png };
  });
  fs.writeFileSync(icoPath, encodeIcoFromPngs(images));
}

/**
 * True when every derived installer/icon file already exists.
 *
 * @returns {boolean} Whether outputs can be reused.
 */
function outputsExist() {
  return [
    path.join(ICONS, 'icon.png'),
    path.join(ICONS, 'icon.ico'),
    path.join(ICONS, 'icon.icns'),
    path.join(INSTALLER, 'dmg-background.png'),
    path.join(INSTALLER, 'installerSidebar.bmp'),
    path.join(INSTALLER, 'installerHeader.bmp'),
  ].every((f) => fs.existsSync(f));
}

if (!fs.existsSync(MASTER_ICON)) {
  console.error('Missing assets/brand/icon.png — add painted masters first.');
  process.exit(1);
}

if (!hasBin('sips')) {
  if (outputsExist()) {
    console.log('sips not available; keeping existing branding assets.');
    process.exit(0);
  }
  console.error('Need macOS sips to derive icons from assets/brand.');
  process.exit(1);
}

// Normalize masters to real PNG, then derive platform assets.
toPng(MASTER_ICON, MASTER_ICON);
toPng(MASTER_DMG, MASTER_DMG);
toPng(MASTER_SIDEBAR, MASTER_SIDEBAR);
toPng(MASTER_HEADER, MASTER_HEADER);

sips(['-s', 'format', 'png', '-z', '1024', '1024', MASTER_ICON, '--out', path.join(ICONS, 'icon.png')]);
writeIco(MASTER_ICON, path.join(ICONS, 'icon.ico'));
if (hasBin('iconutil')) {
  writeIcns(MASTER_ICON, path.join(ICONS, 'icon.icns'));
} else {
  console.warn('iconutil missing; skipped icon.icns');
}

// DMG: keep the empty lower band for Finder icons (crop extra from the top).
coverCrop(
  MASTER_DMG,
  path.join(INSTALLER, 'dmg-background.png'),
  540,
  380,
  { vertical: 'top' },
);

const sidebarPng = path.join(INSTALLER, 'installerSidebar.png');
coverCrop(MASTER_SIDEBAR, sidebarPng, 164, 314);
pngToBmp24(sidebarPng, path.join(INSTALLER, 'installerSidebar.bmp'));
fs.unlinkSync(sidebarPng);

const headerPng = path.join(INSTALLER, 'installerHeader.png');
coverCrop(MASTER_HEADER, headerPng, 150, 57);
pngToBmp24(headerPng, path.join(INSTALLER, 'installerHeader.bmp'));
fs.unlinkSync(headerPng);

console.log('Wrote NovaSync branding assets from assets/brand.');
