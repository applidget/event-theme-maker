const http = require("http");
const fs = require("fs");
const path = require("path");
const mime = require("mime-types");
const startNgrok = require("./utils/start_ngrok");
const { log, logError, logFatal } = require("../utils/log");
const replaceAssetsHost = require("./utils/replace_assets_host");

const THEME_FOLDERS = ["themes", "email_themes", "document_themes"];

module.exports = (theme, apiClient, { port, expose, devServer }, cb) => {
  if (expose) {
    apiClient.fetchNgrokToken(theme, (ok, tokenOrError) => {
      if (!ok) {
        logFatal(`error fetching ngrok token: ${tokenOrError}`);
      }

      startNgrok({ port, ngrokToken: tokenOrError }, (host) => {
        createServer(host, port, devServer);
        cb(host);
      });
    })
    return;
  }

  const host = `http://localhost:${port}`;
  createServer(host, port, devServer);
  cb(host);
}

const createServer = (host, port, devServer) => {
  http.createServer(requestHandler(host, devServer)).listen(port, "127.0.0.1");
}

const isServable = (requestUrl, pathname) => {
  if (requestUrl.split(/[?#]/)[0] !== pathname) {
    return false;
  }

  const root = fs.realpathSync(process.cwd());
  const requestedFile = path.resolve(root, `.${pathname}`);
  const file = fs.existsSync(requestedFile) ? fs.realpathSync(requestedFile) : requestedFile;
  const segments = path.relative(root, file).split(path.sep);

  return file.startsWith(root + path.sep) && segments.every(segment => !segment.startsWith("."));
}

const isThemeFile = (pathname) => {
  const folder = pathname.split("/").find(Boolean);

  return THEME_FOLDERS.includes(folder) && fs.existsSync(`.${pathname}`);
}

const requestHandler = (host, devServer) => {
  return (req, res) => {
    const { pathname } = new URL(`http://localhost${req.url}`);

    if (pathname === "/") {
      res.statusCode = 200;
      res.end("Event theme maker");

      return;
    }

    log(`⤴️ ${pathname}`);

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Request-Method", "*");
    res.setHeader("Access-Control-Allow-Methods", "OPTIONS, GET");
    res.setHeader("Access-Control-Allow-Headers", "*");

    if (!isServable(req.url, pathname)) {
      res.statusCode = 404;
      res.end(`File ${pathname} not found !`);
      return;
    }

    if (!isThemeFile(pathname)) {
      // not a theme file, we are probably looking for main.css or main.js, delegate this to webpack-dev-server
      delegateToWebpackDevServer(devServer, pathname, res);
      return;
    }

    // read file from file system
    fs.readFile(`.${pathname}`, function(err, data){
      if (err) {
        res.statusCode = 500;
        res.end(`Error getting the file: ${err}.`);
      } else {
        const type = mime.lookup(pathname);
        if (type) {
          res.setHeader("Content-Type", type);
        }
        const content = data.toString();
        res.end(replaceAssetsHost(content, devServer, host));
      }
    });
  };
}

const delegateToWebpackDevServer = (devServer, pathname, res) => {
  http.get(`${devServer}${pathname}`, (resp) => {
    // browsers do not render an SVG served without its type
    if (resp.headers["content-type"]) {
      res.setHeader("Content-Type", resp.headers["content-type"]);
    }

    resp.on("data", (chunk) => {
      res.write(chunk);
    });

    resp.on("end", () => {
      res.end();
    });
  }).on("error", () => {
    const message = `File ${pathname} not found ! Make sure webpack dev server is running at ${devServer}`;
    res.statusCode = 404;
    res.end(message);

    logError(message);
  });
}
