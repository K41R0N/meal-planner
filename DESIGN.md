# Mealbook design system

Updated December 27, 2026 (D024, D025), at the owner's request: the calendar is the week, no main page is a form, and the brand should not resemble Slack. It replaces the butter, tomato and aubergine system of December 26. This is the web design now and the starting point for a later Android client.

## Identity

Enamel kitchenware: white plates with a cobalt rim, and a cobalt street-sign plaque for the name. One blue does the work, on white. Food photos bring the other colors.

| Role | Token | Use |
|---|---|---|
| Ground | `--mb-ground` #ffffff | Page and dialogs |
| Text and messages | `--mb-ink` #14213a | Text, message bar |
| Brand and main action | `--mb-accent` #1d3fae | Wordmark, one main action per block, a meal to cook |
| Meals | `--mb-meal` #d6e2fb, `--mb-meal-soft` | A meal whose food is already cooked or planned; quiet panels |
| Meal prep | `--mb-prep` #ffdfb8 | Cooking ahead, wherever it appears |
| Ready or at home | `--mb-ready`, `--mb-ready-soft` | Cooked food, food at home, bought items. Never decoration |
| Now | `--mb-now` #d93a1f | Today's column and the current time only |

Archivo sets everything, at its wide width for headings, times and the wordmark, with tabular numbers for amounts. It is bundled under the SIL Open Font License. A recipe without a photo shows an empty enamel plate.

## Five destinations, one loop

Today, Week, Recipes, Shop and Kitchen. A main page shows content first; forms open from it in a sheet, a tab or one input line.

- **Today** opens the next unfinished meal in full and keeps the others to one line each. Above them is at most one next step: shop, look over a draft, or plan the week.
- **Week** is a calendar on every screen. Meals and prep are dragged with a mouse or a held finger, moved with Shift and the arrow keys, or changed in a sheet. Dropping a meal on another swaps them; dropping it on prep cooks it then. Tapping an empty hour sets time aside to cook. Ideas opens recipes to drag in. Household, habits, batches, calendar file and saved weeks are in the Settings tab.
- **Recipes** opens on the time you have. A recipe has three actions: Cook now, Plan it, Shop for it. Planning picks a day and meal from a small calendar.
- **Shop** shows progress, then aisles. When everything is bought, the one action is to put it away in the kitchen.
- **Kitchen** shows the shelves and what they can make. Each shelf takes one line, such as "6 eggs, 500 g mince". Always and never foods have their own tab.
- **Cooking** fills the screen with one step, its timers and its ingredients. Finishing asks how much was made, where it is and how long it took; the rest is folded away.

## Principles used

| Principle | Where it shows |
|---|---|
| Recognition over recall, and fewer things to hold in mind ([NN/g on cognitive load](https://www.nngroup.com/articles/minimize-cognitive-load/)) | Suggestions come from saved habits; the day's calories and protein are totalled; the list says which recipe each item is for |
| Progressive disclosure ([NN/g](https://www.nngroup.com/articles/progressive-disclosure/)) | One open meal on Today, Settings rows, the folded part of the finish dialog |
| Clear grab, clear target, and another way to do it ([NN/g on drag and drop](https://www.nngroup.com/articles/drag-drop/), [Apple](https://developer.apple.com/design/human-interface-guidelines/drag-and-drop)) | The block lifts, the target is outlined, a held finger lifts so a swipe still scrolls; keys and sheets do the same |
| Undo instead of "are you sure?" ([Apple](https://developer.apple.com/design/human-interface-guidelines/undo-and-redo)) | Week, plan and kitchen changes show Undo in the message bar; replacing or deleting the book still asks |
| Design the whole journey, not the screen ([IDEO's Design Kit](https://www.designkit.org/methods.html)) | Each step ends with the next: confirm the week, go shopping, put away, see what to cook |

These were read as search summaries, not full pages, and applied by judgment. No one has tested this design with users.

## Recipe facts

Calories, protein, carbs and fat always appear together, in that order, with the time, wherever a recipe is chosen. The calendar's day headers show calories and protein only. An estimate says "About" or names itself as an estimate and links the similar recipes behind it. Generated covers are labeled illustrative and video images are labeled source thumbnails.

## State and recovery

A plan, a cooking session, available food, bought ingredients and eaten food are different states. The card stays readable after cooking and eating and does not change on refresh. Food at home never counts as bought. Undo works until something else changes the book.

## Interaction quality

Labels use kitchen words. Messages sit at the bottom, above the tab bar and clear of the ideas tray, and at the top while cooking. Questions are asked in the page, never in a browser prompt. Standard controls have hover, focus, active and disabled states; targets are 44px, except the week's arrow buttons, the day buttons in the picker and the weekday buttons on narrow phones. Motion confirms a change in 150–250ms, and reduced motion gets the same information at once.

Product and interaction contracts are in `docs/experience/`. These are design decisions, not evidence of a usability study.
