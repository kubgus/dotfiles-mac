// How what the recognizer wrote is compared with what was offered.

const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const FILLERS = new Set(["option", "options", "number", "numbers", "the", "and", "please"]);

/** Lower case, without punctuation. Letters of every language stay. */
export function normalizeWords(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, " ").trim();
}

function toNumber(word: string): number | undefined {
  if (/^\d+$/.test(word)) return Number(word);
  const at = Math.max(NUMBERS.indexOf(word), ORDINALS.indexOf(word));
  return at < 0 ? undefined : at + 1;
}

/** "two", "the second one", "options one and three". Empty if anything else was said. */
function findNumbered(words: string[], count: number): number[] {
  // "the second one" means the second, not the second and the first.
  const hasOrdinal = words.some((word) => ORDINALS.includes(word));
  const rest = words.filter((word) => !FILLERS.has(word) && !(hasOrdinal && word === "one"));
  const numbers = rest.map(toNumber);
  const isValid = numbers.every((n) => n !== undefined && n >= 1 && n <= count);
  return isValid ? numbers.map((n) => (n as number) - 1) : [];
}

/** The indexes of the options that the utterance picks. */
export function matchOptions(utterance: string, options: string[]): number[] {
  const said = normalizeWords(utterance);
  if (!said) return [];
  const names = options.map(normalizeWords);
  const exact = names.indexOf(said);
  if (exact >= 0) return [exact];
  const numbered = findNumbered(said.split(" "), options.length);
  if (numbered.length > 0) return [...new Set(numbered)];
  const starting = names.flatMap((name, i) => (name.startsWith(`${said} `) ? [i] : []));
  return starting.length === 1 ? starting : [];
}
