# Recipe completion

Every shipped recipe must have servings, calories, protein, carbs, fat and time (decision D020). This tool turns the bank as first collected (commit `d05121f`) into the shipped `apps/web/public/data/recipe-bank.json`, and lists what it removed in `cut-recipes.json`.

- `evidence.mjs` holds the decisions: similar recipes with their stated numbers, foods used, and why each serving size was chosen.
- `build.mjs` applies them. It stops if an estimate has fewer than two similar recipes, or if the calories worked out from the ingredients are more than 15% away from the calories the creator states.

```sh
node tools/recipe-completion/build.mjs <path to tempolife-foods.csv>
```

The food table is `data/tempolife-foods.csv` from the npm package `tempo-food-db@1.0.0`. Food nutrition data from TempoLife (tempolife.app), CC-BY-4.0. It is not copied into this repository. A few sauces and skinless chicken have no row there; their ordinary per-100 g values are declared in `evidence.mjs`.

## What an estimate means

- Times are the times stated in the method, plus preparation taken from the similar recipes.
- Carbs and fat are worked out from the listed amounts when the creator gives only calories and protein.
- Seven recipes have no usable creator numbers and are worked out completely.
- The similar recipes' figures were read from web search results on 2026-12-26. Their pages were not opened, so check a page before relying on a single figure.

The app labels these values as estimates and links the similar recipes.
