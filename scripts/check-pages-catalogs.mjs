import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const full = process.argv[2];
const scoped = path.join(full, "ascend");
const read = (dir, name) => readFileSync(path.join(dir, name), "utf8");
const json = (dir, name) => JSON.parse(read(dir, name));
const all = json(full, "search-index.json");
const ascend = json(scoped, "search-index.json");
const profiles = json(scoped, "taxonomy.json").hardware_profiles;
const hardware = new Set(Object.keys(profiles));
const isAscend = (id) => hardware.has(id);

assert.ok(ascend.length && ascend.length < all.length);
assert.ok(Object.values(profiles).every((profile) => profile.brand === "Huawei"));
assert.equal(read(full, "sources.lock.json"), read(scoped, "sources.lock.json"));
assert.equal(json(full, "snapshot.json").renderer_commit, json(scoped, "snapshot.json").renderer_commit);
for (const dir of [full, scoped]) {
  const html = read(dir, "index.html");
  assert.ok(html.includes("All models") && html.includes("Ascend only"));
}

const included = new Set(ascend.map((model) => model.hf_id));
for (const { hf_id: id, derived_from: parent } of json(scoped, "models.json")) {
  assert.ok(included.has(parent || id), `Unexpected model in the Ascend API: ${id}`);
}
let presets = 0;
for (const { hf_id: id, meta } of ascend) {
  assert.ok(Object.keys(meta.hardware).length && Object.keys(meta.hardware).every(isAscend));
  const model = json(scoped, `${id}.json`);
  assert.ok(isAscend(model.recommended_command?.hardware), `Non-Ascend default: ${id}`);
  assert.ok(Object.keys(model.recommended_command.by_hardware || {}).every(isAscend));
  assert.ok(Object.values(model.variants).every((variant) =>
    variant.supported_hardware?.length && variant.supported_hardware.every(isAscend)));
  for (const [preset, config] of Object.entries(model.presets || {})) {
    assert.ok(isAscend(config.hardware), `Non-Ascend preset: ${id}/${preset}`);
    const file = `${id}/presets/${preset}.json`;
    // The view changes the catalog, while a qualified preset keeps its worker
    // commands, environment, and topology byte-for-byte at the data level.
    assert.deepEqual(json(scoped, file), json(full, file), `Preset rendering changed: ${file}`);
    presets++;
  }
}
assert.ok(presets > 0);
const fullOnly = all.find((model) => !included.has(model.hf_id));
assert.ok(!existsSync(path.join(scoped, fullOnly.hf_id, "index.html")));
assert.ok(!existsSync(path.join(scoped, fullOnly.hf_id + ".json")));
console.log(`Catalogs verified: ${all.length} full models, ${ascend.length} Ascend models, ${presets} matching Ascend presets.`);
