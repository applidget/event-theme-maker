const http = require("node:http");
const net = require("node:net");

const listen = (t, handler) => {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", chunk => chunks.push(chunk));
      req.on("end", () => handler(req, Buffer.concat(chunks), res));
    });
    server.listen(0, "127.0.0.1", () => {
      t.after(() => new Promise(done => {
        server.close(done);
        server.closeAllConnections();
      }));
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
};

const startFakeEventmaker = async (t, routes) => {
  const requests = [];

  const url = await listen(t, (req, body, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://localhost");
    const route = `${req.method} ${pathname}`;
    requests.push({
      route,
      query: Object.fromEntries(searchParams),
      body: body.length ? JSON.parse(body.toString()) : null
    });

    const response = routes[route];
    if (!response) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ error: `no fake route for ${route}` }));
    }

    res.statusCode = response.status;
    res.setHeader("Content-Type", "application/json");
    res.end(response.body === undefined ? "" : JSON.stringify(response.body));
  });

  return { url, requests };
};

const startFakeS3 = async (t) => {
  const uploads = [];

  const url = await listen(t, (req, body, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    const [, bucket, ...key] = pathname.split("/");
    uploads.push({
      method: req.method,
      bucket,
      key: decodeURIComponent(key.join("/")),
      acl: req.headers["x-amz-acl"],
      contentType: req.headers["content-type"],
      body
    });
    res.setHeader("ETag", "\"fake\"");
    res.end();
  });

  return { url, uploads };
};

const waitFor = async (predicate, timeout = 15000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) {
      return value;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("timed out waiting for condition");
};

const retryUntil = async (action, predicate, { interval = 1000, timeout = 20000 } = {}) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    action();
    try {
      return await waitFor(predicate, interval);
    } catch {
      continue;
    }
  }
  throw new Error("timed out retrying action");
};

const freePort = () => {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
};

module.exports = { startFakeEventmaker, startFakeS3, waitFor, retryUntil, freePort };
