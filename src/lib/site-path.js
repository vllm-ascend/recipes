export const isStaticRecipeSite = process.env.NEXT_PUBLIC_RECIPES_STATIC === "1";
export const recipeSiteName = isStaticRecipeSite ? "ascend-recipe" : "vLLM Recipes";

// Next Link/router handle basePath themselves. Use this for raw URLs and assets.
export function sitePath(path) {
  return (process.env.NEXT_PUBLIC_RECIPES_BASE_PATH || "") + path;
}
