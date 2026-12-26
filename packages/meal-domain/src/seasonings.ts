/**
 * Seasonings and cooking basics most kitchens already hold. Sharing one of these is not a
 * grocery saving, so the planner does not count it as overlap; the shopping list may fold
 * the ones without a stated amount into a cupboard check. Nothing is ever assumed owned.
 */
const basics = new Set([
  'salt',
  'sea salt',
  'table salt',
  'pepper',
  'black pepper',
  'ground black pepper',
  'white pepper',
  'salt and pepper',
  'salt & pepper',
  'water',
  'tap water',
  'oil',
  'olive oil',
  'vegetable oil',
  'sunflower oil',
  'rapeseed oil',
  'cooking oil',
  'cooking spray',
  'oil spray',
  'olive oil spray',
]);

export const isSeasoning = (name: string, aisle = ''): boolean =>
  aisle === 'spices_herbs' || basics.has(name.trim().toLocaleLowerCase().replace(/\s+/g, ' '));
