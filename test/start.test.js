const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { createFixtureRepo, readFile, writeFile } = require("./support/fixture_repo");
const { spawnBin, runBin, waitForOutput, stopBin } = require("./support/run_bin");
const { startFakeEventmaker, waitFor, retryUntil, freePort } = require("./support/fake_servers");

const DEV_SERVER = "http://localhost:9999";
const WEBSITE_ROUTE = "GET /api/v1/events/42/website.json";
const CHANGE_THEME_ROUTE = "PUT /api/v1/events/42/website.json";
const INCREMENTAL_SYNC_ROUTE = "PUT /api/v1/events/42/website/incremental_theme_reload.json";
const FULL_SYNC_ROUTE = "PUT /api/v1/events/42/website/reload_theme.json";
const EMAIL_INCREMENTAL_SYNC_ROUTE = "PUT /api/v1/events/42/email_templates/7/incremental_theme_reload.json";
const EMAIL_FULL_SYNC_ROUTE = "PUT /api/v1/events/42/email_templates/7/reload_theme.json";
const DOCUMENT_INCREMENTAL_SYNC_ROUTE = "PUT /api/v1/events/42/document_templates/9/incremental_theme_reload.json";
const DOCUMENT_FULL_SYNC_ROUTE = "PUT /api/v1/events/42/document_templates/9/reload_theme.json";

const ROUTES = {
  [WEBSITE_ROUTE]: { status: 200, body: { theme_name: "child" } },
  [CHANGE_THEME_ROUTE]: { status: 200, body: { theme_name: "base" } },
  [INCREMENTAL_SYNC_ROUTE]: { status: 204 },
  [FULL_SYNC_ROUTE]: { status: 200, body: {} },
  [EMAIL_INCREMENTAL_SYNC_ROUTE]: { status: 204 },
  [EMAIL_FULL_SYNC_ROUTE]: { status: 200, body: {} },
  [DOCUMENT_INCREMENTAL_SYNC_ROUTE]: { status: 204 },
  [DOCUMENT_FULL_SYNC_ROUTE]: { status: 200, body: {} }
};

const EMAIL_SPECS = `key: "child"
sections:
  - filename: "banner"
    body_url: "https://EVENTMAKER_EMAIL_THEMES/child/sections/banner.liquid"
`;

const DOCUMENT_SPECS = `key: "child"
sections:
  - filename: "title"
    body_url: "https://EVENTMAKER_DOCUMENT_THEMES/child/sections/title.liquid"
`;

const prepare = async (t, { routes: overrides = {}, setup = () => {} } = {}) => {
  const { dir } = createFixtureRepo(t);
  setup(dir);
  const routes = { ...ROUTES, ...overrides };
  const api = await startFakeEventmaker(t, routes);
  const port = await freePort();
  const baseArgs = ["-e", "42", "--local", "--eventmakerLocalEndpoint", api.url, "-p", String(port)];
  return { dir, api, routes, baseArgs: ["-t", "secret-token", ...baseArgs], configArgs: baseArgs, localServer: `http://localhost:${port}` };
};

const rawGet = (server, requestPath) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port: new URL(server).port, path: requestPath }, response => {
    let body = "";
    response.on("data", chunk => body += chunk);
    response.on("end", () => resolve({ status: response.statusCode, body }));
  }).on("error", reject);
});

const startDevelopment = async (t, { args = [], ...options } = {}) => {
  const prepared = await prepare(t, options);
  const child = spawnBin("start", [...prepared.baseArgs, ...args], { cwd: prepared.dir });
  t.after(() => stopBin(child));
  await waitForOutput(child, /everything is ready/);
  return { ...prepared, child };
};

describe("start", () => {
  it("serves the theme of the event and synchronizes its files", async (t) => {
    const { dir, api, routes, child, localServer } = await startDevelopment(t, {
      setup: (repo) => writeFile(repo, "email_themes/child/specs.yml", EMAIL_SPECS)
    });
    const syncs = () => api.requests.filter(r => r.route === INCREMENTAL_SYNC_ROUTE);
    const syncOf = (filename) => syncs().find(r => r.body.element_specs.filename === filename);

    await t.test("fetches the event website to know its theme", () => {
      assert.deepEqual(api.requests[0], { route: WEBSITE_ROUTE, query: { auth_token: "secret-token" }, body: null });
    });

    await t.test("synchronizes the layouts with assets served by the local server", () => {
      assert.deepEqual(syncs().map(r => r.body), ["theme", "embed"].map(layout => ({
        element_specs: {
          filename: layout,
          name: layout === "theme" ? "Default" : "For iframe embedding (page content only)",
          body_url: `https://EVENTMAKER_THEMES/child/layouts/${layout}.liquid`,
          body: readFile(dir, `themes/child/layouts/${layout}.liquid`).replaceAll(DEV_SERVER, localServer)
        },
        element_collection: "layouts",
        theme: "child"
      })));
      syncs().forEach(r => assert.deepEqual(r.query, { auth_token: "secret-token" }));
    });

    await t.test("compiles the theme assets with the webpack dev server", async () => {
      const css = await (await fetch(`${DEV_SERVER}/main.css`)).text();
      const js = await (await fetch(`${DEV_SERVER}/main.js`)).text();

      assert.ok(css.includes(".promo{font-weight:700}"), css);
      assert.ok(css.includes(".btn{border-radius:4px;color:#369}"), css);
      assert.ok(css.includes(".vendor-card{box-shadow:0 0 1px #000}"), css);
      assert.match(js, /window\.etmChild\s*=\s*"promo"/);
    });

    await t.test("lets the event website load the assets from the webpack dev server", async () => {
      const response = await fetch(`${DEV_SERVER}/main.js`, {
        headers: { Origin: "http://website-42.lvh.me:3000", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors" }
      });

      assert.equal(response.status, 200);
      assert.ok(["*", "http://website-42.lvh.me:3000"].includes(response.headers.get("access-control-allow-origin")));
      assert.notEqual(response.headers.get("cross-origin-resource-policy"), "same-origin");
      assert.doesNotMatch(child.output, /allowedOrigins/);
    });

    await t.test("lets the event website open the live reload socket", async () => {
      const status = await new Promise((resolve, reject) => {
        const request = http.request(`${DEV_SERVER}/ws`, {
          headers: {
            Connection: "Upgrade",
            Upgrade: "websocket",
            Origin: "http://website-42.lvh.me:3000",
            "Sec-WebSocket-Version": "13",
            "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ=="
          }
        });
        request.on("upgrade", (response, socket) => {
          socket.destroy();
          resolve(response.statusCode);
        });
        request.on("response", response => resolve(response.statusCode));
        request.on("error", reject);
        request.end();
      });

      assert.equal(status, 101);
    });

    await t.test("answers on the root path of the local server", async () => {
      const response = await fetch(`${localServer}/`);

      assert.equal(response.status, 200);
      assert.equal(await response.text(), "Event theme maker");
    });

    await t.test("serves the theme files with the local server as assets host", async () => {
      const response = await fetch(`${localServer}/themes/child/layouts/theme.liquid`);
      const liquid = await response.text();

      assert.equal(response.status, 200);
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      assert.ok(liquid.includes(`href="${localServer}/main.css"`), liquid);
      assert.ok(liquid.includes(`src="${localServer}/main.js"`), liquid);
    });

    await t.test("does not serve files outside the repository", async (st) => {
      const outsideName = `outside-${path.basename(dir)}.txt`;
      const outsideFile = path.join(path.dirname(dir), outsideName);
      fs.writeFileSync(outsideFile, "outside secret");
      st.after(() => fs.rmSync(outsideFile, { force: true }));

      const responses = await Promise.all([`/../${outsideName}`, `/themes/../../${outsideName}`].map(requestPath => rawGet(localServer, requestPath)));

      responses.forEach(({ status, body }) => {
        assert.equal(status, 404);
        assert.doesNotMatch(body, /outside secret/);
      });
    });

    await t.test("serves the theme files requested with a doubled slash", async () => {
      const { status, body } = await rawGet(localServer, "//themes/child/layouts/theme.liquid");

      assert.equal(status, 200);
      assert.ok(body.includes(`href="${localServer}/main.css"`), body);
    });

    await t.test("keeps running after a request it cannot parse as a URL", async () => {
      await Promise.allSettled(["//a:b/x", "//:", "//%/x"].map(requestPath => rawGet(localServer, requestPath)));

      const response = await fetch(`${localServer}/themes/child/layouts/theme.liquid`);
      assert.equal(response.status, 200);
    });

    await t.test("does not serve hidden files of the repository", async () => {
      writeFile(dir, ".env", "ETM_TOKEN=secret-token\n");

      const responses = await Promise.all(["/.env", "/.git/config"].map(requestPath => fetch(`${localServer}${requestPath}`)));

      for (const response of responses) {
        assert.equal(response.status, 404);
        assert.doesNotMatch(await response.text(), /secret-token|\[core\]/);
      }
    });

    await t.test("does not serve repository files outside the theme folders", async () => {
      writeFile(dir, "etm-local-config.json", JSON.stringify({ token: "config-token" }));

      const config = await fetch(`${localServer}/etm-local-config.json`);
      const packageFile = await fetch(`${localServer}/node_modules/yargs/package.json`);

      assert.doesNotMatch(await config.text(), /config-token/);
      assert.doesNotMatch(await packageFile.text(), /"name": "yargs"/);
    });

    await t.test("does not follow a symbolic link out of the repository", async (st) => {
      const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "etm-outside-"));
      st.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }));
      fs.writeFileSync(path.join(outsideDir, "id_rsa"), "outside private key");
      fs.symlinkSync(outsideDir, path.join(dir, "themes/child/assets/linked"));

      const { status, body } = await rawGet(localServer, "/themes/child/assets/linked/id_rsa");

      assert.equal(status, 404);
      assert.doesNotMatch(body, /outside private key/);
    });

    await t.test("listens on the loopback interface only", async () => {
      const externalAddresses = Object.values(os.networkInterfaces()).flat()
        .filter(({ family, internal }) => family === "IPv4" && !internal)
        .map(({ address }) => address);

      for (const address of externalAddresses) {
        await assert.rejects(fetch(`http://${address}:${new URL(localServer).port}/`));
      }
    });

    await t.test("proxies the compiled assets to the webpack dev server", async () => {
      const css = await fetch(`${localServer}/main.css`);
      const cssBody = await css.text();
      const svgName = cssBody.match(/url\(([^)]+\.svg)\)/)[1];
      const fontName = cssBody.match(/url\(([^)]+\.woff2)\)/)[1];
      const svg = await fetch(`${localServer}/${svgName}`);
      const font = await fetch(`${localServer}/${fontName}`);

      assert.equal(css.headers.get("content-type"), "text/css; charset=utf-8");
      assert.match(cssBody, /\.promo/);
      assert.equal(svg.headers.get("content-type"), "image/svg+xml");
      assert.equal(await svg.text(), readFile(dir, "shared/img/arrow.svg"));
      assert.equal(font.headers.get("content-type"), "font/woff2");
      assert.equal(await font.text(), readFile(dir, "themes/base/assets/fonts/icons.woff2"));
    });

    await t.test("synchronizes a changed section", async () => {
      const body = "<section class=\"promo\">Last minute</section>\n";
      const sync = await retryUntil(
        () => writeFile(dir, "themes/child/sections/promo.liquid", body),
        () => syncs().find(r => r.body.element_specs.body === body)
      );

      assert.deepEqual(sync.body, {
        element_specs: { filename: "promo", body_url: "https://EVENTMAKER_THEMES/child/sections/promo.liquid", body },
        element_collection: "sections",
        theme: "child"
      });
    });

    await t.test("synchronizes a changed file taken from another theme", async () => {
      const body = "<a class=\"btn btn-primary\" href=\"{{ url }}\">{{ label }}</a>\n";
      writeFile(dir, "themes/base/snippets/button.liquid", body);

      const sync = await waitFor(() => syncOf("button"));
      assert.deepEqual(sync.body, {
        element_specs: { filename: "button", body_url: "https://EVENTMAKER_THEMES/base/snippets/button.liquid", body },
        element_collection: "snippets",
        theme: "child"
      });
    });

    await t.test("synchronizes a changed config file", async () => {
      const body = "{ \"primary_color\": { \"type\": \"color\", \"default\": \"#000000\" } }\n";
      writeFile(dir, "themes/base/config/main_settings_schema.json", body);

      const sync = await waitFor(() => syncOf("main_settings"));
      assert.deepEqual(sync.body, {
        element_specs: { filename: "main_settings", body_url: "https://EVENTMAKER_THEMES/base/config/main_settings_schema.json", body },
        element_collection: "config",
        theme: "child"
      });
    });

    await t.test("ignores stylesheet changes", async () => {
      const before = syncs().length;
      writeFile(dir, "themes/child/assets/css/main.scss", ".promo { font-weight: normal; }\n");
      writeFile(dir, "themes/base/sections/footer.liquid", "<footer>changed</footer>\n");

      await waitFor(() => syncOf("footer"));
      assert.equal(syncs().length, before + 1);
    });

    await t.test("reports a refused synchronization and keeps watching", async () => {
      routes[INCREMENTAL_SYNC_ROUTE] = { status: 422, body: { errors: "liquid rejected by Eventmaker" } };
      writeFile(dir, "themes/child/sections/promo.liquid", "<section>rejected</section>\n");
      await waitForOutput(child, /liquid rejected by Eventmaker/);

      routes[INCREMENTAL_SYNC_ROUTE] = { status: 204 };
      const body = "<section>accepted</section>\n";
      writeFile(dir, "themes/child/sections/promo.liquid", body);
      await waitFor(() => syncs().find(r => r.body.element_specs.body === body));
    });

    await t.test("does not synchronize the presets", async () => {
      writeFile(dir, "themes/base/config/presets.fr.json", "{}\n");

      await waitForOutput(child, /file themes\/base\/config\/presets\.fr\.json not synced because it is not a file that can be synchronized/);
    });

    await t.test("does not synchronize specs.yml", async () => {
      writeFile(dir, "themes/child/specs.yml", `${readFile(dir, "themes/child/specs.yml")}\n`);

      await waitForOutput(child, /specs\.yml is not synchronizable/);
    });

    await t.test("does not synchronize a file missing from specs.yml", async () => {
      writeFile(dir, "themes/child/sections/orphan.liquid", "<p>orphan</p>\n");

      await waitForOutput(child, /file themes\/child\/sections\/orphan\.liquid not synced because it is not in the specs\.yml file/);
    });

    await t.test("does not synchronize an email file without --emailId", async () => {
      writeFile(dir, "email_themes/child/sections/banner.liquid", "<table></table>\n");

      await waitForOutput(child, /emailId is required for automatic sync/);
    });

    await t.test("reports a deleted file", async () => {
      fs.rmSync(path.join(dir, "themes/child/sections/orphan.liquid"));

      await waitForOutput(child, /file destroyed: themes\/child\/sections\/orphan\.liquid/);
    });
  });

  it("synchronizes the email template given with --emailId", async (t) => {
    const { dir, api } = await startDevelopment(t, {
      args: ["-m", "7"],
      setup: (repo) => {
        writeFile(repo, "email_themes/child/specs.yml", EMAIL_SPECS);
        writeFile(repo, "email_themes/child/sections/banner.liquid", "<table></table>\n");
      }
    });
    const body = "<table><tr><td>{{ \"welcome\" | t }}</td></tr></table>\n";

    const sync = await retryUntil(
      () => writeFile(dir, "email_themes/child/sections/banner.liquid", body),
      () => api.requests.find(r => r.route === EMAIL_INCREMENTAL_SYNC_ROUTE)
    );

    assert.deepEqual(sync.body, {
      element_specs: { filename: "banner", body_url: "https://EVENTMAKER_EMAIL_THEMES/child/sections/banner.liquid", body },
      element_collection: "sections",
      theme: "child"
    });
  });

  it("synchronizes the document template given with --documentId", async (t) => {
    const { dir, api } = await startDevelopment(t, {
      args: ["-d", "9"],
      setup: (repo) => {
        writeFile(repo, "document_themes/child/specs.yml", DOCUMENT_SPECS);
        writeFile(repo, "document_themes/child/sections/title.liquid", "<h1></h1>\n");
      }
    });
    const body = "<h1>{{ guest.first_name }}</h1>\n";

    const sync = await retryUntil(
      () => writeFile(dir, "document_themes/child/sections/title.liquid", body),
      () => api.requests.find(r => r.route === DOCUMENT_INCREMENTAL_SYNC_ROUTE)
    );

    assert.deepEqual(sync.body, {
      element_specs: { filename: "title", body_url: "https://EVENTMAKER_DOCUMENT_THEMES/child/sections/title.liquid", body },
      element_collection: "sections",
      theme: "child"
    });
  });

  it("watches only the folders given with --watchPath", async (t) => {
    const { dir, api } = await startDevelopment(t, { args: ["--watchPath", "themes/child"] });
    const syncedFiles = () => api.requests
      .filter(r => r.route === INCREMENTAL_SYNC_ROUTE)
      .map(r => r.body.element_specs.filename);

    await retryUntil(
      () => writeFile(dir, "themes/child/sections/promo.liquid", `<section>${Date.now()}</section>\n`),
      () => syncedFiles().includes("promo")
    );
    writeFile(dir, "themes/base/snippets/button.liquid", "<a>ignored</a>\n");
    const body = "<section>after the base change</section>\n";
    writeFile(dir, "themes/child/sections/promo.liquid", body);
    await waitFor(() => api.requests.find(r => r.body?.element_specs?.body === body));

    assert.equal(syncedFiles().includes("button"), false);
  });

  it("reads its options from a config file", async (t) => {
    const { dir, api, configArgs } = await prepare(t);
    writeFile(dir, "etm-local-config.json", JSON.stringify({ token: "config-token" }));
    const child = spawnBin("start", [...configArgs, "--config", "./etm-local-config.json"], { cwd: dir });
    t.after(() => stopBin(child));

    await waitForOutput(child, /everything is ready/);

    assert.deepEqual(api.requests[0].query, { auth_token: "config-token" });
  });

  it("switches the event to the theme given with -n and reloads it entirely", async (t) => {
    const { api, localServer } = await startDevelopment(t, { args: ["-n", "base"] });

    assert.deepEqual(api.requests.map(r => [r.route, r.body]), [
      [WEBSITE_ROUTE, null],
      [CHANGE_THEME_ROUTE, { website: { theme_name: "base" } }],
      [FULL_SYNC_ROUTE, { template_project_root: localServer }]
    ]);
  });

  it("reloads the email template entirely with --initialSync and --emailId", async (t) => {
    const { api, localServer } = await startDevelopment(t, { args: ["--initialSync", "-m", "7"] });

    assert.deepEqual(api.requests.map(r => [r.route, r.body]), [
      [WEBSITE_ROUTE, null],
      [EMAIL_FULL_SYNC_ROUTE, { template_project_root: localServer }]
    ]);
  });

  it("reloads the document template entirely with --initialSync and --documentId", async (t) => {
    const { api, localServer } = await startDevelopment(t, { args: ["--initialSync", "-d", "9"] });

    assert.deepEqual(api.requests.map(r => [r.route, r.body]), [
      [WEBSITE_ROUTE, null],
      [DOCUMENT_FULL_SYNC_ROUTE, { template_project_root: localServer }]
    ]);
  });

  [
    {
      name: "the event website cannot be fetched",
      routes: { [WEBSITE_ROUTE]: { status: 500, body: { error: "boom" } } },
      error: /error fetching website {"error":"boom"}/
    },
    {
      name: "the theme cannot be changed",
      args: ["-n", "base"],
      routes: { [CHANGE_THEME_ROUTE]: { status: 403, body: { error: "not your theme" } } },
      error: /unable to change website theme {"error":"not your theme"}/
    },
    {
      name: "the theme cannot be reloaded",
      args: ["--initialSync"],
      routes: { [FULL_SYNC_ROUTE]: { status: 422, body: { error: "invalid theme" } } },
      error: /{"error":"invalid theme"}[\s\S]*error reloading theme/
    },
    {
      name: "the layouts cannot be synchronized",
      routes: { [INCREMENTAL_SYNC_ROUTE]: { status: 422, body: { error: "invalid layout" } } },
      error: /{"error":"invalid layout"}/
    },
    {
      name: "the theme is locked",
      setup: (repo) => writeFile(repo, "themes/child/.locked", "locked"),
      error: /theme child is locked/
    }
  ].forEach(({ name, args = [], routes, setup, error }) => {
    it(`stops when ${name}`, async (t) => {
      const { dir, baseArgs } = await prepare(t, { routes, setup });

      const { code, output } = await runBin("start", [...baseArgs, ...args], { cwd: dir });

      assert.equal(code, 1);
      assert.match(output, error);
      assert.doesNotMatch(output, /everything is ready/);
    });
  });

  it("requires an event id", async (t) => {
    const { dir } = createFixtureRepo(t);
    const api = await startFakeEventmaker(t, ROUTES);

    const { code, output } = await runBin("start", ["-t", "secret-token", "--local", "--eventmakerLocalEndpoint", api.url], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /Missing required argument: eventId/);
    assert.deepEqual(api.requests, []);
  });
});
