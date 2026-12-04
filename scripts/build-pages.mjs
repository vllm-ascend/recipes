import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { copyFileSync, renameSync, writeFileSync } from "node:fs";
import { getAllRecipes } from "../src/lib/recipes.js";
import { selectionMarkdown, selectionUrls } from "../src/lib/recipe-markdown.js";
import { resolveSelection } from "../src/lib/recipe-render.js";
import { loadStrategies } from "../src/lib/strategies.js";
import { loadTaxonomy } from "../src/lib/taxonomy.js";
import { isRemote, loadLock, loadOverrides, loadSources } from "./lib/content-sources.mjs";

const require = createRequire(import.meta.url);
const run = (script, env = process.env) => execFileSync(process.execPath, [script], { stdio: "inherit", env });
const version = process.env.RECIPES_PAGES_VERSION;
const basePath = process.env.NEXT_PUBLIC_RECIPES_BASE_PATH || (version ? `/recipes/${version}` : "/recipes");
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://vllm-ascend.github.io" + basePath;

run("scripts/sync-sources.mjs");
run("scripts/build-recipes-api.mjs", { ...process.env, NEXT_PUBLIC_RECIPES_BASE_PATH: basePath });
run("scripts/fetch-provider-logos.mjs");
run("scripts/fetch-hf-dates.mjs");

const { channels, defaultChannel } = loadSources();
const channel = process.env.RECIPES_CHANNEL || defaultChannel;
const ascend = channels[channel]["vllm-ascend"];
const ascendSource = ascend && isRemote(ascend, "vllm-ascend", loadOverrides())
  ? loadLock()[channel]?.["vllm-ascend"]
  : null;
const strategies = loadStrategies();
const taxonomy = loadTaxonomy();
for (const recipe of getAllRecipes()) {
  const query = new URLSearchParams();
  const resolved = resolveSelection(recipe, query, strategies, taxonomy);
  const urls = selectionUrls(siteUrl, recipe.hf_id, query, resolved.selection.hardware);
  writeFileSync(`public/${recipe.hf_id}.md`, selectionMarkdown(recipe, resolved, { strategies, taxonomy, urls, staticSiteUrl: siteUrl }));
}

// These handlers inspect the live request. Keep them in the normal Next app,
// but leave them outside the route tree for the duration of static export.
const liveRoutes = ["src/app/api/render/[format]/[org]/[repo]/route.js", "src/app/og/route.js"];
const moved = [];
try {
  for (const route of liveRoutes) {
    const disabled = route + ".pages-disabled";
    renameSync(route, disabled);
    moved.push([route, disabled]);
  }
  execFileSync(process.execPath, [require.resolve("next/dist/bin/next"), "build"], {
    stdio: "inherit",
    env: {
      ...process.env,
      RECIPES_STATIC_EXPORT: "1",
      RECIPES_ASCEND_SOURCE: JSON.stringify(ascendSource ?? null),
      NEXT_PUBLIC_RECIPES_BASE_PATH: basePath,
      NEXT_PUBLIC_SITE_URL: siteUrl,
    },
  });
} finally {
  for (const [route, disabled] of moved.reverse()) renameSync(disabled, route);
}

writeFileSync("out/.nojekyll", "");
copyFileSync("sources.lock.json", "out/sources.lock.json");
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const snapshot = { ...(version && { version }), renderer_commit: commit, sources: "sources.lock.json" };
writeFileSync("out/snapshot.json", JSON.stringify(snapshot, null, 2) + "\n");
