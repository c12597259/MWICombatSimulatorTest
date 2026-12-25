process.env.MWI_NATIVE = "1";
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const webpack = require(path.join(root, "node_modules", "webpack"));
const WebpackDevServer = require(path.join(root, "node_modules", "webpack-dev-server"));
const configFactory = require(path.join(root, "webpack.config.js"));
const config = typeof configFactory === "function" ? configFactory({}, { mode: "development" }) : configFactory;

const compiler = webpack(config);
const options = { ...config.devServer, host: "localhost", open: process.env.MWI_NO_OPEN !== "1" };
const server = new WebpackDevServer(options, compiler);

server.start().catch((error) => {
    console.error("[start:native] failed:", error);
    process.exitCode = 1;
});
