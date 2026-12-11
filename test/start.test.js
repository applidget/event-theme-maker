const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { createFixtureRepo, readFile, writeFile } = require("./support/fixture_repo");
const { spawnBin, waitForOutput, stopBin } = require("./support/run_bin");
const { startFakeEventmaker, waitFor, retryUntil, freePort } = require("./support/fake_servers");

const DEV_SERVER = "http://localhost:9999";
const WEBSITE_ROUTE = "GET /api/v1/events/42/website.json";
const CHANGE_THEME_ROUTE = "PUT /api/v1/events/42/website.json";
const INCREMENTAL_SYNC_ROUTE = "PUT /api/v1/events/42/website/incremental_theme_reload.json";
const FULL_SYNC_ROUTE = "PUT /api/v1/events/42/website/reload_theme.json";
const EMAIL_FULL_SYNC_ROUTE = "PUT /api/v1/events/42/email_templates/7/reload_theme.json";

const ROUTES = {
  [WEBSITE_ROUTE]: { status: 200, body: { theme_name: "child" } },
  [CHANGE_THEME_ROUTE]: { status: 200, body: { theme_name: "base" } },
  [INCREMENTAL_SYNC_ROUTE]: { status: 204 },
  [FULL_SYNC_ROUTE]: { status: 200, body: {} },
  [EMAIL_FULL_SYNC_ROUTE]: { status: 200, body: {} }
};

const startDevelopment = async (t, args = []) => {
  const { dir } = createFixtureRepo(t);
  const api = await startFakeEventmaker(t, ROUTES);
  const port = await freePort();
  const child = spawnBin(
    "start",
    ["-t", "secret-token", "-e", "42", "--local", "--eventmakerLocalEndpoint", api.url, "-p", String(port), ...args],
    { cwd: dir }
  );
  t.after(() => stopBin(child));
  await waitForOutput(child, /everything is ready/);
  return { dir, api, child, localServer: `http://localhost:${port}` };
};

describe("start", () => {
  it("serves the theme of the event and synchronizes its files", async (t) => {
    const { dir, api, child, localServer } = await startDevelopment(t);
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
      assert.match(js, /window\.etmChild\s*=\s*"promo"/);
    });

    await t.test("serves the theme files with the local server as assets host", async () => {
      const response = await fetch(`${localServer}/themes/child/layouts/theme.liquid`);
      const liquid = await response.text();

      assert.equal(response.status, 200);
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      assert.ok(liquid.includes(`href="${localServer}/main.css"`), liquid);
      assert.ok(liquid.includes(`src="${localServer}/main.js"`), liquid);
    });

    await t.test("proxies the compiled assets to the webpack dev server", async () => {
      const css = await fetch(`${localServer}/main.css`);
      const cssBody = await css.text();
      const svgName = cssBody.match(/url\(([^)]+\.svg)\)/)[1];
      const svg = await fetch(`${localServer}/${svgName}`);

      assert.equal(css.headers.get("content-type"), "text/css; charset=utf-8");
      assert.match(cssBody, /\.promo/);
      assert.equal(svg.headers.get("content-type"), "image/svg+xml");
      assert.equal(await svg.text(), readFile(dir, "shared/img/arrow.svg"));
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

    await t.test("does not synchronize specs.yml", async () => {
      writeFile(dir, "themes/child/specs.yml", `${readFile(dir, "themes/child/specs.yml")}\n`);

      await waitForOutput(child, /specs\.yml is not synchronizable/);
    });

    await t.test("does not synchronize a file missing from specs.yml", async () => {
      writeFile(dir, "themes/child/sections/orphan.liquid", "<p>orphan</p>\n");

      await waitForOutput(child, /file themes\/child\/sections\/orphan\.liquid not synced because it is not in the specs\.yml file/);
    });
  });

  it("switches the event to the theme given with -n and reloads it entirely", async (t) => {
    const { api, localServer } = await startDevelopment(t, ["-n", "base"]);

    assert.deepEqual(api.requests.map(r => [r.route, r.body]), [
      [WEBSITE_ROUTE, null],
      [CHANGE_THEME_ROUTE, { website: { theme_name: "base" } }],
      [FULL_SYNC_ROUTE, { template_project_root: localServer }]
    ]);
  });

  it("reloads the email template entirely with --initialSync and --emailId", async (t) => {
    const { api, localServer } = await startDevelopment(t, ["--initialSync", "-m", "7"]);

    assert.deepEqual(api.requests.map(r => [r.route, r.body]), [
      [WEBSITE_ROUTE, null],
      [EMAIL_FULL_SYNC_ROUTE, { template_project_root: localServer }]
    ]);
  });
});
