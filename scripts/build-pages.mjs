import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getAllRecipes } from "../src/lib/recipes.js";
import { selectionMarkdown, selectionUrls } from "../src/lib/recipe-markdown.js";
import { resolveSelection } from "../src/lib/recipe-render.js";
import { loadStrategies } from "../src/lib/strategies.js";
import { loadTaxonomy } from "../src/lib/taxonomy.js";
import { isRemote, loadLock, loadOverrides, loadSources, resolveSourceDir } from "./lib/content-sources.mjs";
import { assembleChannel } from "./assemble-content.mjs";
import { writeAscendCatalog } from "./lib/ascend-catalog.mjs";

const require = createRequire(import.meta.url);
const run = (script, env = process.env) => execFileSync(process.execPath, [script], { stdio: "inherit", env });
const version = process.env.RECIPES_PAGES_VERSION;
const view = process.env.RECIPES_PAGES_VIEW || "all";
const ascendView = view === "ascend";
const catalogPath = version ? `/recipes/${version}` : "/recipes";
const basePath = process.env.NEXT_PUBLIC_RECIPES_BASE_PATH || (ascendView ? `${catalogPath}/ascend` : catalogPath);
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://vllm-ascend.github.io" + basePath;

run("scripts/sync-sources.mjs");
const { channels, defaultChannel } = loadSources();
const channel = process.env.RECIPES_CHANNEL || defaultChannel;
const overrides = loadOverrides();
const lock = loadLock();
const ascend = channels[channel]["vllm-ascend"];
const ascendSource = ascend && isRemote(ascend, "vllm-ascend", overrides) ? lock[channel]?.["vllm-ascend"] : null;
const input = process.env.RECIPES_CONTENT_DIR || assembleChannel(channel, { overrides }).dir;
const strategies = loadStrategies();
const taxonomy = loadTaxonomy();
const recipes = getAllRecipes();

// These handlers inspect the live request. Keep them in the normal Next app,
// but leave them outside the route tree for the duration of static export.
const liveRoutes = ["src/app/api/render/[format]/[org]/[repo]/route.js", "src/app/og/route.js"];
const moved = [];
const stage = ascendView ? mkdtempSync(path.resolve(".content", ".ascend-pages-")) : null;
const originalPublic = stage && path.join(stage, "public");
const scopedContent = stage && path.join(stage, "content");
try {
  const catalog = version || ascendView ? writeAscendCatalog({
    input, recipes, taxonomy,
    output: scopedContent,
    overlayDir: ascendView ? resolveSourceDir(channel, "vllm-ascend", ascend, lock, overrides).dir : null,
  }) : { recipes, taxonomy };

  if (stage) {
    // Next copies every public file. Start the scoped build from tracked assets
    // so an earlier full export cannot leave unrelated JSON under /ascend.
    renameSync("public", originalPublic);
    mkdirSync("public");
    const assets = execFileSync("git", ["ls-files", "-z", "--", "public"], { encoding: "utf8" }).split("\0").filter(Boolean);
    for (const asset of assets) {
      mkdirSync(path.dirname(asset), { recursive: true });
      copyFileSync(path.join(originalPublic, path.relative("public", asset)), asset);
    }
    for (const cache of ["providers", "hf-dates.json"]) {
      const src = path.join(originalPublic, cache);
      if (existsSync(src)) cpSync(src, path.join("public", cache), { recursive: true });
    }
  }

  const env = {
    ...process.env,
    RECIPES_CONTENT_DIR: scopedContent || input,
    RECIPES_PAGES_VIEW: view,
    NEXT_PUBLIC_RECIPES_BASE_PATH: basePath,
    NEXT_PUBLIC_SITE_URL: siteUrl,
  };
  run("scripts/build-recipes-api.mjs", env);
  run("scripts/fetch-provider-logos.mjs", env);
  run("scripts/fetch-hf-dates.mjs", env);

  for (const recipe of catalog.recipes) {
    const query = new URLSearchParams();
    const resolved = resolveSelection(recipe, query, strategies, catalog.taxonomy);
    if (ascendView && (!resolved.rendering || catalog.taxonomy.hardware_profiles[resolved.selection.hardware]?.brand !== "Huawei")) {
      throw new Error(`The default configuration for ${recipe.hf_id} does not render for Ascend`);
    }
    const urls = selectionUrls(siteUrl, recipe.hf_id, query, resolved.selection.hardware);
    writeFileSync(`public/${recipe.hf_id}.md`, selectionMarkdown(recipe, resolved, { strategies, taxonomy: catalog.taxonomy, urls, staticSiteUrl: siteUrl }));
  }

  for (const route of liveRoutes) {
    const disabled = route + ".pages-disabled";
    renameSync(route, disabled);
    moved.push([route, disabled]);
  }
  execFileSync(process.execPath, [require.resolve("next/dist/bin/next"), "build"], {
    stdio: "inherit",
    env: {
      ...env,
      RECIPES_STATIC_EXPORT: "1",
      RECIPES_ASCEND_SOURCE: JSON.stringify(ascendSource ?? null),
      RECIPES_PAGES_CATALOG: version ? JSON.stringify({ view, catalogPath, index: catalog.index }) : "",
    },
  });
} finally {
  for (const [route, disabled] of moved.reverse()) renameSync(disabled, route);
  if (stage) {
    if (existsSync(originalPublic)) {
      rmSync("public", { recursive: true, force: true });
      renameSync(originalPublic, "public");
    }
    rmSync(stage, { recursive: true, force: true });
  }
}

writeFileSync("out/.nojekyll", "");
copyFileSync("sources.lock.json", "out/sources.lock.json");
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const snapshot = { ...(version && { version, view }), renderer_commit: commit, sources: "sources.lock.json" };
writeFileSync("out/snapshot.json", JSON.stringify(snapshot, null, 2) + "\n");
