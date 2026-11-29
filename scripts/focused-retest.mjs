import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = "http://localhost:3000";
const PASS = process.env.REDSSS_TEST_PASS;
if (!PASS) throw new Error('Set REDSSS_TEST_PASS');
const SUPABASE_URL = "https://nxgpwlcxakcoknbvujym.supabase.co";
const ANON = "sb_publishable_9BQ15RP2xx5PcdszHBGP8w_q_GC-jZ2";
const SERVER = "381e94e7-5fef-480a-97d7-5683787e1f4d";
const VOICE = "dc5e5b9c-52c8-479f-9b6a-ab2f882285ef";
const TEXT = "9d3d7d2c-4e92-43e3-89d4-9dfc3e719bba";

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

async function ctx() {
  const context = await browser.newContext({
    permissions: ["microphone", "camera"],
  });
  await context.addInitScript(() => {
    let k = localStorage.getItem("redsss-account-session-key");
    if (!k) {
      k = "t" + Math.random();
      localStorage.setItem("redsss-account-session-key", k);
    }
    document.cookie =
      "redsss-account-session-key=" +
      encodeURIComponent(k) +
      "; path=/; max-age=999999";
  });
  return context;
}

async function login(page, email) {
  await page.goto(BASE + "/login");
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(PASS);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 20000,
  });
}

const ca = await ctx();
const cb = await ctx();
const a = await ca.newPage();
const b = await cb.newPage();
const urls401 = new Set();
a.on("response", (r) => {
  if (r.status() === 401) urls401.add(r.url().split("?")[0]);
});
b.on("response", (r) => {
  if (r.status() === 401) urls401.add(r.url().split("?")[0]);
});

await login(a, "redcreeper1776@gmail.com");
await login(b, "redcreepermessages1776@gmail.com");
async function joinVoice(page) {
  await page.goto(`${BASE}/messenger/channels/${SERVER}/${VOICE}`);
  await page.waitForTimeout(2500);
  const join = page.getByRole("button", { name: "Join Voice" });
  if (await join.isVisible().catch(() => false)) {
    await join.click();
  }
  await page.waitForTimeout(5000);
}

await joinVoice(a);
await joinVoice(b);
console.log(
  "A buttons",
  await a.evaluate(() =>
    [...document.querySelectorAll("button")]
      .map((el) => (el.getAttribute("aria-label") || el.textContent || "").trim())
      .filter((t) => /mute|deaf|camera|screen|share|disconnect|join/i.test(t)),
  ),
);

const share = a.getByRole("button", { name: /Share screen|Stop screen share/i });
await share.first().click({ timeout: 15000 });
await a.waitForTimeout(3000);
const sb = createClient(SUPABASE_URL, ANON, {
  auth: { persistSession: false, autoRefreshToken: false },
});
await sb.auth.signInWithPassword({
  email: "redcreeper1776@gmail.com",
  password: PASS,
});
let { data } = await sb
  .from("voice_states")
  .select("screen_on,user_id")
  .eq("channel_id", VOICE);
console.log("after share", data);
await a.getByRole("button", { name: "Stop screen share" }).first().click();
await a.waitForTimeout(2500);
({ data } = await sb
  .from("voice_states")
  .select("screen_on,user_id")
  .eq("channel_id", VOICE));
console.log("after stop", data);
await sb.auth.signOut();

await a.goto(`${BASE}/messenger/channels/${SERVER}/${TEXT}`);
await b.goto(`${BASE}/messenger/channels/${SERVER}/${TEXT}`);
await a.waitForTimeout(2500);
await b.waitForTimeout(2500);
const marker = "sync-" + Date.now();
await a.locator("textarea").first().fill(marker);
await a.keyboard.press("Enter");
await b.waitForTimeout(2000);
console.log("B sees send", await b.getByText(marker).count());

// Prefer API mutations + live UI observation (proves realtime sync).
await sb.auth.signInWithPassword({
  email: "redcreeper1776@gmail.com",
  password: PASS,
});
const { data: rows } = await sb
  .from("messages")
  .select("id, content")
  .eq("channel_id", TEXT)
  .eq("content", marker)
  .order("created_at", { ascending: false })
  .limit(1);
const msgId = rows?.[0]?.id;
console.log("msgId", msgId);
if (msgId) {
  await sb
    .from("messages")
    .update({ content: marker + "!", edited_at: new Date().toISOString() })
    .eq("id", msgId);
  await b.waitForTimeout(2500);
  console.log("B sees edit", await b.getByText(marker + "!").count());

  await sb.from("message_reactions").insert({
    message_id: msgId,
    user_id: (await sb.auth.getUser()).data.user.id,
    emoji: "👍",
  });
  await b.waitForTimeout(2500);
  console.log("B sees react", await b.getByText("👍").count());

  await sb.from("messages").delete().eq("id", msgId);
  await b.waitForTimeout(2500);
  console.log("B after delete count", await b.getByText(marker + "!").count());
}

// Also exercise UI edit path
const marker2 = "ui-" + Date.now();
await a.locator("textarea").first().fill(marker2);
await a.keyboard.press("Enter");
await a.waitForTimeout(1500);
const group = a
  .locator("div.group.relative.flex")
  .filter({ hasText: marker2 })
  .last();
await group.scrollIntoViewIfNeeded();
await group.dispatchEvent("mouseover");
await a.waitForTimeout(200);
const editVisible = await a.getByRole("button", { name: "Edit" }).count();
console.log("UI edit buttons visible", editVisible);
if (editVisible > 0) {
  await a.getByRole("button", { name: "Edit" }).last().click({ force: true });
  await a.keyboard.type("Z");
  await a.keyboard.press("Enter");
  await b.waitForTimeout(2500);
  console.log("B sees UI edit", await b.getByText(marker2 + "Z").count());
}

console.log("401 urls", [...urls401]);
await sb.auth.signOut();
await browser.close();
