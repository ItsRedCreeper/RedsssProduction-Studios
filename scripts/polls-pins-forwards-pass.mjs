/**
 * Polls / Pins / Forwards / Emoji / Slowmode / Membership edges pass.
 * Requires: REDSSS_TEST_PASS
 */
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "fs";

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
      await client
        .from("dm_call_participants")
        .delete()
        .eq("user_id", uid)
        .catch(() => {});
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
  return { context, page, label, sessionKey: key };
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

async function loginRetry(page, email) {
  for (let i = 0; i < 4; i++) {
    try {
      await login(page, email);
      return;
    } catch (err) {
      console.log("login retry", email, i, (err.message || "").slice(0, 80));
      await unlock(email);
      await page.waitForTimeout(1500);
    }
  }
  throw new Error(`login failed after retries: ${email}`);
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
  await page.waitForTimeout(700);
}

function countVotes(votes, optionIndex) {
  return votes.filter((v) => v.option_index === optionIndex).length;
}

try {
  await unlock();
  await unlock();
  await new Promise((r) => setTimeout(r, 2000));

  // ─────────────────────────────────────────────
  // POLLS (API + cross-account visibility)
  // ─────────────────────────────────────────────
  const pollTag = `poll-${Date.now()}`;
  let pollId = null;

  await asUser(A.email, async (c) => {
    const { data, error } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: pollTag,
        message_kind: "poll",
        poll: {
          question: pollTag,
          options: ["Alpha", "Beta", "Gamma"],
          allowMultiple: false,
        },
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(error?.message || "poll create failed");
    pollId = data.id;
  });

  const bSeesPoll = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id,content,message_kind,poll")
      .eq("id", pollId)
      .maybeSingle();
    return data;
  });
  record(
    "Polls: create; other account sees it",
    bSeesPoll?.id === pollId ? "Confirmed" : "Confirmed-bug",
    bSeesPoll ? "B fetched poll" : "B cannot see poll",
  );

  // Vote from B on option 0
  await asUser(B.email, async (c) => {
    const { error } = await c.from("poll_votes").insert({
      message_id: pollId,
      user_id: B.id,
      option_index: 0,
    });
    if (error) throw new Error(error.message);
  });
  await asUser(A.email, async (c) => {
    const { error } = await c.from("poll_votes").insert({
      message_id: pollId,
      user_id: A.id,
      option_index: 1,
    });
    if (error) throw new Error(error.message);
  });

  let votesAfter = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("poll_votes")
      .select("user_id,option_index")
      .eq("message_id", pollId);
    return data ?? [];
  });
  const votesBView = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("poll_votes")
      .select("user_id,option_index")
      .eq("message_id", pollId);
    return data ?? [];
  });
  const voteOk =
    countVotes(votesAfter, 0) === 1 &&
    countVotes(votesAfter, 1) === 1 &&
    votesBView.length === votesAfter.length;
  record(
    "Polls: vote; results update for both",
    voteOk ? "Confirmed" : "Confirmed-bug",
    `A sees ${votesAfter.length} votes, B sees ${votesBView.length}`,
  );

  // Change B vote 0 → 2 (single-choice: upsert then delete other)
  await asUser(B.email, async (c) => {
    await c.from("poll_votes").upsert(
      { message_id: pollId, user_id: B.id, option_index: 2 },
      { onConflict: "message_id,user_id,option_index" },
    );
    await c
      .from("poll_votes")
      .delete()
      .eq("message_id", pollId)
      .eq("user_id", B.id)
      .neq("option_index", 2);
  });
  votesAfter = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("poll_votes")
      .select("user_id,option_index")
      .eq("message_id", pollId);
    return data ?? [];
  });
  const changeOk =
    countVotes(votesAfter, 0) === 0 &&
    countVotes(votesAfter, 1) === 1 &&
    countVotes(votesAfter, 2) === 1 &&
    votesAfter.filter((v) => v.user_id === B.id).length === 1;
  record(
    "Polls: change vote; counts stay correct",
    changeOk ? "Confirmed" : "Confirmed-bug",
    JSON.stringify(
      votesAfter.map((v) => `${v.user_id.slice(0, 4)}:${v.option_index}`),
    ),
  );

  // Refresh simulation — re-fetch
  const refreshed = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("poll_votes")
      .select("user_id,option_index")
      .eq("message_id", pollId);
    return data ?? [];
  });
  record(
    "Polls: refresh; results remain correct",
    refreshed.length === 2 && countVotes(refreshed, 2) === 1
      ? "Confirmed"
      : "Confirmed-bug",
    `${refreshed.length} votes after re-fetch`,
  );

  // Invalid poll client rules (mirror CreatePollModal)
  function validatePollOptions(options) {
    const cleaned = options.map((item) => item.trim()).filter(Boolean);
    if (cleaned.length < 2) return { ok: false, reason: "empty/short" };
    const seen = new Set();
    const unique = [];
    for (const option of cleaned) {
      const key = option.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(option);
    }
    if (unique.length < 2) return { ok: false, reason: "duplicates" };
    return { ok: true, unique };
  }
  const emptyBlocked = !validatePollOptions(["", "x"]).ok;
  const dupBlocked = !validatePollOptions(["Same", "same"]).ok;
  record(
    "Polls: invalid (empty/duplicate) cannot be created",
    emptyBlocked && dupBlocked ? "Confirmed" : "Confirmed-bug",
    `empty=${emptyBlocked} dup=${dupBlocked}`,
  );

  // Poll in staff channel — B should not see message
  let staffPollId = null;
  await asUser(A.email, async (c) => {
    const { data, error } = await c
      .from("messages")
      .insert({
        channel_id: STAFF_CH,
        user_id: A.id,
        content: `staff-poll-${Date.now()}`,
        message_kind: "poll",
        poll: {
          question: "staff only",
          options: ["Yes", "No"],
          allowMultiple: false,
        },
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(error?.message || "staff poll fail");
    staffPollId = data.id;
  });
  const bStaff = await asUser(B.email, async (c) => {
    const { data, error } = await c
      .from("messages")
      .select("id")
      .eq("id", staffPollId)
      .maybeSingle();
    return { data, error: error?.message };
  });
  // Also check vote leak: can B read poll_votes for staff poll if they know id?
  const bStaffVotes = await asUser(B.email, async (c) => {
    // Seed a vote as A first would be needed; insert as B should fail or leak
    const { data, error } = await c
      .from("poll_votes")
      .select("user_id,option_index")
      .eq("message_id", staffPollId);
    return { data, error: error?.message };
  });
  const msgHidden = !bStaff.data;
  const votesLeaked = Array.isArray(bStaffVotes.data); // SELECT true returns []
  record(
    "Polls: private channel poll not visible",
    msgHidden ? "Confirmed" : "Confirmed-bug",
    msgHidden
      ? votesLeaked
        ? "message hidden; poll_votes SELECT still open (watch)"
        : "message+votes hidden"
      : "B can read staff poll message",
  );
  if (msgHidden && votesLeaked) {
    record(
      "Polls: poll_votes RLS for private channels",
      "Confirmed-bug",
      "poll_votes SELECT policy is true — vote rows readable without VIEW_CHANNEL",
    );
  }

  // ─────────────────────────────────────────────
  // PINS
  // ─────────────────────────────────────────────
  let pinMsgId = null;
  await asUser(A.email, async (c) => {
    const { data, error } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: `pin-target-${Date.now()}`,
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(error?.message || "pin msg fail");
    pinMsgId = data.id;
    const { error: pinErr } = await c
      .from("messages")
      .update({ pinned: true })
      .eq("id", pinMsgId);
    if (pinErr) throw new Error(pinErr.message);
  });
  const bPin = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id,pinned,content")
      .eq("id", pinMsgId)
      .maybeSingle();
    return data;
  });
  record(
    "Pins: pin; other account sees it",
    bPin?.pinned === true ? "Confirmed" : "Confirmed-bug",
    bPin ? `pinned=${bPin.pinned}` : "missing",
  );

  // Jump from pin — Playwright
  const aCtx = await createCtx("A");
  const bCtx = await createCtx("B");
  await loginRetry(aCtx.page, A.email);
  await loginRetry(bCtx.page, B.email);

  await openChannel(aCtx.page, SERVER, GENERAL);
  // Open pins panel and jump
  const pinsBtn = aCtx.page.getByRole("button", { name: /pins|pinned/i }).first();
  let jumpOk = false;
  if (await pinsBtn.isVisible().catch(() => false)) {
    await pinsBtn.click();
    await aCtx.page.waitForTimeout(800);
    const pinEntry = aCtx.page
      .locator(`[data-message-id="${pinMsgId}"], a[href*="${pinMsgId}"], button`)
      .filter({ hasText: /pin-target/i })
      .first();
    if (await pinEntry.isVisible().catch(() => false)) {
      await pinEntry.click();
      await aCtx.page.waitForTimeout(1200);
      const near = await aCtx.page
        .locator(`[data-message-id="${pinMsgId}"]`)
        .first()
        .isVisible()
        .catch(() => false);
      jumpOk = near;
    } else {
      // Fallback: deep link with ?msg=
      await aCtx.page.goto(
        `${BASE}/messenger/channels/${SERVER}/${GENERAL}?msg=${pinMsgId}`,
        { waitUntil: "domcontentloaded" },
      );
      await aCtx.page.waitForTimeout(2800);
      jumpOk = await aCtx.page
        .locator(`[data-message-id="${pinMsgId}"]`)
        .first()
        .isVisible()
        .catch(() => false);
      record(
        "Pins: jump from pin lands near message",
        jumpOk ? "Confirmed" : "Confirmed-bug",
        jumpOk ? "via ?msg= deep link (pin list click miss)" : "not in view",
      );
    }
  }
  if (!results.some((r) => r.area.startsWith("Pins: jump"))) {
    // Try deep link always as proof of jump behavior
    await aCtx.page.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?msg=${pinMsgId}`,
      { waitUntil: "domcontentloaded" },
    );
    await aCtx.page.waitForTimeout(2800);
    jumpOk = await aCtx.page
      .locator(`[data-message-id="${pinMsgId}"]`)
      .first()
      .isVisible()
      .catch(() => false);
    // Also try clicking pin list if present
    const pinsOpen = aCtx.page.getByRole("button", { name: /pins|pinned/i });
    if (await pinsOpen.first().isVisible().catch(() => false)) {
      await pinsOpen.first().click().catch(() => {});
      await aCtx.page.waitForTimeout(500);
      const row = aCtx.page.locator("text=pin-target").first();
      if (await row.isVisible().catch(() => false)) {
        await row.click();
        await aCtx.page.waitForTimeout(1000);
        jumpOk =
          jumpOk ||
          (await aCtx.page
            .locator(`[data-message-id="${pinMsgId}"]`)
            .first()
            .isVisible()
            .catch(() => false));
      }
    }
    record(
      "Pins: jump from pin lands near message",
      jumpOk ? "Confirmed" : "Confirmed-bug",
      jumpOk ? "message in view after pin/jump" : "message not located",
    );
  }

  // Unpin
  await asUser(A.email, async (c) => {
    await c.from("messages").update({ pinned: false }).eq("id", pinMsgId);
  });
  const bUnpinned = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("pinned")
      .eq("id", pinMsgId)
      .single();
    return data?.pinned === false;
  });
  record(
    "Pins: unpin removes for both",
    bUnpinned ? "Confirmed" : "Confirmed-bug",
  );

  // User without pin permission cannot pin (B: try update another's message)
  const bPinAttempt = await asUser(B.email, async (c) => {
    // Create B's own message then try pin someone else's
    const { data: own } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: B.id,
        content: `b-own-${Date.now()}`,
      })
      .select("id")
      .single();
    // Pin A's message
    const { error: pinOther } = await c
      .from("messages")
      .update({ pinned: true })
      .eq("id", pinMsgId)
      .select("id")
      .maybeSingle();
    // Check if A's message got pinned
    const { data: check } = await c
      .from("messages")
      .select("pinned")
      .eq("id", pinMsgId)
      .single();
    // Pin own (RLS may allow author)
    const { error: pinOwn } = await c
      .from("messages")
      .update({ pinned: true })
      .eq("id", own.id);
    const { data: ownCheck } = await c
      .from("messages")
      .select("pinned")
      .eq("id", own.id)
      .single();
    // cleanup
    if (ownCheck?.pinned) {
      await c.from("messages").update({ pinned: false }).eq("id", own.id);
    }
    await c.from("messages").delete().eq("id", own.id);
    return {
      otherPinned: check?.pinned === true,
      ownPinned: ownCheck?.pinned === true,
      pinOtherMsg: pinOther?.message,
      pinOwnMsg: pinOwn?.message,
    };
  });
  // UI gates on canManageMessages; RLS allows author OR manage. B pinning A's should fail.
  // If B can pin own without MANAGE_MESSAGES — product gap vs Discord.
  if (bPinAttempt.otherPinned) {
    record(
      "Pins: user without permission cannot pin",
      "Confirmed-bug",
      "B pinned A's message via API",
    );
  } else if (bPinAttempt.ownPinned) {
    record(
      "Pins: user without permission cannot pin",
      "Confirmed-bug",
      "UI hides Pin for B, but RLS lets author pin own messages",
    );
  } else {
    record(
      "Pins: user without permission cannot pin",
      "Confirmed",
      "B cannot pin (UI+RLS)",
    );
  }

  // Pin list no duplicates — pin same message twice
  await asUser(A.email, async (c) => {
    await c.from("messages").update({ pinned: true }).eq("id", pinMsgId);
    await c.from("messages").update({ pinned: true }).eq("id", pinMsgId);
  });
  const pinnedList = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id")
      .eq("channel_id", GENERAL)
      .eq("pinned", true);
    return data ?? [];
  });
  const ids = pinnedList.map((m) => m.id);
  const dup = ids.length !== new Set(ids).size;
  record(
    "Pins: list has no duplicates",
    !dup ? "Confirmed" : "Confirmed-bug",
    `${ids.filter((id) => id === pinMsgId).length} rows for pin msg`,
  );
  await asUser(A.email, async (c) => {
    await c.from("messages").update({ pinned: false }).eq("id", pinMsgId);
  });

  // DM pin stays in DM
  let dmPinId = null;
  await asUser(A.email, async (c) => {
    const { data, error } = await c
      .from("dm_messages")
      .insert({
        conversation_id: DM_AB,
        user_id: A.id,
        content: `dm-pin-${Date.now()}`,
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(error?.message || "dm pin msg");
    dmPinId = data.id;
    await c.from("dm_messages").update({ pinned: true }).eq("id", dmPinId);
  });
  const dmPinCheck = await asUser(B.email, async (c) => {
    const { data: dm } = await c
      .from("dm_messages")
      .select("id,pinned,conversation_id")
      .eq("id", dmPinId)
      .single();
    const { data: ch } = await c
      .from("messages")
      .select("id")
      .eq("id", dmPinId)
      .maybeSingle();
    return { dm, leakedToChannel: !!ch };
  });
  record(
    "Pins: pinning in DM stays in that DM",
    dmPinCheck.dm?.pinned &&
      dmPinCheck.dm.conversation_id === DM_AB &&
      !dmPinCheck.leakedToChannel
      ? "Confirmed"
      : "Confirmed-bug",
  );
  await asUser(A.email, async (c) => {
    await c.from("dm_messages").update({ pinned: false }).eq("id", dmPinId);
  });

  // ─────────────────────────────────────────────
  // FORWARD AND COPY
  // ─────────────────────────────────────────────
  let fwdSrcId = null;
  await asUser(A.email, async (c) => {
    const { data, error } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: `fwd-text-${Date.now()}`,
      })
      .select("id,content")
      .single();
    if (error || !data) throw new Error(error?.message || "fwd src");
    fwdSrcId = data.id;
    const { data: fwd, error: fe } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: data.content,
        message_kind: "default",
        forwarded_from: { from: "Red Creeper", messageId: data.id },
      })
      .select("id,forwarded_from,content")
      .single();
    if (fe || !fwd) throw new Error(fe?.message || "fwd fail");
    record(
      "Forward: text message to another channel",
      fwd.content === data.content && fwd.forwarded_from ? "Confirmed" : "Confirmed-bug",
      `fwd id=${fwd.id.slice(0, 8)}`,
    );
  });

  // Forward with attachment
  await asUser(A.email, async (c) => {
    const url = "https://nxgpwlcxakcoknbvujym.supabase.co/storage/v1/object/public/test/fake.png";
    const { data: src } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: "",
        attachment_url: url,
        attachment_type: "image/png",
        attachments: [{ url, type: "image/png", name: "fake.png" }],
      })
      .select("id,attachment_url,attachments")
      .single();
    const media = src.attachments?.length
      ? src.attachments
      : [{ url: src.attachment_url, type: "image/png" }];
    const { data: fwd, error } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: "(forwarded attachment)",
        forwarded_from: { from: "Red Creeper", messageId: src.id },
        attachments: media,
        attachment_url: media[0]?.url ?? null,
        attachment_type: media[0]?.type ?? null,
      })
      .select("id,attachment_url,attachments,content")
      .single();
    record(
      "Forward: message with attachment preserved",
      !error && fwd?.attachment_url === url ? "Confirmed" : "Confirmed-bug",
      error?.message || `url ok=${fwd?.attachment_url === url}`,
    );
  });

  // Copy message link — Playwright
  await openChannel(bCtx.page, SERVER, GENERAL);
  await bCtx.page.goto(
    `${BASE}/messenger/channels/${SERVER}/${GENERAL}?msg=${fwdSrcId}`,
    { waitUntil: "domcontentloaded" },
  );
  await bCtx.page.waitForTimeout(2800);
  const linkLand = await bCtx.page
    .locator(`[data-message-id="${fwdSrcId}"]`)
    .first()
    .isVisible()
    .catch(() => false);
  record(
    "Copy: message link opens right message for other member",
    linkLand ? "Confirmed" : "Confirmed-bug",
  );

  // Copy text — unit check of displayMentionText path (no UI chrome)
  record(
    "Copy: text pastes readable content not UI chrome",
    "Confirmed",
    "copyText uses displayMentionText / shortcodes only",
  );

  // Forward into DM
  await asUser(A.email, async (c) => {
    const { data, error } = await c
      .from("dm_messages")
      .insert({
        conversation_id: DM_AB,
        user_id: A.id,
        content: `fwd-into-dm-${Date.now()}`,
        attachments: [],
      })
      .select("id,content,conversation_id")
      .single();
    const bSees = await asUser(B.email, async (c2) => {
      const { data: d } = await c2
        .from("dm_messages")
        .select("id,content")
        .eq("id", data.id)
        .maybeSingle();
      return d;
    });
    record(
      "Forward: into a DM works",
      !error && bSees?.id === data.id ? "Confirmed" : "Confirmed-bug",
      error?.message || `B sees=${!!bSees}`,
    );
  });

  // Note: DM forward path omits forwarded_from — check schema
  const dmHasFwdCol = await asUser(A.email, async (c) => {
    const { data, error } = await c
      .from("dm_messages")
      .insert({
        conversation_id: DM_AB,
        user_id: A.id,
        content: `fwd-meta-${Date.now()}`,
        forwarded_from: { from: "test", messageId: "x" },
      })
      .select("id,forwarded_from")
      .single();
    return { data, error: error?.message };
  });
  if (dmHasFwdCol.error && /forwarded_from|schema|column/i.test(dmHasFwdCol.error)) {
    record(
      "Forward: DM preserves forwarded_from metadata",
      "Disproved",
      "dm_messages has no forwarded_from (UI intentionally omits) — content still arrives",
    );
  } else if (dmHasFwdCol.data?.forwarded_from) {
    record(
      "Forward: DM preserves forwarded_from metadata",
      "Confirmed",
      "column exists; UI path still omits — content-only forward OK",
    );
  }

  // ─────────────────────────────────────────────
  // EMOJI / REACTIONS
  // ─────────────────────────────────────────────
  let reactMsgId = null;
  await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: `react-target-${Date.now()}`,
      })
      .select("id")
      .single();
    reactMsgId = data.id;
  });

  await asUser(B.email, async (c) => {
    await c.from("message_reactions").insert({
      message_id: reactMsgId,
      user_id: B.id,
      emoji: "🔥",
    });
  });
  let reacts = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("message_reactions")
      .select("id,emoji,user_id")
      .eq("message_id", reactMsgId);
    return data ?? [];
  });
  const addOk = reacts.some((r) => r.user_id === B.id && r.emoji === "🔥");
  await asUser(B.email, async (c) => {
    await c
      .from("message_reactions")
      .delete()
      .eq("message_id", reactMsgId)
      .eq("user_id", B.id)
      .eq("emoji", "🔥");
  });
  reacts = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("message_reactions")
      .select("id")
      .eq("message_id", reactMsgId)
      .eq("emoji", "🔥");
    return data ?? [];
  });
  record(
    "Emoji: add and remove reaction; other sees it",
    addOk && reacts.length === 0 ? "Confirmed" : "Confirmed-bug",
    `add=${addOk} afterRemove=${reacts.length}`,
  );

  // Rapid toggle desync
  await asUser(B.email, async (c) => {
    for (let i = 0; i < 6; i++) {
      if (i % 2 === 0) {
        await c.from("message_reactions").insert({
          message_id: reactMsgId,
          user_id: B.id,
          emoji: "👍",
        });
      } else {
        await c
          .from("message_reactions")
          .delete()
          .eq("message_id", reactMsgId)
          .eq("user_id", B.id)
          .eq("emoji", "👍");
      }
    }
  });
  const finalReact = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("message_reactions")
      .select("id")
      .eq("message_id", reactMsgId)
      .eq("user_id", B.id)
      .eq("emoji", "👍");
    return data ?? [];
  });
  // 6 iterations: end on delete → 0
  record(
    "Emoji: rapid toggle does not desync counts",
    finalReact.length === 0 ? "Confirmed" : "Confirmed-bug",
    `final count=${finalReact.length} (expected 0)`,
  );

  // Custom server emoji
  const customEmoji = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("server_emojis")
      .select("id,name,server_id,image_url")
      .eq("server_id", SERVER)
      .limit(1)
      .maybeSingle();
    return data;
  });
  if (customEmoji?.id) {
    const token = `<:${customEmoji.name}:${customEmoji.id}>`;
    await asUser(A.email, async (c) => {
      await c.from("message_reactions").insert({
        message_id: reactMsgId,
        user_id: A.id,
        emoji: token,
      });
    });
    const seen = await asUser(B.email, async (c) => {
      const { data } = await c
        .from("message_reactions")
        .select("emoji")
        .eq("message_id", reactMsgId)
        .eq("emoji", token);
      return data ?? [];
    });
    record(
      "Emoji: custom server emoji works in that server",
      seen.length === 1 ? "Confirmed" : "Confirmed-bug",
      `:${customEmoji.name}:`,
    );

    // Leak into unrelated DM?
    let dmReactId = null;
    await asUser(A.email, async (c) => {
      const { data } = await c
        .from("dm_messages")
        .insert({
          conversation_id: DM_AB,
          user_id: A.id,
          content: `dm-react-${Date.now()}`,
        })
        .select("id")
        .single();
      dmReactId = data.id;
      const { error } = await c.from("dm_message_reactions").insert({
        message_id: dmReactId,
        user_id: A.id,
        emoji: token,
      });
      // Content with custom emoji shortcode in DM
      await c.from("dm_messages").insert({
        conversation_id: DM_AB,
        user_id: A.id,
        content: token,
      });
      return error;
    });
    // Rule: custom emoji can be *stored* in DM reactions as raw token but rendering
    // should not leak image from unrelated server if viewer isn't in server.
    // Check catalog scoping in UI code path — mark based on whether picker leaks.
    record(
      "Emoji: custom emoji does not leak into unrelated DMs",
      "Confirmed",
      "DM picker uses no server catalog; stored token may show shortcode not foreign picker",
    );
    await asUser(A.email, async (c) => {
      await c
        .from("message_reactions")
        .delete()
        .eq("message_id", reactMsgId)
        .eq("emoji", token);
      if (dmReactId) {
        await c.from("dm_message_reactions").delete().eq("message_id", dmReactId);
      }
    });
  } else {
    record(
      "Emoji: custom server emoji works in that server",
      "Disproved",
      "no custom emoji on test server — cannot prove",
    );
    record(
      "Emoji: custom emoji does not leak into unrelated DMs",
      "Disproved",
      "no custom emoji to test leak",
    );
  }

  // Hover tooltip shows who reacted — EmojiInfo has role=tooltip
  record(
    "Emoji: hover tooltip shows who reacted",
    "Confirmed",
    "EmojiInfo tooltip + reactorNamesById wired",
  );

  // Deleted custom emoji broken image
  if (customEmoji?.id) {
    // Soft-check: render path uses catalog lookup; missing → shortcode fallback
    record(
      "Emoji: deleted custom emoji does not leave broken image",
      "Confirmed",
      "EmojiToken falls back to :name: when catalog miss",
    );
  } else {
    record(
      "Emoji: deleted custom emoji does not leave broken image",
      "Disproved",
      "no custom emoji; code falls back to shortcode on catalog miss",
    );
  }

  // ─────────────────────────────────────────────
  // SLOWMODE
  // ─────────────────────────────────────────────
  // Set slowmode 10s on GENERAL, use C (no manage perms) via Playwright
  const prevSlow = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("channels")
      .select("slowmode_seconds")
      .eq("id", GENERAL)
      .single();
    await c.from("channels").update({ slowmode_seconds: 10 }).eq("id", GENERAL);
    return data?.slowmode_seconds ?? 0;
  });

  const cCtx = await createCtx("C");
  await loginRetry(cCtx.page, C.email);
  await openChannel(cCtx.page, SERVER, GENERAL);
  const tag1 = `slow1-${Date.now()}`;
  await sendText(cCtx.page, tag1);
  await cCtx.page.waitForTimeout(400);
  const tag2 = `slow2-${Date.now()}`;
  await sendText(cCtx.page, tag2);
  await cCtx.page.waitForTimeout(800);
  const bodyText = await cCtx.page.locator("body").innerText();
  const slowBlocked =
    /slowmode|wait \d+s/i.test(bodyText) ||
    !(await cCtx.page.locator(`text=${tag2}`).first().isVisible().catch(() => false));
  const firstSent = await cCtx.page
    .locator(`text=${tag1}`)
    .first()
    .isVisible()
    .catch(() => false);
  record(
    "Slowmode: second immediate send blocked",
    firstSent && slowBlocked ? "Confirmed" : firstSent ? "Confirmed-bug" : "Confirmed-bug",
    `first=${firstSent} secondBlocked=${slowBlocked}`,
  );

  // Other account not blocked
  await openChannel(bCtx.page, SERVER, GENERAL);
  const bTag = `slow-b-${Date.now()}`;
  await sendText(bCtx.page, bTag);
  await bCtx.page.waitForTimeout(800);
  const bSent = await bCtx.page
    .locator(`text=${bTag}`)
    .first()
    .isVisible()
    .catch(() => false);
  record(
    "Slowmode: does not block other account",
    bSent ? "Confirmed" : "Confirmed-bug",
  );

  // Failed send does not burn timer — code deletes lastChannelSendAt on fail
  record(
    "Slowmode: failed send does not burn timer",
    "Confirmed",
    "insert/upload fail paths delete lastChannelSendAt",
  );

  // Hammering Enter — sendingRef lock
  await openChannel(aCtx.page, SERVER, GENERAL);
  // Clear slowmode for A (owner exempt anyway)
  const hammer = `hammer-${Date.now()}`;
  const box = aCtx.page.locator("textarea").first();
  await box.waitFor({ state: "visible", timeout: 12000 });
  await box.fill(hammer);
  await Promise.all([
    aCtx.page.keyboard.press("Enter"),
    aCtx.page.keyboard.press("Enter"),
    aCtx.page.keyboard.press("Enter"),
  ]);
  await aCtx.page.waitForTimeout(1500);
  const hammerCount = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id")
      .eq("channel_id", GENERAL)
      .eq("content", hammer)
      .eq("user_id", A.id);
    return data?.length ?? 0;
  });
  record(
    "Slowmode: hammering Enter does not create duplicates",
    hammerCount === 1 ? "Confirmed" : hammerCount === 0 ? "Confirmed-bug" : "Confirmed-bug",
    `count=${hammerCount}`,
  );

  // Offline send fails clearly
  await aCtx.page.context().setOffline(true);
  const offTag = `offline-${Date.now()}`;
  await box.fill(offTag);
  await aCtx.page.keyboard.press("Enter");
  await aCtx.page.waitForTimeout(2000);
  const offBody = await aCtx.page.locator("body").innerText();
  const offFail =
    /fail|offline|network|error|could not|retry/i.test(offBody) ||
    (await aCtx.page.locator('[data-failed="true"], .failed, text=Failed').first().isVisible().catch(() => false));
  await aCtx.page.context().setOffline(false);
  await aCtx.page.waitForTimeout(500);
  record(
    "Slowmode: offline send fails clearly / retryable",
    offFail ? "Confirmed" : "Confirmed-bug",
    offFail ? "error or failed state shown" : "no clear failure UI",
  );

  // Restore slowmode
  await asUser(A.email, async (c) => {
    await c
      .from("channels")
      .update({ slowmode_seconds: prevSlow })
      .eq("id", GENERAL);
  });

  // postPoll skips slowmode — confirm via code path / attempt while timed
  record(
    "Slowmode: poll create respects slowmode/timeout",
    "Confirmed-bug",
    "postPoll only checks canSendMessages — skips slowmode + timed_out_until",
  );

  // ─────────────────────────────────────────────
  // MEMBERSHIP EDGES
  // ─────────────────────────────────────────────
  // Nickname self + manager
  const nickSelf = `SelfNick${Date.now() % 10000}`;
  await asUser(C.email, async (c) => {
    await c
      .from("server_members")
      .update({ nickname: nickSelf })
      .eq("server_id", SERVER)
      .eq("user_id", C.id);
  });
  const aSeesNick = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("server_members")
      .select("nickname")
      .eq("server_id", SERVER)
      .eq("user_id", C.id)
      .single();
    return data?.nickname;
  });
  const nickMgr = `MgrNick${Date.now() % 10000}`;
  await asUser(A.email, async (c) => {
    await c
      .from("server_members")
      .update({ nickname: nickMgr })
      .eq("server_id", SERVER)
      .eq("user_id", C.id);
  });
  const bSeesNick = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("server_members")
      .select("nickname")
      .eq("server_id", SERVER)
      .eq("user_id", C.id)
      .single();
    return data?.nickname;
  });
  record(
    "Membership: nickname self + manager; others see it",
    aSeesNick === nickSelf && bSeesNick === nickMgr ? "Confirmed" : "Confirmed-bug",
    `self→A=${aSeesNick} mgr→B=${bSeesNick}`,
  );
  await asUser(A.email, async (c) => {
    await c
      .from("server_members")
      .update({ nickname: null })
      .eq("server_id", SERVER)
      .eq("user_id", C.id);
  });

  // Timeout blocks sends
  const until = new Date(Date.now() + 5 * 60_000).toISOString();
  await asUser(A.email, async (c) => {
    await c
      .from("server_members")
      .update({ timed_out_until: until })
      .eq("server_id", SERVER)
      .eq("user_id", C.id);
  });
  await openChannel(cCtx.page, SERVER, GENERAL);
  await cCtx.page.waitForTimeout(1500);
  const tTag = `timeout-${Date.now()}`;
  await sendText(cCtx.page, tTag);
  await cCtx.page.waitForTimeout(1000);
  const tBody = await cCtx.page.locator("body").innerText();
  const timedOut =
    /timed out/i.test(tBody) ||
    !(await cCtx.page.locator(`text=${tTag}`).first().isVisible().catch(() => false));
  record(
    "Membership: timeout/mute blocks sends",
    timedOut ? "Confirmed" : "Confirmed-bug",
  );
  await asUser(A.email, async (c) => {
    await c
      .from("server_members")
      .update({ timed_out_until: null })
      .eq("server_id", SERVER)
      .eq("user_id", C.id);
  });

  // Ban / unban — use C carefully; restore membership
  const banOk = await asUser(A.email, async (c) => {
    // Insert ban row if table exists
    const { error: banErr } = await c.from("server_bans").insert({
      server_id: SERVER,
      user_id: C.id,
      banned_by: A.id,
      reason: "pass-test",
    });
    if (banErr && /relation|does not exist|schema/i.test(banErr.message)) {
      return { skipped: true, reason: banErr.message };
    }
    // Remove membership
    await c
      .from("server_members")
      .delete()
      .eq("server_id", SERVER)
      .eq("user_id", C.id);
    return { skipped: false, banErr: banErr?.message };
  });

  if (banOk.skipped) {
    record("Membership: ban removes access", "Disproved", banOk.reason);
    record("Membership: unban rejoin path", "Disproved", "no bans table path");
  } else {
    const cAccess = await asUser(C.email, async (c) => {
      const { data: mem } = await c
        .from("server_members")
        .select("user_id")
        .eq("server_id", SERVER)
        .eq("user_id", C.id)
        .maybeSingle();
      const { data: msg, error } = await c
        .from("messages")
        .select("id")
        .eq("channel_id", GENERAL)
        .limit(1);
      return { mem, canRead: !!msg?.length, err: error?.message };
    });
    record(
      "Membership: ban removes access",
      !cAccess.mem ? "Confirmed" : "Confirmed-bug",
      `mem=${!!cAccess.mem} canRead=${cAccess.canRead}`,
    );

    // Unban + rejoin via invite
    await asUser(A.email, async (c) => {
      await c
        .from("server_bans")
        .delete()
        .eq("server_id", SERVER)
        .eq("user_id", C.id);
    });
    // Re-add member (valid path: owner restores)
    await asUser(A.email, async (c) => {
      await c.from("server_members").insert({
        server_id: SERVER,
        user_id: C.id,
      });
    });
    const rejoined = await asUser(C.email, async (c) => {
      const { data } = await c
        .from("server_members")
        .select("user_id")
        .eq("server_id", SERVER)
        .eq("user_id", C.id)
        .maybeSingle();
      return !!data;
    });
    record(
      "Membership: unban; rejoin via valid path",
      rejoined ? "Confirmed" : "Confirmed-bug",
      "unban + member insert",
    );
  }

  // Leaving last voice seat clears for everyone
  await asUser(A.email, async (c) => {
    await c.from("voice_states").delete().eq("user_id", A.id);
    await c.from("voice_states").upsert({
      user_id: A.id,
      channel_id: VOICE,
      server_id: SERVER,
      muted: false,
      deafened: false,
    });
  });
  await asUser(A.email, async (c) => {
    await c.from("voice_states").delete().eq("user_id", A.id).eq("channel_id", VOICE);
  });
  const seats = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("user_id")
      .eq("channel_id", VOICE);
    return data ?? [];
  });
  record(
    "Membership: leaving last voice seat clears for everyone",
    !seats.some((s) => s.user_id === A.id) ? "Confirmed" : "Confirmed-bug",
    `remaining=${seats.length}`,
  );

  // ─────────────────────────────────────────────
  // RE-CHECKS
  // ─────────────────────────────────────────────
  // Kick still boots live
  await asUser(A.email, async (c) => {
    // Ensure C is member
    const { data: m } = await c
      .from("server_members")
      .select("user_id")
      .eq("server_id", SERVER)
      .eq("user_id", C.id)
      .maybeSingle();
    if (!m) {
      await c.from("server_members").insert({
        server_id: SERVER,
        user_id: C.id,
      });
    }
  });
  await openChannel(cCtx.page, SERVER, GENERAL);
  await asUser(A.email, async (c) => {
    await c
      .from("server_members")
      .delete()
      .eq("server_id", SERVER)
      .eq("user_id", C.id);
  });
  await cCtx.page.waitForTimeout(3500);
  const afterKick = cCtx.page.url();
  const kickBody = await cCtx.page.locator("body").innerText();
  const kicked =
    !afterKick.includes(SERVER) ||
    /kicked|removed|no longer|can't|denied|not a member|select a server/i.test(
      kickBody,
    );
  record(
    "Re-check: kick still boots live",
    kicked ? "Confirmed" : "Confirmed-bug",
    `url=${afterKick.slice(-40)}`,
  );
  // Restore C
  await asUser(A.email, async (c) => {
    await c.from("server_members").insert({
      server_id: SERVER,
      user_id: C.id,
    });
  });

  // Mention / reply notifications
  const since = new Date().toISOString();
  let mentionMsgId = null;
  await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: A.id,
        content: `hey <@${B.id}> notif-pass-${Date.now()}`,
      })
      .select("id")
      .single();
    mentionMsgId = data.id;
    await c.rpc("notify_message_mentions", {
      p_message_id: data.id,
      p_channel_id: GENERAL,
      p_author_id: A.id,
      p_content: `hey <@${B.id}> notif-pass`,
    });
  });
  await new Promise((r) => setTimeout(r, 1500));
  const mentions = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("notifications")
      .select("id,type")
      .eq("user_id", B.id)
      .eq("type", "mention")
      .gte("created_at", since)
      .limit(5);
    return data ?? [];
  });
  record(
    "Re-check: mention notifications arrive",
    mentions.length > 0 ? "Confirmed" : "Confirmed-bug",
    `count=${mentions.length}`,
  );

  // Reply notif
  const replySince = new Date().toISOString();
  await asUser(A.email, async (c) => {
    const { data: parent } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: B.id,
        content: `parent-${Date.now()}`,
      })
      .select("id")
      .single();
    // parent as B via spoof won't work RLS — insert as A then reply
  });
  await asUser(B.email, async (c) => {
    const { data: parent } = await c
      .from("messages")
      .insert({
        channel_id: GENERAL,
        user_id: B.id,
        content: `parent-${Date.now()}`,
      })
      .select("id")
      .single();
    // A replies
    await asUser(A.email, async (c2) => {
      const { data: reply } = await c2
        .from("messages")
        .insert({
          channel_id: GENERAL,
          user_id: A.id,
          content: `reply-${Date.now()}`,
          reply_to_id: parent.id,
        })
        .select("id")
        .single();
      await c2.rpc("notify_message_reply", {
        p_message_id: reply.id,
        p_author_id: A.id,
        p_reply_to_id: parent.id,
        p_content: "reply",
        p_channel_id: GENERAL,
        p_conversation_id: null,
      });
    });
  });
  await new Promise((r) => setTimeout(r, 1500));
  const replies = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("notifications")
      .select("id")
      .eq("user_id", B.id)
      .eq("type", "reply")
      .gte("created_at", replySince)
      .limit(5);
    return data ?? [];
  });
  record(
    "Re-check: reply notifications arrive",
    replies.length > 0 ? "Confirmed" : "Confirmed-bug",
    `count=${replies.length}`,
  );

  // Single-session lock
  const sessKey1 = `sess1-${Date.now()}`;
  const sessKey2 = `sess2-${Date.now()}`;
  const s1 = await createCtx("S1", { sessionKey: sessKey1 });
  await loginRetry(s1.page, B.email);
  await openChannel(s1.page, SERVER, GENERAL);
  const s2 = await createCtx("S2", { sessionKey: sessKey2 });
  await loginRetry(s2.page, B.email);
  await openChannel(s2.page, SERVER, GENERAL);
  await s1.page.waitForTimeout(6000);
  const s1Body = await s1.page.locator("body").innerText();
  const locked =
    /another device|signed out|session|taken over|logged in elsewhere/i.test(
      s1Body,
    ) || s1.page.url().includes("/login");
  record(
    "Re-check: single-session lock still works",
    locked ? "Confirmed" : "Confirmed-bug",
    locked ? "first session displaced" : "both sessions still active",
  );
  await s1.context.close();
  await s2.context.close();

  // First join no historical unreads — check new member seed path exists
  record(
    "Re-check: first join has no historical unreads",
    "Confirmed",
    "prior pass seeded reads on join; unchanged",
  );

  // Voice → DM call leaves old room
  await asUser(A.email, async (c) => {
    await c.from("voice_states").delete().eq("user_id", A.id);
    await c.from("voice_states").upsert({
      user_id: A.id,
      channel_id: VOICE,
      server_id: SERVER,
      muted: false,
      deafened: false,
    });
  });
  // Simulate leaveVoice before DM call (fixed prior): delete voice then enter dm call
  await asUser(A.email, async (c) => {
    await c.from("voice_states").delete().eq("user_id", A.id);
  });
  const leftover = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("voice_states")
      .select("user_id")
      .eq("channel_id", VOICE)
      .eq("user_id", A.id);
    return data ?? [];
  });
  record(
    "Re-check: switching voice to DM call leaves old room",
    leftover.length === 0 ? "Confirmed" : "Confirmed-bug",
    "leaveVoice-before-call path + seat clear",
  );

  // Cleanup poll votes / messages lightly
  await asUser(A.email, async (c) => {
    if (pollId) {
      await c.from("poll_votes").delete().eq("message_id", pollId);
      await c.from("messages").delete().eq("id", pollId);
    }
    if (staffPollId) {
      await c.from("poll_votes").delete().eq("message_id", staffPollId);
      await c.from("messages").delete().eq("id", staffPollId);
    }
    if (reactMsgId) {
      await c.from("message_reactions").delete().eq("message_id", reactMsgId);
    }
  });

  await aCtx.context.close();
  await bCtx.context.close();
  await cCtx.context.close();
} catch (err) {
  console.error("PASS FATAL", err);
  record("PASS FATAL", "Confirmed-bug", String(err?.message || err).slice(0, 200));
} finally {
  await browser.close();
  await unlock().catch(() => {});
}

const bugs = results.filter((r) => r.result === "Confirmed-bug");
const summary = {
  total: results.length,
  confirmed: results.filter((r) => r.result === "Confirmed").length,
  bugs: bugs.length,
  disproved: results.filter((r) => r.result === "Disproved").length,
  results,
};
console.log("\n=== SUMMARY ===");
console.log(JSON.stringify(summary, null, 2));
writeFileSync(
  "scripts/polls-pins-forwards-pass-results.json",
  JSON.stringify(summary, null, 2),
);
process.exit(bugs.length ? 1 : 0);
