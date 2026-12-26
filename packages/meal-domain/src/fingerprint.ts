/** Two independent 32-bit string hashes (FNV-1a and a multiplicative variant), as hex. */
const hash64 = (text: string): string => {
  let a = 0x811c9dc5;
  let b = 0x9e3779b1;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x85ebca77);
    b ^= b >>> 13;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
};

/**
 * A compact fingerprint of key-sorted JSON, so property order never changes it and a
 * ledger of large imports stays small. It only compares requests that share an
 * operation ID, which the caller chooses, so a non-cryptographic hash is enough.
 */
export function fingerprint(value: unknown): string {
  const sort = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sort);
    if (input && typeof input === 'object')
      return Object.fromEntries(
        Object.keys(input as Record<string, unknown>)
          .filter((key) => (input as Record<string, unknown>)[key] !== undefined)
          .sort()
          .map((key) => [key, sort((input as Record<string, unknown>)[key])]),
      );
    return input;
  };
  const text = JSON.stringify(sort(value)) ?? 'undefined';
  return `${text.length}:${hash64(text)}`;
}
