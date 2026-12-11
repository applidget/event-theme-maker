const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const { createFixtureRepo, readFile } = require("./support/fixture_repo");
const { startFakeEventmaker, freePort } = require("./support/fake_servers");

const NGROK_URL = "https://etm-test.ngrok.app";
const NGROK_TOKEN_ROUTE = "GET /api/v1/themes/ngrok_token.json";

const fakeNgrok = { calls: [], failWith: null };
require.cache[require.resolve("@ngrok/ngrok")] = {
  id: require.resolve("@ngrok/ngrok"),
  filename: require.resolve("@ngrok/ngrok"),
  loaded: true,
  exports: {
    forward: async (options) => {
      fakeNgrok.calls.push(options);
      if (fakeNgrok.failWith) {
        throw fakeNgrok.failWith;
      }
      return { url: () => NGROK_URL };
    }
  }
};

const ApiClient = require("../lib/api_client");
const startLocalServer = require("../lib/start/start_local_server");

const exposeTheme = async (t, routes) => {
  const { dir } = createFixtureRepo(t);
  const previousDir = process.cwd();
  process.chdir(dir);
  t.after(() => process.chdir(previousDir));

  const listen = t.mock.method(http.Server.prototype, "listen");
  t.after(() => listen.mock.calls.forEach(call => call.this.close()));

  const exit = t.mock.method(process, "exit", () => {});
  const errors = [];
  t.mock.method(console, "error", (message) => errors.push(message));

  fakeNgrok.calls = [];
  fakeNgrok.failWith = null;
  const api = await startFakeEventmaker(t, routes);
  const port = await freePort();
  const apiClient = new ApiClient(api.url, "secret-token");

  return { dir, api, port, apiClient, exit, errors };
};

describe("start exposing the local server through ngrok", () => {
  it("opens a tunnel with the theme ngrok token and serves the theme through it", async (t) => {
    const { dir, api, port, apiClient } = await exposeTheme(t, {
      [NGROK_TOKEN_ROUTE]: { status: 200, body: { token: "ngrok-token" } }
    });

    const host = await new Promise(resolve => {
      startLocalServer("child", apiClient, { port, expose: true, devServer: "http://localhost:9999" }, resolve);
    });
    const liquid = await (await fetch(`http://localhost:${port}/themes/child/layouts/theme.liquid`)).text();

    assert.equal(host, NGROK_URL);
    assert.deepEqual(api.requests.map(r => [r.route, r.query]), [
      [NGROK_TOKEN_ROUTE, { auth_token: "secret-token", theme_name: "child" }]
    ]);
    assert.deepEqual(fakeNgrok.calls, [{ addr: port, authtoken: "ngrok-token" }]);
    assert.equal(liquid, readFile(dir, "themes/child/layouts/theme.liquid").replaceAll("http://localhost:9999", NGROK_URL));
  });

  it("stops when the ngrok token is refused", async (t) => {
    const { port, apiClient, exit, errors } = await exposeTheme(t, {
      [NGROK_TOKEN_ROUTE]: { status: 403, body: { error: "not a theme developer" } }
    });

    startLocalServer("child", apiClient, { port, expose: true, devServer: "http://localhost:9999" }, () => {});
    await new Promise(resolve => setTimeout(resolve, 200));

    assert.deepEqual(exit.mock.calls.map(c => c.arguments), [[1]]);
    assert.match(errors.join("\n"), /error fetching ngrok token/);
  });

  it("stops when the tunnel cannot be opened", async (t) => {
    const { port, apiClient, exit, errors } = await exposeTheme(t, {
      [NGROK_TOKEN_ROUTE]: { status: 200, body: { token: "ngrok-token" } }
    });
    fakeNgrok.failWith = new Error("authentication failed: invalid authtoken");

    startLocalServer("child", apiClient, { port, expose: true, devServer: "http://localhost:9999" }, () => {});
    await new Promise(resolve => setTimeout(resolve, 200));

    assert.deepEqual(exit.mock.calls.map(c => c.arguments), [[1]]);
    assert.match(errors.join("\n"), /something went wrong 😢: Error: authentication failed: invalid authtoken/);
    assert.match(errors.join("\n"), new RegExp(`the port ${port} is free`));
  });
});
