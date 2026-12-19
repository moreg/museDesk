const { app, BrowserWindow, session } = require("electron"),
  assert = require("node:assert/strict");
app.setPath(
  "userData",
  require("node:fs").mkdtempSync(
    require("node:path").join(require("node:os").tmpdir(), "muse-smoke-"),
  ),
);
const get = session.fromPartition.bind(session),
  seen = new Set();
session.fromPartition = (id) => {
  const s = get(id);
  if (!seen.has(id)) {
    seen.add(id);
    const html =
      seen.size === 1
        ? `<textarea></textarea><button aria-label="Send" onclick="document.querySelector('article').textContent='hello'">Send</button><article data-role="assistant"></article>`
        : "<h1>Log in or create an account</h1><label>Mobile number or email</label>";
    s.protocol.handle(
      "https",
      () =>
        new Response(html, {
          headers: { "Content-Type": "text/html" },
        }),
    );
  }
  return s;
};
require("./main");
app.once("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    try {
      const js = (code) => win.webContents.executeJavaScript(code);
      await js(`desk.run('ready')`);
      assert.equal(await js("prev.home"), "https://muse.ai/");
      await js(`desk.run('add','A')`);
      const a = win.contentView.children[0];
      await js(`desk.run('add','B')`);
      const b = win.contentView.children[0],
        previous = b.webContents;
      assert.notEqual(a.webContents.session, b.webContents.session);
      await js(`desk.run('switch',prev.accounts[0].id)`);
      assert.equal(win.contentView.children[0], a);
      assert.equal(await js("prev.accounts.some(a=>a.enabled)"), false);
      await js(`desk.run('toggle',prev.accounts[0].id)`);
      await js(`desk.run('toggle',prev.accounts[1].id)`);
      require("electron").dialog.showMessageBoxSync = () => 0;
      await js(`desk.run('batch')`);
      assert.equal(await js("Object.keys(prev.results).length"), 0);
      require("electron").dialog.showMessageBoxSync = () => 1;
      await js(`desk.run('batch')`);
      assert.equal(await js("prev.accounts[1].enabled"), false);
      console.log(await js("prev.note"));
      assert.equal(await js("Object.keys(prev.results).length"), 2);
      assert.equal(await js("prev.results[prev.current].ok"), true);
      assert.equal(
        await js("prev.results[prev.accounts[1].id].text"),
        "疑似登录页",
      );
      await js(`desk.run('add','C')`);
      await js(`desk.run('add','D')`);
      assert.equal(await js("prev.loaded"), 3);
      if (!previous.isDestroyed())
        await require("node:events").once(previous, "destroyed");
      assert.equal(previous.isDestroyed(), true);
      await js(`desk.run('switch',prev.accounts[0].id)`);
      await js(`$('apiOpen').click()`);
      assert.equal(await js(`$('api').hidden`), false);
      const { clipboard } = require("electron");
      let key;
      const original = clipboard.writeText;
      clipboard.writeText = (v) => {
        key = v;
      };
      await js(`desk.run('apiStart',{port:28611,mode:'web'})`);
      await js(`desk.run('apiKey')`);
      const firstKey = key;
      assert.match(key, /^md_/);
      await js(`desk.run('apiStop')`);
      await js(`desk.run('apiStart',{port:28611,mode:'web'})`);
      await js(`desk.run('apiKey')`);
      assert.equal(key, firstKey);
      clipboard.writeText = original;
      const apiView = BrowserWindow.getAllWindows().find(
        (w) => w !== win,
      ).webContents;
      if (apiView.isLoading())
        await require("node:events").once(apiView, "did-finish-load");
      const base = "http://127.0.0.1:28611/v1";
      const headers = { Authorization: "Bearer " + key };
      assert.equal((await fetch(base + "/models")).status, 401);
      assert.equal((await fetch(base + "/models", { headers })).status, 200);
      const bound = await js("prev.accounts[0].id");
      await js(`desk.run('switch',prev.accounts[1].id)`);
      const r = await fetch(base + "/chat/completions", {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: "muse-web",
          messages: [{ role: "user", content: "test" }],
          stream: true,
        }),
      });
      const text = await r.text();
      assert.equal(r.headers.get("x-muse-account-id"), bound);
      const rid = r.headers.get("x-muse-request-id");
      assert.match(rid, /^req_/);
      const log = await js(`desk.run('history',{id:'${rid}'})`);
      assert.equal(log.rows[0].account, bound);
      assert.equal(log.summary.ok, 1);
      await js(`$('historyOpen').click()`);
      await js("loadHistory()");
      assert.equal(
        await js(`$('historyRows').textContent.includes('${rid}')`),
        true,
      );
      assert.match(text, /hello/);
      assert.match(text, /DONE/);
      assert.equal(await js("prev.used"), 1);
      await js(`desk.run('toggle',prev.accounts[1].id)`);
      await js(`desk.run('auto')`);
      assert.equal(await js("prev.auto"), true);
      await js(`Promise.all([desk.run('batch'),desk.run('halt')])`);
      assert.equal(
        await js("!!(prev.apiInfo||prev.auto||prev.busy||prev.next)"),
        false,
      );
      console.log("SMOKE OK");
      app.exit(0);
    } catch (e) {
      console.error(e);
      app.exit(1);
    }
  }),
);
