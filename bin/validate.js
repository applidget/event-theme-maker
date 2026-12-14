#!/usr/bin/env node

const fs = require("fs");

const yargs = require("yargs/yargs");
const { hideBin } = require("yargs/helpers");

const {
  logError,
  logSuccess,
  logFatal,
  log
} = require("../lib/utils/log");

const { isLocked } = require("../lib/utils/lock_file");
const ensureThemeNotLocked = require("../lib/utils/ensure_theme_not_locked");
const liquidIsValid = require("../lib/validations/liquid_is_valid");
const schemasAreValidJson = require("../lib/validations/schemas_are_valid_json");
const specsLinkToExistingResources = require("../lib/validations/specs_link_to_existing_resources");
const specsNoDuplicate = require("../lib/validations/specs_no_duplicate");
const exhaustiveLocales = require("../lib/validations/exhaustive_locales");
const fetchLiquidTags = require("../lib/validations/utils/fetch_liquid_tags");

const { API_ENDPOINT } = require("../lib/constants");

const argv = yargs(hideBin(process.argv))
  .env("ETM")
  .config()
  .options({
    "theme": {
      alias: "n",
      describe : "The name of the theme to validate. If not specified, all themes will be validated (in the themes/ directory)"
    },
    "local": {
      alias: "l",
      describe: "Set to true to read the Liquid tags from Eventmaker running locally on my machine",
      boolean: true,
      default: false
    },
    "eventmakerLocalEndpoint": {
      describe: "When using local=true specify the local endpoint of Eventmaker",
      default: "http://localhost:3000"
    }
  })
  .help("help")
  .wrap(null)
  .argv;

const endpoint = argv.local ? argv.eventmakerLocalEndpoint : API_ENDPOINT;

const themes = () => {
  if (argv.theme) {
    ensureThemeNotLocked(argv.theme);
    return [argv.theme];
  }

  return fs.readdirSync("./themes").filter(t => !isLocked(t));
}

const validate = (theme, liquidTags) => {
  if (!fs.existsSync(`./themes/${theme}`)) {
    logFatal(`theme ${theme} not found`);
  }

  log(`Validating theme ${theme}`);
  const errors = [
    liquidIsValid(theme, liquidTags),
    schemasAreValidJson(theme),
    specsLinkToExistingResources(theme),
    specsNoDuplicate(theme),
    exhaustiveLocales(theme)
  ].flat();

  if (errors.length === 0) {
    logSuccess("all validations passed 👍");
    return;
  }

  errors.forEach(error => {
    logError(error);
  });
  logFatal("validation failed");
}

const themesToValidate = themes();

fetchLiquidTags(endpoint).then(liquidTags => {
  themesToValidate.forEach(theme => validate(theme, liquidTags));
});
