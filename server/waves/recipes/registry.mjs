const recipes = new Map();

export function registerRecipe(recipe) {
  if (!recipe || typeof recipe.id !== "string" || !recipe.id) {
    throw new Error("Recipe requires a non-empty id");
  }
  if (!Array.isArray(recipe.steps) || recipe.steps.length === 0) {
    throw new Error(`Recipe '${recipe.id}' requires at least one step`);
  }
  for (const step of recipe.steps) {
    if (typeof step.name !== "string" || typeof step.run !== "string" || !step.run.trim()) {
      throw new Error(`Recipe '${recipe.id}' steps require name and run`);
    }
  }
  recipes.set(recipe.id, recipe);
}

export function getRecipe(id) {
  return recipes.get(id) ?? null;
}

export function listRecipes() {
  return [...recipes.values()];
}
