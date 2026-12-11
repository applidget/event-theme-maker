const path = require("node:path");
const { spawn } = require("node:child_process");
const { GIT_ENV } = require("./fixture_repo");

const BIN_DIR = path.join(__dirname, "..", "..", "bin");

const DEVELOPER_ONLY_ENV = /^(ETM|AWS)_/;

const inheritedEnv = () => {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !DEVELOPER_ONLY_ENV.test(key)));
};

const spawnBin = (bin, args, { cwd, env = {} }) => {
  const child = spawn(process.execPath, [path.join(BIN_DIR, `${bin}.js`), ...args], {
    cwd,
    env: { ...inheritedEnv(), ...GIT_ENV, ...env, FORCE_COLOR: "0" }
  });

  child.output = "";
  child.closed = false;
  child.stdout.on("data", chunk => { child.output += chunk; });
  child.stderr.on("data", chunk => { child.output += chunk; });
  child.on("close", () => { child.closed = true; });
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
    const settle = (error) => {
      clearInterval(poll);
      clearTimeout(timer);
      child.off("close", onClose);
      error ? reject(error) : resolve();
    };
    const onClose = (code) => {
      if (!pattern.test(child.output)) {
        settle(new Error(`process exited with ${code} before ${pattern}, output:\n${child.output}`));
      }
    };
    const timer = setTimeout(() => settle(new Error(`timed out waiting for ${pattern}, output:\n${child.output}`)), timeout);
    const poll = setInterval(() => {
      if (pattern.test(child.output)) {
        settle();
      } else if (child.closed) {
        onClose(child.exitCode ?? child.signalCode);
      }
    }, 50);

    child.on("close", onClose);
  });
};

const stopBin = (child) => {
  return new Promise(resolve => {
    if (child.closed) {
      return resolve();
    }
    child.on("close", () => resolve());
    child.kill("SIGTERM");
  });
};

module.exports = { runBin, spawnBin, waitForOutput, stopBin };
