import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import {
  effectiveCompatibleStrategies, isStrategySupportedOnHardware, pickLinkedVariant, variantRunsOnHardware,
} from "../../src/lib/command-synthesis.js";
import { CONTEXT_KINDS, hardwareKeyMatches } from "../../src/lib/recipe-context.js";
import { resolveOmniTasks, resolveOmniTaskForHardware } from "../../src/lib/omni-tasks.js";
import { resolveScope, splitOverlay } from "../../src/lib/overlay-merge.js";

const brand = "Huawei";
const keepEntries = (obj, keep) => Object.fromEntries(Object.entries(obj || {}).filter(keep));

function omniMemory(task, hardware) {
  return resolveOmniTaskForHardware(task, hardware).vramMinimumGb;
}

export function ascendVariants(recipe, taxonomy) {
  const tasks = resolveOmniTasks(recipe);
  const declared = Object.entries(recipe.meta?.hardware || {}).filter(([id, status]) =>
    taxonomy.hardware_profiles[id]?.brand === brand && ["supported", "verified"].includes(status)
  );
  return Object.fromEntries(Object.entries(recipe.variants || {}).flatMap(([key, variant]) => {
    const hardware = declared.filter(([id]) => {
      const profile = taxonomy.hardware_profiles[id];
      return variantRunsOnHardware(profile, variant, id) || tasks.some((task) => {
        const memory = omniMemory(task, id);
        if (!(memory > 0)) return false;
        return variantRunsOnHardware(profile, {
          ...variant, hardware_overrides: { ...variant.hardware_overrides, [id]: { vram_minimum_gb: memory } },
        }, id);
      });
    })
      .map(([id]) => id);
    return hardware.length ? [[key, hardware]] : [];
  }));
}

export function projectAscendRecipe(recipe, taxonomy, guideSections) {
  const variants = ascendVariants(recipe, taxonomy);
  const hardware = new Set(Object.values(variants).flat());
  if (!hardware.size) return null;

  const excluded = [...new Set(Object.values(taxonomy.hardware_profiles)
    .map((profile) => profile.brand).filter((name) => name && name !== brand))];
  const { core } = splitOverlay(recipe, { ctx: resolveScope({ brands: excluded }, taxonomy), source: "ascend" });
  const profiles = keepEntries(taxonomy.hardware_profiles, ([id]) => hardware.has(id));
  const scope = resolveScope({ brands: [brand] }, { hardware_profiles: taxonomy.hardware_profiles });
  const keepLayers = (map) => keepEntries(map, ([key]) => key === "default" || scope.isHwKey(key));

  // PD pool modes derive from the global strategy set. Keep that set while
  // evaluating standalone strategy gates against the original Huawei profiles.
  core.compatible_strategies = effectiveCompatibleStrategies(recipe);
  core.strategy_hardware = Object.fromEntries(core.compatible_strategies.flatMap((strategy) => {
    const unavailable = Object.entries(profiles)
      .filter(([id, profile]) => !isStrategySupportedOnHardware(recipe, strategy, profile, id))
      .map(([id]) => [id, "unsupported"]);
    return unavailable.length ? [[strategy, Object.fromEntries(unavailable)]] : [];
  }));

  core.variants = keepEntries(core.variants, ([key]) => Object.hasOwn(variants, key));
  for (const [key, variant] of Object.entries(core.variants)) variant.supported_hardware = variants[key];
  if (core.omni?.tasks) {
    const tasks = resolveOmniTasks(core);
    const fits = (task, id) => {
      const memory = omniMemory(task, id);
      return !memory || memory <= profiles[id].vram_gb;
    };
    const available = new Set(tasks.filter((task) => [...hardware].some((id) => fits(task, id))).map((task) => task.key));
    core.omni.tasks = core.omni.tasks.filter((task) => available.has(task.key ?? task.id));
    for (const variant of Object.values(core.variants)) {
      for (const id of variant.supported_hardware) {
        const memory = tasks.filter((task) => fits(task, id)).map((task) => omniMemory(task, id)).filter((gb) => gb > 0);
        if (!memory.length) continue;
        variant.hardware_overrides ??= {};
        variant.hardware_overrides[id] = { ...variant.hardware_overrides[id], vram_minimum_gb: Math.min(...memory) };
      }
    }
  }
  core.meta.hardware = keepEntries(core.meta.hardware, ([id]) => hardware.has(id));
  core.meta.default_hardware = hardware.has(core.meta.default_hardware) ? core.meta.default_hardware
    : [...hardware].find((id) => core.meta.hardware[id] === "verified") || [...hardware][0];
  core.meta.default_variant = keepEntries(core.meta.default_variant, ([, key]) => Object.hasOwn(core.variants, key));
  core.meta.default_variant.default = pickLinkedVariant(core, null, core.meta.default_hardware, profiles);
  delete core.meta.platforms;
  delete core.meta.performance_headline;
  core.guide = guideSections.filter(Boolean).join("\n\n");

  core.presets = keepEntries(core.presets, ([, preset]) => hardware.has(preset.hardware));
  for (const preset of Object.values(core.presets)) {
    if (preset.variants) preset.variants = preset.variants.filter((key) => variants[key]?.includes(preset.hardware));
  }
  if (core.dependencies) {
    core.dependencies = core.dependencies.flatMap((dep) =>
      !dep.brand || [dep.brand].flat().includes(brand)
        ? [{ ...dep, ...(dep.brand && { brand }) }]
        : []);
  }
  if (core.decode_context_parallel?.sizes && !Array.isArray(core.decode_context_parallel.sizes)) {
    core.decode_context_parallel.sizes = keepLayers(core.decode_context_parallel.sizes);
  }
  const strategyOverrides = core.strategy_overrides || {};
  for (const override of Object.values(strategyOverrides)) {
    if (override.tp && typeof override.tp === "object") override.tp = keepLayers(override.tp);
  }
  for (const role of [strategyOverrides.pd_cluster?.prefill, strategyOverrides.pd_cluster?.decode]) {
    for (const field of ["nodes", "parallelism", "hardware_overrides"]) {
      if (role?.[field] && typeof role[field] === "object") role[field] = keepLayers(role[field]);
    }
  }
  const removedFeatures = new Set();
  for (const [id, feature] of Object.entries(core.features || {})) {
    if (feature.hardware) feature.hardware = keepLayers(feature.hardware);
    for (const [key, mode] of Object.entries(feature.modes || {})) {
      if (!mode.variants) continue;
      mode.variants = mode.variants.filter((id) => Object.hasOwn(core.variants, id));
      if (!mode.variants.length) delete feature.modes[key];
    }
    if (feature.modes && !Object.keys(feature.modes).length) {
      delete core.features[id];
      removedFeatures.add(id);
    } else if (feature.default_mode && !feature.modes?.[feature.default_mode]) {
      feature.default_mode = Object.keys(feature.modes || {})[0];
    }
  }
  const keepFeatures = (list) => list.filter((id) => !removedFeatures.has(id));
  if (core.opt_in_features) core.opt_in_features = keepFeatures(core.opt_in_features);
  for (const [key, list] of Object.entries(core.hardware_opt_in_features || {})) {
    core.hardware_opt_in_features[key] = keepFeatures(list);
  }
  for (const variant of Object.values(core.variants)) {
    if (variant.supported_features) variant.supported_features = keepFeatures(variant.supported_features);
    if (variant.default_modes) variant.default_modes = keepEntries(variant.default_modes, ([id]) => !removedFeatures.has(id));
  }
  for (const kind of CONTEXT_KINDS) {
    if (!core[kind]) continue;
    core[kind] = core[kind].flatMap(({ when, ...entry }) => {
      const hw = when?.hardware?.filter((key) => Object.entries(profiles)
        .some(([id, profile]) => hardwareKeyMatches(key, id, profile)));
      const keys = when?.variants?.filter((key) => Object.hasOwn(core.variants, key));
      const features = when?.features && keepFeatures(when.features);
      if ((when?.hardware?.length && !hw?.length) || (when?.variants?.length && !keys?.length)
        || (when?.features?.length && !features?.length)) return [];
      if (!when) return [entry];
      return [{ ...entry, when: { ...when, ...(hw && { hardware: hw }), ...(keys && { variants: keys }),
        ...(features && { features }) } }];
    });
  }
  return core;
}

export function writeAscendCatalog({ input, output, recipes, taxonomy, overlayDir }) {
  const index = {};
  for (const recipe of recipes) {
    const variants = ascendVariants(recipe, taxonomy);
    if (Object.keys(variants).length) index[recipe.hf_id] = variants;
  }
  if (!output) return { index, recipes, taxonomy };
  if (!Object.keys(index).length) throw new Error("No explicitly supported Ascend recipes in this snapshot");

  const manifest = JSON.parse(readFileSync(path.join(input, "provenance.json"), "utf8"));
  const profiles = keepEntries(taxonomy.hardware_profiles, ([, profile]) => profile.brand === brand);
  const projectedTaxonomy = { ...taxonomy, hardware_profiles: profiles };
  const projectedRecipes = [];
  mkdirSync(output, { recursive: true });
  writeFileSync(path.join(output, "taxonomy.yaml"), yaml.dump(projectedTaxonomy));
  for (const entry of ["strategies", "kv_store"]) {
    const src = path.join(input, entry);
    if (existsSync(src)) cpSync(src, path.join(output, entry), { recursive: true, dereference: true });
  }
  for (const recipe of recipes) {
    if (!index[recipe.hf_id]) continue;
    const { hf_id: id, hf_org, hf_repo, hf_released, source, ...raw } = recipe;
    const file = path.join(overlayDir, "overlays", id + ".yaml");
    const guide = source?.source === "vllm-ascend" ? [raw.guide]
      : existsSync(file) ? Object.values(yaml.load(readFileSync(file, "utf8"))?.guide_sections || {}) : [];
    if (!guide.length) {
      const scoped = splitOverlay(raw, {
        ctx: resolveScope({ brands: [brand] }, taxonomy),
        source: "ascend",
        guideHeading: /\b(?:Ascend|Huawei)\b/i,
      });
      guide.push(...Object.values(scoped.overlay.guide_sections || {}));
    }
    const projected = projectAscendRecipe(raw, taxonomy, guide);
    projectedRecipes.push({ ...projected, hf_id: id, hf_org, hf_repo, hf_released, source });
    if (projected.meta.related_recipes) {
      projected.meta.related_recipes = projected.meta.related_recipes.filter((related) => index[related]);
    }
    const dest = path.join(output, "models", id + ".yaml");
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, yaml.dump(projected, { lineWidth: -1, noRefs: true }));
  }
  manifest.recipes = keepEntries(manifest.recipes, ([id]) => Object.hasOwn(index, id));
  writeFileSync(path.join(output, "provenance.json"), JSON.stringify(manifest));
  return { index, recipes: projectedRecipes, taxonomy: projectedTaxonomy };
}
