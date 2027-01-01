/**
 * Markdown masked links `[label](https://...)`.
 * Labels may contain `]`; destinations may contain balanced parentheses.
 * Keep this parser aligned with the message renderer.
 */

export type MaskedMarkdownLink = {
  label: string;
  url: string;
  raw: string;
};

export type MaskedMarkdownLinkMatch = MaskedMarkdownLink & {
  start: number;
  destStart: number;
  destEnd: number;
};

export function parseMaskedMarkdownLink(
  slice: string,
): MaskedMarkdownLink | null {
  if (!slice.startsWith("[")) return null;
  const mid = slice.indexOf("](");
  if (mid < 1) return null;
  const label = slice.slice(1, mid);
  const dest = slice.slice(mid + 2);
  if (!/^https?:\/\//i.test(dest)) return null;
  let index = 0;
  let depth = 0;
  while (index < dest.length) {
    const ch = dest[index]!;
    if (/\s/.test(ch)) return null;
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      if (depth === 0) break;
      depth -= 1;
    }
    index += 1;
  }
  if (dest[index] !== ")" || index === 0) return null;
  return {
    label,
    url: dest.slice(0, index),
    raw: slice.slice(0, mid + 2 + index + 1),
  };
}

export function findMaskedMarkdownLinks(
  text: string,
): MaskedMarkdownLinkMatch[] {
  const found: MaskedMarkdownLinkMatch[] = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("[", i);
    if (open < 0) break;
    const parsed = parseMaskedMarkdownLink(text.slice(open));
    if (!parsed) {
      i = open + 1;
      continue;
    }
    const destStart = open + 1 + parsed.label.length + 2;
    found.push({
      ...parsed,
      start: open,
      destStart,
      destEnd: destStart + parsed.url.length,
    });
    i = open + parsed.raw.length;
  }
  return found;
}

function skipCodeSpan(text: string, index: number): number | null {
  if (text.startsWith("```", index)) {
    const close = text.indexOf("```", index + 3);
    return close < 0 ? text.length : close + 3;
  }
  if (text[index] === "`") {
    const close = text.indexOf("`", index + 1);
    return close < 0 ? null : close + 1;
  }
  return null;
}

export function hideMaskedMarkdownDestinations(
  text: string,
  shouldHide: (label: string) => boolean,
  opts?: { replaceEntire?: boolean },
): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const codeEnd = skipCodeSpan(text, i);
    if (codeEnd != null) {
      out += text.slice(i, codeEnd);
      i = codeEnd;
      continue;
    }
    if (text[i] !== "[") {
      out += text[i];
      i += 1;
      continue;
    }
    const parsed = parseMaskedMarkdownLink(text.slice(i));
    if (!parsed) {
      out += "[";
      i += 1;
      continue;
    }
    if (shouldHide(parsed.label)) {
      out += opts?.replaceEntire ? "Spoiler" : `[${parsed.label}](Spoiler)`;
    } else {
      out += parsed.raw;
    }
    i += parsed.raw.length;
  }
  return out;
}
