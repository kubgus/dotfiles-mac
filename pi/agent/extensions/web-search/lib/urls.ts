const URL_IN_TEXT = /https?:\/\/[^\s<>"'`]+/gi;

export function toHref(raw: string): string | undefined {
  return URL.canParse(raw) ? new URL(raw).href : undefined;
}

export function findUrls(text: string): string[] {
  return [...text.matchAll(URL_IN_TEXT)]
    .map((m) => toHref(m[0].replace(/[.,;:!?)\]]+$/, "")))
    .filter((href) => href !== undefined);
}
