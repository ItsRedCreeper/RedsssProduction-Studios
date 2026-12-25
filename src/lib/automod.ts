export type AutomodRule = {
  id: string;
  enabled: boolean;
  keywords: string[];
  action: string;
};

/** NFKC + strip format and default-ignorable fillers so inserts cannot hide a keyword. */
export function normalizeAutomodText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\p{Cf}\u034F\u115F\u1160\u3164\uFFA0\uFE00-\uFE0F]/gu, "")
    .toLowerCase();
}

/** Returns matching keyword if content should be blocked. */
export function findAutomodHit(
  content: string,
  rules: AutomodRule[],
): string | null {
  const haystack = normalizeAutomodText(content);
  for (const rule of rules) {
    if (!rule.enabled || rule.action !== "block") continue;
    for (const raw of rule.keywords) {
      const keyword = normalizeAutomodText(raw.trim());
      if (!keyword) continue;
      if (haystack.includes(keyword)) return raw.trim().toLowerCase();
    }
  }
  return null;
}
