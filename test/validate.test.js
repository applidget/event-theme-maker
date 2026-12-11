const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createFixtureRepo, readFile, writeFile } = require("./support/fixture_repo");
const { runBin } = require("./support/run_bin");

describe("validate", () => {
  it("passes for every theme of a valid repository", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("validate", [], { cwd: dir });

    assert.equal(code, 0, output);
    assert.match(output, /Validating theme base\n✅ all validations passed/);
    assert.match(output, /Validating theme child\n✅ all validations passed/);
  });

  it("validates only the theme given with -n", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("validate", ["-n", "child"], { cwd: dir });

    assert.equal(code, 0, output);
    assert.match(output, /Validating theme child/);
    assert.doesNotMatch(output, /Validating theme base/);
  });

  it("accepts Eventmaker custom tags and the number_with_precision syntax", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/base/sections/footer.liquid", [
      "{% guest_calendar %}",
      "{% sessions_list %}{{ session.title }}{% endsessions_list %}",
      "{{ product.price | number_with_precision precision: 2 }}"
    ].join("\n"));

    const { code, output } = await runBin("validate", ["-n", "base"], { cwd: dir });

    assert.equal(code, 0, output);
  });

  it("reports liquid that does not parse", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/base/sections/footer.liquid", "{% if guest %}never closed");

    const { code, output } = await runBin("validate", ["-n", "base"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /Failed to parse liquid themes\/base\/sections\/footer\.liquid/);
    assert.match(output, /validation failed/);
  });

  it("reports unknown liquid tags", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/base/sections/footer.liquid", "{% not_an_eventmaker_tag %}");

    const { code, output } = await runBin("validate", ["-n", "base"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /Failed to parse liquid themes\/base\/sections\/footer\.liquid/);
  });

  it("reports a section schema that is not valid JSON", async (t) => {
    const { dir } = createFixtureRepo(t);
    const promo = readFile(dir, "themes/child/sections/promo.liquid");
    writeFile(dir, "themes/child/sections/promo.liquid", promo.replace(`"name": "Promo",`, `"name": "Promo",,`));

    const { code, output } = await runBin("validate", ["-n", "child"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /Invalid JSON themes\/child\/sections\/promo\.liquid/);
  });

  it("reports a section schema that is not a JSON object", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/child/sections/promo.liquid", "<section></section>\n{% schema %}[\"not\", \"an\", \"object\"]{% endschema %}\n");

    const { code, output } = await runBin("validate", ["-n", "child"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /❌ invalid JSON\n/);
  });

  it("reads the theme from a config file", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "etm-config.json", JSON.stringify({ theme: "child" }));

    const { code, output } = await runBin("validate", ["--config", "./etm-config.json"], { cwd: dir });

    assert.equal(code, 0, output);
    assert.match(output, /Validating theme child/);
    assert.doesNotMatch(output, /Validating theme base/);
  });

  it("reads the theme from the ETM_THEME environment variable", async (t) => {
    const { dir } = createFixtureRepo(t);

    const { code, output } = await runBin("validate", [], { cwd: dir, env: { ETM_THEME: "child" } });

    assert.equal(code, 0, output);
    assert.match(output, /Validating theme child/);
    assert.doesNotMatch(output, /Validating theme base/);
  });

  it("reports a file declared in specs.yml that does not exist", async (t) => {
    const { dir } = createFixtureRepo(t);
    fs.rmSync(path.join(dir, "themes/base/snippets/button.liquid"));

    const { code, output } = await runBin("validate", ["-n", "child"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /expect themes\/base\/snippets\/button\.liquid to exists because its defined in the specs\.yml file/);
  });

  it("reports a theme file shadowed by the one taken from another theme", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/child/sections/header.liquid", "<header>child</header>");

    const { code, output } = await runBin("validate", ["-n", "child"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /resource themes\/child\/sections\/header\.liquid exists in the theme folder but is taken from another theme \(base\)/);
  });

  it("reports an element declared twice in specs.yml", async (t) => {
    const { dir } = createFixtureRepo(t);
    const specs = readFile(dir, "themes/child/specs.yml");
    const duplicate = `snippets:\n  - filename: "button"\n    body_url: "https://EVENTMAKER_THEMES/base/snippets/button.liquid"\n`;
    writeFile(dir, "themes/child/specs.yml", specs.replace("snippets:\n", duplicate));

    const { code, output } = await runBin("validate", ["-n", "child"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /button defined multiple times in snippets specs\.yml/);
  });

  it("reports translation keys missing in a locale", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/base/config/translations.json", JSON.stringify({
      fr: { register: "S'inscrire", footer_text: "Tous droits réservés" },
      en: { register: "Register" }
    }));

    const { code, output } = await runBin("validate", ["-n", "base"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /missing translations footer_text for locale en/);
  });

  it("skips locked themes when validating the whole repository", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/child/.locked", "locked");
    writeFile(dir, "themes/child/sections/promo.liquid", "{% if broken %}");

    const { code, output } = await runBin("validate", [], { cwd: dir });

    assert.equal(code, 0, output);
    assert.doesNotMatch(output, /Validating theme child/);
  });

  it("refuses to validate a locked theme given with -n", async (t) => {
    const { dir } = createFixtureRepo(t);
    writeFile(dir, "themes/child/.locked", "locked");

    const { code, output } = await runBin("validate", ["-n", "child"], { cwd: dir });

    assert.equal(code, 1);
    assert.match(output, /theme child is locked/);
  });
});
