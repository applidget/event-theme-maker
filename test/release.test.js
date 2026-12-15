const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");

const { createFixtureRepo, createTmpDir, readFile, writeFile } = require("./support/fixture_repo");
const { runBin } = require("./support/run_bin");
const { startFakeEventmaker, startFakeS3 } = require("./support/fake_servers");

const CREDENTIALS_ROUTE = "GET /api/v1/themes/release_temporary_credentials.json";
const CREDENTIALS = { access_key_id: "AKIDFAKE", secret_access_key: "secret", session_token: "session" };

const listFiles = (dir) => {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
};

describe("release", () => {
  it("builds, bundles and uploads a website theme", async (t) => {
    const { dir, rev } = createFixtureRepo(t);
    const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 200, body: { credentials: CREDENTIALS } } });
    const s3 = await startFakeS3(t);

    const { code, output } = await runBin(
      "release",
      ["-n", "child", "-t", "secret-token", "--local", "--eventmakerLocalEndpoint", api.url],
      { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } }
    );
    assert.equal(code, 0, output);
    assert.match(output, /Theme child has been released/);

    const assetsKey = `builds/child/assets-${rev}`;
    const upload = (key) => s3.uploads.find(u => u.key === key);
    const svgUpload = s3.uploads.find(u => u.key.endsWith(".svg"));
    const pngUpload = s3.uploads.find(u => u.key.endsWith(".png"));
    const fontUpload = s3.uploads.find(u => u.key.endsWith(".woff2"));

    await t.test("fetches release credentials for the theme", () => {
      assert.deepEqual(api.requests.map(r => [r.route, r.query]), [
        [CREDENTIALS_ROUTE, { auth_token: "secret-token", theme_name: "child" }]
      ]);
    });

    await t.test("uploads the bundle and the built assets publicly to the CMS bucket", () => {
      assert.deepEqual(s3.uploads.map(u => u.key).sort(), [
        `${assetsKey}/${path.basename(svgUpload.key)}`,
        `${assetsKey}/${path.basename(pngUpload.key)}`,
        `${assetsKey}/${path.basename(fontUpload.key)}`,
        `${assetsKey}/main.css`,
        `${assetsKey}/main.js`,
        `${assetsKey}/main.js.LICENSE.txt`,
        "builds/child/bundle.tar.gz"
      ].sort());
      s3.uploads.forEach(u => {
        assert.equal(u.method, "PUT");
        assert.equal(u.bucket, "eventmaker-io-cms-assets");
        assert.equal(u.acl, "public-read");
      });
    });

    await t.test("sends each file with its content type", () => {
      assert.equal(upload("builds/child/bundle.tar.gz").contentType, "application/gzip");
      assert.equal(upload(`${assetsKey}/main.js`).contentType, "text/javascript");
      assert.equal(upload(`${assetsKey}/main.css`).contentType, "text/css");
      assert.equal(svgUpload.contentType, "image/svg+xml");
      assert.equal(pngUpload.contentType, "image/png");
      assert.equal(fontUpload.contentType, "font/woff2");
    });

    await t.test("bundles the javascript of the theme and the themes it imports", async () => {
      const scriptUrl = `https://cms-assets.eventmaker.io/${assetsKey}/main.js`;
      const context = {
        jQuery: { fn: { jquery: "3.7.1" } },
        etmSettings: { name: "Ada" },
        document: { currentScript: { tagName: "SCRIPT", src: scriptUrl } }
      };
      context.window = context;
      vm.runInNewContext(upload(`${assetsKey}/main.js`).body.toString(), context);

      assert.equal(context.etmChild, "promo");
      assert.equal(context.etmFixture.greeting, "Hello Ada");
      assert.equal(context.etmFixture.ui, "fixture-ui");
      assert.equal(context.etmFixture.jquery, "3.7.1");
      assert.equal(context.etmFixture.countdown, "1:30");
      assert.equal(context.etmFixture.dispatched, "dispatched:ready");
      assert.equal(context.etmFixture.logo, `https://cms-assets.eventmaker.io/${assetsKey}/${path.basename(pngUpload.key)}`);
      assert.equal(await context.etmFixture.loaded, "Ada");
    });

    await t.test("transpiles the theme javascript down to ES5", () => {
      const js = upload(`${assetsKey}/main.js`).body.toString();

      [/etmSettings\?\./, /\?\?/, /\bclass\s*[\w$]*\s*\{/, /#prefix/, /\basync\b/, /`/].forEach(syntax => {
        assert.doesNotMatch(js, syntax);
      });
      [
        /null===\(\w=window\.etmSettings\)\|\|void 0===\w\?void 0:\w\.name/,
        /null!=\w\?\w:"guest"/,
        /new WeakMap/,
        /Cannot call a class as a function/,
        /GeneratorFunction/,
        /"dispatched:"\.concat\(/
      ].forEach(transpiled => assert.match(js, transpiled));
    });

    await t.test("compiles, prefixes and minifies the stylesheets", () => {
      const css = upload(`${assetsKey}/main.css`).body.toString();

      [
        ".ui-widget{font-family:sans-serif}",
        ".u-half{width:50%}",
        ".btn{border-radius:4px;color:#369}",
        ".btn:hover{color:#000}",
        `.hero{background-image:url(${path.basename(svgUpload.key)})}`,
        ".promo{font-weight:700}",
        `@font-face{font-family:Icons;src:url(${path.basename(fontUpload.key)}) format("woff2")}`,
        ".vendor-card{box-shadow:0 0 1px #000}"
      ].forEach(rule => assert.ok(css.includes(rule), `expected ${rule} in ${css}`));
      assert.doesNotMatch(css, /-webkit-border-radius/);
      assert.doesNotMatch(css, /-webkit-box-shadow/);
      assert.doesNotMatch(css, /\/\*/);
      assert.doesNotMatch(css, /\n\s/);
    });

    await t.test("emits the images and fonts referenced by the stylesheets and the javascript", () => {
      assert.equal(svgUpload.body.toString(), readFile(dir, "shared/img/arrow.svg"));
      assert.equal(pngUpload.body.toString(), readFile(dir, "themes/base/assets/img/logo.png"));
      assert.equal(fontUpload.body.toString(), readFile(dir, "themes/base/assets/fonts/icons.woff2"));
    });

    await t.test("bundles the theme files with the files it takes from other themes", () => {
      const extracted = createTmpDir(t);
      fs.writeFileSync(path.join(extracted, "bundle.tar.gz"), upload("builds/child/bundle.tar.gz").body);
      execFileSync("tar", ["-xzf", "bundle.tar.gz"], { cwd: extracted });
      const bundle = path.join(extracted, "bundle");

      assert.deepEqual(listFiles(bundle), [
        "themes/base/config/main_settings_schema.json",
        "themes/base/config/presets.en.json",
        "themes/base/config/presets.fr.json",
        "themes/base/config/sections-groups.json",
        "themes/base/config/translations.json",
        "themes/base/sections/footer.liquid",
        "themes/base/sections/header.liquid",
        "themes/base/snippets/button.liquid",
        "themes/base/templates/index.liquid",
        "themes/child/layouts/embed.liquid",
        "themes/child/layouts/theme.liquid",
        "themes/child/sections/promo.liquid",
        "themes/child/specs.yml"
      ]);
      assert.equal(readFile(bundle, "themes/base/sections/header.liquid"), readFile(dir, "themes/base/sections/header.liquid"));

      ["theme", "embed"].forEach(layout => {
        const liquid = readFile(bundle, `themes/child/layouts/${layout}.liquid`);
        assert.match(liquid, new RegExp(`href="https://cms-assets\\.eventmaker\\.io/${assetsKey}/main\\.css"`));
        assert.match(liquid, new RegExp(`src="https://cms-assets\\.eventmaker\\.io/${assetsKey}/main\\.js"`));
        assert.doesNotMatch(liquid, /localhost:9999/);
      });

      const specs = readFile(bundle, "themes/child/specs.yml");
      assert.match(specs, /body_url: "https:\/\/cms-assets\.eventmaker\.io\/builds\/base\/sections\/header\.liquid"/);
      assert.match(specs, /body_url: "https:\/\/cms-assets\.eventmaker\.io\/builds\/child\/sections\/promo\.liquid"/);
      assert.doesNotMatch(specs, /EVENTMAKER_THEMES/);
    });

    await t.test("leaves the theme sources untouched", () => {
      assert.match(readFile(dir, "themes/child/layouts/theme.liquid"), /http:\/\/localhost:9999\/main\.css/);
      assert.match(readFile(dir, "themes/child/specs.yml"), /https:\/\/EVENTMAKER_THEMES\/child/);
    });
  });

  it("builds when the project's package manager keeps the build tools nested", async (t) => {
    const { dir } = createFixtureRepo(t);
    ["babel-loader", "@babel", "css-loader", "postcss-loader", "resolve-url-loader", "sass-loader", "autoprefixer"]
      .forEach(name => fs.unlinkSync(path.join(dir, "node_modules", name)));
    const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 200, body: { credentials: CREDENTIALS } } });
    const s3 = await startFakeS3(t);

    const { code, output } = await runBin(
      "release",
      ["-n", "child", "-t", "secret-token", "--local", "--eventmakerLocalEndpoint", api.url],
      { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } }
    );

    assert.equal(code, 0, output);
    assert.ok(s3.uploads.some(u => u.key.endsWith("/main.css")));
  });

  it("fails without uploading when the credentials are refused", async (t) => {
    const { dir } = createFixtureRepo(t);
    const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 401, body: { error: "not allowed" } } });
    const s3 = await startFakeS3(t);

    const { code, output } = await runBin(
      "release",
      ["-n", "child", "-t", "bad-token", "--local", "--eventmakerLocalEndpoint", api.url],
      { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } }
    );

    assert.equal(code, 1);
    assert.match(output, /error fetching release credentials: {"error":"not allowed"}/);
    assert.deepEqual(s3.uploads, []);
  });

  it("fails when the stylesheets do not compile", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/child/assets/css/main.scss", ".promo { color: $undefined; }");
    const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 200, body: { credentials: CREDENTIALS } } });
    const s3 = await startFakeS3(t);

    const { code, output } = await runBin(
      "release",
      ["-n", "child", "-t", "secret-token", "--local", "--eventmakerLocalEndpoint", api.url],
      { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } }
    );

    assert.equal(code, 1);
    assert.match(output, /Undefined variable/);
    assert.deepEqual(s3.uploads, []);
  });

  it("fails when S3 refuses an upload", async (t) => {
    const { dir } = createFixtureRepo(t);
    const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 200, body: { credentials: CREDENTIALS } } });
    const s3 = await startFakeS3(t, { denied: true });

    const { code, output } = await runBin(
      "release",
      ["-n", "child", "-t", "secret-token", "--local", "--eventmakerLocalEndpoint", api.url],
      { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } }
    );

    assert.equal(code, 1);
    assert.match(output, /error uploading file:/);
    assert.doesNotMatch(output, /has been released/);
  });

  it("fails outside of a git repository", async (t) => {
    const { dir } = createFixtureRepo(t, { withGit: false });
    const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 200, body: { credentials: CREDENTIALS } } });
    const s3 = await startFakeS3(t);

    const { code, output } = await runBin(
      "release",
      ["-n", "child", "-t", "secret-token", "--local", "--eventmakerLocalEndpoint", api.url],
      { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url, GIT_CEILING_DIRECTORIES: path.dirname(dir) } }
    );

    assert.equal(code, 1);
    assert.match(output, /error getting git revision/);
    assert.deepEqual(s3.uploads, []);
  });

  it("rejects a self-signed certificate unless --insecure is given", async (t) => {
    const { dir } = createFixtureRepo(t);
    const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 200, body: { credentials: CREDENTIALS } } }, { tls: true });
    const s3 = await startFakeS3(t);
    const args = ["-n", "child", "-t", "secret-token", "--local", "--eventmakerLocalEndpoint", api.url];
    const options = { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } };

    const secure = await runBin("release", args, options);
    assert.equal(secure.code, 1);
    assert.match(secure.output, /error fetching release credentials/);
    assert.deepEqual(api.requests, []);

    const insecure = await runBin("release", [...args, "--insecure"], options);
    assert.equal(insecure.code, 0, insecure.output);
    assert.match(insecure.output, /SSL certificate verification is disabled/);
    assert.deepEqual(api.requests.map(r => r.route), [CREDENTIALS_ROUTE]);
  });

  it("reads its options from a config file", async (t) => {
    const { dir } = createFixtureRepo(t);
    const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 200, body: { credentials: CREDENTIALS } } });
    const s3 = await startFakeS3(t);
    writeFile(dir, "etm-local-config.json", JSON.stringify({ token: "config-token", local: true, eventmakerLocalEndpoint: api.url }));

    const { code, output } = await runBin("release", ["-n", "child", "--config", "./etm-local-config.json"], { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } });

    assert.equal(code, 0, output);
    assert.deepEqual(api.requests.map(r => r.query), [{ auth_token: "config-token", theme_name: "child" }]);
  });

  it("reads its options from ETM_ environment variables", async (t) => {
    const { dir } = createFixtureRepo(t);
    const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 200, body: { credentials: CREDENTIALS } } });
    const s3 = await startFakeS3(t);

    const { code, output } = await runBin("release", [], {
      cwd: dir,
      env: {
        AWS_ENDPOINT_URL_S3: s3.url,
        ETM_THEME: "child",
        ETM_TOKEN: "env-token",
        ETM_LOCAL: "true",
        ETM_EVENTMAKER_LOCAL_ENDPOINT: api.url
      }
    });

    assert.equal(code, 0, output);
    assert.deepEqual(api.requests.map(r => r.query), [{ auth_token: "env-token", theme_name: "child" }]);
  });

  it("requires a token", async (t) => {
    const { dir } = createFixtureRepo(t);
    const api = await startFakeEventmaker(t, {});
    const s3 = await startFakeS3(t);

    const { code, output } = await runBin(
      "release",
      ["-n", "child", "--local", "--eventmakerLocalEndpoint", api.url],
      { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } }
    );

    assert.equal(code, 1);
    assert.match(output, /Missing required argument: token/);
    assert.deepEqual(api.requests, []);
  });

  it("refuses to release a locked theme", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/child/.locked", "locked");
    const api = await startFakeEventmaker(t, {});
    const s3 = await startFakeS3(t);

    const { code, output } = await runBin(
      "release",
      ["-n", "child", "-t", "secret-token", "--local", "--eventmakerLocalEndpoint", api.url],
      { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } }
    );

    assert.equal(code, 1);
    assert.match(output, /theme child is locked/);
    assert.deepEqual(api.requests, []);
    assert.deepEqual(s3.uploads, []);
  });
});
