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

test("pills render and switch", async () => {
  const { page, errors, close } = await open(v5);
  assert.deepStrictEqual(await page.$$eval("#ws .wsp", b => b.map(x => x.textContent)), ["Professional", "Personal", "Project"]);
  assert.strictEqual(await page.$eval("#ws .wsp.on", b => b.textContent), "Professional");
  await page.click('#ws .wsp[data-id="per"]');
  assert.strictEqual(await page.evaluate(() => state.wsCur), "per");
  assert.strictEqual(await page.evaluate(() => document.documentElement.style.getPropertyValue("--wsc")), "#15803d");
  assert.strictEqual(await page.$eval("#ws .wsp.on", b => b.textContent), "Personal");
  await page.reload(); await page.waitForFunction(() => typeof state !== "undefined" && !document.body.classList.contains("locked"));
  assert.strictEqual(await page.evaluate(() => state.wsCur), "per"); // last used is remembered
  assert.deepStrictEqual(errors, []); await close();
});
test("add via dialog, cap at 12, collapse into More", async () => {
  const { page, close } = await open(v5);
  await page.click("#wsadd"); await page.fill("#wsn", "Acme"); await page.click("#wssave");
  assert.strictEqual(await page.evaluate(() => curWs().name), "Acme");
  for (let i = 0; i < 8; i++) await page.evaluate(i => addWs("W" + i, "#475569"), i);
  assert.strictEqual(await page.evaluate(() => state.workspaces.length), 12);
  assert.strictEqual(await page.evaluate(() => addWs("Too many", "#475569")), null);
  assert.strictEqual(await page.$$eval("#ws .wsp", b => b.length), 4); // Acme is the 4th, so first 4 pills
  await page.click("#wsmore");
  assert.ok((await page.$$eval("#wsmenu .mi", b => b.length)) >= 7);
  await page.click('#wsmenu .mi:last-child');
  assert.strictEqual(await page.evaluate(() => curWs().name), "W7");
  assert.strictEqual(await page.$("#wsadd"), null);
  await close();
});
test("edit and delete", async () => {
  const { page, close } = await open(v5);
  await page.click("#wsedit"); await page.fill("#wsn", "Work"); await page.click('#wssw button[data-c="#dc2626"]'); await page.click("#wssave");
  assert.deepStrictEqual(await page.evaluate(() => [curWs().name, curWs().color]), ["Work", "#dc2626"]);
  assert.strictEqual(await page.evaluate(() => deleteWs("pro")), true); // deleting the active one switches away first
  assert.strictEqual(await page.evaluate(() => state.wsCur), "per");
  assert.strictEqual(await page.evaluate(() => state.workspaces.length), 2);
  await page.evaluate(() => deleteWs("per"));
  assert.strictEqual(await page.evaluate(() => deleteWs("prj")), false); // last one stays
  assert.strictEqual(await page.evaluate(() => state.workspaces.length), 1);
  await close();
});
test("narrow phone layout keeps pills on screen", async () => {
  const { page, close } = await open(v5, { width: 390, height: 800 });
  const w = await page.$eval("#ws", n => ({ sw: n.scrollWidth, cw: n.clientWidth }));
  assert.ok(w.cw <= 390);
  await page.screenshot({ path: process.env.SHOT || "/tmp/ws-phone.png" });
  await close();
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
