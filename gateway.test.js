const test = require("node:test"),
  assert = require("node:assert/strict");
for (const [i, path] of ["chat/completions", "responses", "messages"].entries())
  test(`built-in ${path}: JSON and SSE`, async (t) => {
    const gw = require("./gateway")(),
      audit = require("./audit")(":memory:");
    let allowed = true,
      calls = 0;
    const port = 28612 + i;
    t.after(() => {
      gw.stop();
      audit.close();
    });
    const key = await gw.start({
      port,
      audit,
      accountId: "local-id",
      reserve: () => allowed,
      chat: async (prompt, signal, emit) => {
        calls++;
        assert.match(prompt, /secret_prompt/);
        emit("你");
        emit("好");
      },
    });
    const body = {
      model: "muse-web",
      ...(i === 1
        ? { input: "secret_prompt" }
        : {
            messages: [
              {
                role: "user",
                content: [{ type: "text", text: "secret_prompt" }],
              },
            ],
          }),
    };
    const call = (extra = {}, endpoint = path) =>
      fetch(`http://127.0.0.1:${port}/v1/${endpoint}`, {
        method: "POST",
        headers: { "x-api-key": key },
        body: JSON.stringify({ ...body, ...extra }),
      });
    const first = await call();
    assert.equal(first.headers.get("x-muse-account-id"), "local-id");
    const obj = await first.json();
    assert.equal(
      [
        obj.choices?.[0].message.content,
        obj.output?.[0].content[0].text,
        obj.content?.[0].text,
      ][i],
      "你好",
    );
    const stream = await call({ stream: true });
    assert.match(stream.headers.get("content-type"), /event-stream/);
    const text = await stream.text();
    assert.ok(
      text.includes(["[DONE]", "response.completed", "message_stop"][i]),
    );
    assert.match(text, /你/);
    assert.match(text, /好/);
    assert.equal((await call({ tools: [{}] })).status, 400);
    assert.equal((await call({}, "videos")).status, 404);
    allowed = false;
    assert.equal((await call()).status, 429);
    assert.equal(calls, 2);
    assert.equal(audit.query({ account: "local-id" }).summary.ok, 2);
    assert.doesNotMatch(audit.csv(), /secret_prompt|你好|md_/);
  });
test("no remote fallback without local adapter", async () => {
  await assert.rejects(
    require("./gateway")().start({ port: 28616 }),
    /聊天窗口/,
  );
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
