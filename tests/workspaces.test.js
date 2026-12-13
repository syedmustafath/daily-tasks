// Run: node tests/workspaces.test.js   (Playwright drives index.html over file://, local-only mode)
const assert = require("assert");
const path = require("path");
const { chromium } = require("playwright");
const URL = "file://" + path.resolve(__dirname, "..", "index.html");
const D = "2026-12-13";
let browser;

async function open(seed, vp) {
  const ctx = await browser.newContext(vp ? { viewport: vp } : {});
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.route("**/config.js", r => r.fulfill({ contentType: "text/javascript", body: "window.GOOGLE_CLIENT_ID='test-client';" }));
  await page.route("**/accounts.google.com/**", r => r.abort());
  if (seed) await page.addInitScript(s => { if (!localStorage.getItem("today15.v4")) localStorage.setItem("today15.v4", JSON.stringify(s)); }, seed);
  await page.goto(URL);
  await page.waitForFunction(() => typeof state !== "undefined" && document.body && !document.body.classList.contains("locked"));
  return { page, errors, close: () => ctx.close() };
}
const v5 = { v: 5, cur: D, days: { [D]: { tasks: [{ id: "a", text: "X", done: true, b: "Shikho" }], events: [], pomo: [] } } };
const tests = [];
const test = (n, f) => tests.push([n, f]);

test("migrates v5 save into Professional", async () => {
  const { page, errors, close } = await open(v5);
  assert.deepStrictEqual(await page.evaluate(() => state.workspaces.map(w => w.name)), ["Professional", "Personal", "Project"]);
  assert.strictEqual(await page.evaluate(() => state.wsCur), "pro");
  assert.strictEqual(await page.evaluate(d => state.days[d].tasks[0].text, D), "X");
  assert.deepStrictEqual(errors, []); await close();
});
test("switch isolates days and round-trips", async () => {
  const { page, close } = await open(v5);
  await page.evaluate(() => switchWs("per"));
  assert.strictEqual(await page.evaluate(() => state.tasks.length), 0);
  await page.evaluate(() => { state.tasks.push(normT([{ id: "p1", text: "Gym" }])[0]); save(); });
  await page.evaluate(() => switchWs("pro"));
  assert.strictEqual(await page.evaluate(() => state.tasks.map(t => t.text).join()), "X");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("today15.v4")));
  assert.strictEqual(saved.v, 6);
  assert.strictEqual(saved.ws.per.days[saved.ws.per.cur].tasks[0].text, "Gym");
  assert.strictEqual(saved.ws.pro.days[D].tasks[0].text, "X");
  await close();
});
test("global features see every workspace", async () => {
  const { page, close } = await open({ v: 5, cur: D, days: {} });
  await page.evaluate(d => { switchWs("per"); state.cur = d; const t = normT([{ id: "z", text: "Z", done: true, b: "Shikho" }])[0]; state.tasks.push(t); switchWs("pro"); }, D);
  assert.ok(await page.evaluate(() => Object.keys(mergedDays()).length >= 1));
  assert.strictEqual(await page.evaluate(() => brandCounts().c["Shikho"]), 1);
  assert.ok(await page.evaluate(() => Object.values(mergedDays()).some(d => d.tasks.some(t => t.id === "z"))));
  await close();
});
test("switch clears undo", async () => {
  const { page, close } = await open(v5);
  await page.evaluate(d => { state.undo = { days: {}, cur: d }; switchWs("per"); }, D);
  assert.strictEqual(await page.evaluate(() => state.undo), null); await close();
});
test("stale wsCur falls back to first workspace", async () => {
  const seed = { v: 6, workspaces: [{ id: "pro", name: "Professional", color: "#2563eb", gcal: "" }], wsCur: "gone", ws: { pro: { days: {}, cur: D } } };
  const { page, close } = await open(seed);
  assert.strictEqual(await page.evaluate(() => state.wsCur), "pro"); await close();
});

(async () => {
  const only = process.argv[2];
  browser = await chromium.launch();
  let fail = 0;
  for (const [n, f] of tests) {
    if (only && !n.includes(only)) continue;
    try { await f(); console.log("PASS", n); } catch (e) { fail++; console.log("FAIL", n, "\n  ", String(e.message).split("\n").slice(0, 3).join("\n   ")); }
  }
  await browser.close();
  console.log(fail ? fail + " failed" : "all passed");
  process.exit(fail ? 1 : 0);
})();
