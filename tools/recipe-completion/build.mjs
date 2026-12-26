/** Completes the shipped recipe bank. See README.md. Usage: node build.mjs <foods.csv> [--check] */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { similar, foods, keep, cutReason, defaultCutReason, observedAt } from './evidence.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const bankPath = path.join(here, '../../apps/web/public/data/recipe-bank.json');
/** The bank as first collected, before completion. */
const sourceCommit = 'd05121f';
const csv = process.argv[2];
if (!csv) throw new Error('Pass the tempo-food-db CSV path.');

const parseLine = (line) => { const out = []; let cell = '', quoted = false; for (const c of line) { if (c === '"') quoted = !quoted; else if (c === ',' && !quoted) { out.push(cell); cell = ''; } else cell += c; } out.push(cell); return out; };
const lines = fs.readFileSync(csv, 'utf8').trim().split('\n');
const head = parseLine(lines[0]);
const table = new Map(lines.slice(1).map((line) => { const cells = parseLine(line); const row = Object.fromEntries(head.map((key, i) => [key, cells[i]])); return [Number(row.id), row]; }));
const per100 = (key) => { const food = foods[key]; if (Array.isArray(food)) return food; const row = table.get(food); if (!row) throw new Error(`No food for ${key}`); return [row.calories, row.protein, row.carbs, row.fat].map(Number); };
const calculate = (grams, servings) => { const total = [0, 0, 0, 0]; for (const [key, amount] of Object.entries(grams)) per100(key).forEach((value, i) => { total[i] += value * amount / 100; }); return total.map((value) => value / servings); };
const round = (value) => Math.round(value);
const nutrition = ([calories, protein, carbs, fat], fiber = null) => ({ calories, protein, carbs, fat, fiber, sugar: null, sodium: null });

const source = JSON.parse(execFileSync('git', ['show', `${sourceCommit}:apps/web/public/data/recipe-bank.json`], { cwd: here, encoding: 'utf8', maxBuffer: 1 << 26 }));
const report = []; const problems = []; const cut = []; const kept = [];
for (const recipe of source.recipes) {
  const key = recipe.id.replace(/^youtube:/, '');
  const plan = keep[key];
  if (!plan) { cut.push({ id: recipe.id, name: recipe.name, reason: cutReason[key] ?? defaultCutReason }); continue; }
  const next = structuredClone(recipe);
  const reported = recipe.reportedNutrition;
  if (plan.fix === 'twoTacos') for (const item of next.ingredients) if (item.quantity !== null) { item.quantity *= 2; item.quantityText = `${item.quantity}${item.unit ?? ''}`; }
  if (plan.fix === 'rollups') {
    next.ingredients = next.ingredients.filter((item) => !/^beef mix/i.test(item.name));
    for (const item of next.ingredients) {
      if (/^protein tortilla$/i.test(item.name)) { item.quantity = 9; item.quantityText = '9'; }
      if (/^low fat grated cheese$/i.test(item.name)) { item.quantity = 180; item.quantityText = '180g'; }
    }
  }
  const like = (plan.like ?? []).map((id) => { if (!similar[id]) throw new Error(`Unknown similar recipe ${id}`); return similar[id]; });
  let basis = 'stated', note = plan.servingWhy ?? '';
  let values;
  const n = recipe.nutrition;
  if (plan.calc) {
    const worked = calculate(plan.calc, plan.s);
    const statedPair = plan.ignoreStated ? null : plan.reported ?? (n.calories !== null && n.protein !== null ? [n.calories, n.protein] : null);
    basis = 'estimated';
    if (statedPair) {
      values = [...statedPair, round(worked[2]), round(worked[3])];
      note = [note, 'The creator states calories and protein. Carbs and fat are worked out from the listed amounts.'].filter(Boolean).join(' ');
      report.push([recipe.name, 'stated', statedPair.join('/'), 'worked', worked.map(round).join('/'), 'atwater', round(values[1] * 4 + values[2] * 4 + values[3] * 9)]);
      const off = Math.abs(values[1] * 4 + values[2] * 4 + values[3] * 9 - values[0]) / values[0];
      if (off > 0.12 || Math.abs(worked[0] - statedPair[0]) / statedPair[0] > 0.15) problems.push(`${recipe.name}: worked ${worked.map(round)} does not agree with stated ${statedPair}`);
    } else {
      values = worked.map(round);
      note = [note, 'Worked out from the listed amounts and checked against the similar recipes.', plan.foodWhy].filter(Boolean).join(' ');
      report.push([recipe.name, 'worked', values.join('/'), 'similar', like.filter((row) => row.calories).map((row) => row.calories).join(', ')]);
    }
  } else if (plan.whole) {
    const r = ['calories', 'protein', 'carbs', 'fat'].map((k) => reported[k] ?? n[k]);
    if (r.some((value) => value === null)) throw new Error(`${recipe.name}: missing stated value`);
    values = r.map((value) => round(value / plan.s));
    if (!note) note = 'The amounts make one portion, so the creator’s numbers are used as they are.';
  } else {
    values = ['calories', 'protein', 'carbs', 'fat'].map((k) => n[k]);
    if (values.some((value) => value === null)) throw new Error(`${recipe.name}: missing stated value`);
    if (plan.scale) values = values.map((value) => round(value * plan.scale));
  }
  next.baseServings = plan.s;
  if (plan.unit) next.servingUnit = plan.unit;
  next.nutrition = nutrition(values, plan.scale || plan.calc || plan.whole ? null : n.fiber);
  next.nutritionBasis = 'per_serving';
  let timeBasis = 'stated';
  if (plan.stated) { if (recipe.prepMinutes === null || recipe.cookMinutes === null) throw new Error(`${recipe.name}: time not stated`); next.waitMinutes = 0; }
  else { [next.prepMinutes, next.cookMinutes, next.waitMinutes] = plan.t; timeBasis = 'estimated'; }
  next.estimates = {
    nutrition: basis, time: timeBasis, note: note || (timeBasis === 'estimated' ? 'Calories and macros are the creator’s.' : 'Calories, macros and time are the creator’s.'),
    observedAt, similar: basis === 'estimated' || timeBasis === 'estimated' ? like : [],
  };
  if (next.estimates.similar.length < 2 && timeBasis === 'estimated') throw new Error(`${recipe.name}: needs two similar recipes`);
  if (next.roles.includes('dinner') && !next.roles.includes('lunch') && !next.roles.includes('breakfast')) next.roles = ['lunch', ...next.roles];
  next.dataGaps = next.dataGaps.filter((gap) => !/(prep|preparation|cook|total|active)[a-z ]*time|servings?|yield|calor|macro|nutrition|protein|carb|\bfat\b/i.test(gap));
  kept.push(next);
}
for (const key of Object.keys(keep)) if (!kept.some((recipe) => recipe.id === key || recipe.id === `youtube:${key}`)) throw new Error(`${key} is not in the source bank`);
if (problems.length) throw new Error(problems.join('\n'));
const output = `${JSON.stringify({ ...source, recipes: kept }, null, 2)}\n`;
const cutOutput = `${JSON.stringify({ observedAt, recipes: cut }, null, 2)}\n`;
const cutPath = path.join(here, 'cut-recipes.json');
if (process.argv.includes('--check')) { if (fs.readFileSync(bankPath, 'utf8') !== output || fs.readFileSync(cutPath, 'utf8') !== cutOutput) throw new Error('The recipe bank is out of date.'); }
else { fs.writeFileSync(bankPath, output); fs.writeFileSync(cutPath, cutOutput); }
for (const row of report) console.log(row.join(' | '));
console.log(`${kept.length} kept, ${cut.length} cut`);
const by = {}; for (const r of kept) for (const role of r.roles) by[role] = (by[role] ?? 0) + 1; console.log(by);
