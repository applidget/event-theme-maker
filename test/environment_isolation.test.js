const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");

const { createFixtureRepo } = require("./support/fixture_repo");
const { runBin } = require("./support/run_bin");

const DEVELOPER_ENV = {
  ETM_TOKEN: "developer-token",
  ETM_THEME: "base",
  ETM_LOCAL: "false",
  AWS_ENDPOINT_URL_S3: "http://127.0.0.1:1",
  AWS_ACCESS_KEY_ID: "developer-key",
  AWS_SECRET_ACCESS_KEY: "developer-secret"
};

describe("commands run by the tests", () => {
  const original = {};

  before(() => {
    Object.entries(DEVELOPER_ENV).forEach(([key, value]) => {
      original[key] = process.env[key];
      process.env[key] = value;
    });
  });

  after(() => {
    Object.entries(original).forEach(([key, value]) => {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    });
  });

  it("do not receive the developer ETM_ options", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("release", ["-n", "child"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /Missing required argument: token/);
  });

  it("do not receive the developer theme", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("validate", [], { cwd: dir });

    assert.equal(code, 0, output);
    assert.match(output, /Validating theme base/);
    assert.match(output, /Validating theme child/);
  });

  it("still receive the variables a test passes explicitly", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("validate", [], { cwd: dir, env: { ETM_THEME: "child" } });

    assert.equal(code, 0, output);
    assert.doesNotMatch(output, /Validating theme base/);
  });
});
