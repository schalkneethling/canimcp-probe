/** Pilot spec, section 6: every stored string is capped at 200 characters. */
export const STRING_MAX_CHARACTERS = 200;

/** Characters counted as code points, so an emoji is one, not the two UTF-16 units `length` counts. */
export function characterLength(text: string): number {
  let count = 0;
  for (const _codePoint of text) count += 1;
  return count;
}
