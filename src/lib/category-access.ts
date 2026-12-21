import { createClient } from "@/lib/supabase/client";

/** Category ids the signed-in member can rename, delete, or place channels into. */
export async function loadFullyManageableCategoryIds(
  serverId: string,
): Promise<Set<string>> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc(
    "list_fully_manageable_category_ids",
    { p_server_id: serverId },
  );
  if (error || !data) return new Set();
  return new Set(data);
}
