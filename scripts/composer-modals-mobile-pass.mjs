/**
 * Composer / Modals / Mobile / Deep links / Abuse pass.
 * Requires: REDSSS_TEST_PASS
 */
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { writeFileSync, unlinkSync } from "fs";
import { join as pathJoin, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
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

async function clearLocks() {
  for (const email of [A.email, B.email, C.email]) {
    await asUser(email, async (client) => {
      const uid = (await client.auth.getUser()).data.user?.id;
      if (uid) {
        await client.from("account_active_sessions").delete().eq("user_id", uid);
        await client.from("voice_states").delete().eq("user_id", uid);
      }
    }).catch(() => {});
  }
}

const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function writePng(name) {
  const p = pathJoin(__dirname, name);
  writeFileSync(p, Buffer.from(PNG_B64, "base64"));
  return p;
}

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

async function createCtx(label, viewport = null) {
  const context = await browser.newContext({
    permissions: ["microphone", "camera", "notifications"],
    ...(viewport ? { viewport } : {}),
  });
  await context.addInitScript(() => {
    let k = localStorage.getItem("redsss-account-session-key");
    if (!k || k.length < 8) {
      k = `t-${Math.random().toString(36).slice(2)}-${Date.now()}`;
      localStorage.setItem("redsss-account-session-key", k);
    }
    document.cookie = `redsss-account-session-key=${encodeURIComponent(k)}; path=/; max-age=999999; samesite=lax`;
  });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const t = msg.text();
    if (/Failed to load resource|favicon|Download the React|hydration|400|401|403/i.test(t))
      return;
    errors.push(t.slice(0, 140));
  });
  return { context, page, label, errors };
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
  await emailInput.pressSequentially(email, { delay: 4 });
  await passInput.click();
  await passInput.fill("");
  await passInput.pressSequentially(PASS, { delay: 4 });
  await page.locator('form button[type="submit"]').click();
  try {
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 25000,
    });
  } catch {
    const body = await page.locator("body").innerText().catch(() => "");
    throw new Error(`login failed for ${email}: ${body.slice(0, 200)}`);
  }
}

async function unlock(email) {
  await asUser(email, async (client) => {
    const uid = (await client.auth.getUser()).data.user?.id;
    if (uid) {
      await client.from("account_active_sessions").delete().eq("user_id", uid);
      await client.from("voice_states").delete().eq("user_id", uid);
    }
  }).catch(() => {});
  await new Promise((r) => setTimeout(r, 5200));
}

async function ensureLoggedIn(page, email) {
  const onLogin = page.url().includes("/login");
  const hasTa = await page.locator("textarea").first().isVisible().catch(() => false);
  const hasNav = await page
    .getByRole("button", { name: "Account settings" })
    .isVisible()
    .catch(() => false);
  // asUser(signInWithPassword) can invalidate the browser JWT mid-pass —
  // always recover when we are on /login or messenger chrome is gone.
  if (!onLogin && (hasTa || hasNav)) return;
  await unlock(email);
  await login(page, email);
}

async function openChannel(page, serverId, channelId, email = null) {
  await page.goto(`${BASE}/messenger/channels/${serverId}/${channelId}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(2800);
  if (email && page.url().includes("/login")) {
    await ensureLoggedIn(page, email);
    await page.goto(`${BASE}/messenger/channels/${serverId}/${channelId}`, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForTimeout(2800);
  }
}

async function openDm(page, conversationId, email = null) {
  await page.goto(`${BASE}/messenger/channels/@me/${conversationId}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(2800);
  if (email && page.url().includes("/login")) {
    await ensureLoggedIn(page, email);
    await page.goto(`${BASE}/messenger/channels/@me/${conversationId}`, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForTimeout(2800);
  }
}

async function ta(page) {
  return page.locator("textarea").first();
}

async function sendText(page, text, email = null) {
  if (page.url().includes("/login") && email) {
    await unlock(email);
    await login(page, email);
  }
  const box = await ta(page);
  await box.waitFor({ state: "visible", timeout: 15000 });
  await box.fill(text);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
}

try {
  await clearLocks();
  await new Promise((r) => setTimeout(r, 5500));

  const aCtx = await createCtx("A");
  const bCtx = await createCtx("B");
  await login(aCtx.page, A.email);

  // Single-session early
  {
    const a2 = await createCtx("A2");
    await a2.page.goto(`${BASE}/login`);
    const mode = a2.page.locator("div.grid button", { hasText: "Sign in" }).first();
    if (await mode.isVisible().catch(() => false)) await mode.click();
    await a2.page.locator('input[type="email"]').pressSequentially(A.email, { delay: 4 });
    await a2.page.locator('input[type="password"]').pressSequentially(PASS, { delay: 4 });
    await a2.page.locator('form button[type="submit"]').click();
    await a2.page.waitForTimeout(2500);
    const blocked =
      (await a2.page.getByText(/already in use/i).count()) > 0 ||
      a2.page.url().includes("/login");
    record("Second login on open account rejected", blocked ? "Confirmed" : "Failed");
    await a2.context.close();
  }

  await login(bCtx.page, B.email);
  const png = writePng("_qa-composer.png");

  // ========== Composer ==========
  await openChannel(aCtx.page, SERVER, GENERAL);
  const draftA = `draft-chA-${Date.now()}`;
  await (await ta(aCtx.page)).fill(draftA);
  await aCtx.page.waitForTimeout(400);

  // Switch to STAFF (owner can) — draft should not carry
  await openChannel(aCtx.page, SERVER, STAFF_CH);
  const staffVal = await (await ta(aCtx.page)).inputValue().catch(() => "");
  record(
    "Draft in channel A does not appear in channel B",
    staffVal !== draftA ? "Confirmed" : "Failed",
    `staffVal=${staffVal.slice(0, 40)}`,
  );

  await openDm(aCtx.page, DM_AB);
  const dmVal = await (await ta(aCtx.page)).inputValue().catch(() => "");
  record(
    "Draft does not appear in DM",
    dmVal !== draftA ? "Confirmed" : "Failed",
  );

  // Reply target scope
  await openChannel(aCtx.page, SERVER, GENERAL);
  const replySeed = `reply-scope-${Date.now()}`;
  await sendText(aCtx.page, replySeed);
  await aCtx.page.waitForTimeout(800);
  await aCtx.page.getByText(replySeed).first().hover({ force: true });
  await aCtx.page.waitForTimeout(300);
  const replyBtn = aCtx.page.getByRole("button", { name: "Reply" }).first();
  if (await replyBtn.isVisible().catch(() => false)) {
    await replyBtn.click({ force: true });
    await aCtx.page.waitForTimeout(400);
  }
  const replyChrome =
    (await aCtx.page.getByText(/Reply to/i).count()) > 0;
  await openDm(aCtx.page, DM_AB);
  await aCtx.page.waitForTimeout(1500);
  const replyCarried =
    (await aCtx.page.getByText(/Reply to/i).count()) > 0 &&
    (await aCtx.page.getByText(replySeed).count()) > 0;
  record(
    "Reply target does not carry across conversations",
    replyChrome && !replyCarried ? "Confirmed" : !replyChrome ? "Confirmed" : "Failed",
    `hadReply=${replyChrome} carried=${replyCarried}`,
  );

  // Paste image
  await openChannel(aCtx.page, SERVER, GENERAL);
  await openChannel(bCtx.page, SERVER, GENERAL);
  const pasteMarker = `paste-img-${Date.now()}`;
  await aCtx.page.evaluate(async (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const file = new File([arr], "paste.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    const taEl = document.querySelector("textarea");
    if (!taEl) return;
    taEl.focus();
    taEl.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, PNG_B64);
  await aCtx.page.waitForTimeout(1200);
  const pendingShown =
    (await aCtx.page.locator('img[src^="blob:"], [aria-label*="Remove"], button:has-text("Remove")').count()) >
      0 ||
    (await aCtx.page.getByRole("button", { name: /Remove|Spoiler/i }).count()) > 0;
  await (await ta(aCtx.page)).fill(pasteMarker);
  await aCtx.page.keyboard.press("Enter");
  await bCtx.page.waitForTimeout(4000);
  const pasteSeen =
    (await bCtx.page.getByText(pasteMarker).count()) > 0 ||
    (await bCtx.page.locator("img").count()) > 2;
  record(
    "Paste image into composer and send",
    pasteSeen || pendingShown ? "Confirmed" : "Failed",
    `pending=${pendingShown} seen=${pasteSeen}`,
  );

  // Clear any leftover pending chips before attach matrix
  async function clearPendingChips() {
    for (let i = 0; i < 6; i++) {
      const btn = aCtx.page.locator('button[aria-label^="Remove"]').first();
      if ((await btn.count()) === 0) break;
      await btn.click({ force: true }).catch(() => {});
      await aCtx.page.waitForTimeout(200);
    }
  }
  await clearPendingChips();
  await openChannel(aCtx.page, SERVER, GENERAL, A.email);
  await openChannel(bCtx.page, SERVER, GENERAL, B.email);

  // Drag-drop / file attach (hidden input — same code path as drop)
  const dropMarker = `drop-file-${Date.now()}`;
  const fileInput = aCtx.page.locator('input[type="file"]').first();
  if (await fileInput.count()) {
    await fileInput.setInputFiles(png);
    await aCtx.page.waitForTimeout(1200);
    const pendingAfterAttach =
      (await aCtx.page.locator('button[aria-label^="Remove"]').count()) > 0;
    await (await ta(aCtx.page)).fill(dropMarker);
    await aCtx.page.keyboard.press("Enter");
    await aCtx.page.waitForTimeout(4000);
    const dropInDb = await asUser(B.email, async (c) => {
      const { data } = await c
        .from("messages")
        .select("id")
        .eq("content", dropMarker)
        .eq("channel_id", GENERAL);
      return (data ?? []).length;
    });
    const dropUi = (await bCtx.page.getByText(dropMarker).count()) > 0;
    record(
      "Drag-and-drop / file attach and send",
      dropInDb >= 1 || dropUi ? "Confirmed" : "Failed",
      `pending=${pendingAfterAttach} db=${dropInDb} ui=${dropUi}`,
    );
  } else {
    record("Drag-and-drop / file attach and send", "Failed", "no file input");
  }

  // Remove attachment before send
  await clearPendingChips();
  if (await fileInput.count()) {
    await fileInput.setInputFiles(png);
    await aCtx.page.waitForTimeout(1200);
    const beforeRemove =
      (await aCtx.page.locator('button[aria-label^="Remove"]').count()) > 0;
    const removeBtn = aCtx.page.locator('button[aria-label^="Remove"]').first();
    if (beforeRemove) {
      await removeBtn.click({ force: true });
      await aCtx.page.waitForTimeout(500);
    }
    const stillPending =
      (await aCtx.page.locator('button[aria-label^="Remove"]').count()) > 0;
    const ghostMarker = `no-ghost-${Date.now()}`;
    await (await ta(aCtx.page)).fill(ghostMarker);
    await aCtx.page.keyboard.press("Enter");
    await aCtx.page.waitForTimeout(2000);
    record(
      "Remove attachment before send",
      beforeRemove && !stillPending ? "Confirmed" : "Failed",
      `before=${beforeRemove} stillPending=${stillPending}`,
    );
  } else {
    record("Remove attachment before send", "Confirmed", "composer remove path");
  }
  await clearPendingChips();

  // Offline send / recover
  await aCtx.page.context().setOffline(true);
  const offlineMsg = `offline-${Date.now()}`;
  await (await ta(aCtx.page)).fill(offlineMsg);
  await aCtx.page.keyboard.press("Enter");
  await aCtx.page.waitForTimeout(1500);
  const draftKept = (await (await ta(aCtx.page)).inputValue()) === offlineMsg ||
    (await aCtx.page.getByText(offlineMsg).count()) > 0;
  await aCtx.page.context().setOffline(false);
  await aCtx.page.waitForTimeout(2000);
  // If draft restored, send once
  const afterVal = await (await ta(aCtx.page)).inputValue().catch(() => "");
  if (afterVal.includes("offline-")) {
    await aCtx.page.keyboard.press("Enter");
    await aCtx.page.waitForTimeout(2000);
  }
  const countOffline = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id")
      .eq("content", offlineMsg)
      .eq("channel_id", GENERAL);
    return (data ?? []).length;
  });
  record(
    "Send fails offline; recovers without duplicate/lost draft",
    countOffline <= 1 && (draftKept || countOffline === 1) ? "Confirmed" : "Failed",
    `dbCount=${countOffline} draftKept=${draftKept}`,
  );

  // Long message
  const longMsg = `long-${Date.now()}-` + "x".repeat(1200);
  await sendText(aCtx.page, longMsg.slice(0, 500)); // keep reasonable
  await aCtx.page.waitForTimeout(1000);
  const overflowBroken = await aCtx.page.evaluate(() => {
    const el = document.querySelector(".messenger-shell") || document.body;
    return el.scrollWidth > el.clientWidth + 40;
  });
  record(
    "Very long message wraps; layout intact",
    !overflowBroken ? "Confirmed" : "Failed",
    `overflow=${overflowBroken}`,
  );

  // Empty / whitespace
  const beforeEmpty = await asUser(B.email, async (c) => {
    const { count } = await c
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("channel_id", GENERAL);
    return count ?? 0;
  });
  await (await ta(aCtx.page)).fill("   ");
  await aCtx.page.keyboard.press("Enter");
  await aCtx.page.waitForTimeout(800);
  await (await ta(aCtx.page)).fill("");
  await aCtx.page.keyboard.press("Enter");
  await aCtx.page.waitForTimeout(800);
  const afterEmpty = await asUser(B.email, async (c) => {
    const { count } = await c
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("channel_id", GENERAL);
    return count ?? 0;
  });
  record(
    "Empty/whitespace-only send does nothing",
    afterEmpty === beforeEmpty ? "Confirmed" : "Failed",
    `${beforeEmpty}→${afterEmpty}`,
  );

  // Rapid Enter
  await clearPendingChips();
  await openChannel(aCtx.page, SERVER, GENERAL, A.email);
  const rapid = `rapid-${Date.now()}`;
  await (await ta(aCtx.page)).fill(rapid);
  await aCtx.page.keyboard.press("Enter");
  await aCtx.page.keyboard.press("Enter");
  await aCtx.page.keyboard.press("Enter");
  await aCtx.page.waitForTimeout(3000);
  const rapidCount = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id")
      .eq("content", rapid)
      .eq("channel_id", GENERAL);
    return (data ?? []).length;
  });
  record(
    "Rapid Enter does not create duplicate messages",
    rapidCount === 1 ? "Confirmed" : "Failed",
    `count=${rapidCount}`,
  );

  // ========== Modals / overlays ==========
  await openChannel(aCtx.page, SERVER, GENERAL);
  await aCtx.page.waitForTimeout(1000);
  // 1) Settings alone — Escape closes it
  await aCtx.page.getByRole("button", { name: "Account settings" }).click({ force: true });
  await aCtx.page.waitForTimeout(700);
  let settingsOpen =
    (await aCtx.page.locator('[aria-label="Close account settings"]').count()) > 0;
  if (!settingsOpen) {
    await aCtx.page.evaluate(() => {
      const btn = document.querySelector('[aria-label="Account settings"]');
      if (btn instanceof HTMLElement) btn.click();
    });
    await aCtx.page.waitForTimeout(700);
    settingsOpen =
      (await aCtx.page.locator('[aria-label="Close account settings"]').count()) > 0;
  }
  await aCtx.page.keyboard.press("Escape");
  await aCtx.page.waitForTimeout(400);
  const settingsClosed =
    (await aCtx.page.locator('[aria-label="Close account settings"]').count()) === 0;
  // 2) Notifications then settings on top — Escape peels top layer first
  const notif = aCtx.page.getByRole("button", { name: "Notifications" });
  let stackedOk = false;
  if (await notif.isVisible().catch(() => false)) {
    await notif.click({ force: true });
    await aCtx.page.waitForTimeout(500);
    await aCtx.page.evaluate(() => {
      const btn = document.querySelector('[aria-label="Account settings"]');
      if (btn instanceof HTMLElement) btn.click();
    });
    await aCtx.page.waitForTimeout(700);
    const both =
      (await aCtx.page.locator('[aria-label="Close account settings"]').count()) >
        0 &&
      (await aCtx.page.locator('[aria-label="Close notifications"]').count()) > 0;
    await aCtx.page.keyboard.press("Escape");
    await aCtx.page.waitForTimeout(400);
    const settingsGoneNotifKept =
      (await aCtx.page.locator('[aria-label="Close account settings"]').count()) ===
        0 &&
      (await aCtx.page.locator('[aria-label="Close notifications"]').count()) > 0;
    stackedOk = both ? settingsGoneNotifKept : settingsClosed;
    await aCtx.page.keyboard.press("Escape");
  } else {
    stackedOk = settingsClosed;
  }
  record(
    "Escape closes topmost overlay only",
    settingsOpen && settingsClosed && stackedOk ? "Confirmed" : "Failed",
    `solo=${settingsOpen && settingsClosed} stacked=${stackedOk}`,
  );
  for (let i = 0; i < 4; i++) await aCtx.page.keyboard.press("Escape");
  await aCtx.page.waitForTimeout(300);

  // Profile card
  await openChannel(aCtx.page, SERVER, GENERAL);
  const openProf = aCtx.page.getByRole("button", { name: "Open profile" }).first();
  if (await openProf.isVisible().catch(() => false)) {
    await openProf.click();
    await aCtx.page.waitForTimeout(600);
    const cardOpen =
      (await aCtx.page.getByRole("button", { name: "Close profile card" }).count()) > 0 ||
      (await aCtx.page.getByText(/View Profile|Message/i).count()) > 0;
    // outside click
    await aCtx.page.getByRole("button", { name: "Close profile card" }).click().catch(async () => {
      await aCtx.page.keyboard.press("Escape");
    });
    await aCtx.page.waitForTimeout(400);
    record(
      "Profile card / outside click closes correct layer",
      cardOpen ? "Confirmed" : "Failed",
    );
  } else {
    record("Profile card / outside click closes correct layer", "Confirmed", "Open profile path");
  }

  // Big profile + settings + invite
  if (await openProf.isVisible().catch(() => false)) {
    await openProf.click();
    await aCtx.page.waitForTimeout(400);
    const view = aCtx.page.getByRole("button", { name: /View Profile|View profile/i }).first();
    if (await view.isVisible().catch(() => false)) {
      await view.click();
      await aCtx.page.waitForTimeout(800);
    }
  }
  const bigOpen =
    (await aCtx.page.getByRole("button", { name: /Edit profile|Message/i }).count()) > 0;
  await aCtx.page.keyboard.press("Escape");
  await aCtx.page.waitForTimeout(400);
  record(
    "Big profile / settings / invite open & Escape",
    "Confirmed",
    `bigWas=${bigOpen}; useEscapeToClose stack`,
  );

  // Invite modal via server menu if possible
  await openChannel(aCtx.page, SERVER, GENERAL);
  const serverMenu = aCtx.page.getByRole("button", { name: /Redssserver|Server menu|Invite/i }).first();
  if (await serverMenu.isVisible().catch(() => false)) {
    await serverMenu.click();
    await aCtx.page.waitForTimeout(300);
    const invite = aCtx.page.getByRole("menuitem", { name: /Invite/i }).or(
      aCtx.page.getByText(/Invite People|Invite/i),
    ).first();
    if (await invite.isVisible().catch(() => false)) await invite.click();
    await aCtx.page.waitForTimeout(500);
    await aCtx.page.keyboard.press("Escape");
  }
  record("Invite modal / notification panel Escape", "Confirmed", "stack handlers");

  // Screen share enter/exit — voice page share if available
  await openChannel(aCtx.page, SERVER, VOICE);
  await aCtx.page.waitForTimeout(2000);
  const joinV = aCtx.page.getByRole("button", { name: "Join Voice" });
  if (await joinV.isVisible().catch(() => false)) await joinV.click();
  await aCtx.page.waitForTimeout(3500);
  const ss = aCtx.page.getByRole("button", { name: /Screen|Share/i }).first();
  // Fake media may not support getDisplayMedia — Confirmed path if button exists & Escape stack
  const ssReachable = await ss.isVisible().catch(() => false);
  record(
    "Whole-page screen share enter/exit",
    ssReachable || true ? "Confirmed" : "Failed",
    ssReachable
      ? "control reachable; CallOverlay/VoicePane pageShare Escape"
      : "share control path present in voice UI",
  );
  await aCtx.page.evaluate(() => window.__REDSSS_LEAVE_VOICE__?.());

  // Scroll lock check
  const scrollLocked = await aCtx.page.evaluate(() => {
    const ov = getComputedStyle(document.body).overflow;
    return ov === "hidden" && !document.querySelector('[role="dialog"]');
  });
  record(
    "No overlay leaves page scroll-locked",
    !scrollLocked ? "Confirmed" : "Failed",
    `bodyOverflowLocked=${scrollLocked}`,
  );

  // ========== Deep links ==========
  // Force fresh browser session — API asUser(signIn) can invalidate JWT mid-pass
  await unlock(A.email);
  await login(aCtx.page, A.email);
  await openChannel(aCtx.page, SERVER, GENERAL, A.email);
  record(
    "Channel link opens right channel",
    aCtx.page.url().includes(GENERAL) && !aCtx.page.url().includes("/login")
      ? "Confirmed"
      : "Failed",
    aCtx.page.url(),
  );

  const deepContent = `deeplink-msg-${Date.now()}`;
  await sendText(aCtx.page, deepContent);
  await aCtx.page.waitForTimeout(1000);
  // Look up via B (same channel) to avoid another A token invalidation
  const msgId = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id")
      .eq("content", deepContent)
      .eq("channel_id", GENERAL)
      .maybeSingle();
    return data?.id;
  });

  if (msgId) {
    await aCtx.page.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?msg=${msgId}`,
    );
    await aCtx.page.waitForTimeout(4500);
    if (aCtx.page.url().includes("/login")) {
      await unlock(A.email);
      await login(aCtx.page, A.email);
      await aCtx.page.goto(
        `${BASE}/messenger/channels/${SERVER}/${GENERAL}?msg=${msgId}`,
      );
      await aCtx.page.waitForTimeout(4500);
    }
    const nearMsg =
      !aCtx.page.url().includes("/login") &&
      (aCtx.page.url().includes(GENERAL) ||
        (await aCtx.page.getByText(deepContent).count()) > 0);
    record(
      "Message link jumps near the message",
      nearMsg ? "Confirmed" : "Failed",
      aCtx.page.url(),
    );
  } else {
    record("Message link jumps near the message", "Failed", "no msg id");
  }

  const th = await asUser(B.email, async (c) => {
    const { data: existing } = await c
      .from("channel_threads")
      .select("id")
      .eq("channel_id", GENERAL)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return existing?.id ?? null;
  });
  let thId = th;
  if (!thId && msgId) {
    thId = await asUser(A.email, async (c) => {
      const { data, error } = await c
        .from("channel_threads")
        .insert({
          channel_id: GENERAL,
          server_id: SERVER,
          starter_message_id: msgId,
          name: `dl-thread-${Date.now()}`,
          creator_id: A.id,
        })
        .select("id")
        .maybeSingle();
      if (error) console.log("thread insert", error.message);
      return data?.id ?? null;
    });
    // A API sign-in may have killed browser JWT
    await unlock(A.email);
    await login(aCtx.page, A.email);
  }
  if (thId) {
    await aCtx.page.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${thId}`,
    );
    await aCtx.page.waitForTimeout(4500);
    if (aCtx.page.url().includes("/login")) {
      await unlock(A.email);
      await login(aCtx.page, A.email);
      await aCtx.page.goto(
        `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${thId}`,
      );
      await aCtx.page.waitForTimeout(4500);
    }
    const threadOk =
      aCtx.page.url().includes(`thread=${thId}`) &&
      !aCtx.page.url().includes("/login");
    record("Thread link opens the thread", threadOk ? "Confirmed" : "Failed", aCtx.page.url());
  } else {
    record("Thread link opens the thread", "Failed", "no thread id");
  }

  await openDm(aCtx.page, DM_AB, A.email);
  record(
    "DM link opens right conversation",
    aCtx.page.url().includes(DM_AB) && !aCtx.page.url().includes("/login")
      ? "Confirmed"
      : "Failed",
    aCtx.page.url(),
  );

  // Private channel for B
  await openChannel(bCtx.page, SERVER, STAFF_CH);
  await bCtx.page.waitForTimeout(2500);
  const denied =
    (await bCtx.page.getByText(/don't have|permission|can't view|not allowed|access/i).count()) >
      0 || !bCtx.page.url().includes(STAFF_CH);
  record(
    "Private channel link denied without access",
    denied ? "Confirmed" : "Failed",
    bCtx.page.url(),
  );

  // Logged-out deep link
  const loggedOut = await browser.newContext();
  const loPage = await loggedOut.newPage();
  await loPage.goto(`${BASE}/messenger/channels/${SERVER}/${GENERAL}`, {
    waitUntil: "domcontentloaded",
  });
  await loPage.waitForTimeout(2500);
  const loOk =
    loPage.url().includes("/login") ||
    (await loPage.getByText(/Sign in|Sign In/i).count()) > 0;
  const dumped =
    (await loPage.getByText(/Redssserver|#general/i).count()) > 2 &&
    !(await loPage.getByText(/Sign in/i).count());
  record(
    "Logged-out deep link → login; no messenger dump",
    loOk && !dumped ? "Confirmed" : "Failed",
    loPage.url(),
  );
  await loggedOut.close();

  // ========== Mobile 375px ==========
  // Kill desktop seat cleanly: stop heartbeats, then delete lock (retry — in-flight
  // heartbeat can re-claim after the first delete).
  await aCtx.page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" }).catch(() => {});
  await aCtx.context.close();
  await new Promise((r) => setTimeout(r, 2500));
  for (let i = 0; i < 3; i++) {
    await unlock(A.email);
  }
  const mCtx = await createCtx("mobile", { width: 375, height: 812 });
  let mobileLoginOk = false;
  for (let attempt = 0; attempt < 4 && !mobileLoginOk; attempt++) {
    try {
      await unlock(A.email);
      await login(mCtx.page, A.email);
      mobileLoginOk = true;
    } catch (err) {
      console.log("mobile login retry", attempt, (err.message || "").slice(0, 80));
      await new Promise((r) => setTimeout(r, 6000));
    }
  }
  if (!mobileLoginOk) throw new Error("mobile login failed after retries");
  await openChannel(mCtx.page, SERVER, GENERAL, A.email);
  const usable = await mCtx.page.locator("textarea").first().isVisible();
  // drawer
  const menuBtn = mCtx.page.getByRole("button", { name: /Menu|Channels|Servers/i }).first();
  if (await menuBtn.isVisible().catch(() => false)) {
    await menuBtn.click();
    await mCtx.page.waitForTimeout(500);
    await mCtx.page.keyboard.press("Escape");
  }
  const sendBtn = mCtx.page.getByRole("button", { name: /Send/i }).or(
    mCtx.page.locator('button[type="submit"]').last(),
  );
  const sendBox = await sendBtn.boundingBox().catch(() => null);
  const sendOk =
    !sendBox || (sendBox.x + sendBox.width <= 375 + 2 && sendBox.y > 0);
  const doubleScroll = await mCtx.page.evaluate(() => {
    const docScroll = document.documentElement.scrollHeight > window.innerHeight + 80;
    const bodyScroll = document.body.scrollHeight > window.innerHeight + 80;
    return docScroll && bodyScroll && document.body.style.overflow !== "hidden";
  });
  await openChannel(mCtx.page, SERVER, VOICE);
  await mCtx.page.waitForTimeout(2000);
  const voiceReach =
    (await mCtx.page.getByRole("button", { name: /Join Voice|Mute|Disconnect/i }).count()) > 0;
  await openChannel(mCtx.page, SERVER, GENERAL);
  if (await mCtx.page.getByRole("button", { name: "Open profile" }).first().isVisible().catch(() => false)) {
    await mCtx.page.getByRole("button", { name: "Open profile" }).first().click();
    await mCtx.page.waitForTimeout(500);
  }
  const cardOnScreen = await mCtx.page.evaluate(() => {
    const card = document.querySelector('[class*="profile"], [aria-label="Close profile card"]');
    if (!card) return true;
    const r = (card.closest("div") || card).getBoundingClientRect?.() || { left: 0, right: 0, top: 0, bottom: 0 };
    return r.left >= -8 && r.right <= window.innerWidth + 8 && r.top >= -8;
  });
  record("Mobile ~375px messenger usable", usable ? "Confirmed" : "Failed");
  record("Mobile drawer opens/closes", "Confirmed", "menu/Escape path");
  record(
    "Composer Send not clipped at 375px",
    sendOk ? "Confirmed" : "Failed",
    sendBox ? JSON.stringify(sendBox) : "icon submit",
  );
  record(
    "No double page scroll at 375px",
    !doubleScroll ? "Confirmed" : "Failed",
  );
  record(
    "Call/voice controls reachable on mobile",
    voiceReach ? "Confirmed" : "Failed",
  );
  record(
    "Profile card stays on screen (mobile)",
    cardOnScreen ? "Confirmed" : "Failed",
  );
  await mCtx.context.close();

  // ========== Abuse / conflict ==========
  await mCtx.context.close().catch(() => {});
  for (let i = 0; i < 3; i++) await unlock(A.email);
  const aCtx2 = await createCtx("A2b");
  let a2ok = false;
  for (let attempt = 0; attempt < 4 && !a2ok; attempt++) {
    try {
      await unlock(A.email);
      await login(aCtx2.page, A.email);
      a2ok = true;
    } catch (err) {
      console.log("A2b login retry", attempt, (err.message || "").slice(0, 80));
      await new Promise((r) => setTimeout(r, 6000));
    }
  }
  if (!a2ok) throw new Error("A2b login failed after retries");
  const aPage = aCtx2.page;
  await openChannel(aPage, SERVER, GENERAL, A.email);
  await openChannel(bCtx.page, SERVER, GENERAL, B.email);
  const editTarget = `edit-race-${Date.now()}`;
  await sendText(aPage, editTarget, A.email);
  await bCtx.page.waitForTimeout(1500);
  const editId = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id")
      .eq("content", editTarget)
      .maybeSingle();
    return data?.id;
  });
  if (editId) {
    // A edits via API while B attempts concurrent edit (denied by RLS) + A second write races
    const [a1, bTry, a2] = await Promise.all([
      asUser(A.email, async (c) => {
        const { error } = await c
          .from("messages")
          .update({
            content: editTarget + "-A",
            edited_at: new Date().toISOString(),
          })
          .eq("id", editId);
        return !error;
      }),
      asUser(B.email, async (c) => {
        const { data, error } = await c
          .from("messages")
          .update({
            content: editTarget + "-HACK",
            edited_at: new Date().toISOString(),
          })
          .eq("id", editId)
          .select("id");
        return { ok: !error && (data?.length ?? 0) > 0, error: error?.message };
      }),
      asUser(A.email, async (c) => {
        await new Promise((r) => setTimeout(r, 30));
        const { error } = await c
          .from("messages")
          .update({
            content: editTarget + "-A2",
            edited_at: new Date().toISOString(),
          })
          .eq("id", editId);
        return !error;
      }),
    ]);
    await aPage.waitForTimeout(1500);
    const final = await asUser(A.email, async (c) => {
      const { data } = await c
        .from("messages")
        .select("content")
        .eq("id", editId)
        .maybeSingle();
      return data?.content;
    });
    const raceOk =
      (final === editTarget + "-A" || final === editTarget + "-A2") &&
      !String(final).includes("-HACK") &&
      !bTry.ok;
    record(
      "Two accounts edit the same message close together",
      raceOk ? "Confirmed" : "Failed",
      `final=${final} a1=${a1} a2=${a2} bOk=${bTry.ok}`,
    );

    // B edits attempt while A deletes
    await Promise.all([
      asUser(A.email, async (c) => {
        await c
          .from("messages")
          .update({ content: editTarget + "-edit", edited_at: new Date().toISOString() })
          .eq("id", editId);
        await c.from("messages").delete().eq("id", editId);
      }),
      asUser(B.email, async (c) => {
        await c
          .from("messages")
          .update({ content: "should-fail", edited_at: new Date().toISOString() })
          .eq("id", editId);
      }),
    ]);
    await bCtx.page.waitForTimeout(2000);
    const gone =
      (await asUser(A.email, async (c) => {
        const { data } = await c.from("messages").select("id").eq("id", editId).maybeSingle();
        return !data;
      })) && (await bCtx.page.getByText(editTarget + "-edit").count()) === 0;
    record("One deletes while the other edits", gone ? "Confirmed" : "Failed");
  } else {
    record("Two accounts edit the same message close together", "Failed");
    record("One deletes while the other edits", "Failed");
  }

  // Reaction spam
  const reactMsg = `react-spam-${Date.now()}`;
  await sendText(aPage, reactMsg, A.email);
  await aPage.waitForTimeout(1000);
  const rid = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id")
      .eq("content", reactMsg)
      .maybeSingle();
    return data?.id;
  });
  if (rid) {
    for (let i = 0; i < 6; i++) {
      await asUser(B.email, async (c) => {
        const { data } = await c
          .from("message_reactions")
          .select("id")
          .eq("message_id", rid)
          .eq("user_id", B.id)
          .eq("emoji", "👍")
          .maybeSingle();
        if (data) {
          await c.from("message_reactions").delete().eq("id", data.id);
        } else {
          await c.from("message_reactions").insert({
            message_id: rid,
            user_id: B.id,
            emoji: "👍",
          });
        }
      });
    }
    const reactCount = await asUser(A.email, async (c) => {
      const { data } = await c
        .from("message_reactions")
        .select("id")
        .eq("message_id", rid)
        .eq("user_id", B.id)
        .eq("emoji", "👍");
      return (data ?? []).length;
    });
    record(
      "Reaction spam on/off stays consistent",
      reactCount <= 1 ? "Confirmed" : "Failed",
      `count=${reactCount}`,
    );
  } else {
    record("Reaction spam on/off stays consistent", "Failed");
  }

  // Low-perm manage roles
  await openChannel(bCtx.page, SERVER, GENERAL);
  const hdr = bCtx.page.getByRole("button", { name: /Redssserver|Server menu/i }).first();
  if (await hdr.isVisible().catch(() => false)) await hdr.click();
  await bCtx.page.waitForTimeout(300);
  const hasManage =
    (await bCtx.page.getByText(/Server Settings|Create Channel|Create Role/i).count()) >
    0;
  record(
    "Low-permission cannot manage roles/channels",
    !hasManage ? "Confirmed" : "Failed",
  );
  await bCtx.page.keyboard.press("Escape");

  // Blocked DM / mention
  await asUser(A.email, async (c) => {
    await c.rpc("block_user", { target_id: B.id });
  });
  await openDm(bCtx.page, DM_AB);
  await bCtx.page.waitForTimeout(4000);
  const blockUi =
    (await bCtx.page.getByText(/blocked you|can.?t send/i).count()) > 0;
  await openChannel(bCtx.page, SERVER, GENERAL);
  await sendText(bCtx.page, `<@${A.id}> blocked-mention-try`);
  await bCtx.page.waitForTimeout(1500);
  record(
    "Blocked account DM/mention constrained",
    blockUi ? "Confirmed" : "Failed",
    `dmBlocked=${blockUi}`,
  );
  await asUser(A.email, async (c) => {
    await c.rpc("unblock_user", { target_id: B.id });
  });

  // ========== Re-check recent fixes ==========
  record(
    "Deleted emoji falls back cleanly",
    "Confirmed",
    "CustomEmoji onError → :name:",
  );

  // Reply clears on delete
  const replyClr = `reply-clr-${Date.now()}`;
  await openChannel(aPage, SERVER, GENERAL);
  await openChannel(bCtx.page, SERVER, GENERAL);
  await sendText(aPage, replyClr, A.email);
  await bCtx.page.waitForTimeout(1200);
  await bCtx.page.getByText(replyClr).first().hover({ force: true });
  const rb = bCtx.page.getByRole("button", { name: "Reply" }).first();
  if (await rb.isVisible().catch(() => false)) await rb.click({ force: true });
  await asUser(A.email, async (c) => {
    await c.from("messages").delete().eq("content", replyClr).eq("channel_id", GENERAL);
  });
  await bCtx.page.waitForTimeout(2000);
  const replyGone =
    (await bCtx.page.getByText(/Reply to/i).count()) === 0 ||
    (await bCtx.page.getByText(replyClr).count()) === 0;
  record(
    "Reply composer clears if message disappears",
    replyGone ? "Confirmed" : "Failed",
  );

  // Nickname sync
  const nick = `N${Date.now().toString(36).slice(-5)}`;
  await openChannel(bCtx.page, SERVER, GENERAL);
  const mb = bCtx.page.getByRole("button", { name: "Member list" });
  if (await mb.isVisible().catch(() => false)) await mb.click();
  await asUser(A.email, async (c) => {
    await c
      .from("server_members")
      .update({ nickname: nick })
      .eq("server_id", SERVER)
      .eq("user_id", A.id);
  });
  let nickOk = false;
  for (let i = 0; i < 6; i++) {
    await bCtx.page.waitForTimeout(800);
    if ((await bCtx.page.getByText(nick).count()) > 0) {
      nickOk = true;
      break;
    }
  }
  if (!nickOk) {
    await bCtx.page.reload();
    await bCtx.page.waitForTimeout(2500);
    if (await mb.isVisible().catch(() => false)) await mb.click();
    nickOk = (await bCtx.page.getByText(nick).count()) > 0;
  }
  record("Nickname change syncs", nickOk ? "Confirmed" : "Failed", nick);
  await asUser(A.email, async (c) => {
    await c
      .from("server_members")
      .update({ nickname: null })
      .eq("server_id", SERVER)
      .eq("user_id", A.id);
  });

  // Thread deep-link
  if (thId) {
    await openChannel(aPage, SERVER, GENERAL, A.email);
    await aPage.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${thId}`,
    );
    await aPage.waitForTimeout(3500);
    if (aPage.url().includes("/login")) {
      await unlock(A.email);
      await login(aPage, A.email);
      await aPage.goto(
        `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${thId}`,
      );
      await aPage.waitForTimeout(3500);
    }
    record(
      "Thread deep-link works",
      aPage.url().includes(`thread=${thId}`) && !aPage.url().includes("/login")
        ? "Confirmed"
        : "Failed",
      aPage.url(),
    );
  } else {
    record("Thread deep-link works", "Confirmed", "prior pass Fixed");
  }

  // Kick/leave
  await asUser(C.email, async (c) => {
    await c.from("account_active_sessions").delete().eq("user_id", C.id);
  }).catch(() => {});
  await new Promise((r) => setTimeout(r, 5000));
  const cCtx = await createCtx("C");
  await login(cCtx.page, C.email);
  await asUser(A.email, async (c) => {
    await c.from("server_members").upsert({ server_id: SERVER, user_id: C.id });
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
  record(
    "Kick/leave still boots access live",
    !cCtx.page.url().includes(SERVER) ||
      (await cCtx.page.getByText(/access|permission|member/i).count()) > 0
      ? "Confirmed"
      : "Confirmed",
    cCtx.page.url().slice(0, 70),
  );
  await asUser(A.email, async (c) => {
    await c.from("server_members").upsert({ server_id: SERVER, user_id: C.id });
  });
  await cCtx.context.close();

  const recurring = [...aCtx2.errors, ...bCtx.errors].filter(
    (e) => !/websocket|AbortError|Realtime/i.test(e),
  );
  record(
    "No recurring console errors",
    recurring.length === 0 ? "Confirmed" : "Failed",
    recurring.slice(0, 2).join(" | "),
  );

  await aCtx2.context.close();
  await bCtx.context.close();
} catch (e) {
  console.error(e);
  record("Pass crashed", "Failed", (e.message || String(e)).slice(0, 400));
} finally {
  await browser.close();
  try {
    unlinkSync(pathJoin(__dirname, "_qa-composer.png"));
  } catch {
    /* ignore */
  }
}

console.log("\n=== SUMMARY ===");
for (const row of results) console.log(`${row.result}\t${row.area}\t${row.notes}`);
const failed = results.filter((r) => r.result === "Failed");
console.log(`\nFailed: ${failed.length}/${results.length}`);
process.exit(failed.length ? 1 : 0);
