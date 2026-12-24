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
        ? `<input type="file" accept="image/*" onchange="const img=new Image();img.src=window.URL.createObjectURL(this.files[0]);document.body.append(img)"><textarea></textarea><button aria-label="Send" onclick="answer()">Send</button><button data-testid="hatch-dock-more" onclick="document.getElementById('menu').hidden=false">Settings</button><div id="menu" role="menu" hidden><button role="menuitem" onclick="document.getElementById('usage').hidden=false">Settings</button></div><div id="usage" role="dialog" hidden><p>General</p><p>Usage</p><p>Free plan</p><p>Weekly limit resets on Sep 30</p><p>1% used</p><p>Additional tokens</p><p>Never expires</p><p>0% used (2B tokens left)</p></div><script>
function answer(){const input=document.querySelector('textarea');const a=document.createElement('article');a.dataset.role='assistant';document.body.append(a);
if(input.value.includes('视频')){const v=document.createElement('video');v.src='data:video/mp4;base64,AAAAGGZ0eXBpc29tAAAAAA==';a.append(v)}else if(input.value.includes('图片')){const c=document.createElement('canvas');c.width=c.height=256;const ctx=c.getContext('2d');ctx.fillStyle=input.value.includes('编辑')?'blue':'red';ctx.fillRect(0,0,256,256);const img=new Image();img.src=c.toDataURL();a.append(img)}else a.textContent='hello';input.value=''}
</script>`
        : "<h1>Log in or create an account</h1><label>Mobile number or email</label>";
    s.protocol.handle(
      "https",
      () =>
        new Response(html, {
          headers: { "Content-Type": "text/html; charset=utf-8" },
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
      a.webContents.emit(
        "did-fail-load", {}, -130, "ERR_PROXY_CONNECTION_FAILED", "https://muse.ai/", true,
      );
      assert.equal(await js("prev.loadError.title"), "代理连接失败");
      assert.equal(await js("prev.loadError.code"), "ERR_PROXY_CONNECTION_FAILED");
      a.webContents.emit("did-start-loading");
      a.webContents.emit("did-finish-load");
      await js(`new Promise((ok) => {
        const until = Date.now() + 2000;
        const tick = () => !prev.loadError || Date.now() > until
          ? ok() : setTimeout(tick, 10);
        tick();
      })`);
      assert.equal(await js("prev.loadError"), null);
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
      assert.equal(await js("prev.accounts[0].quota.found"), true);
      assert.match(await js("prev.accounts[0].quotaText"), /周已用 1%/);
      assert.equal(await js("prev.accounts[1].quota"), undefined);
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
      await js(
        `new Promise((ok) => { const t = Date.now(); const tick = () => (!$('api').hidden || Date.now() - t > 2000) ? ok() : setTimeout(tick, 10); tick(); })`,
      );
      assert.equal(await js(`$('api').hidden`), false);
      const { clipboard } = require("electron");
      let key;
      const original = clipboard.writeText;
      clipboard.writeText = (v) => {
        key = v;
      };
      await js(`desk.run('apiStart',{port:28611})`);
      await js(`desk.run('apiKey')`);
      const firstKey = key;
      assert.match(key, /^md_/);
      await js(`desk.run('apiStop')`);
      await js(`desk.run('apiStart',{port:28611})`);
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
      const submit = async (path, extra = {}) => {
        console.log(path);
        const r = await fetch(base + path, {
          method: "POST",
          headers,
          body: JSON.stringify({ prompt: "test", ...extra }),
        });
        const body = await r.json();
        assert.ok(r.ok, body.error?.message);
        return body;
      };
      const first = (await submit("/images/generations")).data[0].b64_json;
      assert.ok(first.startsWith("iVBOR"));
      const edited = (await submit("/images/edits", { image: first })).data[0]
        .b64_json;
      assert.notEqual(first, edited);
      const job = await submit("/videos");
      let status;
      for (let i = 0; i < 15; i++) {
        await require("node:timers/promises").setTimeout(350);
        status = await (
          await fetch(base + "/videos/" + job.id, { headers })
        ).json();
        if (status.status !== "in_progress") break;
      }
      assert.equal(status.status, "completed");
      assert.equal((await fetch(status.url, { headers })).status, 200);
      console.log("MEDIA OK");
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
