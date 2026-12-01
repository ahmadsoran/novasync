const fs = require('node:fs');
const path = require('node:path');
const { AutoUnpackNativesPlugin } = require('@electron-forge/plugin-auto-unpack-natives');
const { WebpackPlugin } = require('@electron-forge/plugin-webpack');
const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');

const { mainConfig } = require('./webpack.main.config');
const { rendererConfig } = require('./webpack.renderer.config');
const { writeUpdateManifests } = require('./scripts/update-manifests');

const iconBase = path.resolve(__dirname, 'assets/icons/icon');

/**
 * Webpack leaves these as runtime `require()`s, and the webpack plugin does
 * not copy `node_modules` into the asar. Copy them so packaged app can load
 * the native addons. DuckDB stays out: the npm package is ~2GB.
 */
const PACKAGED_NATIVE_EXTERNALS = ['better-sqlite3'];

/** Install-time tools — not needed at runtime, and electron-rebuild compiles without them. */
const SKIP_NATIVE_DEPS = new Set(['prebuild-install', 'node-gyp', 'node-addon-api']);

/**
 * Recursively copies a package and its production deps into the staged app.
 *
 * @param {string} moduleName - Package name, including scoped names like `@foo/bar`.
 * @param {string} projectRoot - Project root that owns `node_modules`.
 * @param {string} destRoot - Staged app directory that becomes the asar root.
 * @param {Set<string>} seen - Packages already copied, to break cycles.
 * @returns {void}
 */
function copyNativeModule(moduleName, projectRoot, destRoot, seen = new Set()) {
  if (seen.has(moduleName) || SKIP_NATIVE_DEPS.has(moduleName)) return;
  seen.add(moduleName);

  const src = path.join(projectRoot, 'node_modules', moduleName);
  if (!fs.existsSync(src)) {
    console.warn(`[forge] skip missing native module: ${moduleName}`);
    return;
  }

  const dest = path.join(destRoot, 'node_modules', moduleName);
  fs.cpSync(src, dest, { recursive: true, dereference: true });

  const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
  for (const dep of Object.keys(pkg.dependencies || {})) {
    copyNativeModule(dep, projectRoot, destRoot, seen);
  }
}

/**
 * Fixes electron-installer-redhat's `%install` copy path on RPM 4.20+ (e.g. modern
 * `ubuntu-latest` / Fedora), where `%install` executes inside `BUILD/<name>-build`
 * instead of `BUILD/`, making the relative `usr/*` glob fail.
 *
 * @param {string} projectRoot - Project root that owns `node_modules`.
 * @returns {void}
 */
function patchRpmSpecTemplate(projectRoot) {
  const specPath = path.join(projectRoot, 'node_modules', 'electron-installer-redhat', 'resources', 'spec.ejs');
  if (!fs.existsSync(specPath)) return;
  const spec = fs.readFileSync(specPath, 'utf8');
  const broken = '%> usr/* %{buildroot}/usr/';
  const fixed = '%> "%{_topdir}"/BUILD/usr/* %{buildroot}/usr/';
  if (spec.includes(broken) && !spec.includes(fixed)) {
    fs.writeFileSync(specPath, spec.replace(broken, fixed), 'utf8');
  }
}

/** @type {import('@electron-forge/shared-types').ForgeConfig} */
module.exports = {
  packagerConfig: {
    name: 'NovaSync',
    executableName: 'NovaSync',
    appBundleId: 'com.novasync.app',
    appCategoryType: 'public.app-category.developer-tools',
    icon: iconBase,
    asar: true,
    extraResource: [
      path.resolve(__dirname, 'assets/icons'),
      path.resolve(__dirname, 'build/app-update.yml'),
    ],
  },
  hooks: {
    /**
     * Patches the bundled RPM spec template before Linux makers package the app.
     *
     * @returns {Promise<void>}
     */
    preMake: async () => {
      patchRpmSpecTemplate(__dirname);
    },
    /**
     * Generates electron-updater `latest*.yml` manifests alongside Forge artifacts.
     *
     * @param {import('@electron-forge/shared-types').ResolvedForgeConfig} _config - Resolved Forge config.
     * @param {import('@electron-forge/shared-types').ForgeMakeResult[]} makeResults - Maker outputs.
     * @returns {Promise<import('@electron-forge/shared-types').ForgeMakeResult[]>} Updated make results.
     */
    postMake: async (_config, makeResults) => writeUpdateManifests(makeResults),
    /**
     * Copies webpack-external native modules into the staged app before
     * electron-rebuild runs against that folder.
     *
     * @param {import('@electron-forge/shared-types').ResolvedForgeConfig} _config - Resolved Forge config.
     * @param {string} buildPath - Staged app directory (asar contents).
     * @returns {Promise<void>}
     */
    packageAfterCopy: async (_config, buildPath) => {
      const projectRoot = __dirname;
      for (const moduleName of PACKAGED_NATIVE_EXTERNALS) {
        copyNativeModule(moduleName, projectRoot, buildPath);
      }
    },
  },
  rebuildConfig: {
    // DuckDB's node-gyp rebuild against Electron's ABI is unreliable; load it lazily instead.
    ignoreModules: ['duckdb'],
  },
  makers: [
    {
      name: '@felixrieseberg/electron-forge-maker-nsis',
      config: {
        /**
         * Returns electron-builder options for the NSIS maker.
         * Publish is off: CI already uploads artifacts and creates the GitHub Release.
         *
         * @returns {Promise<Record<string, unknown>>} App-builder config merged into `buildForge()`.
         */
        getAppBuilderConfig: async () => ({
          productName: 'NovaSync',
          appId: 'com.novasync.app',
          // Avoid spaces so GitHub Releases preserves exact filename matching latest.yml.
          artifactName: '${productName}-Setup-${version}-${arch}.${ext}',
          icon: path.resolve(__dirname, 'assets/icons/icon.ico'),
          // Empty list disables auto GitHub publish (null still infers GH_TOKEN in CI).
          publish: [],
          nsis: {
            oneClick: false,
            allowToChangeInstallationDirectory: true,
            createDesktopShortcut: true,
            createStartMenuShortcut: true,
            shortcutName: 'NovaSync',
            runAfterFinish: true,
            installerIcon: path.resolve(__dirname, 'assets/icons/icon.ico'),
            uninstallerIcon: path.resolve(__dirname, 'assets/icons/icon.ico'),
            installerHeader: path.resolve(__dirname, 'assets/installer/installerHeader.bmp'),
            installerSidebar: path.resolve(__dirname, 'assets/installer/installerSidebar.bmp'),
            include: path.resolve(__dirname, 'build/installer.nsh'),
            license: path.resolve(__dirname, 'assets/installer/license.txt'),
          },
        }),
      },
    },
    {
      name: '@electron-forge/maker-squirrel',
      config: {
        name: 'NovaSync',
        setupIcon: path.resolve(__dirname, 'assets/icons/icon.ico'),
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
    },
    {
      name: '@electron-forge/maker-dmg',
      config: {
        name: 'NovaSync',
        icon: path.resolve(__dirname, 'assets/icons/icon.icns'),
        background: path.resolve(__dirname, 'assets/installer/dmg-background.png'),
        format: 'ULFO',
        iconSize: 80,
      },
    },
    {
      name: '@electron-forge/maker-deb',
      config: {
        options: {
          // Debian package id must be lowercase; bin must match packager executableName.
          name: 'novasync',
          bin: 'NovaSync',
          productName: 'NovaSync',
          genericName: 'Database Sync',
          description: 'Sync cloud databases down to your local machine.',
          categories: ['Development'],
          icon: path.resolve(__dirname, 'assets/icons/icon.png'),
          maintainer: 'NovaSync',
        },
      },
    },
    {
      name: '@electron-forge/maker-rpm',
      config: {
        options: {
          name: 'novasync',
          bin: 'NovaSync',
          productName: 'NovaSync',
          genericName: 'Database Sync',
          icon: path.resolve(__dirname, 'assets/icons/icon.png'),
        },
      },
    },
    {
      name: '@reforged/maker-appimage',
      config: {
        options: {
          name: 'NovaSync',
          productName: 'NovaSync',
          categories: ['Development'],
          icon: path.resolve(__dirname, 'assets/icons/icon.png'),
        },
      },
    },
  ],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new WebpackPlugin({
      mainConfig,
      port: 3010,
      loggerPort: 9010,
      // webpack-dev-server HMR eval() is blocked unless this includes unsafe-eval.
      devContentSecurityPolicy:
        "default-src 'self' 'unsafe-inline' data:; script-src 'self' 'unsafe-eval' 'unsafe-inline' data:; connect-src 'self' ws://localhost:3010 ws://127.0.0.1:3010 ws://0.0.0.0:3010 http://localhost:3010 http://127.0.0.1:3010",
      renderer: {
        config: rendererConfig,
        entryPoints: [
          {
            html: './src/renderer/index.html',
            js: './src/renderer/renderer.ts',
            name: 'main_window',
            preload: {
              js: './src/preload/index.ts',
            },
          },
        ],
      },
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};
