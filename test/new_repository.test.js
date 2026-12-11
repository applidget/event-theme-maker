const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createFixtureRepo, createTmpDir, readFile, writeFile, git } = require("./support/fixture_repo");
const { runBin } = require("./support/run_bin");
const { version } = require("../package.json");

describe("new_repository", () => {
  it("creates a customer repository from a base theme", async (t) => {
    const { dir } = createFixtureRepo(t);
    const target = path.join(createTmpDir(t), "customer-themes");

    const { code, output } = await runBin("new_repository", ["-b", "base", "-p", target], { cwd: dir });
    assert.equal(code, 0, output);
    assert.match(output, /New customer repository created/);

    await t.test("sets the repository name and the ETM version in package.json", () => {
      const packageJson = JSON.parse(readFile(target, "package.json"));
      assert.equal(packageJson.name, "customer-themes");
      assert.equal(packageJson.devDependencies["event-theme-maker"], `^${version}`);
    });

    await t.test("copies the template files", () => {
      assert.equal(readFile(target, ".gitignore"), readFile(path.join(__dirname, "../lib/new_repository/template"), "gitignore"));
      assert.ok(fs.existsSync(path.join(target, "README.md")));
      assert.ok(fs.existsSync(path.join(target, "docs/theming.md")));
      assert.equal(fs.existsSync(path.join(target, "gitignore")), false);
    });

    await t.test("copies the base theme files declared in specs.yml with its assets", () => {
      [
        "themes/base/specs.yml",
        "themes/base/layouts/theme.liquid",
        "themes/base/sections/header.liquid",
        "themes/base/snippets/button.liquid",
        "themes/base/templates/index.liquid",
        "themes/base/config/translations.json",
        "themes/base/assets/css/main.scss",
        "themes/base/assets/js/main.js",
        "shared/img/arrow.svg"
      ].forEach(file => assert.equal(readFile(target, file), readFile(dir, file), file));
      assert.equal(fs.existsSync(path.join(target, "themes/child")), false);
    });

    await t.test("locks the base theme", () => {
      assert.match(readFile(target, "themes/base/.locked"), /This theme should not be used/);
    });

    await t.test("commits everything in a new git repository", () => {
      assert.equal(git(target, "log", "--format=%s"), "initial commit");
      assert.equal(git(target, "status", "--porcelain"), "");
    });
  });

  it("merges the base theme dependencies into package.json", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/base/package.json", JSON.stringify({ dependencies: { "in-view": "^0.6.1" } }));
    writeFile(dir, "package.json", JSON.stringify({ dependencies: { "jquery-ui": "^1.14.2" } }));
    const target = path.join(createTmpDir(t), "customer-themes");

    const { code, output } = await runBin("new_repository", ["-b", "base", "-p", target], { cwd: dir });

    assert.equal(code, 0, output);
    assert.deepEqual(JSON.parse(readFile(target, "package.json")).dependencies, { "in-view": "^0.6.1", "jquery-ui": "^1.14.2" });
  });

  it("updates an existing repository without committing", async (t) => {
    const { dir } = createFixtureRepo(t);
    const target = path.join(createTmpDir(t), "customer-themes");
    await runBin("new_repository", ["-b", "base", "-p", target], { cwd: dir });
    writeFile(dir, "themes/base/sections/header.liquid", "<header>updated</header>");

    const { code, output } = await runBin("new_repository", ["-b", "base", "-p", target], { cwd: dir });

    assert.equal(code, 0, output);
    assert.match(output, /Repository updated/);
    assert.equal(readFile(target, "themes/base/sections/header.liquid"), "<header>updated</header>");
    assert.equal(git(target, "log", "--format=%s"), "initial commit");
  });

  it("creates a repository from a themes repository without shared assets", async (t) => {
    const { dir } = createFixtureRepo(t);
    fs.rmSync(path.join(dir, "shared"), { recursive: true });
    const target = path.join(createTmpDir(t), "customer-themes");

    const { code, output } = await runBin("new_repository", ["-b", "base", "-p", target], { cwd: dir });

    assert.equal(code, 0, output);
    assert.equal(fs.existsSync(path.join(target, "shared")), false);
    assert.ok(fs.existsSync(path.join(target, "themes/base/specs.yml")));
  });

  it("refuses a path inside the current directory", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("new_repository", ["-b", "base", "-p", path.join(dir, "nested")], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /Please specify a path outside of your current working directory/);
  });

  it("refuses a base theme that does not exist", async (t) => {
    const { dir } = createFixtureRepo(t);
    const target = path.join(createTmpDir(t), "customer-themes");

    const { code, output } = await runBin("new_repository", ["-b", "missing", "-p", target], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /missing do not exists/);
  });
});
