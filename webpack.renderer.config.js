const path = require('node:path');
const ForkTsCheckerWebpackPlugin = require('fork-ts-checker-webpack-plugin');
const { rules } = require('./webpack.rules');

module.exports = {
  /**
   * Webpack config for the React renderer process.
   */
  rendererConfig: {
    module: {
      rules: [
        ...rules,
        {
          test: /\.css$/,
          use: [
            { loader: 'style-loader' },
            { loader: 'css-loader' },
            { loader: 'postcss-loader' },
          ],
        },
      ],
    },
    plugins: [new ForkTsCheckerWebpackPlugin({ logger: 'webpack-infrastructure' })],
    resolve: {
      extensions: ['.js', '.ts', '.jsx', '.tsx', '.css'],
      alias: {
        '@': path.resolve(__dirname, 'src/renderer'),
        '@shared': path.resolve(__dirname, 'src/shared'),
      },
    },
  },
};
