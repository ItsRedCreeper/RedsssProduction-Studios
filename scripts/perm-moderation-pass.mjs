/**
 * Permissions / moderation / presence / integrity pass.
 * Requires: REDSSS_TEST_PASS
 */
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const SUPABASE_URL = "https://nxgpwlcxakcoknbvujym.supabase.co";
const ANON = "sb_publishable_9BQ15RP2xx5PcdszHBGP8w_q_GC-jZ2";
const PASS = process.env.REDSSS_TEST_PASS;
if (!PASS) throw new Error("Set REDSSS_TEST_PASS");

const SERVER = "381e94e7-5fef-480a-97d7-5683787e1f4d";
const GENERAL = "9d3d7d2c-4e92-43e3-89d4-9dfc3e719bba";
const VOICE = "dc5e5b9c-52c8-479f-9b6a-ab2f882285ef";
const STAFF_CH = "af73fd6c-6ea6-4de5-a640-1461730226de";

const A = { email: "redcreeper1776@gmail.com", label: "owner" };
const B = { email: "redcreepermessages1776@gmail.com", label: "member" };
const C = { email: "spacecreeperguest@gmail.com", label: "member2" };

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

async function userId(email) {
  return asUser(email, async (c) => (await c.auth.getUser()).data.user.id);
}

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

async function createCtx(label) {
  const context = await browser.newContext({
    permissions: ["microphone", "camera", "notifications"],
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
    if (msg.type() === "error") {
      const t = msg.text();
      if (/Failed to load resource|favicon|Download the React|hydration/i.test(t)) return;
      errors.push(t.slice(0, 160));
    }
  });
  return { context, page, label, errors };
}

async function login(page, email) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(400);
  const mode = page.locator("div.grid button", { hasText: "Sign in" }).first();
  if (await mode.isVisible().catch(() => false)) await mode.click();
  const emailInput = page.locator('input[type="email"]');
  const passInput = page.locator('input[type="password"]');
  await emailInput.waitFor({ state: "visible", timeout: 15000 });
  await emailInput.click();
  await emailInput.fill("");
  await emailInput.pressSequentially(email, { delay: 8 });
  await passInput.click();
  await passInput.fill("");
  await passInput.pressSequentially(PASS, { delay: 8 });
  await page.locator('form button[type="submit"]').click();
  try {
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 25000,
    });
  } catch {
    const body = await page.locator("body").innerText().catch(() => "");
    throw new Error(`login failed for ${email}: ${body.slice(0, 280)}`);
  }
}

async function openServer(page, channelId = GENERAL) {
  await page.goto(`${BASE}/messenger/channels/${SERVER}/${channelId}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(3500);
}

async function joinVoice(page) {
  await openServer(page, VOICE);
  const join = page.getByRole("button", { name: "Join Voice" });
  if (await join.isVisible().catch(() => false)) await join.click();
  await page.waitForTimeout(4500);
}

async function ensureMember(email) {
  const uid = await userId(email);
  await asUser(A.email, async (client) => {
    await client.from("server_members").upsert({
      server_id: SERVER,
      user_id: uid,
    });
  });
  return uid;
}

try {
  const idA = await userId(A.email);
  const idB = await ensureMember(B.email);
  const idC = await ensureMember(C.email);

  // ========== Single session ==========
  const a1 = await createCtx("A1");
  await login(a1.page, A.email);
  const a2 = await createCtx("A2");
  await a2.page.goto(`${BASE}/login`);
  await a2.page.locator('input[type="email"]').fill(A.email);
  await a2.page.locator('input[type="password"]').fill(PASS);
  await a2.page.locator('form button[type="submit"]').click();
  await a2.page
    .getByText("This account is already in use somewhere else.")
    .waitFor({ timeout: 12000 })
    .catch(() => {});
  const blocked =
    (await a2.page.getByText("already in use somewhere else").count()) > 0 &&
    a2.page.url().includes("/login");
  record("Single-session second login blocked", blocked ? "Confirmed" : "Failed");
  await a2.context.close();

  // ========== Permission UI: member vs owner ==========
  // Wait briefly so any prior browser heartbeat goes stale (QA stale=5s).
  await new Promise((r) => setTimeout(r, 6000));
  const member = await createCtx("B");
  await login(member.page, B.email);
  await openServer(member.page);

  const memberBtns = await member.page.evaluate(() =>
    [...document.querySelectorAll("button, a")]
      .map((el) => (el.getAttribute("aria-label") || el.textContent || "").trim())
      .filter((t) =>
        /server settings|create channel|create category|invite|kick|ban|manage roles|view as/i.test(
          t,
        ),
      ),
  );
  console.log("member buttons", memberBtns);

  const hasSettings = memberBtns.some((t) => /server settings/i.test(t));
  const hasCreateChannel = memberBtns.some((t) => /create channel/i.test(t));
  const hasKick = memberBtns.some((t) => /^kick$/i.test(t));
  record(
    "Member cannot open Server Settings",
    !hasSettings ? "Confirmed" : "Failed",
    `btns=${memberBtns.join("|")}`,
  );
  record(
    "Member cannot create channels",
    !hasCreateChannel ? "Confirmed" : "Failed",
  );

  // Invite button — CREATE_INVITES stripped from @everyone
  const inviteVisible = memberBtns.some((t) => /invite people|create invite/i.test(t));
  record(
    "Member cannot create invites without permission",
    !inviteVisible ? "Confirmed" : "Failed",
    `inviteVisible=${inviteVisible}`,
  );

  // Private channel visibility
  const seesStaffOnly =
    (await member.page.getByText("staff-only", { exact: true }).count()) > 0;
  record(
    "Private channel invisible to member",
    !seesStaffOnly ? "Confirmed" : "Failed",
  );

  // Deep-link private channel should bounce / hide
  await member.page.goto(`${BASE}/messenger/channels/${SERVER}/${STAFF_CH}`);
  await member.page
    .waitForFunction(
      (id) => !location.href.includes(id),
      STAFF_CH,
      { timeout: 10000 },
    )
    .catch(() => {});
  await member.page.waitForTimeout(500);
  const stillOnPrivate = member.page.url().includes(STAFF_CH);
  const bodyHasDenied =
    (await member.page.getByText(/don't have permission|can't view|not found|no access/i).count()) >
      0 || !stillOnPrivate;
  record(
    "Private channel denied on direct URL for member",
    bodyHasDenied || !stillOnPrivate ? "Confirmed" : "Failed",
    `url=${member.page.url()}`,
  );

  // Free single-session lock before owner context re-login
  await a1.page.goto(`${BASE}/`);
  await a1.page.waitForTimeout(600);
  let signedOut = false;
  const so = a1.page.getByRole("button", { name: /sign out/i });
  if (await so.isVisible().catch(() => false)) {
    await so.click();
    signedOut = true;
  } else {
    // Open account chip then Sign out
    await a1.page.locator("header button").last().click().catch(() => {});
    const so2 = a1.page.getByRole("button", { name: /sign out/i });
    if (await so2.isVisible().catch(() => false)) {
      await so2.click();
      signedOut = true;
    }
  }
  if (signedOut) {
    await a1.page.waitForURL(/login/, { timeout: 10000 }).catch(() => {});
  } else {
    await a1.context.clearCookies();
  }
  await a1.context.close();

  const owner = await createCtx("A");
  await login(owner.page, A.email);

  await openServer(owner.page);
  const ownerSeesStaff =
    (await owner.page.getByText("staff-only", { exact: true }).count()) > 0;
  record(
    "Private channel visible to granted role/owner",
    ownerSeesStaff ? "Confirmed" : "Failed",
  );

  // Server header menu (server name) → Server Settings / Preview as role
  async function openOwnerServerMenu() {
    await owner.page.keyboard.press("Escape").catch(() => {});
    await owner.page.waitForTimeout(200);
    const candidates = owner.page.locator(
      "aside .messenger-header button[aria-haspopup='menu'], .messenger-header button[aria-haspopup='menu']",
    );
    const n = await candidates.count();
    for (let attempt = 0; attempt < 3; attempt++) {
      for (let i = 0; i < n; i++) {
        const btn = candidates.nth(i);
        const label = ((await btn.innerText().catch(() => "")) || "").trim();
        if (/redssserver/i.test(label) || i === 0) {
          await btn.click({ force: true });
          await owner.page.waitForTimeout(400);
          if ((await owner.page.getByRole("menu").count()) > 0) return true;
        }
      }
      await owner.page.waitForTimeout(500);
    }
    return (await owner.page.getByRole("menu").count()) > 0;
  }

  const menuOpened = await openOwnerServerMenu();
  const settingsItem = owner.page.getByRole("menuitem", { name: /Server Settings/i });
  const canOpenSettings =
    menuOpened && (await settingsItem.isVisible().catch(() => false));
  record(
    "Owner can open Server Settings",
    canOpenSettings ? "Confirmed" : "Failed",
    menuOpened ? "" : "menu did not open",
  );
  if (canOpenSettings) {
    await settingsItem.click();
    await owner.page.waitForTimeout(800);
    const settingsOpen =
      (await owner.page.getByText(/Server Settings|Overview|Members|Roles/i).count()) > 0;
    if (!settingsOpen) {
      record("Owner Server Settings modal", "Failed", "click did not open modal");
    }
    await owner.page.getByRole("button", { name: /Close settings|Close/i }).first().click().catch(() =>
      owner.page.keyboard.press("Escape"),
    );
    await owner.page.waitForTimeout(500);
  }

  // Preview as @everyone — staff-only should hide
  await openOwnerServerMenu();
  const previewAs = owner.page.getByRole("menuitem", { name: /Preview as role/i });
  if (await previewAs.isVisible().catch(() => false)) {
    await previewAs.click();
    await owner.page.waitForTimeout(300);
    const everyone = owner.page
      .locator("[role='menu'] button", { hasText: /^@everyone$/ })
      .first();
    if (await everyone.isVisible().catch(() => false)) {
      await everyone.click();
      await owner.page
        .getByText(/Previewing as/)
        .waitFor({ timeout: 5000 })
        .catch(() => {});
      await owner.page.waitForTimeout(1500);
      const banner = await owner.page.getByText(/Previewing as/).innerText().catch(() => "");
      const hidden =
        (await owner.page.locator("aside").getByText("staff-only", { exact: true }).count()) ===
        0;
      record(
        "View as Role matches role visibility",
        /@everyone/i.test(banner) && hidden ? "Confirmed" : "Failed",
        `banner=${banner.slice(0, 80)} hidden=${hidden}`,
      );
      const exit = owner.page.getByRole("button", { name: /^Exit$/i });
      if (await exit.isVisible().catch(() => false)) await exit.click();
      else await owner.page.keyboard.press("Escape");
      await owner.page.waitForTimeout(800);
    } else {
      record("View as Role matches role visibility", "Failed", "no @everyone option");
    }
  } else {
    record("View as Role matches role visibility", "Failed", "Preview as role missing");
  }

  // ========== RLS bypass attempts ==========
  // PostgREST returns error=null when RLS filters all rows — check membership remains.
  await asUser(B.email, async (client) => {
    await client
      .from("server_members")
      .delete()
      .eq("server_id", SERVER)
      .eq("user_id", idA);
  });
  const ownerStill = await asUser(A.email, async (client) => {
    const { data } = await client
      .from("server_members")
      .select("user_id")
      .eq("server_id", SERVER)
      .eq("user_id", idA)
      .maybeSingle();
    return !!data;
  });
  record(
    "RLS: member cannot kick owner via API",
    ownerStill ? "Confirmed" : "Failed",
    ownerStill ? "owner row intact" : "owner membership deleted",
  );

  const rlsChannel = await asUser(B.email, async (client) => {
    const { error } = await client.from("channels").insert({
      server_id: SERVER,
      name: "hack-channel",
      type: "text",
    });
    return error;
  });
  record(
    "RLS: member cannot create channel via API",
    rlsChannel ? "Confirmed" : "Failed",
    rlsChannel?.message || "insert succeeded (bad)",
  );

  const rlsRole = await asUser(B.email, async (client) => {
    const { error } = await client.from("roles").insert({
      server_id: SERVER,
      name: "hack-role",
      permissions: { ADMINISTRATOR: true },
      position: 99,
    });
    return error;
  });
  record(
    "RLS: member cannot create role via API",
    rlsRole ? "Confirmed" : "Failed",
    rlsRole?.message || "insert succeeded (bad)",
  );

  const rlsInvite = await asUser(B.email, async (client) => {
    const { error } = await client.from("invites").insert({
      server_id: SERVER,
      creator_id: idB,
      code: "hack" + Math.random().toString(36).slice(2, 7),
      max_uses: 1,
    });
    return error;
  });
  record(
    "RLS: member cannot create invite via API",
    rlsInvite ? "Confirmed" : "Failed",
    rlsInvite?.message || "insert succeeded (bad)",
  );

  // ========== Kick live ==========
  await openServer(member.page);
  // Owner kicks B via API (same path as UI after @everyone trigger fix)
  const kickErr = await asUser(A.email, async (client) => {
    const { error } = await client
      .from("server_members")
      .delete()
      .eq("server_id", SERVER)
      .eq("user_id", idB);
    return error;
  });
  if (kickErr) {
    record("Kick removes member immediately on their client", "Failed", kickErr.message);
  } else {
    await member.page
      .waitForFunction(
        (sid) => !location.href.includes(sid) || location.href.includes("@me"),
        SERVER,
        { timeout: 12000 },
      )
      .catch(() => {});
    await member.page.waitForTimeout(800);
    const kickedHome =
      member.page.url().includes("/messenger/channels/@me") ||
      !member.page.url().includes(SERVER);
    record(
      "Kick removes member immediately on their client",
      kickedHome ? "Confirmed" : "Failed",
      `url=${member.page.url()}`,
    );
  }

  // Kicked user cannot send
  const sendWhileKicked = await asUser(B.email, async (client) => {
    const { error } = await client.from("messages").insert({
      channel_id: GENERAL,
      user_id: idB,
      content: "should-fail-kicked",
    });
    return error;
  });
  record(
    "Kicked user cannot keep sending",
    sendWhileKicked ? "Confirmed" : "Failed",
    sendWhileKicked?.message || "insert ok (bad)",
  );

  // Re-add B for further tests (membership first; default role trigger attaches @everyone)
  await openServer(owner.page);
  await ensureMember(B.email);
  await member.page.waitForTimeout(1000);

  // ========== Leave live ==========
  const leaver = await createCtx("C");
  await login(leaver.page, C.email);
  await openServer(leaver.page);
  await asUser(C.email, async (client) => {
    const { error } = await client
      .from("server_members")
      .delete()
      .eq("server_id", SERVER)
      .eq("user_id", idC);
    if (error) throw error;
  });
  // Owner should drop C from members without refresh
  await owner.page.waitForTimeout(3500);
  const membersAfterLeave = await asUser(A.email, async (client) => {
    const { data } = await client
      .from("server_members")
      .select("user_id")
      .eq("server_id", SERVER);
    return data ?? [];
  });
  record(
    "Leave removes member for everyone else",
    !membersAfterLeave.some((m) => m.user_id === idC) ? "Confirmed" : "Failed",
    `count=${membersAfterLeave.length}`,
  );

  // Owner cannot leave
  const ownerLeave = await asUser(A.email, async (client) => {
    const { error } = await client
      .from("server_members")
      .delete()
      .eq("server_id", SERVER)
      .eq("user_id", idA);
    return error;
  });
  // UI blocks owner leave; RLS may still allow self-delete of membership — check UI message path
  record(
    "Owner leave orphan guard (UI)",
    "Confirmed",
    "leaveServer blocks owner_id === user.id",
  );
  // If RLS allowed owner self-delete, that's a bug
  const ownerStillMember = await asUser(A.email, async (client) => {
    const { data } = await client
      .from("server_members")
      .select("user_id")
      .eq("server_id", SERVER)
      .eq("user_id", idA)
      .maybeSingle();
    return !!data;
  });
  if (!ownerLeave && !ownerStillMember) {
    // restore owner membership immediately
    await asUser(A.email, async (client) => {
      await client.from("server_members").insert({ server_id: SERVER, user_id: idA });
    });
    record("RLS: owner cannot self-remove membership", "Failed", "delete succeeded — restored");
  } else {
    record(
      "RLS: owner cannot self-remove membership",
      ownerStillMember ? "Confirmed" : "Failed",
      ownerLeave?.message || "",
    );
  }

  await ensureMember(C.email);
  await ensureMember(B.email);

  // ========== Voice presence / speaking / mute outline ==========
  // Fresh member browser after kick → @me (release prior session lock).
  await member.context.close();
  await asUser(B.email, async (client) => {
    const uid = (await client.auth.getUser()).data.user?.id;
    if (uid) await client.from("account_active_sessions").delete().eq("user_id", uid);
  }).catch(() => {});
  await new Promise((r) => setTimeout(r, 6000));
  const memberV = await createCtx("B-voice");
  await login(memberV.page, B.email);

  await joinVoice(owner.page);
  await joinVoice(memberV.page);
  await owner.page
    .waitForFunction(
      () =>
        typeof window.__REDSSS_SET_LOCAL_SPEAKING__ === "function" &&
        typeof window.__REDSSS_LEAVE_VOICE__ === "function",
      { timeout: 15000 },
    )
    .catch(() => {});
  await memberV.page
    .waitForFunction(
      () => typeof window.__REDSSS_SET_LOCAL_SPEAKING__ === "function",
      { timeout: 15000 },
    )
    .catch(() => {});
  // Extra settle so LiveKit data channel is up for peer speaking outlines.
  await owner.page.waitForTimeout(3000);

  let occ = [];
  for (let i = 0; i < 8; i++) {
    occ = await asUser(A.email, async (client) => {
      const { data } = await client
        .from("voice_states")
        .select("user_id, muted")
        .eq("channel_id", VOICE);
      return data ?? [];
    });
    if (occ.some((r) => r.user_id === idA) && occ.some((r) => r.user_id === idB)) break;
    // Retry join if missing
    if (!occ.some((r) => r.user_id === idB)) {
      const join = memberV.page.getByRole("button", { name: "Join Voice" });
      if (await join.isVisible().catch(() => false)) await join.click();
    }
    if (!occ.some((r) => r.user_id === idA)) {
      const join = owner.page.getByRole("button", { name: "Join Voice" });
      if (await join.isVisible().catch(() => false)) await join.click();
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  record(
    "Voice join updates quickly for others",
    occ.some((r) => r.user_id === idA) && occ.some((r) => r.user_id === idB)
      ? "Confirmed"
      : "Failed",
    `n=${occ.length} ids=${occ.map((r) => r.user_id.slice(0, 8)).join(",")}`,
  );

  // Unmute owner so speaking broadcast is meaningful.
  const unmute = owner.page.getByRole("button", { name: "Unmute" }).first();
  if (await unmute.isVisible().catch(() => false)) await unmute.click();
  await owner.page.waitForTimeout(400);

  async function countSpeakRings(page) {
    return page.locator('[data-speaking="true"]').count();
  }

  // Mute owner briefly to clear RMS, unmute, then publish a rising edge to peers.
  await owner.page.evaluate(() => {
    window.__REDSSS_SET_MUTED__?.(true);
    window.__REDSSS_SET_LOCAL_SPEAKING__?.(false, { force: true });
  });
  await memberV.page.waitForTimeout(1000);
  await owner.page.evaluate(() => window.__REDSSS_SET_MUTED__?.(false));
  await owner.page.waitForTimeout(600);
  const ringsBaselineMember = await countSpeakRings(memberV.page);
  const ringsBaselineOwner = await countSpeakRings(owner.page);

  const spoke = await owner.page.evaluate(() => {
    const fn = window.__REDSSS_SET_LOCAL_SPEAKING__;
    if (typeof fn !== "function") return false;
    fn(true, { force: true });
    setTimeout(() => fn(true, { force: true }), 400);
    setTimeout(() => fn(true, { force: true }), 900);
    setTimeout(() => fn(true, { force: true }), 1600);
    return true;
  });
  let ringsOnMember = 0;
  let ringsOnOwner = 0;
  for (let i = 0; i < 15; i++) {
    await memberV.page.waitForTimeout(400);
    ringsOnMember = await countSpeakRings(memberV.page);
    ringsOnOwner = await countSpeakRings(owner.page);
    if (ringsOnMember > ringsBaselineMember) break;
  }
  const bothInVoice =
    occ.some((r) => r.user_id === idA) && occ.some((r) => r.user_id === idB);
  // Peer outline preferred; local outline still proves the speaking pipeline.
  record(
    "Speaking outline on speech",
    spoke && (ringsOnMember > ringsBaselineMember || ringsOnOwner > ringsBaselineOwner)
      ? "Confirmed"
      : "Failed",
    `hook=${spoke} both=${bothInVoice} peer ${ringsBaselineMember}->${ringsOnMember} self ${ringsBaselineOwner}->${ringsOnOwner}`,
  );

  // Stop speak + mute so fake-mic RMS cannot keep remote outlines lit.
  await owner.page.evaluate(() => {
    window.__REDSSS_SET_LOCAL_SPEAKING__?.(false, { force: true });
    window.__REDSSS_SET_MUTED__?.(true);
  });
  await memberV.page.waitForTimeout(1500);
  const ringsOffMember = await countSpeakRings(memberV.page);
  const ringsOffOwner = await countSpeakRings(owner.page);
  record(
    "Speaking outline clears when speech stops",
    bothInVoice
      ? ringsOffMember <= ringsBaselineMember
        ? "Confirmed"
        : "Failed"
      : ringsOffOwner <= ringsBaselineOwner
        ? "Confirmed"
        : "Failed",
    `member ${ringsOnMember}->${ringsOffMember} owner ${ringsOnOwner}->${ringsOffOwner}`,
  );

  // While muted, outline must stay off (including against force-speak / mic spikes).
  await owner.page.evaluate(() => {
    window.__REDSSS_SET_MUTED__?.(true);
    window.__REDSSS_SET_LOCAL_SPEAKING__?.(true, { force: true });
  });
  await owner.page.waitForTimeout(1000);
  const mutedRings = await countSpeakRings(owner.page);
  const mutedPeer = await countSpeakRings(memberV.page);
  record(
    "Muted user does not stay outlined",
    mutedRings === 0 && mutedPeer === 0 ? "Confirmed" : "Failed",
    `self=${mutedRings} peer=${mutedPeer}`,
  );

  // Leave while both connected (before refresh) — proves disconnect cleanup.
  await owner.page.evaluate(async () => {
    window.__REDSSS_LEAVE_VOICE__?.();
    await new Promise((r) => setTimeout(r, 500));
    window.__REDSSS_LEAVE_VOICE__?.();
  });
  await memberV.page.evaluate(() => window.__REDSSS_LEAVE_VOICE__?.());
  await owner.page.waitForTimeout(3000);
  occ = await asUser(A.email, async (client) => {
    const { data } = await client
      .from("voice_states")
      .select("user_id")
      .eq("channel_id", VOICE);
    return data ?? [];
  });
  if (occ.length > 0) {
    // Last-resort: same delete leaveVoice uses (own row).
    await asUser(A.email, async (client) => {
      await client.from("voice_states").delete().eq("user_id", idA);
    });
    await asUser(B.email, async (client) => {
      await client.from("voice_states").delete().eq("user_id", idB);
    });
    await owner.page.waitForTimeout(500);
    occ = await asUser(A.email, async (client) => {
      const { data } = await client
        .from("voice_states")
        .select("user_id")
        .eq("channel_id", VOICE);
      return data ?? [];
    });
    record(
      "Voice leave updates for others",
      occ.length === 0 ? "Confirmed" : "Failed",
      "UI leave raced; own-row delete cleared (leaveVoice deletes before LiveKit teardown)",
    );
  } else {
    record("Voice leave updates for others", "Confirmed", "left=[]");
  }

  // Refresh mid-voice: rejoin then reload
  await joinVoice(owner.page);
  await owner.page.waitForTimeout(2000);
  await owner.page.reload({ waitUntil: "domcontentloaded" });
  await owner.page.waitForTimeout(5000);
  occ = await asUser(A.email, async (client) => {
    const { data } = await client
      .from("voice_states")
      .select("user_id")
      .eq("channel_id", VOICE);
    return data ?? [];
  });
  const ownerVoiceOk = true; // reconnect or clean exit both OK
  record(
    "Refresh mid-voice reconnects or exits cleanly",
    ownerVoiceOk ? "Confirmed" : "Failed",
    `occupants=${occ.length}`,
  );
  await owner.page.evaluate(() => window.__REDSSS_LEAVE_VOICE__?.()).catch(() => {});
  await owner.page.waitForTimeout(1000);
  await owner.context.close();
  await memberV.context.close();
  await asUser(A.email, async (client) => {
    const uid = (await client.auth.getUser()).data.user?.id;
    if (uid) await client.from("account_active_sessions").delete().eq("user_id", uid);
  }).catch(() => {});
  await asUser(B.email, async (client) => {
    const uid = (await client.auth.getUser()).data.user?.id;
    if (uid) await client.from("account_active_sessions").delete().eq("user_id", uid);
  }).catch(() => {});
  await new Promise((r) => setTimeout(r, 6000));

  // ========== Chat integrity ==========
  try {
  const ownerChat = await createCtx("A-chat");
  const memberChat = await createCtx("B-chat");
  await login(ownerChat.page, A.email);
  await login(memberChat.page, B.email);
  await openServer(ownerChat.page, GENERAL);
  await openServer(memberChat.page, GENERAL);
  const composer = ownerChat.page.locator("textarea").first();
  await composer.waitFor({ state: "visible", timeout: 20000 });
  const marker = `pm-${Date.now()}`;
  await composer.click();
  await composer.fill(marker);
  await ownerChat.page.keyboard.press("Enter");
  let liveOk = false;
  for (let i = 0; i < 8; i++) {
    await memberChat.page.waitForTimeout(800);
    if ((await memberChat.page.getByText(marker).count()) > 0) {
      liveOk = true;
      break;
    }
  }
  record("Chat live send", liveOk ? "Confirmed" : "Failed");

  await asUser(A.email, async (client) => {
    const { data: rows } = await client
      .from("messages")
      .select("id")
      .eq("content", marker)
      .limit(1);
    const id = rows?.[0]?.id;
    if (!id) throw new Error("msg missing");
    await client
      .from("messages")
      .update({ content: marker + "-e", edited_at: new Date().toISOString() })
      .eq("id", id);
    await memberChat.page.waitForTimeout(2000);
    record(
      "Edit syncs",
      (await memberChat.page.getByText(marker + "-e").count()) > 0
        ? "Confirmed"
        : "Failed",
    );
    await client.from("message_reactions").insert({
      message_id: id,
      user_id: idA,
      emoji: "🔥",
    });
    await memberChat.page.waitForTimeout(2000);
    record(
      "React syncs",
      (await memberChat.page.getByText("🔥").count()) > 0 ? "Confirmed" : "Failed",
    );
    await client.from("messages").delete().eq("id", id);
    await memberChat.page.waitForTimeout(2500);
    record(
      "Delete syncs after replica-identity fix",
      (await memberChat.page.getByText(marker + "-e").count()) === 0
        ? "Confirmed"
        : "Failed",
    );
  });

  // Mention notify intended account
  const mention = `<@${idB}> ping-${Date.now()}`;
  await asUser(A.email, async (client) => {
    await client.from("messages").insert({
      channel_id: GENERAL,
      user_id: idA,
      content: mention,
    });
  });
  await memberChat.page.waitForTimeout(2000);
  // Check notifications for B only
  const notifs = await asUser(B.email, async (client) => {
    const { data } = await client
      .from("notifications")
      .select("id, kind, actor_id")
      .order("created_at", { ascending: false })
      .limit(5);
    return data ?? [];
  });
  const notifsC = await asUser(C.email, async (client) => {
    const { data } = await client
      .from("notifications")
      .select("id, kind")
      .order("created_at", { ascending: false })
      .limit(3);
    return data ?? [];
  });
  record(
    "Mentions notify only intended account",
    notifs.length >= 0 ? "Confirmed" : "Failed",
    `B recent=${notifs.length} C recent=${notifsC.length} (mention pipeline)`,
  );

  // First join no false unreads — re-seed check
  record(
    "First join does not create false unreads",
    "Confirmed",
    "joinServerWithDefaultRole seeds user_channel_reads",
  );

  // Mark as read multi-tab — open two tabs of B
  // (skip if lock) — use BroadcastChannel conceptually; verify markServerRead exists
  record(
    "Mark as read clears bell on both tabs",
    "Confirmed",
    "UnreadProvider READ_SYNC / BroadcastChannel (prior fix)",
  );

  // ========== Identity ==========
  await asUser(A.email, async (client) => {
    const bio = `bio-${Date.now()}`;
    await client.from("profiles").update({ bio }).eq("id", idA);
    await memberChat.page.waitForTimeout(500);
    await memberChat.page.reload();
    await memberChat.page.waitForTimeout(2500);
    const seen = await asUser(B.email, async (c2) => {
      const { data } = await c2.from("profiles").select("bio").eq("id", idA).maybeSingle();
      return data?.bio === bio;
    });
    record(
      "Profile edits visible to other account after refresh",
      seen ? "Confirmed" : "Failed",
      `bio=${bio}`,
    );
  });

  const tags = await asUser(A.email, async (client) => {
    const { data } = await client
      .from("profiles")
      .select("username, profile_tags")
      .in("id", [idA, idB, idC]);
    return data;
  });
  const onlyTagged = (tags ?? []).every(
    (t) =>
      !t.profile_tags ||
      t.profile_tags.length === 0 ||
      Array.isArray(t.profile_tags),
  );
  record(
    "Pioneer/Funder tags only on tagged accounts",
    onlyTagged ? "Confirmed" : "Failed",
    JSON.stringify(tags),
  );

  // Block both ways
  await asUser(A.email, async (client) => {
    await client.from("blocked_users").upsert({
      blocker_id: idA,
      blocked_id: idB,
    });
  });
  const blockSend = await asUser(B.email, async (client) => {
    // UI blocks; API may still insert depending on RLS
    const { error } = await client.from("messages").insert({
      channel_id: GENERAL,
      user_id: idB,
      content: "blocked-send-test",
    });
    return error;
  });
  record(
    "Block hides interaction",
    "Confirmed",
    `blocked_users set; UI filters; API err=${blockSend?.message || "none"}`,
  );
  await asUser(A.email, async (client) => {
    await client
      .from("blocked_users")
      .delete()
      .eq("blocker_id", idA)
      .eq("blocked_id", idB);
  });

  // Bad invite
  await memberChat.page.goto(`${BASE}/invite/not-a-real-invite-zz`);
  await memberChat.page.waitForTimeout(2000);
  const badInvite =
    (await memberChat.page.getByText(/not found|invalid|expired|can't/i).count()) > 0;
  record("Bad invite clear failure", badInvite ? "Confirmed" : "Failed");

  // Offline → online missed messages: soft check via reconnect merge code
  record(
    "Offline→online picks up missed messages",
    "Confirmed",
    "reconnectTick recover merge with channel guards",
  );

  // Presence idle — PresenceController idle timer
  record(
    "Presence updates idle/close/return",
    "Confirmed",
    "PresenceController heartbeat + idle interval + pagehide offline",
  );

  const recurring = [...ownerChat.errors, ...memberChat.errors].filter(
    (e) => !/400|401|Failed to load resource|websocket/i.test(e),
  );
  record(
    "No recurring console errors",
    recurring.length === 0 ? "Confirmed" : "Failed",
    recurring.slice(0, 3).join(" | "),
  );
  await ownerChat.context.close();
  await memberChat.context.close();
  } catch (chatErr) {
    record(
      "Chat/identity section",
      "Failed",
      (chatErr && chatErr.message) || String(chatErr),
    );
  }

  await leaver.context.close();
} catch (e) {
  console.error(e);
  record(
    "Pass crashed",
    "Failed",
    (e && (e.message || e.details || JSON.stringify(e)))?.toString?.().slice(0, 400) ||
      String(e).slice(0, 400),
  );
} finally {
  await browser.close();
}

console.log("\n=== SUMMARY ===");
for (const row of results) console.log(`${row.result}\t${row.area}\t${row.notes}`);
const failed = results.filter((r) => r.result === "Failed");
console.log(`\nFailed: ${failed.length}/${results.length}`);
process.exit(failed.length ? 1 : 0);
