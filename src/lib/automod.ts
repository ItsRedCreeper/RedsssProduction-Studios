import { createClient } from "@/lib/supabase/client";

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
    .replace(
      /[\p{Cf}\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFF8\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu,
      "",
    )
    .toLowerCase();
}

export async function checkServerAutomod(
  serverId: string,
  content: string,
  rules: AutomodRule[],
): Promise<{ hit: boolean; keyword: string | null; error: string | null }> {
  const local = findAutomodHit(content, rules);
  if (local) return { hit: true, keyword: local, error: null };
  if (rules.length > 0) return { hit: false, keyword: null, error: null };
  const { data, error } = await createClient().rpc(
    "check_server_automod" as never,
    {
      p_server_id: serverId,
      p_text: content,
    } as never,
  );
  if (error) return { hit: false, keyword: null, error: error.message };
  return { hit: data === true, keyword: null, error: null };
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
