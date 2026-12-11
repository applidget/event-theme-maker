const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createFixtureRepo, readFile, writeFile } = require("./support/fixture_repo");
const { runBin } = require("./support/run_bin");

const EXPECTED_SPECS = `key: "fresh"
sections:
  - filename: "header"
    body_url: "https://EVENTMAKER_THEMES/base/sections/header.liquid"
  - filename: "footer"
    body_url: "https://EVENTMAKER_THEMES/base/sections/footer.liquid"
  - filename: "promo"
    body_url: "https://EVENTMAKER_THEMES/child/sections/promo.liquid"
layouts:
  - filename: "theme"
    name: "Default"
    body_url: "https://EVENTMAKER_THEMES/fresh/layouts/theme.liquid"
  - filename: "embed"
    name: "For iframe embedding (page content only)"
    body_url: "https://EVENTMAKER_THEMES/fresh/layouts/embed.liquid"
page_templates:
  - filename: "index"
    name: "Index"
    body_url: "https://EVENTMAKER_THEMES/base/templates/index.liquid"
snippets:
  - filename: "button"
    body_url: "https://EVENTMAKER_THEMES/base/snippets/button.liquid"
config:
  main_settings: "https://EVENTMAKER_THEMES/base/config/main_settings_schema.json"
  presets:
    default:
      fr: "https://EVENTMAKER_THEMES/base/config/presets.fr.json"
      en: "https://EVENTMAKER_THEMES/base/config/presets.en.json"
  translations: "https://EVENTMAKER_THEMES/base/config/translations.json"
  sections_groups: "https://EVENTMAKER_THEMES/base/config/sections-groups.json"
  skin: "default"
pages:
  - name: "My information"
    filename: "me"
    path_name: "me"
    seo_title: ""
    page_template: "index"
    is_private: true
`;

describe("new_theme", () => {
  it("creates a theme that extends the base theme", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("new_theme", ["-n", "fresh", "-b", "child"], { cwd: dir });
    assert.equal(code, 0, output);
    assert.match(output, /Theme fresh is ready/);

    await t.test("writes specs.yml with its own layouts and the base theme elements", () => {
      assert.equal(readFile(dir, "themes/fresh/specs.yml"), EXPECTED_SPECS);
    });

    await t.test("copies the base theme layouts", () => {
      ["theme", "embed"].forEach(layout => {
        assert.equal(
          readFile(dir, `themes/fresh/layouts/${layout}.liquid`),
          readFile(dir, `themes/child/layouts/${layout}.liquid`)
        );
      });
    });

    await t.test("imports the base theme assets", () => {
      assert.equal(readFile(dir, "themes/fresh/assets/css/main.scss"), "@import \"../../../child/assets/css/main\";\n");
      assert.equal(readFile(dir, "themes/fresh/assets/js/main.js"), "import \"../../../child/assets/js/main\";\n");
    });

    await t.test("creates empty liquid folders", () => {
      ["snippets", "sections", "config"].forEach(folder => {
        assert.deepEqual(fs.readdirSync(path.join(dir, "themes/fresh", folder)), [".gitkeep"]);
      });
    });

    await t.test("creates a theme that passes validation", async () => {
      const validation = await runBin("validate", ["-n", "fresh"], { cwd: dir });
      assert.equal(validation.code, 0, validation.output);
    });
  });

  it("copies the base theme package.json under the new name", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/child/package.json", JSON.stringify({ name: "child", dependencies: { "in-view": "^0.6.1" } }));

    const { code, output } = await runBin("new_theme", ["-n", "fresh", "-b", "child"], { cwd: dir });

    assert.equal(code, 0, output);
    assert.deepEqual(JSON.parse(readFile(dir, "themes/fresh/package.json")), { name: "fresh", dependencies: { "in-view": "^0.6.1" } });
  });

  it("refuses a base theme that does not exist", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("new_theme", ["-n", "fresh", "-b", "missing"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /missing does not exist/);
    assert.equal(fs.existsSync(path.join(dir, "themes/fresh")), false);
  });

  it("refuses a name already taken by another theme", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("new_theme", ["-n", "base", "-b", "child"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /base already exists/);
  });
});
