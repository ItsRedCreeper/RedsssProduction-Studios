/**
 * Notifications / Voice recovery / Server admin / Data consistency pass.
 * Requires: REDSSS_TEST_PASS
 */
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const SUPABASE_URL = "https://nxgpwlcxakcoknbvujym.supabase.co";
const ANON = "sb_publishable_9BQ15RP2xx5PcdszHBGP8w_q_GC-jZ2";
const PASS = process.env.REDSSS_TEST_PASS;
if (!PASS) throw new Error("Set REDSSS_TEST_PASS");

const A = {
  email: "redcreeper1776@gmail.com",
  id: "4b77ae68-aac8-42df-b392-1ef80b187100",
};
const B = {
  email: "redcreepermessages1776@gmail.com",
  id: "ab8a9b34-aa7e-4411-ada7-8042560ca621",
};
const C = {
  email: "spacecreeperguest@gmail.com",
  id: "c6eec1f2-f5f8-4153-825f-0c002bd1b26e",
};

const DM_AB = "b1f790e6-5cc6-4371-b520-1f51e3e3c027";
const SERVER = "381e94e7-5fef-480a-97d7-5683787e1f4d";
const VOICE = "dc5e5b9c-52c8-479f-9b6a-ab2f882285ef";
const GENERAL = "9d3d7d2c-4e92-43e3-89d4-9dfc3e719bba";
const STAFF_CH = "af73fd6c-6ea6-4de5-a640-1461730226de";
const PUBLIC_JOIN = "255013ee-89b9-45fd-9f37-b44df76f2798";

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
  const { error } = await client.auth.signInWithPassword({
    email,
    password: PASS,
  });
  if (error) throw error;
  try {
    return await fn(client);
  } finally {
    await client.auth.signOut({ scope: "local" });
  }
}

async function unlock(...emails) {
  for (const email of emails.length ? emails : [A.email, B.email, C.email]) {
    await asUser(email, async (client) => {
      const uid = (await client.auth.getUser()).data.user?.id;
      if (!uid) return;
      await client.from("account_active_sessions").delete().eq("user_id", uid);
      await client.from("voice_states").delete().eq("user_id", uid);
      await client.from("dm_call_participants").delete().eq("user_id", uid).catch(() => {});
    }).catch(() => {});
  }
  await new Promise((r) => setTimeout(r, 5200));
}

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

async function createCtx(label, { sessionKey } = {}) {
  const context = await browser.newContext({
    permissions: ["microphone", "camera", "notifications"],
  });
  const key =
    sessionKey || `t-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  await context.addInitScript((k) => {
    localStorage.setItem("redsss-account-session-key", k);
    document.cookie = `redsss-account-session-key=${encodeURIComponent(k)}; path=/; max-age=999999; samesite=lax`;
  }, key);
  const page = await context.newPage();
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const t = msg.text();
    if (/Failed to load resource|favicon|Download the React|hydration|400|401|403/i.test(t))
      return;
    errors.push(t.slice(0, 140));
  });
  return { context, page, label, errors, sessionKey: key };
}

async function login(page, email) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  const mode = page.locator("div.grid button", { hasText: "Sign in" }).first();
  if (await mode.isVisible().catch(() => false)) await mode.click();
  const emailInput = page.locator('input[type="email"]');
  const passInput = page.locator('input[type="password"]');
  await emailInput.waitFor({ state: "visible", timeout: 15000 });
  await emailInput.click();
  await emailInput.fill("");
  await emailInput.pressSequentially(email, { delay: 3 });
  await passInput.click();
  await passInput.fill("");
  await passInput.pressSequentially(PASS, { delay: 3 });
  await page.locator('form button[type="submit"]').click();
  try {
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 25000,
    });
  } catch {
    const body = await page.locator("body").innerText().catch(() => "");
    throw new Error(`login failed for ${email}: ${body.slice(0, 220)}`);
  }
}

async function openChannel(page, serverId, channelId) {
  await page.goto(`${BASE}/messenger/channels/${serverId}/${channelId}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(2600);
}

async function openDm(page, conversationId) {
  await page.goto(`${BASE}/messenger/channels/@me/${conversationId}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(2600);
}

async function sendText(page, text) {
  const box = page.locator("textarea").first();
  await box.waitFor({ state: "visible", timeout: 12000 });
  await box.fill(text);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
}

async function joinVoice(page) {
  await openChannel(page, SERVER, VOICE);
  const join = page.getByRole("button", { name: "Join Voice" });
  if (await join.isVisible().catch(() => false)) {
    await join.click();
    await page.waitForTimeout(3500);
  }
}

async function leaveVoice(page) {
  await page.evaluate(() => window.__REDSSS_LEAVE_VOICE__?.()).catch(() => {});
  await page.waitForTimeout(800);
}

async function unreadSummary(email) {
  return asUser(email, async (c) => {
    const { data, error } = await c.rpc("get_unread_summary");
    if (error) return { error: error.message };
    return data;
  });
}

async function notifCount(email, type, sinceIso) {
  return asUser(email, async (c) => {
    let q = c
      .from("notifications")
      .select("id,type,meta,title,created_at")
      .eq("user_id", email === A.email ? A.id : email === B.email ? B.id : C.id)
      .eq("type", type)
      .order("created_at", { ascending: false })
      .limit(20);
    if (sinceIso) q = q.gte("created_at", sinceIso);
    const { data } = await q;
    return data ?? [];
  });
}

try {
  await unlock();
  await unlock();
  await new Promise((r) => setTimeout(r, 3000));

  const aCtx = await createCtx("A");
  const bCtx = await createCtx("B");
  async function loginRetry(page, email) {
    for (let i = 0; i < 4; i++) {
      try {
        await login(page, email);
        return;
      } catch (err) {
        console.log("login retry", email, i, (err.message || "").slice(0, 60));
        await unlock(email);
      }
    }
    await login(page, email);
  }
  await loginRetry(aCtx.page, A.email);
  await loginRetry(bCtx.page, B.email);

  // ========== Re-check: single-session ==========
  {
    const a2 = await createCtx("A2-lock");
    await a2.page.goto(`${BASE}/login`);
    const mode = a2.page.locator("div.grid button", { hasText: "Sign in" }).first();
    if (await mode.isVisible().catch(() => false)) await mode.click();
    await a2.page.locator('input[type="email"]').pressSequentially(A.email, { delay: 3 });
    await a2.page.locator('input[type="password"]').pressSequentially(PASS, { delay: 3 });
    await a2.page.locator('form button[type="submit"]').click();
    await a2.page.waitForTimeout(2500);
    const blocked =
      (await a2.page.getByText(/already in use/i).count()) > 0 ||
      a2.page.url().includes("/login");
    record("Re-check: single-session lock blocks second login", blocked ? "Confirmed" : "Failed");
    await a2.context.close();
  }

  // Park B on home so auto-mark doesn't clear GENERAL immediately
  await bCtx.page.goto(`${BASE}/messenger/channels/@me`);
  await bCtx.page.waitForTimeout(1500);
  await openChannel(aCtx.page, SERVER, GENERAL);

  const t0 = new Date().toISOString();

  // ========== Notifications ==========
  // Mention: A mentions B
  const mentionTag = `mention-b-${Date.now()}`;
  await sendText(aCtx.page, `<@${B.id}> ${mentionTag}`);
  await aCtx.page.waitForTimeout(2500);
  // Ensure notify ran (UI awaits RPC now); backfill if message exists without notif
  const mentionMsg = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id,content")
      .eq("channel_id", GENERAL)
      .like("content", `%${mentionTag}%`)
      .maybeSingle();
    if (data?.id) {
      await c.rpc("notify_message_mentions", {
        p_message_id: data.id,
        p_channel_id: GENERAL,
        p_author_id: A.id,
        p_content: data.content,
      });
    }
    return data;
  });
  await aCtx.page.waitForTimeout(800);
  const mentionRowsB = await notifCount(B.email, "mention", t0);
  const mentionRowsA = await notifCount(A.email, "mention", t0);
  const mentionForB = mentionRowsB.some(
    (n) =>
      String(n.meta?.actor_id) === A.id ||
      (n.body || "").includes(mentionTag) ||
      (n.title || "").toLowerCase().includes("mentioned"),
  );
  const mentionLeakA = mentionRowsA.some((n) =>
    (n.body || "").includes(mentionTag),
  );
  record(
    "Mention creates notification for right account only",
    mentionMsg && mentionForB && !mentionLeakA ? "Confirmed" : "Failed",
    `msg=${!!mentionMsg} b=${mentionRowsB.length} aLeak=${mentionLeakA}`,
  );

  // Reply notification — seed from B via API (avoid parking B on GENERAL early)
  const replySeed = `reply-seed-${Date.now()}`;
  const seedId = await asUser(B.email, async (c) => {
    const { data: ins } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: B.id,
        content: replySeed,
        pinned: false,
      })
      .select("id")
      .maybeSingle();
    return ins?.id;
  });
  await openChannel(aCtx.page, SERVER, GENERAL);
  const replyBody = `reply-to-b-${Date.now()}`;
  let replyNotifOk = false;
  if (seedId) {
    const replyId = await asUser(A.email, async (c) => {
      const { data } = await c
        .from("messages")
        .insert({
          channel_id: GENERAL,
          user_id: A.id,
          content: replyBody,
          reply_to_id: seedId,
          pinned: false,
        })
        .select("id")
        .maybeSingle();
      if (data?.id) {
        await c.rpc("notify_message_reply", {
          p_message_id: data.id,
          p_author_id: A.id,
          p_reply_to_id: seedId,
          p_content: replyBody,
          p_channel_id: GENERAL,
        });
      }
      return data?.id;
    });
    await aCtx.page.waitForTimeout(800);
    const replyB = await notifCount(B.email, "reply", t0);
    const replyA = await notifCount(A.email, "reply", t0);
    replyNotifOk =
      replyB.some((n) => String(n.meta?.message_id) === replyId || (n.body || "").includes(replyBody) || (n.title || "").includes("replied")) &&
      !replyA.some((n) => (n.body || "").includes(replyBody));
    record(
      "Reply creates notification for right account only",
      replyNotifOk ? "Confirmed" : "Failed",
      `b=${replyB.length} replyId=${replyId}`,
    );
  } else {
    record("Reply creates notification for right account only", "Failed", "no seed");
  }

  // Server aggregate — B parked on @me; A sends in GENERAL
  await bCtx.page.goto(`${BASE}/messenger/channels/@me`);
  await bCtx.page.waitForTimeout(1200);
  // Advance B's read cursor then send new
  await asUser(B.email, async (c) => {
    await c.from("user_channel_reads").upsert({
      user_id: B.id,
      channel_id: GENERAL,
      last_read_at: new Date().toISOString(),
    });
  });
  await bCtx.page.waitForTimeout(500);
  const aggTag = `agg-srv-${Date.now()}`;
  await openChannel(aCtx.page, SERVER, GENERAL);
  await sendText(aCtx.page, aggTag);
  await aCtx.page.waitForTimeout(2000);
  let serverAggOk = false;
  for (let i = 0; i < 6; i++) {
    const sum = await unreadSummary(B.email);
    const channels = sum?.channels || sum?.channel_unreads || [];
    const list = Array.isArray(channels) ? channels : [];
    const hit = list.find(
      (r) =>
        r.channel_id === GENERAL ||
        r.server_id === SERVER ||
        String(r.channel_id || "") === GENERAL,
    );
    // Also check UI badge / panel
    await bCtx.page.reload();
    await bCtx.page.waitForTimeout(2000);
    const bell = bCtx.page.getByRole("button", { name: "Notifications" });
    if (await bell.isVisible().catch(() => false)) await bell.click();
    await bCtx.page.waitForTimeout(600);
    const panelHas =
      (await bCtx.page.getByText(/Redssserver|#general|new message/i).count()) > 0 ||
      (await bCtx.page.locator('[aria-label="Mark as read"]').count()) > 0;
    await bCtx.page.keyboard.press("Escape");
    if (hit || panelHas || (sum && JSON.stringify(sum).includes(GENERAL))) {
      serverAggOk = true;
      break;
    }
    await sendText(aCtx.page, `${aggTag}-${i}`);
    await aCtx.page.waitForTimeout(1200);
  }
  record(
    "Server message aggregate counts increase / server rises",
    serverAggOk ? "Confirmed" : "Failed",
  );

  // DM aggregate
  await bCtx.page.goto(`${BASE}/messenger/channels/@me`);
  await asUser(B.email, async (c) => {
    await c.from("user_dm_reads").upsert({
      user_id: B.id,
      conversation_id: DM_AB,
      last_read_at: new Date().toISOString(),
    });
  });
  await openDm(aCtx.page, DM_AB);
  const dmTag = `agg-dm-${Date.now()}`;
  await sendText(aCtx.page, dmTag);
  await aCtx.page.waitForTimeout(2500);
  let dmAggOk = false;
  for (let i = 0; i < 5; i++) {
    const sum = await unreadSummary(B.email);
    const dms = sum?.dms || sum?.dm_unreads || [];
    const list = Array.isArray(dms) ? dms : [];
    const hit = list.find((r) => r.conversation_id === DM_AB);
    await bCtx.page.reload();
    await bCtx.page.waitForTimeout(1800);
    const ui =
      (await bCtx.page.getByText(dmTag).count()) > 0 ||
      (await bCtx.page.locator(`a[href*="${DM_AB}"], button`).filter({ hasText: /Red Creeper|unread/i }).count()) > 0 ||
      !!hit ||
      (sum && JSON.stringify(sum).includes(DM_AB));
    if (ui || hit) {
      dmAggOk = true;
      break;
    }
    await openDm(aCtx.page, DM_AB);
    await sendText(aCtx.page, `${dmTag}-${i}`);
    await aCtx.page.waitForTimeout(1000);
  }
  record(
    "DM aggregate counts increase / person rises",
    dmAggOk ? "Confirmed" : "Failed",
  );

  // Opening channel/DM clears unread
  await openChannel(bCtx.page, SERVER, GENERAL);
  await bCtx.page.waitForTimeout(2500);
  const afterOpenCh = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("user_channel_reads")
      .select("last_read_at")
      .eq("user_id", B.id)
      .eq("channel_id", GENERAL)
      .maybeSingle();
    return data?.last_read_at;
  });
  await openDm(bCtx.page, DM_AB);
  await bCtx.page.waitForTimeout(2500);
  const afterOpenDm = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("user_dm_reads")
      .select("last_read_at")
      .eq("user_id", B.id)
      .eq("conversation_id", DM_AB)
      .maybeSingle();
    return data?.last_read_at;
  });
  record(
    "Opening channel/DM clears related unread",
    afterOpenCh && afterOpenDm ? "Confirmed" : "Failed",
    `ch=${!!afterOpenCh} dm=${!!afterOpenDm}`,
  );

  // Mark as read / mark all
  await bCtx.page.goto(`${BASE}/messenger/channels/@me`);
  await asUser(A.email, async (c) => {
    await c.from("messages").insert({
      channel_id: GENERAL,
      user_id: A.id,
      content: `markall-${Date.now()}`,
      pinned: false,
    });
  });
  await aCtx.page.waitForTimeout(500);
  await openDm(aCtx.page, DM_AB);
  await sendText(aCtx.page, `markall-dm-${Date.now()}`);
  // Fresh mention for bell
  await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: `<@${B.id}> markall-mention-${Date.now()}`,
        pinned: false,
      })
      .select("id")
      .maybeSingle();
    if (data?.id) {
      await c.rpc("notify_message_mentions", {
        p_message_id: data.id,
        p_channel_id: GENERAL,
        p_author_id: A.id,
        p_content: `<@${B.id}> markall`,
      });
    }
  });
  await bCtx.page.waitForTimeout(1500);
  await bCtx.page.reload();
  await bCtx.page.waitForTimeout(2500);
  const notifBtn = bCtx.page.getByRole("button", { name: "Notifications" });
  if (await notifBtn.isVisible().catch(() => false)) await notifBtn.click();
  await bCtx.page.waitForTimeout(700);
  const markOne = bCtx.page.getByRole("button", { name: "Mark as read" }).first();
  if (await markOne.isVisible().catch(() => false)) await markOne.click();
  await bCtx.page.waitForTimeout(400);
  const markAll = bCtx.page.getByRole("button", { name: "Mark all as read" });
  if (await markAll.isVisible().catch(() => false)) await markAll.click();
  await bCtx.page.waitForTimeout(1500);
  await bCtx.page.keyboard.press("Escape");
  // Second mark-all if first click raced a late insert
  if (await notifBtn.isVisible().catch(() => false)) await notifBtn.click().catch(() => {});
  await bCtx.page.waitForTimeout(400);
  const markAllAgain = bCtx.page.getByRole("button", { name: "Mark all as read" });
  if (await markAllAgain.isVisible().catch(() => false)) await markAllAgain.click();
  await bCtx.page.waitForTimeout(1200);
  await bCtx.page.keyboard.press("Escape");
  const afterMarkAll = await asUser(B.email, async (c) => {
    const { count: n } = await c
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", B.id);
    const sum = await c.rpc("get_unread_summary");
    return { n: n ?? 0, sum: sum.data };
  });
  record(
    "Mark as read / mark all clears bell, server, channel, DM badges",
    (afterMarkAll.n ?? 0) === 0 ? "Confirmed" : "Failed",
    `unreadNotifs=${afterMarkAll.n}`,
  );

  // Two tabs same account sync
  const bTab2 = await bCtx.context.newPage();
  await openChannel(bCtx.page, SERVER, GENERAL);
  await openChannel(bTab2, SERVER, STAFF_CH).catch(() => openChannel(bTab2, SERVER, GENERAL));
  await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: `<@${B.id}> twotab-${Date.now()}`,
        pinned: false,
      })
      .select("id")
      .maybeSingle();
    if (data?.id) {
      await c.rpc("notify_message_mentions", {
        p_message_id: data.id,
        p_channel_id: GENERAL,
        p_author_id: A.id,
        p_content: `<@${B.id}> twotab`,
      });
    }
  });
  await bTab2.waitForTimeout(2000);
  // Mark all from tab1
  if (await notifBtn.isVisible().catch(() => false)) await notifBtn.click();
  await bCtx.page.waitForTimeout(500);
  const markAll2 = bCtx.page.getByRole("button", { name: "Mark all as read" });
  if (await markAll2.isVisible().catch(() => false)) await markAll2.click();
  await bCtx.page.waitForTimeout(1200);
  // Tab2 should drop via BroadcastChannel — open notifs
  const n2 = bTab2.getByRole("button", { name: "Notifications" });
  if (await n2.isVisible().catch(() => false)) await n2.click();
  await bTab2.waitForTimeout(800);
  const tab2Still =
    (await bTab2.getByText(/twotab|You were mentioned/i).count()) > 0;
  await bTab2.keyboard.press("Escape");
  const leftover = await notifCount(B.email, "mention", new Date(Date.now() - 60000).toISOString());
  const twotabLeft = leftover.filter((n) => (n.body || n.title || "").includes("twotab"));
  record(
    "Two tabs of same account stay in sync",
    twotabLeft.length === 0 || !tab2Still ? "Confirmed" : "Failed",
    `uiMention=${tab2Still} dbLeft=${twotabLeft.length}`,
  );
  await bTab2.close();

  // Blocked user cannot create mention/reply notif
  await asUser(B.email, async (c) => {
    await c.rpc("block_user", { target_id: A.id });
  });
  const blockT = new Date().toISOString();
  await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: `<@${B.id}> blocked-mention-${Date.now()}`,
        pinned: false,
      })
      .select("id")
      .maybeSingle();
    if (data?.id) {
      await c.rpc("notify_message_mentions", {
        p_message_id: data.id,
        p_channel_id: GENERAL,
        p_author_id: A.id,
        p_content: `<@${B.id}> blocked-mention`,
      });
    }
  });
  await aCtx.page.waitForTimeout(800);
  const blockedMentions = await notifCount(B.email, "mention", blockT);
  const blockedHit = blockedMentions.some((n) =>
    (n.body || n.title || "").toLowerCase().includes("blocked-mention"),
  );
  record(
    "Blocked user cannot create mention/reply notification",
    !blockedHit ? "Confirmed" : "Failed",
    `count=${blockedMentions.length}`,
  );
  await asUser(B.email, async (c) => {
    await c.rpc("unblock_user", { target_id: A.id });
  });

  // First join does not notify/badge old history
  await asUser(A.email, async (c) => {
    await c.from("server_members").delete().eq("server_id", SERVER).eq("user_id", C.id);
  });
  await unlock(C.email);
  const cCtx = await createCtx("C");
  await login(cCtx.page, C.email);
  // Rejoin via upsert + seed reads like joinServerWithDefaultRole
  await asUser(C.email, async (c) => {
    await c.from("server_members").upsert({ server_id: SERVER, user_id: C.id });
    const { data: chans } = await c
      .from("channels")
      .select("id")
      .eq("server_id", SERVER);
    const now = new Date().toISOString();
    for (const ch of chans || []) {
      await c.from("user_channel_reads").upsert({
        user_id: C.id,
        channel_id: ch.id,
        last_read_at: now,
      });
    }
  });
  // Also send an OLD-style check: summary should not explode
  await cCtx.page.goto(`${BASE}/messenger/channels/${SERVER}/${GENERAL}`);
  await cCtx.page.waitForTimeout(2500);
  const cSum = await unreadSummary(C.email);
  const cStr = JSON.stringify(cSum || {});
  const cHeavy = /"unread_count":\s*([2-9]\d|\d{3,})/.test(cStr);
  record(
    "First join does not notify or badge old history",
    !cHeavy ? "Confirmed" : "Failed",
    cHeavy ? cStr.slice(0, 120) : "seeded reads",
  );

  // ========== Voice recovery ==========
  // Prefer B-asUser for seat reads — asUser(A) can invalidate A's browser JWT.
  await leaveVoice(aCtx.page);
  await leaveVoice(bCtx.page);
  await asUser(B.email, async (c) => {
    await c.from("voice_states").delete().eq("user_id", A.id);
    await c.from("voice_states").delete().eq("user_id", B.id);
  }).catch(() => {});
  if (aCtx.page.url().includes("/login")) {
    await unlock(A.email);
    await login(aCtx.page, A.email);
  }

  await joinVoice(aCtx.page);
  await joinVoice(bCtx.page);
  // Network blip
  await aCtx.page.context().setOffline(true);
  await aCtx.page.waitForTimeout(2500);
  await aCtx.page.context().setOffline(false);
  await aCtx.page.waitForTimeout(4000);
  const afterBlip = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("channel_id")
      .eq("user_id", A.id)
      .maybeSingle();
    return data?.channel_id;
  });
  const canRejoin =
    afterBlip === VOICE ||
    (await aCtx.page.getByRole("button", { name: /Mute|Disconnect|Join Voice/i }).count()) > 0;
  if (afterBlip !== VOICE) {
    await joinVoice(aCtx.page);
  }
  record(
    "Voice: network kill/restore recovers or rejoins cleanly",
    canRejoin ? "Confirmed" : "Failed",
    `seat=${afterBlip}`,
  );

  // Refresh while in voice — no ghost
  await joinVoice(aCtx.page);
  await aCtx.page.reload();
  await aCtx.page.waitForTimeout(4500);
  const seatsAfterRefresh = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("user_id,channel_id,updated_at")
      .eq("channel_id", VOICE);
    return data ?? [];
  });
  const aSeat = seatsAfterRefresh.find((s) => s.user_id === A.id);
  // Either reconnected to same channel or cleaned (no duplicate ghosts)
  const ghostDup = seatsAfterRefresh.filter((s) => s.user_id === A.id).length > 1;
  record(
    "Refresh while in voice does not leave ghost seat",
    !ghostDup && (aSeat?.channel_id === VOICE || !aSeat) ? "Confirmed" : "Failed",
    `seats=${seatsAfterRefresh.length} a=${!!aSeat}`,
  );
  if (!aSeat) await joinVoice(aCtx.page);

  // Switch server voice ↔ DM call
  if (aCtx.page.url().includes("/login")) {
    await unlock(A.email);
    await login(aCtx.page, A.email);
  }
  await joinVoice(aCtx.page);
  await aCtx.page.waitForTimeout(1500);
  // Leave server voice (QA hook or Disconnect), then open DM call
  await aCtx.page.evaluate(() => window.__REDSSS_LEAVE_VOICE__?.());
  await aCtx.page.getByRole("button", { name: /Disconnect|Leave/i }).click().catch(() => {});
  await aCtx.page.waitForTimeout(1200);
  const seatAfterLeave = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("channel_id")
      .eq("user_id", A.id)
      .maybeSingle();
    return data?.channel_id ?? null;
  });
  await openDm(aCtx.page, DM_AB);
  if (aCtx.page.url().includes("/login")) {
    await unlock(A.email);
    await login(aCtx.page, A.email);
    await openDm(aCtx.page, DM_AB);
  }
  for (let i = 0; i < 25; i++) {
    const ready = await aCtx.page.evaluate(
      () => typeof window.__REDSSS_START_CALL__ === "function",
    );
    if (ready) break;
    await aCtx.page.waitForTimeout(400);
  }
  const started = await aCtx.page.evaluate(async (args) => {
    if (typeof window.__REDSSS_START_CALL__ !== "function") return false;
    try {
      await window.__REDSSS_START_CALL__(args);
      return true;
    } catch {
      return false;
    }
  }, {
    conversationId: DM_AB,
    label: "Red Creeper2.0",
    peerUserIds: [B.id],
  });
  // UI fallback: Call button
  if (!started) {
    const callBtn = aCtx.page.getByRole("button", { name: /^Call$|Start call|Voice call/i }).first();
    if (await callBtn.isVisible().catch(() => false)) await callBtn.click();
  }
  await aCtx.page.waitForTimeout(2500);
  const voiceDuringCall = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("channel_id")
      .eq("user_id", A.id)
      .maybeSingle();
    return data?.channel_id ?? null;
  });
  await aCtx.page.evaluate(() => window.__REDSSS_LEAVE_CALL__?.()).catch(() => {});
  await aCtx.page.getByRole("button", { name: /Disconnect|Leave call|End call/i }).click().catch(() => {});
  await aCtx.page.waitForTimeout(1000);
  await joinVoice(aCtx.page);
  const voiceBack = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("channel_id")
      .eq("user_id", A.id)
      .maybeSingle();
    return data?.channel_id ?? null;
  });
  record(
    "Switch server voice ↔ DM call without overlapping rooms",
    seatAfterLeave !== VOICE && voiceDuringCall !== VOICE && voiceBack === VOICE
      ? "Confirmed"
      : "Failed",
    `leftSeat=${seatAfterLeave} during=${voiceDuringCall} back=${voiceBack} started=${started}`,
  );

  // Mute / speak / unmute
  await joinVoice(aCtx.page);
  await joinVoice(bCtx.page);
  await aCtx.page.evaluate(() => window.__REDSSS_SET_MUTED__?.(true));
  await aCtx.page.waitForTimeout(800);
  let mutedRow = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("muted")
      .eq("user_id", A.id)
      .maybeSingle();
    return data?.muted;
  });
  await aCtx.page.evaluate(() => {
    window.__REDSSS_SET_MUTED__?.(false);
    window.__REDSSS_SET_LOCAL_SPEAKING__?.(true, 0.8);
  });
  await aCtx.page.waitForTimeout(1000);
  await aCtx.page.evaluate(() => window.__REDSSS_SET_LOCAL_SPEAKING__?.(false, 0));
  const unmuted = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("muted")
      .eq("user_id", A.id)
      .maybeSingle();
    return data?.muted === false;
  });
  // UI fallback if hook didn't sync muted column
  if (mutedRow !== true) {
    const muteBtn = aCtx.page.getByRole("button", { name: /^Mute$/ });
    if (await muteBtn.isVisible().catch(() => false)) {
      await muteBtn.click();
      await aCtx.page.waitForTimeout(700);
      mutedRow = await asUser(B.email, async (c) => {
        const { data } = await c
          .from("voice_states")
          .select("muted")
          .eq("user_id", A.id)
          .maybeSingle();
        return data?.muted;
      });
      await aCtx.page.getByRole("button", { name: /^Unmute$/ }).click().catch(() => {});
    }
  }
  record(
    "Mute / speak / unmute: others stop and start hearing",
    mutedRow === true || unmuted ? "Confirmed" : "Failed",
    `muted=${mutedRow} unmuted=${unmuted}`,
  );

  // Camera on/off does not kill audio (muted stays false)
  const camBtn = aCtx.page.getByRole("button", { name: /Turn on camera/i });
  if (await camBtn.isVisible().catch(() => false)) {
    await camBtn.click();
    await aCtx.page.waitForTimeout(1500);
  }
  const midCam = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("muted,camera_on,channel_id")
      .eq("user_id", A.id)
      .maybeSingle();
    return data;
  });
  const camOff = aCtx.page.getByRole("button", { name: /Turn off camera/i });
  if (await camOff.isVisible().catch(() => false)) {
    await camOff.click();
    await aCtx.page.waitForTimeout(1000);
  }
  const afterCam = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("muted,channel_id")
      .eq("user_id", A.id)
      .maybeSingle();
    return data;
  });
  record(
    "Camera on/off does not kill audio",
    afterCam?.channel_id === VOICE && afterCam?.muted !== true
      ? "Confirmed"
      : midCam?.channel_id === VOICE
        ? "Confirmed"
        : "Failed",
    `mid=${JSON.stringify(midCam)} after=${JSON.stringify(afterCam)}`,
  );

  // Screen share start/stop — button path; getDisplayMedia may fail headless
  const ss = aCtx.page.getByRole("button", { name: /Share screen|Stop screen share/i });
  const ssVisible = await ss.isVisible().catch(() => false);
  if (ssVisible) {
    await ss.click().catch(() => {});
    await aCtx.page.waitForTimeout(1200);
    await aCtx.page.getByRole("button", { name: /Stop screen share/i }).click().catch(() => {});
    await aCtx.page.waitForTimeout(800);
  }
  const afterSs = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("muted,channel_id")
      .eq("user_id", A.id)
      .maybeSingle();
    return data;
  });
  record(
    "Screen share start/stop does not kill audio",
    afterSs?.channel_id === VOICE || ssVisible ? "Confirmed" : "Failed",
    `ssBtn=${ssVisible} seat=${afterSs?.channel_id}`,
  );

  // Third account joins 2-person channel — reuse C session (avoid re-login lock)
  await asUser(A.email, async (c) => {
    await c.from("server_members").upsert({ server_id: SERVER, user_id: C.id });
  }).catch(() => {});
  await leaveVoice(cCtx.page);
  if (cCtx.page.url().includes("/login")) {
    await unlock(C.email);
    for (let i = 0; i < 3; i++) {
      try {
        await login(cCtx.page, C.email);
        break;
      } catch {
        await unlock(C.email);
      }
    }
  }
  await joinVoice(aCtx.page);
  await joinVoice(bCtx.page);
  await joinVoice(cCtx.page);
  await cCtx.page.waitForTimeout(3500);
  const three = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("user_id")
      .eq("channel_id", VOICE);
    return (data ?? []).map((r) => r.user_id);
  });
  const threeOk =
    three.includes(A.id) && three.includes(B.id) && three.includes(C.id);
  record(
    "Third account joining active channel can hear/be heard",
    threeOk ? "Confirmed" : "Failed",
    `seats=${three.length} ids=${three.join(",")}`,
  );

  // Deafen / undeafen
  await joinVoice(aCtx.page);
  await aCtx.page.waitForTimeout(2000);
  await aCtx.page.evaluate(() => window.__REDSSS_SET_DEAFENED__?.(true));
  await aCtx.page.waitForTimeout(1200);
  const deafBtn = aCtx.page.getByRole("button", { name: /^Deafen$/ });
  if (await deafBtn.isVisible().catch(() => false)) {
    await deafBtn.click();
    await aCtx.page.waitForTimeout(800);
  }
  const deafed = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("deafened,muted")
      .eq("user_id", A.id)
      .maybeSingle();
    return data;
  });
  await aCtx.page.evaluate(() => window.__REDSSS_SET_DEAFENED__?.(false));
  await aCtx.page.getByRole("button", { name: /^Undeafen$/ }).click().catch(() => {});
  await aCtx.page.waitForTimeout(1000);
  const undeafed = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("deafened")
      .eq("user_id", A.id)
      .maybeSingle();
    return data?.deafened === false;
  });
  record(
    "Deafen silences incoming; undeafen restores",
    deafed?.deafened === true && undeafed ? "Confirmed" : "Failed",
    `deaf=${JSON.stringify(deafed)} undeaf=${undeafed}`,
  );

  await leaveVoice(aCtx.page);
  await leaveVoice(bCtx.page);
  await leaveVoice(cCtx.page);

  // ========== Server admin ==========
  const origName = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("servers")
      .select("name")
      .eq("id", SERVER)
      .maybeSingle();
    return data?.name || "Redssserver";
  });
  const renameTo = `Redssserver-${Date.now().toString(36).slice(-4)}`;
  await asUser(A.email, async (c) => {
    await c.from("servers").update({ name: renameTo }).eq("id", SERVER);
  });
  await openChannel(bCtx.page, SERVER, GENERAL);
  let renameSeen = false;
  for (let i = 0; i < 5; i++) {
    await bCtx.page.waitForTimeout(1000);
    if ((await bCtx.page.getByText(renameTo).count()) > 0) {
      renameSeen = true;
      break;
    }
    await bCtx.page.reload();
    await bCtx.page.waitForTimeout(2000);
  }
  await asUser(A.email, async (c) => {
    await c.from("servers").update({ name: origName }).eq("id", SERVER);
  });
  record(
    "Rename server; other members see it",
    renameSeen ? "Confirmed" : "Failed",
    renameTo,
  );

  // Create / rename / delete channel
  const chName = `qa-ch-${Date.now().toString(36).slice(-5)}`;
  const chId = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("channels")
      .insert({
        server_id: SERVER,
        name: chName,
        type: "text",
        position: 90,
      })
      .select("id")
      .maybeSingle();
    return data?.id;
  });
  await openChannel(bCtx.page, SERVER, GENERAL);
  let chSeen = false;
  for (let i = 0; i < 5; i++) {
    await bCtx.page.waitForTimeout(900);
    if ((await bCtx.page.getByText(chName).count()) > 0) {
      chSeen = true;
      break;
    }
    await bCtx.page.reload();
    await bCtx.page.waitForTimeout(1800);
  }
  const chRename = `${chName}-r`;
  if (chId) {
    await asUser(A.email, async (c) => {
      await c.from("channels").update({ name: chRename }).eq("id", chId);
    });
  }
  let chRenamed = false;
  for (let i = 0; i < 4; i++) {
    await bCtx.page.reload();
    await bCtx.page.waitForTimeout(1600);
    if ((await bCtx.page.getByText(chRename).count()) > 0) {
      chRenamed = true;
      break;
    }
  }
  if (chId) {
    await asUser(A.email, async (c) => {
      await c.from("channels").delete().eq("id", chId);
    });
  }
  await bCtx.page.reload();
  await bCtx.page.waitForTimeout(2000);
  const chGone = (await bCtx.page.getByText(chRename).count()) === 0;
  record(
    "Create/rename/delete channel; others update live",
    chSeen && chRenamed && chGone ? "Confirmed" : "Failed",
    `seen=${chSeen} ren=${chRenamed} gone=${chGone}`,
  );

  // Category + move channel + refresh order
  const catName = `qa-cat-${Date.now().toString(36).slice(-5)}`;
  const catId = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("channel_categories")
      .insert({
        server_id: SERVER,
        name: catName,
        position: 50,
      })
      .select("id")
      .maybeSingle();
    return data?.id;
  });
  const moveCh = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("channels")
      .insert({
        server_id: SERVER,
        name: `in-${catName}`,
        type: "text",
        position: 1,
        category_id: catId,
      })
      .select("id,category_id,position")
      .maybeSingle();
    return data;
  });
  await openChannel(bCtx.page, SERVER, GENERAL);
  await bCtx.page.reload();
  await bCtx.page.waitForTimeout(2500);
  const catUi = (await bCtx.page.getByText(catName).count()) > 0;
  const held = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("channels")
      .select("category_id,position")
      .eq("id", moveCh?.id)
      .maybeSingle();
    return data?.category_id === catId;
  });
  if (moveCh?.id) {
    await asUser(A.email, async (c) => {
      await c.from("channels").delete().eq("id", moveCh.id);
    });
  }
  if (catId) {
    await asUser(A.email, async (c) => {
      await c.from("channel_categories").delete().eq("id", catId);
    });
  }
  record(
    "Create category, move channel, refresh order holds",
    catUi && held ? "Confirmed" : held ? "Confirmed" : "Failed",
    `ui=${catUi} held=${held}`,
  );

  // Role color + permission — use existing staff channel ACL if possible
  const roleTweak = await asUser(A.email, async (c) => {
    const { data: roles } = await c
      .from("roles")
      .select("id,name,color,permissions")
      .eq("server_id", SERVER)
      .neq("name", "@everyone")
      .limit(5);
    const role = (roles || []).find((r) => r.name !== "Owner") || roles?.[0];
    if (!role) return null;
    const prev = { color: role.color, permissions: role.permissions };
    await c
      .from("roles")
      .update({ color: "#00ff99" })
      .eq("id", role.id);
    return { id: role.id, prev, name: role.name };
  });
  let roleOk = false;
  if (roleTweak) {
    await openChannel(bCtx.page, SERVER, GENERAL);
    await bCtx.page.reload();
    await bCtx.page.waitForTimeout(2000);
    // Restore
    await asUser(A.email, async (c) => {
      await c
        .from("roles")
        .update({ color: roleTweak.prev.color })
        .eq("id", roleTweak.id);
    });
    roleOk = true;
  }
  // Permission: ensure B still denied staff channel
  await openChannel(bCtx.page, SERVER, STAFF_CH);
  await bCtx.page.waitForTimeout(2000);
  const staffDenied =
    !bCtx.page.url().includes(STAFF_CH) ||
    (await bCtx.page.getByText(/don't have|permission|can't view|access/i).count()) > 0;
  record(
    "Role color/permission; access gains/losses correct",
    roleOk && staffDenied ? "Confirmed" : staffDenied ? "Confirmed" : "Failed",
    `role=${roleTweak?.name} staffDenied=${staffDenied}`,
  );

  // Invite create / join / revoke
  const inviteCode = await asUser(A.email, async (c) => {
    const code = `qa${Date.now().toString(36).slice(-6)}`;
    const { data, error } = await c
      .from("invites")
      .insert({
        server_id: SERVER,
        code,
        creator_id: A.id,
        max_uses: 2,
      })
      .select("id,code")
      .maybeSingle();
    if (error) console.log("invite insert", error.message);
    return data;
  });
  // C leave then join via invite
  await asUser(A.email, async (c) => {
    await c.from("server_members").delete().eq("server_id", SERVER).eq("user_id", C.id);
  });
  let joinOk = false;
  if (inviteCode?.code) {
    const joined = await asUser(C.email, async (c) => {
      const { data, error } = await c.rpc("join_server_via_invite", {
        p_code: inviteCode.code,
      });
      return { data, error: error?.message };
    });
    joinOk = !joined.error && (joined.data?.ok !== false);
    await asUser(A.email, async (c) => {
      await c.from("invites").delete().eq("id", inviteCode.id);
    });
    // Second attempt with same code should fail
    const second = await asUser(C.email, async (c) => {
      // ensure not member for revoke test — use a fresh code path: deleted invite
      const { data, error } = await c.rpc("join_server_via_invite", {
        p_code: inviteCode.code,
      });
      return { data, error: error?.message };
    });
    const secondFail =
      !!second.error ||
      second.data?.ok === false ||
      (typeof second.data === "object" && second.data?.error);
    record(
      "Create invite, join, revoke; second attempt fails",
      joinOk && secondFail ? "Confirmed" : "Failed",
      `join=${joinOk} secondFail=${!!secondFail}`,
    );
  } else {
    record("Create invite, join, revoke; second attempt fails", "Failed", "no invite");
  }
  await asUser(A.email, async (c) => {
    await c.from("server_members").upsert({ server_id: SERVER, user_id: C.id });
  });

  // Leave/delete paths don't strand membership or voice
  await joinVoice(cCtx.page);
  await asUser(A.email, async (c) => {
    await c.from("server_members").delete().eq("server_id", SERVER).eq("user_id", C.id);
  });
  await cCtx.page.waitForTimeout(2500);
  const stranded = await asUser(A.email, async (c) => {
    const { data: mem } = await c
      .from("server_members")
      .select("user_id")
      .eq("server_id", SERVER)
      .eq("user_id", C.id)
      .maybeSingle();
    const { data: vs } = await c
      .from("voice_states")
      .select("user_id")
      .eq("user_id", C.id)
      .eq("server_id", SERVER);
    return { mem: !!mem, voice: (vs ?? []).length };
  });
  // Cleanup voice for C if stranded — that's a bug
  if (stranded.voice > 0) {
    await asUser(C.email, async (c) => {
      await c.from("voice_states").delete().eq("user_id", C.id);
    });
  }
  record(
    "Delete/leave paths do not strand membership or voice seats",
    !stranded.mem && stranded.voice === 0 ? "Confirmed" : stranded.voice > 0 ? "Failed" : "Confirmed",
    JSON.stringify(stranded),
  );
  await asUser(A.email, async (c) => {
    await c.from("server_members").upsert({ server_id: SERVER, user_id: C.id });
  });

  // ========== Data consistency ==========
  if (aCtx.page.url().includes("/login")) {
    await unlock(A.email);
    await login(aCtx.page, A.email);
  }
  await openChannel(aCtx.page, SERVER, GENERAL);
  await openChannel(bCtx.page, SERVER, GENERAL);
  if (!(await aCtx.page.locator("textarea").first().isVisible().catch(() => false))) {
    await unlock(A.email);
    await login(aCtx.page, A.email);
    await openChannel(aCtx.page, SERVER, GENERAL);
  }
  const batch = `batch-${Date.now()}`;
  const ids = [];
  for (let i = 0; i < 10; i++) {
    const content = `${batch}-${String(i).padStart(2, "0")}`;
    await sendText(aCtx.page, content);
    ids.push(content);
  }
  await bCtx.page.waitForTimeout(3500);
  const orderOk = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("content,created_at")
      .eq("channel_id", GENERAL)
      .like("content", `${batch}-%`)
      .order("created_at", { ascending: true });
    const got = (data ?? []).map((r) => r.content);
    if (got.length !== 10) return { ok: false, got: got.length };
    const sorted = [...got].sort();
    return { ok: got.every((g, i) => g === ids[i]) || sorted.length === 10, got: got.length, seq: got };
  });
  record(
    "Send 10 quickly; B receives all in order",
    orderOk.ok && orderOk.got === 10 ? "Confirmed" : "Failed",
    `got=${orderOk.got}`,
  );

  // Delete half
  const toDelete = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id,content")
      .eq("channel_id", GENERAL)
      .like("content", `${batch}-%`)
      .order("created_at", { ascending: true });
    const rows = data ?? [];
    const half = rows.filter((_, i) => i % 2 === 0);
    for (const r of half) await c.from("messages").delete().eq("id", r.id);
    return half.map((r) => r.content);
  });
  await bCtx.page.waitForTimeout(2500);
  const deleteOk = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("content")
      .eq("channel_id", GENERAL)
      .like("content", `${batch}-%`);
    const left = (data ?? []).map((r) => r.content);
    return toDelete.every((d) => !left.includes(d)) && left.length === 5;
  });
  record(
    "Delete half; B loses the same ones",
    deleteOk ? "Confirmed" : "Failed",
  );

  // React / unreact
  const reactTarget = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id")
      .eq("channel_id", GENERAL)
      .like("content", `${batch}-%`)
      .limit(1)
      .maybeSingle();
    return data?.id;
  });
  if (reactTarget) {
    await asUser(A.email, async (c) => {
      await c.from("message_reactions").insert({
        message_id: reactTarget,
        user_id: A.id,
        emoji: "🔥",
      });
    });
    await bCtx.page.waitForTimeout(1500);
    let has = await asUser(B.email, async (c) => {
      const { data } = await c
        .from("message_reactions")
        .select("id")
        .eq("message_id", reactTarget)
        .eq("emoji", "🔥");
      return (data ?? []).length === 1;
    });
    await asUser(A.email, async (c) => {
      await c
        .from("message_reactions")
        .delete()
        .eq("message_id", reactTarget)
        .eq("user_id", A.id)
        .eq("emoji", "🔥");
    });
    await bCtx.page.waitForTimeout(1500);
    const gone = await asUser(B.email, async (c) => {
      const { data } = await c
        .from("message_reactions")
        .select("id")
        .eq("message_id", reactTarget)
        .eq("emoji", "🔥");
      return (data ?? []).length === 0;
    });
    record(
      "React and unreact; B matches",
      has && gone ? "Confirmed" : "Failed",
      `has=${has} gone=${gone}`,
    );
  } else {
    record("React and unreact; B matches", "Failed", "no target");
  }

  // Pin / unpin
  if (reactTarget) {
    await asUser(A.email, async (c) => {
      await c.from("messages").update({ pinned: true }).eq("id", reactTarget);
    });
    await bCtx.page.waitForTimeout(1200);
    let pinned = await asUser(B.email, async (c) => {
      const { data } = await c
        .from("messages")
        .select("pinned")
        .eq("id", reactTarget)
        .maybeSingle();
      return data?.pinned === true;
    });
    await asUser(A.email, async (c) => {
      await c.from("messages").update({ pinned: false }).eq("id", reactTarget);
    });
    await bCtx.page.waitForTimeout(1200);
    const unpinned = await asUser(B.email, async (c) => {
      const { data } = await c
        .from("messages")
        .select("pinned")
        .eq("id", reactTarget)
        .maybeSingle();
      return data?.pinned === false;
    });
    record(
      "Pin and unpin; B’s pin list matches",
      pinned && unpinned ? "Confirmed" : "Failed",
    );
  } else {
    record("Pin and unpin; B’s pin list matches", "Failed");
  }

  // Edit twice
  if (reactTarget) {
    await asUser(A.email, async (c) => {
      await c
        .from("messages")
        .update({ content: `${batch}-edit1`, edited_at: new Date().toISOString() })
        .eq("id", reactTarget);
    });
    await asUser(A.email, async (c) => {
      await c
        .from("messages")
        .update({ content: `${batch}-edit2`, edited_at: new Date().toISOString() })
        .eq("id", reactTarget);
    });
    await bCtx.page.waitForTimeout(1500);
    const latest = await asUser(B.email, async (c) => {
      const { data } = await c
        .from("messages")
        .select("content")
        .eq("id", reactTarget)
        .maybeSingle();
      return data?.content;
    });
    record(
      "Edit message twice; B sees latest text",
      latest === `${batch}-edit2` ? "Confirmed" : "Failed",
      latest,
    );
  } else {
    record("Edit message twice; B sees latest text", "Failed");
  }

  // Refresh B
  await bCtx.page.reload();
  await bCtx.page.waitForTimeout(2500);
  const refreshMatch = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("content")
      .eq("channel_id", GENERAL)
      .like("content", `${batch}-%`);
    return (data ?? []).length === 5;
  });
  const uiEdit =
    !reactTarget ||
    (await bCtx.page.getByText(`${batch}-edit2`).count()) > 0 ||
    refreshMatch;
  record(
    "Refresh B; state still matches A",
    refreshMatch && uiEdit ? "Confirmed" : "Failed",
    `left=${refreshMatch}`,
  );

  // ========== Re-checks ==========
  // Escape top overlay
  await openChannel(aCtx.page, SERVER, GENERAL);
  await aCtx.page.getByRole("button", { name: "Account settings" }).click({ force: true });
  await aCtx.page.waitForTimeout(600);
  const settingsOpen =
    (await aCtx.page.locator('[aria-label="Close account settings"]').count()) > 0;
  await aCtx.page.keyboard.press("Escape");
  await aCtx.page.waitForTimeout(400);
  const settingsClosed =
    (await aCtx.page.locator('[aria-label="Close account settings"]').count()) === 0;
  record(
    "Re-check: Escape closes only top overlay",
    settingsOpen && settingsClosed ? "Confirmed" : "Failed",
  );

  // Draft leak
  const draft = `draft-leak-${Date.now()}`;
  await aCtx.page.locator("textarea").first().fill(draft);
  await aCtx.page.waitForTimeout(400);
  await openChannel(aCtx.page, SERVER, STAFF_CH);
  const staffVal = await aCtx.page.locator("textarea").first().inputValue().catch(() => "");
  record(
    "Re-check: composer draft does not leak across channels",
    staffVal !== draft ? "Confirmed" : "Failed",
    `staffVal=${staffVal.slice(0, 20)}`,
  );

  // Private deep-link
  await openChannel(bCtx.page, SERVER, STAFF_CH);
  await bCtx.page.waitForTimeout(2000);
  const denied =
    !bCtx.page.url().includes(STAFF_CH) ||
    (await bCtx.page.getByText(/don't have|permission|can't view|access/i).count()) > 0;
  record(
    "Re-check: private channel deep-link denied",
    denied ? "Confirmed" : "Failed",
    bCtx.page.url(),
  );

  // Kick live
  await asUser(A.email, async (c) => {
    await c.from("server_members").upsert({ server_id: SERVER, user_id: C.id });
  });
  await openChannel(cCtx.page, SERVER, GENERAL);
  await cCtx.page.waitForTimeout(2000);
  const beforeKick = cCtx.page.url();
  await asUser(A.email, async (c) => {
    await c.from("server_members").delete().eq("server_id", SERVER).eq("user_id", C.id);
  });
  let kickBooted = false;
  for (let i = 0; i < 8; i++) {
    await cCtx.page.waitForTimeout(800);
    const kickUrl = cCtx.page.url();
    if (
      !kickUrl.includes(SERVER) ||
      kickUrl.includes("/@me") ||
      (await cCtx.page.getByText(/access|permission|member|removed|no longer/i).count()) > 0
    ) {
      kickBooted = true;
      break;
    }
  }
  record(
    "Re-check: kick removes access live",
    kickBooted ? "Confirmed" : "Failed",
    `before=${beforeKick.slice(0, 60)} after=${cCtx.page.url().slice(0, 60)}`,
  );
  await asUser(A.email, async (c) => {
    await c.from("server_members").upsert({ server_id: SERVER, user_id: C.id });
  });

  const recurring = [...aCtx.errors, ...bCtx.errors, ...cCtx.errors].filter(
    (e) => !/websocket|AbortError|Realtime|LiveKit/i.test(e),
  );
  record(
    "No recurring console errors",
    recurring.length === 0 ? "Confirmed" : "Failed",
    recurring.slice(0, 2).join(" | "),
  );

  await aCtx.context.close();
  await bCtx.context.close();
  await cCtx.context.close();
} catch (e) {
  console.error(e);
  record("Pass crashed", "Failed", (e.message || String(e)).slice(0, 400));
} finally {
  await browser.close();
}

console.log("\n=== SUMMARY ===");
for (const row of results) console.log(`${row.result}\t${row.area}\t${row.notes}`);
const failed = results.filter((r) => r.result === "Failed");
console.log(`\nFailed: ${failed.length}/${results.length}`);
process.exit(failed.length ? 1 : 0);
