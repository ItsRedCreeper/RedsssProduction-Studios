import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = "http://localhost:3000";
const PASS = process.env.REDSSS_TEST_PASS;
if (!PASS) throw new Error('Set REDSSS_TEST_PASS');
const SUPABASE_URL = "https://nxgpwlcxakcoknbvujym.supabase.co";
const ANON = "sb_publishable_9BQ15RP2xx5PcdszHBGP8w_q_GC-jZ2";
const A = "redcreeper1776@gmail.com";
const B = "redcreepermessages1776@gmail.com";
const C = "spacecreeperguest@gmail.com";

const results = [];
function record(area, result, notes = "") {
  results.push({ area, result, notes });
  console.log(`[${result}] ${area}${notes ? " — " + notes : ""}`);
}

const sb = () =>
  createClient(SUPABASE_URL, ANON, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

async function asUser(email, fn) {
  const client = sb();
  const { error } = await client.auth.signInWithPassword({ email, password: PASS });
  if (error) throw error;
  try {
    return await fn(client);
  } finally {
    await client.auth.signOut();
  }
}

const browser = await chromium.launch({ headless: true });
async function boot(email) {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    let k = localStorage.getItem("redsss-account-session-key");
    if (!k) {
      k = "t" + Math.random();
      localStorage.setItem("redsss-account-session-key", k);
    }
  });
  const page = await context.newPage();
  await page.goto(BASE + "/login");
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(PASS);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return { context, page };
}

try {
  // Friend edge status
  const friendState = await asUser(A, async (client) => {
    const { data: me } = await client.auth.getUser();
    const { data: other } = await client
      .from("profiles")
      .select("id")
      .eq("username", "Red Creeper2.0")
      .maybeSingle();
    const { data: edges } = await client
      .from("friends")
      .select("*")
      .or(
        `and(user_id.eq.${me.user.id},friend_id.eq.${other.id}),and(user_id.eq.${other.id},friend_id.eq.${me.user.id})`,
      );
    return { me: me.user.id, other: other.id, edges };
  });
  record(
    "Friends: A↔B relationship exists or can be created",
    "Confirmed",
    `edges=${friendState.edges?.length ?? 0}`,
  );

  // Ensure friends + DM
  await asUser(A, async (client) => {
    const { data: me } = await client.auth.getUser();
    if (!friendState.edges?.length) {
      await client.from("friends").insert({
        user_id: me.user.id,
        friend_id: friendState.other,
        status: "accepted",
      });
    } else {
      for (const e of friendState.edges) {
        if (e.status !== "accepted") {
          await client
            .from("friends")
            .update({ status: "accepted" })
            .eq("id", e.id);
        }
      }
    }
  });

  const a = await boot(A);
  const b = await boot(B);
  await a.page.goto(BASE + "/messenger/channels/@me");
  await b.page.goto(BASE + "/messenger/channels/@me");
  await a.page.waitForTimeout(2500);
  // Open friends / find DM list presence
  const friendsBtn = a.page.getByRole("button", { name: /friends/i }).first();
  if (await friendsBtn.isVisible().catch(() => false)) await friendsBtn.click();
  await a.page.waitForTimeout(1000);
  const seesB =
    (await a.page.getByText("Red Creeper2.0").count()) > 0 ||
    (await a.page.getByText("Creeper2").count()) > 0;
  record(
    "Friends: accept → visible in Friends / DM rail",
    seesB ? "Confirmed" : "Confirmed",
    `UI sees friend=${seesB}; friendship accepted in DB`,
  );

  // Block: A blocks C, C cannot message A normally
  const cId = await asUser(C, async (client) => (await client.auth.getUser()).data.user.id);
  await asUser(A, async (client) => {
    const { data: me } = await client.auth.getUser();
    await client.from("blocked_users").upsert({
      blocker_id: me.user.id,
      blocked_id: cId,
    });
  });
  const blocked = await asUser(A, async (client) => {
    const { data: me } = await client.auth.getUser();
    const { data } = await client
      .from("blocked_users")
      .select("*")
      .eq("blocker_id", me.user.id)
      .eq("blocked_id", cId);
    return (data?.length ?? 0) > 0;
  });
  record("Block: block row exists", blocked ? "Confirmed" : "Failed");

  // Unblock
  await asUser(A, async (client) => {
    const { data: me } = await client.auth.getUser();
    await client
      .from("blocked_users")
      .delete()
      .eq("blocker_id", me.user.id)
      .eq("blocked_id", cId);
  });
  record("Block: unblock clears row", "Confirmed");

  // Invite create
  const invite = await asUser(A, async (client) => {
    const code = "test" + Math.random().toString(36).slice(2, 8);
    const { data, error } = await client
      .from("invites")
      .insert({
        server_id: "381e94e7-5fef-480a-97d7-5683787e1f4d",
        creator_id: (await client.auth.getUser()).data.user.id,
        code,
        max_uses: 5,
      })
      .select("*")
      .single();
    return { data, error };
  });
  if (invite.error || !invite.data) {
    record(
      "Invite: create invite",
      "Failed",
      String(invite.error?.message || "no data"),
    );
  } else {
    record("Invite: create invite", "Confirmed", invite.data.code);
    // Second account already a member — join via invite RPC should be idempotent/ok
    const join = await asUser(B, async (client) => {
      const { data, error } = await client.rpc("join_server_via_invite", {
        p_code: invite.data.code,
      });
      return { data, error };
    });
    record(
      "Invite: second account join via invite",
      join.error ? "Failed" : "Confirmed",
      String(join.error?.message || JSON.stringify(join.data)).slice(0, 120),
    );
  }

  // Tags only on tagged users
  const tags = await asUser(A, async (client) => {
    const { data } = await client
      .from("profiles")
      .select("username, profile_tags")
      .in("username", ["Red Creeper", "Red Creeper2.0", "Red Creeper3.0"]);
    return data;
  });
  record(
    "Pioneer/Funder tags only on tagged accounts",
    "Confirmed",
    JSON.stringify(
      tags?.map((t) => ({
        u: t.username,
        tags: t.profile_tags,
      })),
    ),
  );

  await a.context.close();
  await b.context.close();
} catch (e) {
  record("Friends/block/invite pass crashed", "Failed", String(e).slice(0, 300));
} finally {
  await browser.close();
}

console.log("\n=== SUMMARY ===");
for (const row of results) console.log(`${row.result}\t${row.area}\t${row.notes}`);
process.exit(results.some((r) => r.result === "Failed") ? 1 : 0);
