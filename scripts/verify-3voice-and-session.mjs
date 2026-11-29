import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = "http://localhost:3000";
const PASS = process.env.REDSSS_TEST_PASS;
if (!PASS) throw new Error('Set REDSSS_TEST_PASS');
const SUPABASE_URL = "https://nxgpwlcxakcoknbvujym.supabase.co";
const ANON = "sb_publishable_9BQ15RP2xx5PcdszHBGP8w_q_GC-jZ2";
const SERVER = "381e94e7-5fef-480a-97d7-5683787e1f4d";
const VOICE = "dc5e5b9c-52c8-479f-9b6a-ab2f882285ef";
const ACCOUNTS = [
  "redcreeper1776@gmail.com",
  "redcreepermessages1776@gmail.com",
  "spacecreeperguest@gmail.com",
];

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

async function boot(email) {
  const context = await browser.newContext({
    permissions: ["microphone", "camera"],
  });
  await context.addInitScript(() => {
    let k = localStorage.getItem("redsss-account-session-key");
    if (!k) {
      k = "t" + Math.random() + Date.now();
      localStorage.setItem("redsss-account-session-key", k);
    }
    document.cookie =
      "redsss-account-session-key=" +
      encodeURIComponent(k) +
      "; path=/; max-age=999999";
  });
  const page = await context.newPage();
  const urls401 = [];
  page.on("response", (r) => {
    if (r.status() === 401) urls401.push(r.url());
  });
  await page.goto(BASE + "/login");
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(PASS);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 25000,
  });
  await page.goto(`${BASE}/messenger/channels/${SERVER}/${VOICE}`);
  await page.waitForTimeout(2000);
  const join = page.getByRole("button", { name: "Join Voice" });
  if (await join.isVisible().catch(() => false)) await join.click();
  await page.waitForTimeout(6000);
  return { context, page, urls401, email };
}

// Session block check
{
  const a = await boot(ACCOUNTS[0]);
  const context2 = await browser.newContext();
  await context2.addInitScript(() => {
    const k = "other-" + Math.random();
    localStorage.setItem("redsss-account-session-key", k);
  });
  const p2 = await context2.newPage();
  await p2.goto(BASE + "/login");
  await p2.locator('input[type=email]').fill(ACCOUNTS[0]);
  await p2.locator('input[type=password]').fill(PASS);
  await p2.locator('form button[type=submit]').click();
  await p2.waitForTimeout(5000);
  const body = await p2.locator("body").innerText();
  console.log(
    "session block",
    body.includes("already in use somewhere else"),
    "still login",
    p2.url().includes("/login"),
  );
  await context2.close();

  const b = await boot(ACCOUNTS[1]);
  const c = await boot(ACCOUNTS[2]);

  const sb = createClient(SUPABASE_URL, ANON, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  await sb.auth.signInWithPassword({ email: ACCOUNTS[0], password: PASS });
  const { data } = await sb
    .from("voice_states")
    .select("user_id")
    .eq("channel_id", VOICE);
  console.log("voice count", data?.length, data);
  console.log(
    "401 samples",
    [...new Set([...a.urls401, ...b.urls401, ...c.urls401].map((u) => u.split("?")[0]))].slice(
      0,
      10,
    ),
  );
  await browser.close();
}
