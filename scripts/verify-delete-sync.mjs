import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = "http://localhost:3000";
const PASS = process.env.REDSSS_TEST_PASS;
if (!PASS) throw new Error('Set REDSSS_TEST_PASS');
const SUPABASE_URL = "https://nxgpwlcxakcoknbvujym.supabase.co";
const ANON = "sb_publishable_9BQ15RP2xx5PcdszHBGP8w_q_GC-jZ2";
const SERVER = "381e94e7-5fef-480a-97d7-5683787e1f4d";
const TEXT = "9d3d7d2c-4e92-43e3-89d4-9dfc3e719bba";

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
  await page.goto(`${BASE}/messenger/channels/${SERVER}/${TEXT}`);
  await page.waitForTimeout(3000);
  return { context, page };
}

const a = await boot("redcreeper1776@gmail.com");
const b = await boot("redcreepermessages1776@gmail.com");
const marker = "del-" + Date.now();
await a.page.locator("textarea").first().fill(marker);
await a.page.keyboard.press("Enter");
await b.page.waitForTimeout(2000);
console.log("B sees", await b.page.getByText(marker).count());

const sb = createClient(SUPABASE_URL, ANON, {
  auth: { persistSession: false, autoRefreshToken: false },
});
await sb.auth.signInWithPassword({
  email: "redcreeper1776@gmail.com",
  password: PASS,
});
const { data: rows } = await sb
  .from("messages")
  .select("id")
  .eq("content", marker)
  .limit(1);
const id = rows[0].id;
const { error } = await sb.from("messages").delete().eq("id", id);
console.log("delete error", error);
await b.page.waitForTimeout(3000);
console.log("B after delete", await b.page.getByText(marker).count());
await browser.close();
