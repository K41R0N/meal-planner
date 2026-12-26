---
title: Make the core loop usable from the foundations - Plan
type: feat
date: 2026-12-26
artifact_contract: ce-unified-plan/v1
product_contract_source: owner request of 2026-12-26, PRODUCT.md, DESIGN.md, docs/experience/interaction-contract.md
execution: code
---

# Make the core loop usable from the foundations - Plan

## Goal Capsule

**Objective:** A person can open Mealbook on a phone, pick a meal, plan a few days, shop from the list and cook with messy hands, without having to learn the app's internal vocabulary.

**Means:** Fix the causes under several screens at once (style cascade, navigation, planner preferences), then rebuild the four working surfaces on top of them. Put a private test build where the owner can review it.

**Authority:** The owner asked on 2026-12-26 for a test deployment, all pending pull requests merged, and iteration with Compound Engineering and Impeccable until the app is usable. Identity stays as approved in `DESIGN.md`; state separation stays as in D003–D006 and D015–D017.

**Stop conditions:** Stop if a change would alter saved history, need a new backup version, invent an amount/time/nutrition value, or publish over the existing public site.

## Evidence: what the baseline walk-through showed

Every screen was driven in a real browser at 412 px and 1280 px on the production build, then read against Impeccable's Operate-mode guidance. Review ran in one context, not as the two isolated reviewers Impeccable's `critique` calls for.

| Finding | Cause |
|---|---|
| Button, tab and navigation text ignores the design system's sizes and weights everywhere | `.mealbook-ui button { font: inherit }` outranks single-class rules such as `.mb-button` |
| Expandable rows are right-aligned | The unused prototype stylesheet still styles every `details summary` |
| Opening a page lands halfway down it; old messages follow the person to the next page | Navigation neither resets scroll nor clears the notice |
| Cooking on a phone: squeezed title, small controls below the text, tab bar still showing, no amounts beside the step | Cooking reuses the page layout |
| A 22-line shopping list is 3,900 px tall and says "Review cupboard quantity" where the recipe says 150 g | Each line spends four rows; the recorded amount is hidden behind review wording |
| One third of proposed recipes have no stated yield (39 of 120 choices in 40 runs), and half of all shopping lines are flagged | The planner treats known and unknown yield alike |
| "Shares salt with another chosen recipe" is the leading reason for a choice | Ingredient overlap counts seasonings |
| "Choose another meal" appears to do nothing on a phone | Choices open below the fold, after two empty panels |
| "57 g" has no label; the finish button is below the dialog's edge | Presentation |
| Ten seed lines read "African American pepper" | Corrupted text in the prepared recipe bank; the ingredient name beside it is "black pepper" |

## Implementation Units

- **U1 Style foundation.** Element defaults move to `:where()`, so component classes always win. The prototype stylesheet and the nine prototype components nothing imports are removed; the import page keeps the rules it uses.
- **U2 Navigation and feedback.** Page changes start at the top and clear stale notices. The notice becomes a fixed message with Undo after logging. Browser `confirm()` is replaced by an in-app dialog.
- **U3 Cook.** One step at a time in large type, the amounts that step mentions beside it, timers offered only from durations written in the step, controls fixed within thumb reach, tab bar hidden, screen kept awake where the browser allows.
- **U4 Shop.** One row per item with its amount on the right, aisles in walking order, unmeasured seasonings folded into "Check your cupboard", got items sink. Recorded amounts that cannot be scaled are shown as written and marked.
- **U5 Week.** Portions, recipes and meals first; cooking times optional and folded. Choices show their picture and one main action; confirming leads to the shopping list. The planner prefers recipes with a stated yield and ignores seasonings when it looks for overlap. Neither is a hard filter.
- **U6 Today, book and history.** No empty panels. Changing the meal opens a searchable chooser. Two-column cards with labelled nutrition and quick meal filters. Day totals fit one panel.
- **U7 Seed text.** Restore "black pepper" in the ten corrupted lines. No amounts or names change.
- **U8 Test build.** `pnpm build:preview` makes a build that can be served from any path without the import API or an offline worker.

## Verification

`pnpm docs:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, EV-03 on phone and desktop, new unit tests for step timers, step ingredients, shopping amounts, planner preferences and seed text, and a second screenshot walk-through at both sizes.
