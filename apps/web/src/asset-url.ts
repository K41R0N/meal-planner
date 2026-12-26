const base = import.meta.env?.BASE_URL ?? '/';

/** The review build has no server, no service worker and is not served from the site root. */
export const isReviewBuild = import.meta.env?.MODE === 'review';

/** Resolves a public file such as `/images/x.jpg` against the path the app is served from. */
export const assetUrl = (path: string): string =>
  path.startsWith('/') && !path.startsWith('//') ? base + path.slice(1) : path;
