const path = require('node:path');
const { AutoUnpackNativesPlugin } = require('@electron-forge/plugin-auto-unpack-natives');
const { WebpackPlugin } = require('@electron-forge/plugin-webpack');
const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');

const { mainConfig } = require('./webpack.main.config');
const { rendererConfig } = require('./webpack.renderer.config');

const iconBase = path.resolve(__dirname, 'assets/icons/icon');

/** @type {import('@electron-forge/shared-types').ForgeConfig} */
module.exports = {
  packagerConfig: {
    name: 'NovaSync',
    executableName: 'NovaSync',
    appBundleId: 'com.novasync.app',
    appCategoryType: 'public.app-category.developer-tools',
    icon: iconBase,
    asar: true,
    extraResource: [path.resolve(__dirname, 'assets/icons')],
  },
  rebuildConfig: {
    // DuckDB's node-gyp rebuild against Electron's ABI is unreliable; load it lazily instead.
    ignoreModules: ['duckdb'],
  },
  makers: [
    {
      name: '@felixrieseberg/electron-forge-maker-nsis',
      config: {
        getAdditionalConfig: () => ({
          productName: 'NovaSync',
          appId: 'com.novasync.app',
          artifactName: '${productName} Setup ${version} ${arch}.${ext}',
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
          name: 'novasync',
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
