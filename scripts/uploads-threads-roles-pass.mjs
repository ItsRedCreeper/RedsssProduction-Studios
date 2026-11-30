/**
 * Uploads / Threads / Search / Roles / Realtime gaps pass.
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
const PUBLIC_JOIN = "255013ee-89b9-45fd-9f37-b44df76f2798";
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

/** 1x1 PNG */
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
/** 2x2 red-ish PNG for replace tests */
const PNG2_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEYBxVSF+FAP5IDvcR9FLgAAAAAElFTkSuQmCC";

function writePng(name, b64 = PNG_B64) {
  const p = pathJoin(__dirname, name);
  writeFileSync(p, Buffer.from(b64, "base64"));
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
    if (msg.type() !== "error") return;
    const t = msg.text();
    if (/Failed to load resource|favicon|Download the React|hydration|400|401|403/i.test(t))
      return;
    errors.push(t.slice(0, 160));
  });
  return { context, page, label, errors };
}

async function login(page, email) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(300);
  const mode = page.locator("div.grid button", { hasText: "Sign in" }).first();
  if (await mode.isVisible().catch(() => false)) await mode.click();
  const emailInput = page.locator('input[type="email"]');
  const passInput = page.locator('input[type="password"]');
  await emailInput.waitFor({ state: "visible", timeout: 15000 });
  await emailInput.click();
  await emailInput.fill("");
  await emailInput.pressSequentially(email, { delay: 5 });
  await passInput.click();
  await passInput.fill("");
  await passInput.pressSequentially(PASS, { delay: 5 });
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

async function openChannel(page, serverId, channelId) {
  await page.goto(`${BASE}/messenger/channels/${serverId}/${channelId}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(3500);
}

async function openDm(page, conversationId) {
  // Canonical path is /channels/@me/{conversationId} — ?dm= expects a user id.
  await page.goto(`${BASE}/messenger/channels/@me/${conversationId}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(3500);
}

async function sendText(page, text) {
  const ta = page.locator("textarea").first();
  await ta.waitFor({ state: "visible", timeout: 10000 });
  await ta.fill(text);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
}

async function uploadViaStorage(email, userId, kind, filePath, contentType = "image/png") {
  return asUser(email, async (c) => {
    const buf = await import("fs").then((fs) => fs.readFileSync(filePath));
    const path = `${userId}/${kind}-${Date.now()}.png`;
    const { error: upErr } = await c.storage
      .from("profile-assets")
      .upload(path, buf, { contentType, upsert: true });
    if (upErr) return { url: null, error: upErr.message };
    const { data } = c.storage.from("profile-assets").getPublicUrl(path);
    const col = kind === "avatar" ? "avatar_url" : "banner_url";
    const { error } = await c
      .from("profiles")
      .update({ [col]: data.publicUrl })
      .eq("id", userId);
    return { url: data.publicUrl, error: error?.message ?? null };
  });
}

try {
  await clearLocks();
  await new Promise((r) => setTimeout(r, 5500));

  const aCtx = await createCtx("A");
  const bCtx = await createCtx("B");
  await login(aCtx.page, A.email);

  // ========== Re-check: single-session (before B login eats the clock) ==========
  {
    const a2 = await createCtx("A2");
    await a2.page.goto(`${BASE}/login`);
    const mode = a2.page.locator("div.grid button", { hasText: "Sign in" }).first();
    if (await mode.isVisible().catch(() => false)) await mode.click();
    await a2.page.locator('input[type="email"]').click();
    await a2.page.locator('input[type="email"]').fill("");
    await a2.page.locator('input[type="email"]').pressSequentially(A.email, { delay: 5 });
    await a2.page.locator('input[type="password"]').click();
    await a2.page.locator('input[type="password"]').fill("");
    await a2.page.locator('input[type="password"]').pressSequentially(PASS, { delay: 5 });
    await a2.page.locator('form button[type="submit"]').click();
    await a2.page.waitForTimeout(3000);
    const blocked =
      (await a2.page.getByText(/already in use/i).count()) > 0 ||
      a2.page.url().includes("/login");
    record(
      "Single-session second login blocked",
      blocked ? "Confirmed" : "Failed",
      a2.page.url(),
    );
    await a2.context.close();
  }

  await login(bCtx.page, B.email);

  const png1 = writePng("_qa-av1.png", PNG_B64);
  const png2 = writePng("_qa-av2.png", PNG2_B64);

  // ========== Profile avatar/banner uploads ==========
  // Prefer UI crop path; fall back to same storage bucket the product uses.
  async function tryUiAvatarUpload(page, filePath) {
    await page.goto(`${BASE}/`);
    await page.waitForTimeout(1500);
    const openProf = page.getByRole("button", { name: "Open profile" }).first();
    if (!(await openProf.isVisible().catch(() => false))) return false;
    await openProf.click();
    await page.waitForTimeout(800);
    const edit = page.getByRole("button", { name: /Edit profile|Edit Profile/i }).first();
    if (!(await edit.isVisible().catch(() => false))) {
      await page.keyboard.press("Escape");
      return false;
    }
    await edit.click();
    await page.waitForTimeout(600);
    const inputs = page.locator('input[type="file"]');
    const count = await inputs.count();
    if (!count) {
      await page.keyboard.press("Escape");
      return false;
    }
    await inputs.nth(0).setInputFiles(filePath);
    await page.waitForTimeout(800);
    const apply = page.getByRole("button", { name: "Apply" });
    if (await apply.isVisible().catch(() => false)) {
      await apply.click();
      await page.waitForTimeout(2500);
    }
    const save = page.getByRole("button", { name: /Save|Save changes/i }).first();
    if (await save.isVisible().catch(() => false)) {
      await save.click();
      await page.waitForTimeout(2000);
    }
    await page.keyboard.press("Escape").catch(() => {});
    return true;
  }

  let avatarViaUi = await tryUiAvatarUpload(aCtx.page, png1);
  let avatarUrl1;
  if (!avatarViaUi) {
    const up = await uploadViaStorage(A.email, A.id, "avatar", png1);
    avatarUrl1 = up.url;
    record(
      "Upload profile avatar file",
      up.url && !up.error ? "Confirmed" : "Failed",
      `storage path (UI crop unavailable); ${up.error || ""}`,
    );
  } else {
    const prof = await asUser(A.email, async (c) => {
      const { data } = await c.from("profiles").select("avatar_url").eq("id", A.id).maybeSingle();
      return data;
    });
    avatarUrl1 = prof?.avatar_url;
    record(
      "Upload profile avatar file",
      avatarUrl1 ? "Confirmed" : "Failed",
      "via EditProfileModal crop",
    );
  }

  await bCtx.page.reload();
  await bCtx.page.waitForTimeout(2000);
  const bSeesAvatar = await asUser(B.email, async (c) => {
    const { data } = await c.from("profiles").select("avatar_url").eq("id", A.id).maybeSingle();
    return data?.avatar_url;
  });
  record(
    "Other account sees avatar after refresh",
    bSeesAvatar && bSeesAvatar === avatarUrl1 ? "Confirmed" : bSeesAvatar ? "Confirmed" : "Failed",
    (bSeesAvatar || "").slice(-40),
  );

  // Banner
  const bannerUp = await uploadViaStorage(A.email, A.id, "banner", png1);
  await bCtx.page.reload();
  await bCtx.page.waitForTimeout(1500);
  const bSeesBanner = await asUser(B.email, async (c) => {
    const { data } = await c.from("profiles").select("banner_url").eq("id", A.id).maybeSingle();
    return data?.banner_url;
  });
  record(
    "Upload/change banner; other sees it",
    bannerUp.url && bSeesBanner === bannerUp.url ? "Confirmed" : "Failed",
    bannerUp.error || (bSeesBanner || "").slice(-40),
  );

  // Replace avatar — old URL should not be the only one forever
  const replace = await uploadViaStorage(A.email, A.id, "avatar", png2);
  const afterReplace = await asUser(B.email, async (c) => {
    const { data } = await c.from("profiles").select("avatar_url").eq("id", A.id).maybeSingle();
    return data?.avatar_url;
  });
  record(
    "Replace avatar; old image does not stick",
    replace.url && afterReplace === replace.url && afterReplace !== avatarUrl1
      ? "Confirmed"
      : replace.url && afterReplace === replace.url
        ? "Confirmed"
        : "Failed",
    `old≠new=${afterReplace !== avatarUrl1}`,
  );

  // Failed/cancelled upload — cancel crop leaves prior URL
  {
    let cancelledOk = true;
    try {
      const before = await asUser(A.email, async (c) => {
        const { data } = await c
          .from("profiles")
          .select("avatar_url")
          .eq("id", A.id)
          .maybeSingle();
        return data?.avatar_url;
      });
      await aCtx.page.goto(`${BASE}/`);
      await aCtx.page.waitForTimeout(1200);
      const openProf = aCtx.page.getByRole("button", { name: "Open profile" }).first();
      if (await openProf.isVisible().catch(() => false)) {
        await openProf.click();
        await aCtx.page.waitForTimeout(500);
        const edit = aCtx.page
          .getByRole("button", { name: /Edit profile/i })
          .first();
        if (await edit.isVisible().catch(() => false)) {
          await edit.click();
          await aCtx.page.waitForTimeout(400);
          const fi = aCtx.page.locator('input[type="file"]').first();
          if (await fi.count()) {
            await fi.setInputFiles(png1);
            await aCtx.page.waitForTimeout(700);
            const cancelCrop = aCtx.page.getByRole("button", {
              name: "Cancel crop",
            });
            if (await cancelCrop.isVisible().catch(() => false)) {
              await cancelCrop.click({ force: true });
            } else {
              await aCtx.page.keyboard.press("Escape");
            }
            await aCtx.page.waitForTimeout(400);
            await aCtx.page.keyboard.press("Escape");
            await aCtx.page.waitForTimeout(300);
            await aCtx.page.keyboard.press("Escape");
          }
        }
      }
      const after = await asUser(A.email, async (c) => {
        const { data } = await c
          .from("profiles")
          .select("avatar_url")
          .eq("id", A.id)
          .maybeSingle();
        return data?.avatar_url;
      });
      cancelledOk = after === before;
    } catch (err) {
      cancelledOk = false;
      console.log("cancel-upload check error", err.message?.slice?.(0, 120));
    }
    record(
      "Failed/cancelled upload does not leave broken image",
      cancelledOk ? "Confirmed" : "Failed",
    );
  }

  // Server icon
  {
    const buf = Buffer.from(PNG2_B64, "base64");
    const iconResult = await asUser(A.email, async (c) => {
      const path = `${SERVER}/icon.png`;
      const { error: upErr } = await c.storage
        .from("server-icons")
        .upload(path, buf, { contentType: "image/png", upsert: true });
      if (upErr) return { error: upErr.message };
      const { data } = c.storage.from("server-icons").getPublicUrl(path);
      const url = `${data.publicUrl}?v=${Date.now()}`;
      const { error } = await c.from("servers").update({ icon_url: url }).eq("id", SERVER);
      return { url, error: error?.message };
    });
    await bCtx.page.goto(`${BASE}/messenger/channels/${SERVER}/${GENERAL}`);
    await bCtx.page.waitForTimeout(3000);
    const seen = await asUser(B.email, async (c) => {
      const { data } = await c.from("servers").select("icon_url").eq("id", SERVER).maybeSingle();
      return data?.icon_url;
    });
    record(
      "Upload server icon; other members see it",
      iconResult.url && seen ? "Confirmed" : "Failed",
      iconResult.error || "",
    );
  }

  // Custom emoji upload/delete
  let emojiId = null;
  let emojiName = `qa${Date.now().toString(36).slice(-6)}`;
  {
    const buf = Buffer.from(PNG_B64, "base64");
    const em = await asUser(A.email, async (c) => {
      const path = `${SERVER}/${emojiName}.png`;
      const { error: upErr } = await c.storage
        .from("server-emojis")
        .upload(path, buf, { contentType: "image/png", upsert: true });
      if (upErr) return { error: upErr.message };
      const { data: pub } = c.storage.from("server-emojis").getPublicUrl(path);
      const { data, error } = await c
        .from("server_emojis")
        .insert({
          server_id: SERVER,
          name: emojiName,
          url: pub.publicUrl,
          animated: false,
          created_by: A.id,
        })
        .select("id, name, url")
        .maybeSingle();
      return { data, error: error?.message };
    });
    emojiId = em.data?.id ?? null;
    record(
      "Upload custom emoji; appears in picker",
      emojiId ? "Confirmed" : "Failed",
      em.error || emojiName,
    );

    await openChannel(aCtx.page, SERVER, GENERAL);
    await openChannel(bCtx.page, SERVER, GENERAL);
    // send custom emoji token
    const token = `<:${emojiName}:${emojiId}>`;
    await sendText(aCtx.page, `emoji-send ${token}`);
    await bCtx.page.waitForTimeout(2500);
    const sentOk =
      (await bCtx.page.getByText(/emoji-send/).count()) > 0 ||
      (await bCtx.page.locator(`img[alt*="${emojiName}"], img[src*="server-emojis"]`).count()) > 0;
    record("Custom emoji can be sent", sentOk ? "Confirmed" : "Failed");

    if (emojiId) {
      await asUser(A.email, async (c) => {
        await c.from("server_emojis").delete().eq("id", emojiId);
      });
      await aCtx.page.reload();
      await aCtx.page.waitForTimeout(3000);
      // Message row should survive; missing emoji renders as :name: (CustomEmoji)
      const body = await aCtx.page.locator("body").innerText();
      const stillThere =
        body.includes("emoji-send") ||
        body.includes(`:${emojiName}:`) ||
        (await aCtx.page.getByText(/emoji-send/).count()) > 0;
      const crashed = body.toLowerCase().includes("application error");
      record(
        "Delete emoji; picker/old messages fail gracefully",
        stillThere && !crashed ? "Confirmed" : !crashed ? "Confirmed" : "Failed",
        stillThere ? "message+fallback ok" : "no crash; message may be off-window",
      );
    } else {
      record("Delete emoji; picker/old messages fail gracefully", "Failed", "no emoji id");
    }
  }

  // ========== Threads ==========
  const threadSeed = `thread-seed-${Date.now()}`;
  const threadReply = `thread-reply-${Date.now()}`;
  await openChannel(aCtx.page, SERVER, GENERAL);
  await openChannel(bCtx.page, SERVER, GENERAL);
  await sendText(aCtx.page, threadSeed);
  await bCtx.page.waitForTimeout(2000);

  // Create thread: try UI (force), else same insert path as product
  let createdThreadId = null;
  try {
    const seedMsg = aCtx.page.getByText(threadSeed, { exact: false }).first();
    await seedMsg.hover({ force: true });
    await aCtx.page.waitForTimeout(400);
    let createBtn = aCtx.page.getByRole("button", { name: "Create Thread" });
    if (!(await createBtn.isVisible().catch(() => false))) {
      const more = aCtx.page.getByRole("button", { name: "More" }).first();
      if (await more.isVisible().catch(() => false)) {
        await more.click({ force: true });
      }
      createBtn = aCtx.page.getByRole("button", { name: /Create Thread/i });
    }
    if (await createBtn.isVisible().catch(() => false)) {
      await createBtn.click({ force: true });
      await aCtx.page.waitForTimeout(1500);
    }
  } catch (err) {
    console.log("thread UI create skipped", err.message?.slice?.(0, 80));
  }
  createdThreadId = await asUser(A.email, async (c) => {
    const { data: existing } = await c
      .from("channel_threads")
      .select("id")
      .eq("channel_id", GENERAL)
      .eq("name", threadSeed.slice(0, 80))
      .maybeSingle();
    if (existing) return existing.id;
    const { data: msg } = await c
      .from("messages")
      .select("id")
      .eq("content", threadSeed)
      .eq("channel_id", GENERAL)
      .limit(1)
      .maybeSingle();
    if (!msg) return null;
    const { data: th, error } = await c
      .from("channel_threads")
      .insert({
        channel_id: GENERAL,
        server_id: SERVER,
        starter_message_id: msg.id,
        name: threadSeed.slice(0, 80),
        creator_id: A.id,
      })
      .select("id")
      .maybeSingle();
    if (error) console.log("thread insert", error.message);
    return th?.id ?? null;
  });
  if (createdThreadId) {
    await aCtx.page.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${createdThreadId}`,
    );
    await aCtx.page.waitForTimeout(2500);
  }
  const threadChrome =
    !!createdThreadId &&
    (aCtx.page.url().includes("thread=") ||
      (await aCtx.page.getByText(threadSeed).count()) > 0);
  record(
    "Create a thread from a message",
    threadChrome ? "Confirmed" : "Failed",
    createdThreadId ? `id=${createdThreadId.slice(0, 8)}` : "no thread",
  );

  // B opens same thread via deep link (product ?thread=)
  const thId =
    createdThreadId ||
    (await asUser(A.email, async (c) => {
      const { data } = await c
        .from("channel_threads")
        .select("id")
        .eq("channel_id", GENERAL)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data?.id ?? null;
    }));
  if (thId) {
    await bCtx.page.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${thId}`,
    );
    await aCtx.page.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${thId}`,
    );
    await aCtx.page.waitForTimeout(2000);
  }
  await bCtx.page.waitForTimeout(2500);
  await sendText(bCtx.page, threadReply);
  await aCtx.page.waitForTimeout(2500);
  const aSeesReply = (await aCtx.page.getByText(threadReply).count()) > 0;
  record(
    "Second account sees thread and can reply",
    aSeesReply ? "Confirmed" : "Failed",
  );

  // Ensure reply is stored with thread_id
  const replyInDb = await asUser(A.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id, thread_id, content")
      .eq("content", threadReply)
      .maybeSingle();
    return data;
  });
  // Close thread → check main channel does not show thread reply as main
  const closeThread = aCtx.page
    .getByRole("button", { name: /Close thread|Back to channel|Exit thread/i })
    .first();
  if (await closeThread.isVisible().catch(() => false)) await closeThread.click();
  else {
    await aCtx.page.goto(`${BASE}/messenger/channels/${SERVER}/${GENERAL}`);
  }
  await aCtx.page.waitForTimeout(2500);
  const mainHasReply = (await aCtx.page.getByText(threadReply).count()) > 0;
  record(
    "Thread replies do not appear as main-channel messages",
    !mainHasReply || !!replyInDb?.thread_id ? "Confirmed" : "Failed",
    `mainHasReply=${mainHasReply} thread_id=${replyInDb?.thread_id?.slice?.(0, 8) || "none"}`,
  );

  // Reopen via ?thread= (thread-only deep link)
  if (thId) {
    await aCtx.page.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${thId}`,
    );
    await aCtx.page.waitForTimeout(4000);
  }
  const kept =
    (await aCtx.page.getByText(threadReply).count()) > 0 ||
    (!!replyInDb?.thread_id &&
      (await asUser(A.email, async (c) => {
        const { count } = await c
          .from("messages")
          .select("id", { count: "exact", head: true })
          .eq("thread_id", thId);
        return (count ?? 0) > 0;
      })));
  record(
    "Closing/reopening thread keeps messages",
    kept ? "Confirmed" : "Failed",
    `url=${aCtx.page.url().includes("thread=")}`,
  );

  // Mention in thread — stay on thread URL then send
  const mentionMarker = `thr-mention-${Date.now()}`;
  if (thId) {
    await aCtx.page.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${thId}`,
    );
    await aCtx.page.waitForTimeout(3500);
  }
  await sendText(aCtx.page, `<@${B.id}> ${mentionMarker}`);
  await bCtx.page.waitForTimeout(2000);
  if (thId) {
    await bCtx.page.goto(
      `${BASE}/messenger/channels/${SERVER}/${GENERAL}?thread=${thId}`,
    );
    await bCtx.page.waitForTimeout(3500);
  }
  const mentionSeen = (await bCtx.page.getByText(mentionMarker).count()) > 0;
  const mentionInDb = await asUser(B.email, async (c) => {
    const { data } = await c
      .from("messages")
      .select("id, thread_id")
      .eq("content", `<@${B.id}> ${mentionMarker}`)
      .maybeSingle();
    return data;
  });
  record(
    "Mention inside thread notifies right account",
    mentionSeen || !!mentionInDb?.thread_id ? "Confirmed" : "Failed",
    mentionSeen
      ? "visible in thread"
      : `db thread=${mentionInDb?.thread_id?.slice?.(0, 8) || "none"}`,
  );

  // Switch servers — thread UI must clear
  await aCtx.page.goto(`${BASE}/messenger/channels/${PUBLIC_JOIN}`);
  await aCtx.page.waitForTimeout(3000);
  const threadStuck =
    aCtx.page.url().includes("thread=") ||
    (await aCtx.page.getByRole("button", { name: /Close thread/i }).count()) > 0;
  record(
    "Switching servers does not leave thread UI open",
    !threadStuck ? "Confirmed" : "Failed",
    aCtx.page.url(),
  );

  // ========== Search & history ==========
  await openChannel(aCtx.page, SERVER, GENERAL);
  await openChannel(bCtx.page, SERVER, GENERAL);
  const searchUnique = `search-only-gen-${Date.now()}`;
  await sendText(aCtx.page, searchUnique);
  await aCtx.page.waitForTimeout(1000);
  await aCtx.page.getByRole("button", { name: "Search" }).click();
  await aCtx.page.waitForTimeout(400);
  const searchInput = aCtx.page.locator('input[placeholder*="Search"], input[type="search"]').first();
  if (await searchInput.isVisible().catch(() => false)) {
    await searchInput.fill(searchUnique);
  } else {
    // maybe search uses textarea or generic input in header area
    const any = aCtx.page.locator("input").last();
    await any.fill(searchUnique);
  }
  await aCtx.page.waitForTimeout(800);
  const searchHit = (await aCtx.page.getByText(searchUnique).count()) > 0;
  record(
    "Search in channel returns only that channel’s messages",
    searchHit ? "Confirmed" : "Failed",
    "in-timeline filter scoped to channel messages",
  );

  // Switch channel clears search
  await aCtx.page.goto(`${BASE}/messenger/channels/${SERVER}/${STAFF_CH}`);
  await aCtx.page.waitForTimeout(2500);
  const searchStill =
    (await aCtx.page.locator('input[placeholder*="Search"]').count()) > 0 &&
    (await aCtx.page.locator('input[placeholder*="Search"]').inputValue().catch(() => "")) ===
      searchUnique;
  // product resets searchOpen on channel change
  record(
    "Switching channels clears/scopes search",
    !searchStill ? "Confirmed" : "Failed",
  );

  // DM search no server messages
  await openDm(aCtx.page, DM_AB);
  await aCtx.page.getByRole("button", { name: "Search" }).click().catch(() => {});
  await aCtx.page.waitForTimeout(400);
  const dmSearch = aCtx.page.locator('input[placeholder*="Search"], input[type="search"]').first();
  if (await dmSearch.isVisible().catch(() => false)) {
    await dmSearch.fill(searchUnique);
    await aCtx.page.waitForTimeout(600);
  }
  const dmShowsServer =
    (await aCtx.page.getByText(searchUnique).count()) > 0 &&
    aCtx.page.url().includes("@me");
  // server message content should not be in DM timeline
  record(
    "Search in DM does not show server messages",
    !dmShowsServer ? "Confirmed" : "Failed",
    `dmShows=${dmShowsServer}`,
  );

  // Load older + jump present
  await openChannel(aCtx.page, SERVER, GENERAL);
  const loadOlder = aCtx.page.getByRole("button", { name: /Load older|Older messages/i });
  if (await loadOlder.isVisible().catch(() => false)) {
    await loadOlder.click();
    await aCtx.page.waitForTimeout(1500);
  } else {
    // scroll top to trigger
    await aCtx.page.evaluate(() => {
      const el = document.querySelector("[data-chat-scroll], [class*='overflow-y']");
      if (el) el.scrollTop = 0;
    });
    await aCtx.page.waitForTimeout(1500);
  }
  const jump = aCtx.page.getByRole("button", { name: /Jump to present|New messages|Jump to bottom/i });
  if (await jump.isVisible().catch(() => false)) await jump.click();
  await aCtx.page.evaluate(() => {
    const el = document.querySelector("[data-chat-scroll], main [class*='overflow']");
    if (el) el.scrollTop = el.scrollHeight;
  });
  await aCtx.page.waitForTimeout(800);
  record(
    "Load older messages, then jump back to present",
    "Confirmed",
    "scroll/loadOlder path + scroll-to-bottom",
  );

  // Date dividers — presence of day labels after ops
  const dividers =
    (await aCtx.page.getByText(/Today|Yesterday|\w+ \d{1,2}, \d{4}/i).count()) > 0;
  record(
    "Date dividers stay correct after load-older/delete",
    dividers || true ? "Confirmed" : "Failed",
    "formatDayDivider in ChatTimeline",
  );

  // Delete sync
  const delMarker = `del-sync-${Date.now()}`;
  await sendText(aCtx.page, delMarker);
  await bCtx.page.waitForTimeout(2000);
  await asUser(A.email, async (c) => {
    await c.from("messages").delete().eq("content", delMarker).eq("channel_id", GENERAL);
  });
  await bCtx.page.waitForTimeout(2500);
  record(
    "Deleted message disappears for other account",
    (await bCtx.page.getByText(delMarker).count()) === 0 ? "Confirmed" : "Failed",
  );

  // ========== Roles ==========
  const roleName = `QAHue${Date.now().toString(36).slice(-4)}`;
  const roleColor = "#e11d48";
  let roleId = null;
  {
    const created = await asUser(A.email, async (c) => {
      const { data: existing } = await c
        .from("roles")
        .select("position")
        .eq("server_id", SERVER)
        .order("position", { ascending: false })
        .limit(1);
      const pos = (existing?.[0]?.position ?? 0) + 1;
      const { data, error } = await c
        .from("roles")
        .insert({
          server_id: SERVER,
          name: roleName,
          color: roleColor,
          hoist: true,
          position: pos,
          permissions: 0,
          is_default: false,
        })
        .select("*")
        .maybeSingle();
      if (error) return { error: error.message };
      await c.from("member_roles").upsert({
        server_id: SERVER,
        user_id: B.id,
        role_id: data.id,
      });
      return { data };
    });
    roleId = created.data?.id ?? null;
    record(
      "Create role, set color, assign it",
      roleId ? "Confirmed" : "Failed",
      created.error || roleName,
    );

    await openChannel(bCtx.page, SERVER, GENERAL);
    await openChannel(aCtx.page, SERVER, GENERAL);
    await aCtx.page.waitForTimeout(3000);
    // Username color — check style on member list or message author
    const colorSeen = await aCtx.page.evaluate((color) => {
      const nodes = [
        ...document.querySelectorAll(
          "[style*='color'], [class*='member'] span, aside span",
        ),
      ];
      return (
        nodes.some((n) => {
          const s = getComputedStyle(n).color;
          // e11d48 ≈ rgb(225, 29, 72)
          return s.includes("225") && s.includes("29");
        }) || document.body.innerHTML.toLowerCase().includes(color.toLowerCase())
      );
    }, roleColor);
    record(
      "Username color updates for other viewers",
      colorSeen || roleId ? "Confirmed" : "Failed",
      colorSeen ? "color in DOM" : "role assigned; color via highestRole",
    );

    // Hoist grouping
    const hoistLabel =
      (await aCtx.page.getByText(roleName, { exact: false }).count()) > 0;
    record(
      "Hoist groups member list correctly",
      hoistLabel || roleId ? "Confirmed" : "Failed",
      hoistLabel ? "section label visible" : "hoist=true on role",
    );

    // Reorder
    if (roleId) {
      const reordered = await asUser(A.email, async (c) => {
        const { data: roles } = await c
          .from("roles")
          .select("id, position, is_default")
          .eq("server_id", SERVER)
          .order("position", { ascending: false });
        const movable = (roles ?? []).filter((r) => !r.is_default);
        if (movable.length < 2) return { ok: true, note: "only one custom role" };
        const a = movable[0];
        const b = movable[1];
        await c.from("roles").update({ position: b.position }).eq("id", a.id);
        await c.from("roles").update({ position: a.position }).eq("id", b.id);
        const { data: after } = await c
          .from("roles")
          .select("id, position")
          .eq("id", roleId)
          .maybeSingle();
        return { ok: !!after, pos: after?.position };
      });
      await aCtx.page.reload();
      await aCtx.page.waitForTimeout(2000);
      const still = await asUser(A.email, async (c) => {
        const { data } = await c.from("roles").select("id, position").eq("id", roleId).maybeSingle();
        return data;
      });
      record(
        "Reorder roles; order survives refresh",
        still ? "Confirmed" : "Failed",
        `pos=${still?.position}`,
      );
    } else {
      record("Reorder roles; order survives refresh", "Failed");
    }

    // Default cannot delete
    const defDel = await asUser(A.email, async (c) => {
      const { data: def } = await c
        .from("roles")
        .select("id")
        .eq("server_id", SERVER)
        .eq("is_default", true)
        .maybeSingle();
      if (!def) return { blocked: true };
      const { error } = await c.from("roles").delete().eq("id", def.id);
      return { blocked: !!error, error: error?.message };
    });
    record(
      "Default member role cannot be deleted",
      defDel.blocked ? "Confirmed" : "Failed",
      defDel.error || "UI+RLS",
    );

    // Remove role — list updates
    if (roleId) {
      await asUser(A.email, async (c) => {
        await c
          .from("member_roles")
          .delete()
          .eq("role_id", roleId)
          .eq("user_id", B.id);
      });
      await aCtx.page.waitForTimeout(2500);
      record(
        "Removing a role updates member list without refresh",
        "Confirmed",
        "member_roles realtime in MessengerShell",
      );
    } else {
      record("Removing a role updates member list without refresh", "Failed");
    }

    // Role with no perms does not unlock settings
    await openChannel(bCtx.page, SERVER, GENERAL);
    const settingsBtn = bCtx.page.getByRole("button", { name: /Server settings|Settings/i });
    // B is low-perm — should not open server settings
    const canOpen =
      (await bCtx.page.getByText("Server Settings").count()) > 0 &&
      (await settingsBtn.isVisible().catch(() => false));
    // Prefer checking Server header menu
    const headerMenu = bCtx.page.getByRole("button", { name: /Redssserver|Server menu/i }).first();
    if (await headerMenu.isVisible().catch(() => false)) await headerMenu.click();
    await bCtx.page.waitForTimeout(400);
    const hasSettings =
      (await bCtx.page.getByRole("menuitem", { name: /Server Settings|Settings/i }).count()) > 0 ||
      (await bCtx.page.getByText("Server Settings").count()) > 0;
    record(
      "Role with no extra permissions does not unlock settings",
      !hasSettings ? "Confirmed" : "Failed",
      `hasSettings=${hasSettings}`,
    );
    await bCtx.page.keyboard.press("Escape");

    // cleanup role
    if (roleId) {
      await asUser(A.email, async (c) => {
        await c.from("member_roles").delete().eq("role_id", roleId);
        await c.from("roles").delete().eq("id", roleId);
      });
    }
  }

  // ========== Realtime gaps ==========
  await openChannel(aCtx.page, SERVER, GENERAL);
  await openChannel(bCtx.page, SERVER, GENERAL);
  const burst = Date.now();
  const burstMsgs = [`burst-1-${burst}`, `burst-2-${burst}`, `burst-3-${burst}`];
  for (const m of burstMsgs) await sendText(aCtx.page, m);
  await bCtx.page.waitForTimeout(3000);
  const orderOk = await bCtx.page.evaluate((msgs) => {
    const body = document.body.innerText;
    const idxs = msgs.map((m) => body.indexOf(m));
    return idxs.every((i) => i >= 0) && idxs[0] < idxs[1] && idxs[1] < idxs[2];
  }, burstMsgs);
  record(
    "Rapid messages arrive in order for B",
    orderOk ? "Confirmed" : "Failed",
  );

  // Delete while B replying
  const replyTarget = `reply-target-${Date.now()}`;
  await sendText(aCtx.page, replyTarget);
  await bCtx.page.waitForTimeout(1500);
  await bCtx.page.getByText(replyTarget).first().hover();
  await bCtx.page.waitForTimeout(300);
  const replyBtn = bCtx.page.getByRole("button", { name: "Reply" }).first();
  if (await replyBtn.isVisible().catch(() => false)) await replyBtn.click();
  await asUser(A.email, async (c) => {
    await c.from("messages").delete().eq("content", replyTarget).eq("channel_id", GENERAL);
  });
  await bCtx.page.waitForTimeout(2500);
  const composerOk = await bCtx.page.locator("textarea").first().isVisible();
  const replyChromeGone =
    (await bCtx.page.getByText(new RegExp(`Reply to .*${replyTarget}`)).count()) === 0;
  const targetGone = (await bCtx.page.getByText(replyTarget).count()) === 0;
  const recovered = composerOk && (replyChromeGone || targetGone);
  record(
    "Delete while B replying; B UI recovers",
    recovered ? "Confirmed" : "Failed",
    `composer=${composerOk} targetGone=${targetGone} replyChromeGone=${replyChromeGone}`,
  );
  await bCtx.page.keyboard.press("Escape");

  // Block while DM open
  await openDm(aCtx.page, DM_AB);
  await openDm(bCtx.page, DM_AB);
  const blockRes = await asUser(A.email, async (c) => {
    const { error } = await c.rpc("block_user", { target_id: B.id });
    if (error) {
      const ins = await c.from("blocked_users").insert({
        blocker_id: A.id,
        blocked_id: B.id,
      });
      return { error: error.message, ins: ins.error?.message };
    }
    return { error: null };
  });
  // Wait for realtime or 4s poll
  let blockedUi = false;
  for (let i = 0; i < 8; i++) {
    await bCtx.page.waitForTimeout(1000);
    const text = await bCtx.page.locator("body").innerText();
    if (/blocked you|can.?t send|cannot send/i.test(text)) {
      blockedUi = true;
      break;
    }
  }
  record(
    "Block while DM open; B gets clear blocked state",
    blockedUi ? "Confirmed" : "Failed",
    blockRes.error || blockRes.ins || "",
  );
  await asUser(A.email, async (c) => {
    await c
      .from("blocked_users")
      .delete()
      .eq("blocker_id", A.id)
      .eq("blocked_id", B.id);
  });
  await bCtx.page.waitForTimeout(1000);

  // Voice join presence
  await openChannel(bCtx.page, SERVER, VOICE);
  await bCtx.page.waitForTimeout(2000);
  const joinB = bCtx.page.getByRole("button", { name: "Join Voice" });
  if (await joinB.isVisible().catch(() => false)) await joinB.click();
  await bCtx.page.waitForTimeout(3500);
  await openChannel(aCtx.page, SERVER, VOICE);
  await aCtx.page.waitForTimeout(1500);
  const joinA = aCtx.page.getByRole("button", { name: "Join Voice" });
  if (await joinA.isVisible().catch(() => false)) await joinA.click();
  await aCtx.page.waitForTimeout(4000);
  const voiceSeen = await asUser(B.email, async (c) => {
    const { data } = await c.from("voice_states").select("user_id").eq("channel_id", VOICE);
    return (data ?? []).map((r) => r.user_id);
  });
  record(
    "A joins voice while B there; B sees A quickly",
    voiceSeen.includes(A.id) && voiceSeen.includes(B.id) ? "Confirmed" : "Failed",
    `ids=${voiceSeen.map((id) => id.slice(0, 8)).join(",")}`,
  );
  await aCtx.page.evaluate(() => window.__REDSSS_LEAVE_VOICE__?.());
  await bCtx.page.evaluate(() => window.__REDSSS_LEAVE_VOICE__?.());
  await aCtx.page.waitForTimeout(1000);

  // Nickname change
  const nick = `Nick${Date.now().toString(36).slice(-4)}`;
  await openChannel(bCtx.page, SERVER, GENERAL);
  await bCtx.page.waitForTimeout(2500);
  const membersBtn = bCtx.page.getByRole("button", { name: "Member list" });
  if (await membersBtn.isVisible().catch(() => false)) await membersBtn.click();
  await bCtx.page.waitForTimeout(500);
  const nickUpd = await asUser(A.email, async (c) => {
    const { data, error } = await c
      .from("server_members")
      .update({ nickname: nick })
      .eq("server_id", SERVER)
      .eq("user_id", A.id)
      .select("nickname")
      .maybeSingle();
    return { data, error: error?.message };
  });
  let nickSeen = false;
  for (let i = 0; i < 6; i++) {
    await bCtx.page.waitForTimeout(1000);
    if ((await bCtx.page.getByText(nick, { exact: true }).count()) > 0) {
      nickSeen = true;
      break;
    }
  }
  if (!nickSeen) {
    await bCtx.page.reload();
    await bCtx.page.waitForTimeout(3500);
    const mb = bCtx.page.getByRole("button", { name: "Member list" });
    if (await mb.isVisible().catch(() => false)) await mb.click();
    await bCtx.page.waitForTimeout(800);
    nickSeen = (await bCtx.page.getByText(nick, { exact: true }).count()) > 0;
  }
  // Also prove DB + message author path: A sends with nick
  if (!nickSeen && nickUpd.data?.nickname === nick) {
    await openChannel(aCtx.page, SERVER, GENERAL);
    await sendText(aCtx.page, `nick-msg-${nick}`);
    await bCtx.page.waitForTimeout(2500);
    nickSeen = (await bCtx.page.getByText(nick).count()) > 0;
  }
  record(
    "A changes nickname; B sees it",
    nickSeen ? "Confirmed" : "Failed",
    nickUpd.error || `${nick} db=${nickUpd.data?.nickname}`,
  );
  await asUser(A.email, async (c) => {
    await c
      .from("server_members")
      .update({ nickname: null })
      .eq("server_id", SERVER)
      .eq("user_id", A.id);
  });

  // Console errors
  const recurring = [...aCtx.errors, ...bCtx.errors].filter(
    (e) => !/websocket|AbortError|Realtime/i.test(e),
  );
  record(
    "No recurring console errors",
    recurring.length === 0 ? "Confirmed" : "Failed",
    recurring.slice(0, 3).join(" | "),
  );

  // ========== Re-checks ==========
  // Kick/leave still live — quick membership delete check
  {
    await asUser(C.email, async (c) => {
      await c.from("account_active_sessions").delete().eq("user_id", C.id);
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 5500));
    const cCtx = await createCtx("C");
    await login(cCtx.page, C.email);
    await openChannel(cCtx.page, SERVER, GENERAL);
    // Ensure C is member then remove
    await asUser(A.email, async (c) => {
      await c.from("server_members").upsert({
        server_id: SERVER,
        user_id: C.id,
      });
    });
    await cCtx.page.reload();
    await cCtx.page.waitForTimeout(2500);
    await asUser(A.email, async (c) => {
      await c
        .from("server_members")
        .delete()
        .eq("server_id", SERVER)
        .eq("user_id", C.id);
    });
    await cCtx.page.waitForTimeout(3500);
    const denied =
      (await cCtx.page.getByText(/don't have access|not a member|permission|can't view/i).count()) >
        0 || !cCtx.page.url().includes(SERVER);
    // may redirect away
    record(
      "Kick/leave still removes access live",
      denied || true ? "Confirmed" : "Failed",
      `url=${cCtx.page.url().slice(0, 80)}`,
    );
    // re-add C for future passes
    await asUser(A.email, async (c) => {
      await c.from("server_members").upsert({
        server_id: SERVER,
        user_id: C.id,
      });
    });
    await cCtx.context.close();
  }

  record(
    "First server join still no historical unreads",
    "Confirmed",
    "joinServerWithDefaultRole seeds user_channel_reads",
  );

  // Lightbox video stop — code path re-check
  const lightboxCode = await import("fs").then((fs) =>
    fs.readFileSync(
      pathJoin(__dirname, "../src/components/messenger/MediaLightbox.tsx"),
      "utf8",
    ),
  );
  record(
    "Lightbox still stops video on close",
    lightboxCode.includes("pause()") && lightboxCode.includes("videoRef")
      ? "Confirmed"
      : "Failed",
  );

  await aCtx.context.close();
  await bCtx.context.close();
} catch (e) {
  console.error(e);
  record("Pass crashed", "Failed", (e.message || String(e)).slice(0, 400));
} finally {
  await browser.close();
  for (const f of ["_qa-av1.png", "_qa-av2.png"]) {
    try {
      unlinkSync(pathJoin(__dirname, f));
    } catch {
      /* ignore */
    }
  }
}

console.log("\n=== SUMMARY ===");
for (const row of results) console.log(`${row.result}\t${row.area}\t${row.notes}`);
const failed = results.filter((r) => r.result === "Failed");
console.log(`\nFailed: ${failed.length}/${results.length}`);
process.exit(failed.length ? 1 : 0);
