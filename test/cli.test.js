const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { createFixtureRepo } = require("./support/fixture_repo");
const { runBin } = require("./support/run_bin");

const OPTIONS = {
  start: ["--token", "--eventId", "--initialSync", "--theme", "--port", "--local", "--watchPath", "--eventmakerLocalEndpoint", "--emailId", "--documentId"],
  release: ["--theme", "--token", "--local", "--insecure", "--eventmakerLocalEndpoint"],
  release_email: ["--theme", "--token", "--local", "--eventmakerLocalEndpoint"],
  release_document: ["--theme", "--token", "--local", "--eventmakerLocalEndpoint"],
  validate: ["--theme"],
  new_theme: ["--theme", "--baseTheme"],
  new_repository: ["--baseTheme", "--path"]
};

describe("command line", () => {
  Object.entries(OPTIONS).forEach(([bin, options]) => {
    it(`${bin} --help lists its options`, async (t) => {
      const { dir } = createFixtureRepo(t);

      const { code, output } = await runBin(bin, ["--help"], { cwd: dir });

      assert.equal(code, 0, output);
      options.forEach(option => assert.ok(output.includes(option), `expected ${option} in:\n${output}`));
      assert.match(output, /--config/);
    });
  });
});
