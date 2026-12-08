import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const read = (file) => readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const versionPattern = /^\d+\.\d+\.\d+(?:[.-]?[A-Za-z][A-Za-z0-9.-]*)?$/;
const refPattern = /^refs\/tags\/recipe-pages\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

const versions = json(".github/pages-versions.json").map(({ version, ref, path: route = version }) => {
  assert.match(version, versionPattern);
  assert.match(ref, refPattern);
  assert.ok(route === version || route === `${version}/ascend`, `Invalid path for ${version}: ${route}`);
  return { version, ref, route };
});
assert.ok(versions.length);
assert.equal(new Set(versions.map(({ version }) => version)).size, versions.length, "Duplicate Pages version");

function* files(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) yield* files(file);
    else yield file;
  }
}

function renderIndex(entries) {
  const links = entries.map(({ version }) =>
    `<li><a href="./${version}/">${version}</a><span>Ascend Recipe snapshot</span></li>`).join("\n");
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ascend-recipe versions</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui,sans-serif; }
  body { margin: 0; }
  main { max-width: 44rem; margin: 4rem auto; padding: 0 1.5rem; }
  header { border-inline-start: 4px solid #c7000b; padding-inline-start: 1rem; }
  header p { margin: 0; }
  h1 { margin: 0 0 .5rem; }
  ul { padding: 0; list-style: none; }
  li { display: flex; flex-wrap: wrap; gap: .6rem 1rem; padding: 1rem 0; border-bottom: 1px solid #8885; }
  a { font-weight: 650; }
</style>
<main>
  <header>
    <h1>ascend-recipe</h1>
    <p>Choose a version of the Huawei Ascend model-serving recipes.</p>
  </header>
  <h2>Versions</h2>
  <ul>${links}</ul>
</main>
</html>
`;
}

const escapeHtml = (value) => value.replace(/[&"<>]/g, (char) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[char]);

function redirect(file, target) {
  if (existsSync(file)) return;
  mkdirSync(path.dirname(file), { recursive: true });
  const escaped = escapeHtml(target);
  const jsTarget = JSON.stringify(target).replaceAll("<", "\\u003c");
  writeFileSync(file, `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Ascend Recipes</title>
<link rel="canonical" href="${escaped}">
<script>location.replace(${jsTarget} + location.search + location.hash);</script>
<meta http-equiv="refresh" content="0; url=${escaped}">
<a href="${escaped}">Open the Ascend recipe</a>
</html>
`);
}

function validateSnapshot(site, version, route) {
  const { view, version: builtVersion, renderer_commit: renderer } = json(path.join(site, "snapshot.json"));
  assert.equal(view, "ascend");
  assert.equal(builtVersion, version);
  assert.match(renderer, /^[0-9a-f]{40}$/);
  const base = `/recipes/${route}/`;
  const home = read(path.join(site, "index.html"));
  assert.ok(home.includes(base + "_next/"));
  assert.ok(!home.includes(">All models</a>"), "The version exposes an all-hardware switch");
  assert.ok(existsSync(path.join(site, "browse", "index.html")));
  json(path.join(site, "sources.lock.json"));
  const profiles = json(path.join(site, "taxonomy.json")).hardware_profiles;
  assert.ok(Object.values(profiles).length);
  assert.ok(Object.values(profiles).every(({ brand }) => brand === "Huawei"));
  const models = json(path.join(site, "search-index.json"));
  assert.ok(models.length, "An Ascend site must contain at least one recipe");
  for (const { hf_id: id } of models) {
    assert.ok(existsSync(path.join(site, id, "index.html")), `Missing model page: ${id}`);
    const model = json(path.join(site, id + ".json"));
    assert.ok(profiles[model.recommended_command?.hardware], `Missing Ascend default: ${id}`);
    for (const preset of Object.values(model.presets || {})) {
      assert.ok(profiles[preset.hardware], `Non-Ascend preset: ${id}`);
      assert.ok(preset.json?.startsWith(base), `Preset URL leaves its version: ${id}`);
      assert.ok(existsSync(path.join(site, preset.json.slice(base.length))), `Missing preset: ${preset.json}`);
    }
  }
  console.log(`${version}: verified ${models.length} Ascend recipes at ${base}`);
}

const [operation, directory = "out"] = process.argv.slice(2);
if (operation === "list") {
  for (const { version, ref, route } of versions) console.log([version, ref, route].join("\t"));
} else if (operation === "assemble") {
  for (const { version, route } of versions) {
    validateSnapshot(path.join(directory, route), version, route);
  }
  writeFileSync(path.join(directory, "index.html"), renderIndex(versions));
  writeFileSync(path.join(directory, ".nojekyll"), "");
  for (const [position, { version, route }] of versions.entries()) {
    const site = path.join(directory, route);
    // The preview originally exposed its Ascend site at /9.99.0/ascend/.
    // Keep it there and redirect old HTML links to the matching Ascend page.
    for (const file of [...files(site)].filter((item) => path.basename(item) === "index.html")) {
      const relative = path.relative(site, file);
      const parent = path.dirname(relative).split(path.sep).join("/");
      const target = `/recipes/${route}/${parent === "." ? "" : parent + "/"}`;
      if (route !== version) redirect(path.join(directory, version, relative), target);
      if (position === 0) redirect(path.join(directory, relative), target);
    }
  }
  const bytes = [...files(directory)].reduce((sum, file) => sum + statSync(file).size, 0);
  assert.ok(bytes <= 1_000_000_000, `The Pages site is ${bytes} bytes and exceeds the 1 GB publishing limit`);
  console.log(`Assembled ${versions.length} version(s), ${bytes} bytes.`);
} else {
  throw new Error("Usage: node scripts/pages-versions.mjs list | assemble [output-directory]");
}
