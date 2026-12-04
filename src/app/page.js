import { Suspense } from "react";
import { Cpu } from "lucide-react";
import { getAllRecipes } from "@/lib/recipes";
import { RecipeCardGrid } from "@/components/recipes/RecipeCardGrid";
import { toCardEntry } from "@/lib/recipe-utils";
import { isStaticRecipeSite, recipeSiteName, sitePath } from "@/lib/site-path";

export const metadata = {
  // `absolute` bypasses the layout's `%s | vLLM Recipes` template — without it
  // the homepage would render "vLLM Recipes | vLLM Recipes".
  title: { absolute: isStaticRecipeSite ? recipeSiteName : "vLLM Recipes — Deploy any model on any hardware with vLLM" },
  description: isStaticRecipeSite
    ? "Model deployment recipes and interactive serving commands for Huawei Ascend."
    : "How do I run model X on hardware Y? Pick a model, get a working vllm serve command.",
};

function AscendHomeHeader() {
  const source = JSON.parse(process.env.RECIPES_ASCEND_SOURCE || "null");
  const version = process.env.RECIPES_PAGES_VERSION;

  return (
    <header className="mb-6 rounded-xl border border-border border-l-4 border-l-ascend-red bg-card px-4 py-5 sm:px-6">
      <p className="mb-2 inline-flex items-center gap-2 text-sm font-semibold text-ascend-red">
        <Cpu size={16} aria-hidden="true" />
        Huawei Ascend
      </p>
      <h1 className="mb-2 text-2xl font-bold tracking-tight sm:text-3xl">{recipeSiteName}</h1>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Choose a model, hardware and preset to generate a vLLM serving command for Ascend NPUs.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
        {version && <span>Recipe snapshot <strong className="text-foreground">{version}</strong></span>}
        {source && (
          <span>
            Built from <strong className="text-foreground">vLLM Ascend</strong>
            {source.release_context ? ` ${source.release_context}` : ""}{" · "}
            <a
              className="font-mono font-medium text-ascend-red hover:underline"
              href={`https://github.com/${source.repo}/commit/${source.sha}`}
            >
              {source.ref}@{source.sha.slice(0, 8)}
            </a>
          </span>
        )}
        <a className="font-medium text-ascend-red hover:underline" href={sitePath("/sources.lock.json")}>Source lock</a>
      </div>
    </header>
  );
}

export default async function HomePage() {
  const recipes = getAllRecipes().map(toCardEntry);

  return (
    <main className="max-w-[1480px] mx-auto px-4 sm:px-6 py-8">
      {/* ── Hero ── */}
      {isStaticRecipeSite ? (
        <AscendHomeHeader />
      ) : (
        <header className="mb-6">
          {/* Visible H1: crawlers (Googlebot, GPTBot, ClaudeBot, PerplexityBot)
              weight a single, semantically prominent headline. The previous
              `sr-only` H1 satisfied screen readers but gave search engines no
              visible page-topic signal. */}
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mb-2">
            vLLM Recipes
          </h1>
          <p className="text-sm text-muted-foreground max-w-3xl">
            Pick a model, adjust for your GPUs, copy the <code className="font-mono text-[12px] bg-muted/50 px-1 py-0.5 rounded">vllm serve</code> line that runs.{" "}
            Community-maintained recipes for NVIDIA H100/H200/B200/B300, Grace-Blackwell, and AMD MI300X/MI325X/MI355X.{" "}
            <a
              href="https://vllm.ai/#compatibility"
              target="_blank"
              rel="noopener noreferrer"
              className="text-vllm-blue hover:underline"
            >
              Full vLLM compatibility →
            </a>
          </p>
        </header>
      )}

      {/* ── Recipe catalog ── */}
      <Suspense fallback={<div className="text-sm text-muted-foreground py-8">Loading...</div>}>
        <RecipeCardGrid recipes={recipes} />
      </Suspense>
    </main>
  );
}
