import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { getRecipeByHfId } from "../src/lib/recipes.js";
import { resolveSelection } from "../src/lib/recipe-render.js";
import { loadStrategies } from "../src/lib/strategies.js";
import { loadTaxonomy } from "../src/lib/taxonomy.js";

const model = "Qwen/Qwen3.8-27B";
const recipe = getRecipeByHfId(...model.split("/"));
if (!recipe) throw new Error(`Missing ${model} in the assembled snapshot`);

const strategies = loadStrategies();
const taxonomy = loadTaxonomy();
const cases = [
  { id: "a2-python", label: "A2 · Python preset", hardware: "ascend_910b", preset: "ascend_910b_python" },
  { id: "a2-baseline", label: "A2 · Baseline", hardware: "ascend_910b", preset: "baseline" },
  { id: "a5-baseline", label: "A5 · Baseline", hardware: "ascend_950pr", preset: "baseline" },
];

const outputs = cases.map(({ id, label, hardware, preset }) => {
  const requested = {
    hardware,
    preset,
    variant: "ascend_w8a8",
    strategy: "single_node_tp",
    frontend: "python",
    nodes: "1",
  };
  const query = new URLSearchParams(requested);
  const { selection, rendering } = resolveSelection(recipe, query, strategies, taxonomy);
  const accepted = { ...selection, preset: selection.preset ?? "baseline", nodes: String(selection.nodes) };
  if (!rendering?.argv?.length || !rendering.docker_argv?.length || selection.adjusted?.length ||
      Object.entries(requested).some(([key, value]) => accepted[key] !== value)) {
    throw new Error(`${id}: expected ${query}, got ${JSON.stringify(selection)}`);
  }
  return { id, label, hf_id: model, ...rendering, selection };
});

const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const sources = JSON.parse(readFileSync("sources.lock.json", "utf8"));
const data = { model, commit, sources, cases: outputs };
const embed = JSON.stringify(data).replaceAll("<", "\\u003c");
const template = readFileSync(new URL("./templates/ascend-pages-poc.html", import.meta.url), "utf8");
const out = resolve(process.argv[2] ?? "dist/recipe-pages-poc");
mkdirSync(resolve(out, "cases"), { recursive: true });
writeFileSync(resolve(out, "index.html"), template.replace("/* SNAPSHOT_DATA */", () => embed));
writeFileSync(resolve(out, ".nojekyll"), "");
writeFileSync(resolve(out, "snapshot.json"), JSON.stringify({ model, commit, sources }, null, 2) + "\n");
for (const entry of outputs) {
  writeFileSync(resolve(out, "cases", `${entry.id}.json`), JSON.stringify(entry, null, 2) + "\n");
  console.log(`${entry.id}: ${entry.hardware} / ${entry.variant} / ${entry.preset ?? "baseline"}`);
}
console.log(`Generated ${outputs.length} selectable configurations at ${out}`);
