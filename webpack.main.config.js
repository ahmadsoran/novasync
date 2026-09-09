const path = require('node:path');
const webpack = require('webpack');
const { rules } = require('./webpack.rules');

module.exports = {
  /**
   * Webpack config for the Electron main process.
   */
  mainConfig: {
    entry: './src/main/index.ts',
    module: { rules },
    plugins: [
      new webpack.IgnorePlugin({
        resourceRegExp: /^(pg-native|nock|aws-crt|cardinal|oracledb|kerberos|snappy|aws4|gcp-metadata|mongodb-client-encryption|@mongodb-js\/zstd|@aws-sdk\/credential-providers)$/,
      }),
    ],
    resolve: {
      extensions: ['.js', '.ts', '.jsx', '.tsx', '.css', '.json'],
      alias: {
        '@shared': path.resolve(__dirname, 'src/shared'),
      },
    },
    // Native addons cannot be bundled; forge.config.js copies better-sqlite3
    // into the packaged app. DuckDB stays optional (lazy require, not copied).
    externals: {
      'better-sqlite3': 'commonjs better-sqlite3',
      duckdb: 'commonjs duckdb',
    },
  },
};
