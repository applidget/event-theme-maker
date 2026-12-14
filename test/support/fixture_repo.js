const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const FIXTURES = path.join(__dirname, "..", "fixtures");
const ETM_NODE_MODULES = path.join(__dirname, "..", "..", "node_modules");

const GIT_ENV = {
  GIT_AUTHOR_NAME: "etm-test",
  GIT_AUTHOR_EMAIL: "etm-test@example.com",
  GIT_COMMITTER_NAME: "etm-test",
  GIT_COMMITTER_EMAIL: "etm-test@example.com",
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1"
};

const git = (cwd, ...args) => {
  return execFileSync("git", args, { cwd, env: { ...process.env, ...GIT_ENV } }).toString().trim();
};

const createTmpDir = (t, prefix = "etm-test-") => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const installDependencies = (dir) => {
  const nodeModules = path.join(dir, "node_modules");
  fs.cpSync(path.join(FIXTURES, "packages"), nodeModules, { recursive: true });
  fs.readdirSync(ETM_NODE_MODULES)
    .filter(name => !name.startsWith("."))
    .forEach(name => fs.symlinkSync(path.join(ETM_NODE_MODULES, name), path.join(nodeModules, name)));
};

const createFixtureRepo = (t, { withGit = true } = {}) => {
  const dir = createTmpDir(t);
  fs.cpSync(path.join(FIXTURES, "repo"), dir, { recursive: true });
  installDependencies(dir);
  if (!withGit) {
    return { dir };
  }
  git(dir, "init", "--quiet");
  git(dir, "add", ".");
  git(dir, "commit", "--quiet", "--no-gpg-sign", "-m", "fixture");
  return { dir, rev: git(dir, "rev-parse", "--short", "HEAD") };
};

const readFile = (dir, file) => fs.readFileSync(path.join(dir, file), "utf8");

const writeFile = (dir, file, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
};

module.exports = { createFixtureRepo, createTmpDir, readFile, writeFile, git, GIT_ENV };
