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

const seed3 = { v: 6, cur: D, wsCur: "pro",
  workspaces: [{ id: "pro", name: "Professional", color: "#2563eb", gcal: "" }, { id: "per", name: "Personal", color: "#15803d", gcal: "" }],
  ws: { pro: { cur: D, days: { [D]: { tasks: [{ id: "a", text: "Work", done: true, start: 0, dur: 30 }, { id: "b", text: "Work2", done: false }], events: [], pomo: [] } } },
        per: { cur: D, days: { [D]: { tasks: [{ id: "c", text: "Gym", done: true, start: 30, dur: 30 }], events: [], pomo: [] } } } } };
test("stats filter by workspace", async () => {
  const { page, close } = await open(seed3);
  const n = async w => page.evaluate(w => { statsWs = w; srange = 0; return computeStats().all.length; }, w);
  assert.strictEqual(await n("pro"), 2);
  assert.strictEqual(await n("per"), 1);
  assert.strictEqual(await n("all"), 3);
  await page.evaluate(() => { statsWs = "per"; setView("stats"); });
  assert.ok((await page.$$eval("#stats .sws button", b => b.length)) === 3);
  await close();
});
test("assigned panel only under Professional", async () => {
  const { page, close } = await open(seed3);
  const has = () => page.evaluate(() => document.body.classList.contains("hasasg"));
  await page.evaluate(() => { asgOn = true; render(); });
  assert.strictEqual(await has(), true);
  await page.click('#ws .wsp[data-id="per"]'); assert.strictEqual(await has(), false);
  await page.click('#ws .wsp[data-id="pro"]'); assert.strictEqual(await has(), true);
  await close();
});
async function stubGoogle(page) {
  await page.evaluate(() => {
    window.__calls = []; gtok = { t: "tok", exp: Date.now() + 3e6 }; window.__n = 0; window.__gone = false;
    window.fetch = async (url, o = {}) => {
      const m = o.method || "GET"; window.__calls.push(m + " " + url.replace("https://www.googleapis.com/calendar/v3", ""));
      const ok = b => new Response(JSON.stringify(b), { status: 200 });
      if (m === "POST" && /\/calendars$/.test(url)) return ok({ id: "cal" + (++window.__n) });
      if (m === "GET" && /\/calendars\/[^/]+$/.test(url)) return window.__gone ? new Response("{}", { status: 404 }) : ok({});
      return ok({});
    };
  });
}
test("google push uses one calendar per workspace", async () => {
  const { page, close } = await open(seed3);
  await stubGoogle(page);
  await page.evaluate(() => switchWs("per")); await page.click("#gcal");
  await page.waitForFunction(() => curWs().gcal);
  let calls = await page.evaluate(() => window.__calls);
  assert.ok(calls.includes("POST /calendars"), calls.join());
  assert.ok(calls.some(c => c.startsWith("POST /calendars/cal1/events")), calls.join());
  assert.strictEqual(await page.evaluate(() => curWs().gcal), "cal1");
  await page.waitForFunction(() => !$("gcal").disabled);
  await page.evaluate(() => { window.__calls = []; }); await page.click("#gcal"); await page.waitForFunction(() => !$("gcal").disabled && window.__calls.length);
  calls = await page.evaluate(() => window.__calls);
  assert.ok(!calls.includes("POST /calendars"), "second push must reuse the calendar: " + calls.join());
  // Professional gets its own, different calendar
  await page.evaluate(() => switchWs("pro")); await page.click("#gcal"); await page.waitForFunction(() => curWs().gcal);
  assert.strictEqual(await page.evaluate(() => curWs().gcal), "cal2");
  await close();
});
test("google push recreates a deleted calendar", async () => {
  const { page, close } = await open(seed3);
  await stubGoogle(page);
  await page.evaluate(() => { curWs().gcal = "old"; window.__gone = true; });
  await page.click("#gcal"); await page.waitForFunction(() => curWs().gcal === "cal1");
  assert.ok((await page.evaluate(() => window.__calls)).includes("POST /calendars"));
  await close();
});
test("legacy flat google store is read as Professional", async () => {
  const { page, close } = await open(seed3);
  await page.evaluate(d => localStorage.setItem("velocity.gcal", JSON.stringify({ [d]: ["velold"] })), D);
  assert.deepStrictEqual(await page.evaluate(d => gStore().pro[d], D), ["velold"]);
  await close();
});

test("UI smoke: tasks stay per workspace, timer survives a switch, Complete today works", async () => {
  const { page, errors, close } = await open({ v: 5, cur: D, days: {} });
  await page.fill("#t", "Pro task"); await page.click("#add");
  await page.click('#ws .wsp[data-id="per"]');
  assert.strictEqual(await page.textContent("#n"), "0");
  await page.fill("#t", "Personal task"); await page.click("#add");
  assert.strictEqual(await page.textContent("#n"), "1");
  await page.evaluate(() => { state.ptimer = { end: Date.now() + 600000 }; });
  await page.click('#ws .wsp[data-id="pro"]');
  assert.ok(await page.evaluate(() => !!state.ptimer && state.ptimer.end > Date.now()));
  assert.strictEqual(await page.evaluate(() => state.tasks.map(t => t.text).join()), "Pro task");
  await page.evaluate(() => { state.tasks[0].done = true; save(); });
  assert.ok(await page.evaluate(() => state.game && Object.keys(state.game.tasks).length === 1));
  await page.click('#ws .wsp[data-id="per"]'); // XP earned in Professional stays visible
  assert.ok(await page.evaluate(() => gameXp(state.game) >= 10));
  assert.deepStrictEqual(errors, []); await close();
});

test("per-day task limit stepper", async () => {
  const { page, errors, close } = await open(v5);
  assert.strictEqual(await page.textContent("#cap"), "15");
  await page.click("#capm"); await page.click("#capm");
  assert.strictEqual(await page.textContent("#cap"), "13");
  await page.click("#capp"); await page.click("#capp"); await page.click("#capp");
  assert.strictEqual(await page.textContent("#cap"), "16");
  await page.evaluate(() => { for (let i = 0; i < 15; i++) state.tasks.push(normT([{ id: "t" + i, text: "T" + i }])[0]); save(); render(); });
  assert.strictEqual(await page.evaluate(() => state.tasks.length), 16);
  assert.ok(await page.isDisabled("#t")); assert.ok(await page.isDisabled("#capm"));
  await page.click("#capp"); assert.ok(!(await page.isDisabled("#t")));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("today15.v4")));
  assert.strictEqual(saved.ws.pro.days[D].cap, 17);
  await page.reload(); await page.waitForFunction(() => typeof state !== "undefined");
  await page.evaluate(d => { state.cur = d; render(); }, D);
  assert.strictEqual(await page.textContent("#cap"), "17");
  assert.deepStrictEqual(errors, []); await close();
});

test("event colors and duplicate", async () => {
  const { page, errors, close } = await open(v5);
  await page.evaluate(() => { state.events.push({ id: "e1", title: "Lunch", start: 60, dur: 30 }); save(); render(); });
  await page.click(".blk.e");
  await page.click('#ecw button[data-k="teal"]'); await page.click("#esave");
  assert.strictEqual(await page.$eval(".blk.e", b => b.dataset.c), "teal");
  await page.click(".blk.e"); await page.click("#edup");
  const ev = await page.evaluate(() => state.events.map(e => [e.title, e.start, e.c]));
  assert.deepStrictEqual(ev, [["Lunch", 60, "teal"], ["Lunch", 90, "teal"]]);
  await page.click(".blk.e"); await page.click('#ecw button[data-k=""]'); await page.click("#esave");
  assert.strictEqual(await page.evaluate(() => state.events[0].c), undefined);
  assert.deepStrictEqual(errors, []); await close();
});

test("end time and duration stay in sync", async () => {
  const { page, errors, close } = await open(v5);
  await page.evaluate(() => { state.events.push({ id: "e1", title: "Mtg", start: 60, dur: 60 }); save(); render(); });
  await page.click(".blk.e");
  await page.selectOption("#een", "165"); // custom end: 1h45
  assert.strictEqual(await page.inputValue("#edu"), "105");
  await page.selectOption("#est", "90"); // start moves, duration kept
  assert.strictEqual(await page.inputValue("#een"), "195");
  await page.selectOption("#edu", "30");
  assert.strictEqual(await page.inputValue("#een"), "120");
  await page.click("#esave");
  assert.deepStrictEqual(await page.evaluate(() => [state.events[0].start, state.events[0].dur]), [90, 30]);
  await page.fill("#t", "Quick"); await page.click("#add");
  await page.click(".task"); assert.strictEqual(await page.inputValue("#edu"), "15"); assert.ok(await page.isDisabled("#een"));
  await page.selectOption("#est", "0"); assert.strictEqual(await page.inputValue("#een"), "15");
  assert.deepStrictEqual(errors, []); await close();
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
