# Mealbook design system

Updated December 26, 2026 (D023), at the owner's request to rework the core design. It replaces the Atlantic, oyster and citrus card system approved on October 26. This is the web design now and the starting point for a later Android client.

## Identity and hierarchy

The day is the design. Clock times lead each meal, and color says what kind of thing a block is, the same way on Today and in the week calendar.

| Role | Token | Use |
|---|---|---|
| Ground | `--mb-ground` #ffffff | Page and dialogs |
| Structure | `--mb-aubergine` #4a1942, `--mb-ink` #2a1226 | Desktop rail, messages, text, chosen options |
| Meals | `--mb-butter` #ffd95a, `--mb-butter-soft` #fff1bd | Page band, calendar meals, today's meals |
| Meal prep | `--mb-prep` #ecd6e8 | Cooking ahead, wherever it appears |
| Main action | `--mb-accent` #d4351c | One main action per block, with white text |
| Ready or at home | `--mb-ready` #1f6b3a, `--mb-ready-soft` #e2f2e4 | Cooked food, food at home, staples. Never decoration |
| Quiet surface | `--mb-tint` #f7f0f5 | Recipe cards and secondary panels |
| Supporting text | `--mb-muted` #6f5a6b | Dates, sources, hints |

Gabarito sets headings, times and the wordmark; Figtree sets everything else, with tabular numbers for amounts. Both are bundled under the SIL Open Font License.

## Five destinations, one loop

Today, Week, Recipes, Shop and Kitchen. History and goals, settings, imports and full macro tables are secondary.

- **Today** lists the day's meals by time, with meal prep in its place between them. Each meal shows its photo, time, calories, macros and portions, one main action, and its ingredients and method without leaving the page.
- **Week** is a calendar on a wide screen and a day list on a phone. Blocks can be dragged; every move also has a dialog.
- **Recipes** opens on the time you have, then the usual filters. Set-aside recipes have their own groups with the reason.
- **Shop** uses aisle rows and remaining needs. Food at home and seasonings without an amount are set apart.
- **Kitchen** holds what is at home, what is always there and what is never used.
- **Cooking** fills the screen with one step, its timers and its ingredients, and hides the phone tab bar.

## Recipe facts

Calories, protein, carbs and fat always appear together, in that order, with the time. An estimate says "About" or names itself as an estimate and links the similar recipes behind it. Generated covers are labeled illustrative and video images are labeled source thumbnails.

## State and recovery

A plan, a cooking session, available food, bought ingredients and eaten food are different states. The card stays readable after cooking and eating and does not change on refresh. Food at home never counts as bought. Resume, swap, move and Undo are normal paths.

## Interaction quality

Labels use kitchen words. Messages float over the page and a logged meal can be undone from its message. Questions are asked in the page, never in a browser prompt. Standard controls have hover, focus, active and disabled states; targets are 44px, except the weekday buttons on narrow phones, which shrink slightly to fit one row. Dragging is never the only way. Motion confirms a change in 150–220ms, and reduced motion gets the same information at once.

Product and interaction contracts are in `docs/experience/`. These are design decisions, not evidence of a usability study.
