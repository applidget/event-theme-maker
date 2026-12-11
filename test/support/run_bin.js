const path = require("node:path");
const { spawn } = require("node:child_process");
const { GIT_ENV } = require("./fixture_repo");

const BIN_DIR = path.join(__dirname, "..", "..", "bin");

const spawnBin = (bin, args, { cwd, env = {} }) => {
  const child = spawn(process.execPath, [path.join(BIN_DIR, `${bin}.js`), ...args], {
    cwd,
    env: { ...process.env, ...GIT_ENV, ...env, FORCE_COLOR: "0" }
  });

  child.output = "";
  child.stdout.on("data", chunk => { child.output += chunk; });
  child.stderr.on("data", chunk => { child.output += chunk; });
  return child;
};

const runBin = (bin, args, options) => {
  return new Promise((resolve, reject) => {
    const child = spawnBin(bin, args, options);
    child.on("error", reject);
    child.on("close", code => resolve({ code, output: child.output }));
  });
};

const waitForOutput = (child, pattern, timeout = 60000) => {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      clearInterval(poll);
      reject(new Error(`timed out waiting for ${pattern}, output:\n${child.output}`));
    }, timeout);

    const poll = setInterval(() => {
      if (pattern.test(child.output)) {
        clearInterval(poll);
        clearTimeout(timer);
        resolve();
      }
    }, 50);

    child.on("close", code => {
      clearInterval(poll);
      clearTimeout(timer);
      reject(new Error(`process exited with ${code} before ${pattern}, output:\n${child.output}`));
    });
  });
};

const stopBin = (child) => {
  return new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return resolve();
    }
    child.on("close", () => resolve());
    child.kill("SIGTERM");
  });
};

module.exports = { runBin, spawnBin, waitForOutput, stopBin };
