const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createFixtureRepo, readFile } = require("./support/fixture_repo");
const { runBin } = require("./support/run_bin");
const { startFakeEventmaker, startFakeS3 } = require("./support/fake_servers");

const CREDENTIALS_ROUTE = "GET /api/v1/themes/release_temporary_credentials.json";
const CREDENTIALS = { access_key_id: "AKIDFAKE", secret_access_key: "secret", session_token: "session" };

[
  {
    bin: "release_email",
    theme: "newsletter",
    sourceDir: "email_themes",
    buildDir: "builds-email",
    fakeHost: "EVENTMAKER_EMAIL_THEMES",
    files: ["config/translations.json", "sections/banner.liquid", "specs.yml"],
    specsUrl: "body_url: \"https://cms-assets.eventmaker.io/builds-email/newsletter/sections/banner.liquid\""
  },
  {
    bin: "release_document",
    theme: "badge",
    sourceDir: "document_themes",
    buildDir: "builds-document",
    fakeHost: "EVENTMAKER_DOCUMENT_THEMES",
    files: ["sections/title.liquid", "specs.yml"],
    specsUrl: "body_url: \"https://cms-assets.eventmaker.io/builds-document/badge/sections/title.liquid\""
  }
].forEach(({ bin, theme, sourceDir, buildDir, fakeHost, files, specsUrl }) => {
  describe(bin, () => {
    it(`uploads every file of the ${sourceDir} theme`, async (t) => {
      const { dir } = createFixtureRepo(t);
      const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 200, body: { credentials: CREDENTIALS } } });
      const s3 = await startFakeS3(t);

      const { code, output } = await runBin(
        bin,
        ["-n", theme, "-t", "secret-token", "--local", "--eventmakerLocalEndpoint", api.url],
        { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } }
      );
      assert.equal(code, 0, output);

      const upload = (file) => s3.uploads.find(u => u.key === `${buildDir}/${theme}/${file}`);

      await t.test("fetches release credentials for the theme", () => {
        assert.deepEqual(api.requests.map(r => [r.route, r.query]), [
          [CREDENTIALS_ROUTE, { auth_token: "secret-token", theme_name: theme }]
        ]);
      });

      await t.test("uploads the theme files publicly to the CMS bucket", () => {
        assert.deepEqual(s3.uploads.map(u => u.key).sort(), files.map(f => `${buildDir}/${theme}/${f}`));
        s3.uploads.forEach(u => {
          assert.equal(u.bucket, "eventmaker-io-cms-assets");
          assert.equal(u.acl, "public-read");
        });
      });

      await t.test("points specs.yml to the production host", () => {
        const specs = upload("specs.yml").body.toString();
        assert.ok(specs.includes(specsUrl), specs);
        assert.doesNotMatch(specs, new RegExp(fakeHost));
      });

      await t.test("uploads the liquid files as they are", () => {
        const liquid = files.find(f => f.endsWith(".liquid"));
        assert.equal(upload(liquid).body.toString(), readFile(dir, path.join(sourceDir, theme, liquid)));
      });

      await t.test("removes the build directory and leaves the sources untouched", () => {
        assert.equal(fs.existsSync(path.join(dir, buildDir)), false);
        assert.match(readFile(dir, path.join(sourceDir, theme, "specs.yml")), new RegExp(`https://${fakeHost}/`));
      });
    });

    it("fails without uploading when the credentials are refused", async (t) => {
      const { dir } = createFixtureRepo(t);
      const api = await startFakeEventmaker(t, { [CREDENTIALS_ROUTE]: { status: 403, body: { error: "forbidden" } } });
      const s3 = await startFakeS3(t);

      const { code, output } = await runBin(
        bin,
        ["-n", theme, "-t", "bad-token", "--local", "--eventmakerLocalEndpoint", api.url],
        { cwd: dir, env: { AWS_ENDPOINT_URL_S3: s3.url } }
      );

      assert.equal(code, 1);
      assert.match(output, /error fetching release credentials: {"error":"forbidden"}/);
      assert.deepEqual(s3.uploads, []);
    });
  });
});
