/**
 * Shared webpack module rules for native addons, TypeScript, and assets.
 */
module.exports = {
  rules: [
    {
      test: /native_modules[/\\].+\.node$/,
      use: 'node-loader',
    },
    {
      test: /[/\\]node_modules[/\\].+\.(m?js|node)$/,
      parser: { amd: false },
      use: {
        loader: '@vercel/webpack-asset-relocator-loader',
        options: {
          outputAssetBase: 'native_modules',
        },
      },
    },
    {
      test: /\.tsx?$/,
      exclude: /(node_modules|\.webpack)/,
      use: {
        loader: 'ts-loader',
        options: {
          transpileOnly: true,
        },
      },
    },
    {
      test: /\.(woff2?|ttf|eot|png|jpg|jpeg|gif|svg|ico)$/i,
      type: 'asset/resource',
    },
  ],
};
