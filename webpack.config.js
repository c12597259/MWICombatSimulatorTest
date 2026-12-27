const path = require('path');
const CopyWebpackPlugin = require('copy-webpack-plugin');
module.exports = (env, argv = {}) => ({
  entry: {
    main: { import: './src/main.js', filename: 'bundle.js' },
    labyrinth: { import: './src/labyrinthWorker.js', filename: 'labyrinth-worker.js', publicPath: '', chunkLoading: 'import-scripts' },
    rustWorker: { import: './src/rustWorker.js', filename: 'rust-worker.js', publicPath: '', chunkLoading: 'import-scripts' },
    triggerOptimizerWorker: { import: './src/triggerOptimizerWorker.js', filename: 'trigger-optimizer-worker.js', publicPath: '', chunkLoading: 'import-scripts' },
    triggerSearchWorker: { import: './src/triggerOptimizerSearchWorker.js', filename: 'trigger-search-worker.js', publicPath: '', chunkLoading: 'import-scripts' },
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'bundle.js',
    chunkFilename: '[name].[contenthash:12].js',
    assetModuleFilename: 'assets/[name].[contenthash:12][ext]',
    publicPath: 'auto',
    clean: true,
  },
  mode: argv.mode || 'development',
  module: { rules: [{ oneOf: [
    { test: /\.wasm$/, type: 'asset/resource' },
    { resourceQuery: /asset/, type: 'asset/resource' },
  ] }] },
  devtool: argv.mode === 'production' ? false : 'source-map',
  devServer: {
    static: {
      directory: path.join(__dirname, 'dist'),
    },
    compress: true,
    port: 9000,
    open: true,
    hot: false,
    liveReload: true,
    client: {
      overlay: {
        errors: true,
        warnings: false,
      },
    },
    setupMiddlewares: (middlewares, devServerInstance) => {
      const { attachNativeRoute } = require("./scripts/native-bridge.cjs");
      attachNativeRoute(devServerInstance.app, { root: __dirname });
      return middlewares;
    },
  },
  plugins: [
    new CopyWebpackPlugin({
      patterns: [
        { from: path.resolve(__dirname, 'patchNote.json'), to: 'patchNote.json' },
        { from: path.resolve(__dirname, 'rust/THIRD-PARTY-NOTICES.md'), to: 'THIRD-PARTY-NOTICES.md' },
        { from: path.resolve(__dirname, 'index.html'), to: 'index.html' }, // Correctly copy to dist/index.html
        { from: path.resolve(__dirname, 'js'), to: 'js' },
        { from: path.resolve(__dirname, 'locales'), to: 'locales' },
        // Preserve Tampermonkey metadata headers in production builds.
        { from: path.resolve(__dirname, 'userscripts'), to: 'userscripts', info: { minimized: true } }
      ],
    }),
  ],
});
