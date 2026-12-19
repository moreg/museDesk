const test = require("node:test"),
  assert = require("node:assert/strict"),
  http = require("node:http");
test("gateway", async (t) => {
  const gw = require("./gateway")(),
    up = http.createServer((req, res) => {
      res.end(JSON.stringify({ key: req.headers.authorization, url: req.url }));
    });
  await new Promise((ok) => up.listen(0, "127.0.0.1", ok));
  t.after(() => {
    gw.stop();
    up.close();
  });
  const base = "http://127.0.0.1:28612";
  const key = await gw.start({
    port: 28612,
    upstream: "http://127.0.0.1:" + up.address().port + "/v1",
    token: "test",
  });
  const headers = { connection: "close", authorization: "Bearer " + key };
  assert.equal((await fetch(base + "/admin", { headers })).status, 404);
  assert.deepEqual(
    await (
      await fetch(base + "/v1/responses", {
        headers,
        method: "POST",
        body: "{}",
      })
    ).json(),
    { key: "Bearer test", url: "/v1/responses" },
  );
  gw.stop();
  const key2 = await gw.start({
    port: 28612,
    chat: async (p, s, emit) => emit(p),
  });
  assert.notEqual(key, key2);
  const response = await fetch(base + "/v1/chat/completions", {
    headers: { authorization: "Bearer " + key2 },
    method: "POST",
    body: JSON.stringify({
      model: "muse-web",
      messages: [{ role: "user", content: "你好" }],
    }),
  });
  assert.equal((await response.json()).choices[0].message.content, "你好");
});
test("local budget and upstream pause", async (t) => {
  const gw = require("./gateway")();
  let n = 0,
    allowed = false,
    code;
  const up = http.createServer((req, res) => {
    n++;
    res.writeHead(429);
    res.end("limited");
  });
  await new Promise((ok) => up.listen(0, "127.0.0.1", ok));
  t.after(() => {
    gw.stop();
    up.close();
  });
  const key = await gw.start({
    port: 28613,
    upstream: "http://127.0.0.1:" + up.address().port,
    token: "test",
    reserve: () => allowed,
    onPause: (s) => (code = s),
  });
  const call = async () => {
    const r = await fetch("http://127.0.0.1:28613/v1/responses", {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: "{}",
    });
    await r.text();
    return r.status;
  };
  assert.equal(await call(), 429);
  assert.equal(n, 0);
  allowed = true;
  assert.equal(await call(), 429);
  assert.equal(code, 429);
  assert.equal(await call(), 503);
  assert.equal(n, 1);
});
test("persistent audit: upstream pseudonyms, unknown account, and no payloads", async (t) => {
  const audit = require("./audit")(":memory:"),
    gw = require("./gateway")();
  let anonymous = false;
  const up = http.createServer((req, res) => {
    if (!anonymous) res.setHeader("X-Muse-Account-ID", "private@example.org");
    res.end("secret_output");
  });
  await new Promise((ok) => up.listen(0, "127.0.0.1", ok));
  t.after(() => {
    gw.stop();
    up.close();
    audit.close();
  });
  const key = await gw.start({
    audit,
    port: 28614,
    upstream: "http://127.0.0.1:" + up.address().port,
    token: "secret_token",
  });
  const call = async () => {
    const r = await fetch("http://127.0.0.1:28614/v1/messages", {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: "secret_prompt",
    });
    await r.text();
    return r.headers;
  };
  const first = await call(),
    second = await call(),
    alias = first.get("x-muse-account-id");
  assert.match(alias, /^up_/);
  assert.equal(second.get("x-muse-account-id"), alias);
  assert.notEqual(
    first.get("x-muse-request-id"),
    second.get("x-muse-request-id"),
  );
  anonymous = true;
  assert.equal((await call()).get("x-muse-account-id"), null);
  await new Promise(setImmediate);
  assert.equal(
    audit.query({ account: alias, status: "成功" }).summary.total,
    2,
  );
  assert.equal(audit.query({ account: "unknown" }).summary.total, 1);
  assert.doesNotMatch(audit.csv(), /secret|private@|md_/);
});
test("audit recovers interrupted requests and filters across pages", () => {
  const fs = require("node:fs"),
    path = require("node:path"),
    dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "audit-")),
    file = path.join(dir, "test.db");
  let db = require("./audit")(file);
  try {
    for (let i = 0; i < 33; i++) {
      const r = new (require("node:events").EventEmitter)();
      r.setHeader = () => {};
      const row = db.begin(
        { url: "/v1/chat/completions", method: "POST" },
        r,
        "web",
      );
      row.web("test-id");
      if (i < 32) {
        r.headersSent = r.writableFinished = true;
        r.statusCode = i === 0 ? 502 : 200;
        r.emit("finish");
        r.emit("close");
      }
    }
    assert.equal(db.query().summary.busy, 1);
    db.close();
    db = require("./audit")(file);
    assert.equal(db.query({ page: 1 }).rows.length, 3);
    assert.equal(db.query({ status: "中断" }).summary.total, 1);
    assert.equal(db.query().summary.failed, 2);
    assert.equal(db.csv({ status: "成功" }).split("\r\n").length, 32);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("stable API key across restarts and rejection after rotation", async (t) => {
  const fs = require("node:fs"),
    path = require("node:path"),
    dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "key-check-")),
    file = path.join(dir, "key.enc");
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s.split("").reverse().join("")),
    decryptString: (b) => b.toString().split("").reverse().join(""),
  };
  const open = () => require("./local-key")(file, storage, "win32");
  const gw = require("./gateway")();
  t.after(() => {
    gw.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const start = () =>
    gw.start({ port: 28615, chat: async () => {}, localSecret: open().get() });
  const status = async (key) => {
    const r = await fetch("http://127.0.0.1:28615/v1/models", {
      headers: { authorization: "Bearer " + key, connection: "close" },
    });
    await r.text();
    return r.status;
  };
  const first = await start();
  assert.equal(await status(first), 200);
  gw.stop();
  await start();
  assert.equal(await status(first), 200);
  gw.stop();
  const next = open().reset();
  await start();
  assert.equal(await status(first), 401);
  assert.equal(await status(next), 200);
  fs.writeFileSync(file, "broken");
  assert.throws(() => open().get(), /无法解密/);
});
