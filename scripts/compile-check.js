const path = require('node:path');
const webpack = require('webpack');
const { mainConfig } = require('../webpack.main.config');
const { rendererConfig } = require('../webpack.renderer.config');

const main = {
  ...mainConfig,
  mode: 'development',
  target: 'electron-main',
  output: {
    path: path.join(__dirname, '../.webpack-test/main'),
    filename: 'index.js',
  },
};

const renderer = {
  ...rendererConfig,
  mode: 'development',
  target: 'web',
  entry: './src/renderer/renderer.ts',
  output: {
    path: path.join(__dirname, '../.webpack-test/renderer'),
    filename: 'index.js',
  },
};

webpack([main, renderer], (err, stats) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  console.log(stats.toString({ colors: false }));
  if (stats.hasErrors()) process.exit(1);
});
