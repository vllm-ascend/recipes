import assert from "node:assert/strict";
import { test } from "node:test";
import { projectAscendRecipe } from "./lib/ascend-catalog.mjs";
import { pickDefaultHardware, pickLinkedVariant } from "../src/lib/command-synthesis.js";

test("the Ascend catalog keeps a usable default and the original Ascend variant and preset IDs", () => {
  const taxonomy = { hardware_profiles: {
    h200: { brand: "NVIDIA", generation: "hopper", vram_gb: 141, gpu_count: 8 },
    ascend_910b: { brand: "Huawei", generation: "npu", vram_gb: 64, gpu_count: 8, restricted: true },
  } };
  const recipe = {
    meta: { default_hardware: "h200", hardware: { h200: "verified", ascend_910b: "supported" } },
    variants: {
      default: { precision: "bf16", vram_minimum_gb: 32, supported_hardware: ["h200"] },
      ascend_w8a8: { precision: "int8", vram_minimum_gb: 20, supported_hardware: ["ascend_910b"] },
    },
    presets: {
      cuda: { hardware: "h200" },
      ascend: { hardware: "ascend_910b", variants: ["ascend_w8a8"] },
    },
    guide: "CUDA setup",
  };
  const projected = projectAscendRecipe(recipe, taxonomy, ["Ascend setup"]);
  const profiles = { ascend_910b: taxonomy.hardware_profiles.ascend_910b };

  assert.deepEqual(Object.keys(projected.meta.hardware), ["ascend_910b"]);
  assert.deepEqual(Object.keys(projected.variants), ["ascend_w8a8"]);
  assert.deepEqual(Object.keys(projected.presets), ["ascend"]);
  assert.equal(projected.guide, "Ascend setup");
  const key = pickLinkedVariant(projected, null, null, profiles);
  assert.equal(key, "ascend_w8a8");
  assert.equal(pickDefaultHardware(profiles, projected.variants[key], projected), "ascend_910b");
  assert.equal(recipe.meta.default_hardware, "h200");
});
