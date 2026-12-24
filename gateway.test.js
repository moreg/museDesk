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
test("media: upload validation, image URLs, video job lock, ranges and reset", async (t) => {
  const gw = require("./gateway")(),
    port = 28617,
    base = `http://127.0.0.1:${port}/v1/`;
  let count = 0,
    finish;
  const png = Buffer.from("89504e470d0a1a0a00000000", "hex"),
    mp4 = Buffer.from("000000186674797069736f6d00000000", "hex");
  const key = await gw.start({
    port,
    chat: () => {},
    accountId: "A",
    reserve: () => ++count <= 4,
    generate: async (job) => {
      if (job.video) return new Promise((ok) => (finish = ok));
      return png;
    },
  });
  t.after(() => gw.stop());
  const headers = { connection: "close", Authorization: "Bearer " + key };
  const post = (path, data) =>
    fetch(base + path, {
      method: "POST",
      headers,
      body:
        data instanceof FormData
          ? data
          : JSON.stringify({ prompt: "test", ...data }),
    });
  assert.equal((await post("images/edits", {})).status, 400);
  assert.equal(
    (await post("images/edits", { image: "http://localhost/" })).status,
    400,
  );
  assert.equal((await post("videos", { seconds: 100 })).status, 400);
  assert.equal(count, 0);
  const img = await (await post("images/generations", {})).json();
  assert.equal(img.data[0].b64_json, png.toString("base64"));
  const form = new FormData();
  form.append("image", new Blob([png]), "ref.png");
  form.append("prompt", "edit");
  form.append("response_format", "url");
  const edit = await (await post("images/edits", form)).json();
  const url = edit.data[0].url;
  assert.equal(
    (await fetch(url, { headers: { connection: "close" } })).status,
    401,
  );
  assert.deepEqual(
    Buffer.from(await (await fetch(url, { headers })).arrayBuffer()),
    png,
  );
  const video = await post("videos", { seconds: 5 });
  assert.equal(video.status, 202);
  const { id } = await video.json();
  const task = base + "videos/" + id;
  assert.equal((await post("images/generations", {})).status, 409);
  assert.equal((await fetch(task + "/content", { headers })).status, 409);
  finish(mp4);
  await new Promise(setImmediate);
  assert.equal(
    (await (await fetch(task, { headers })).json()).status,
    "completed",
  );
  const segment = await fetch(task + "/content", {
    headers: { ...headers, Range: "bytes=4-7" },
  });
  assert.equal(segment.status, 206);
  assert.equal(await segment.text(), "ftyp");
  assert.equal(count, 3);
  const broken = await (await post("videos", {})).json();
  finish(Buffer.from("html"));
  await new Promise(setImmediate);
  assert.equal(
    (await (await fetch(base + "videos/" + broken.id, { headers })).json())
      .status,
    "failed",
  );
  gw.stop();
  await gw.start({
    port,
    localSecret: key,
    chat: () => {},
    generate: () => {},
  });
  assert.equal((await fetch(url, { headers })).status, 404);
});
test("dynamic account rotation and automatic failover without double-charging quota", async (t) => {
  const gw = require("./gateway")(),
    audit = require("./audit")(":memory:"),
    { createPool } = require("./pool");
  const port = 28629;
  t.after(() => {
    gw.stop();
    audit.close();
  });
  const accounts = [
    { id: "acc-1", name: "One" },
    { id: "acc-2", name: "Two" },
    { id: "acc-3", name: "Three" },
  ];
  const pool = createPool({ strategy: "round-robin", cooldownMs: 60000 });
  let reservedCount = 0;
  let failAcc1 = true;
  const key = await gw.start({
    port,
    audit,
    reserve: () => {
      reservedCount++;
      return true;
    },
    hasMedia: false,
    acquire: async (_signal, tried) => {
      const { account, reason } = pool.pick(accounts, tried);
      if (!account) return { error: reason };
      return {
        accountId: account.id,
        chat: async (_prompt, _sig, emit) => {
          if (account.id === "acc-1" && failAcc1) {
            throw Object.assign(Error("simulated login expired"), {
              retrySafe: true,
            });
          }
          emit("ok-from-" + account.id);
        },
        succeed() {
          pool.markSuccess(account.id);
        },
        fail(e) {
          pool.markFailed(account.id, e.message);
        },
      };
    },
  });
  const call = () =>
    fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: "Bearer " + key },
      body: JSON.stringify({
        model: "muse-web",
        messages: [{ role: "user", content: "hi" }],
      }),
    });

  // 第 1 次请求：acc-1 失败自动无感切到 acc-2，且只扣 1 次 reserve，审计归属 acc-2
  const r1 = await call();
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get("x-muse-account-id"), "acc-2");
  assert.equal((await r1.json()).choices[0].message.content, "ok-from-acc-2");
  assert.equal(reservedCount, 1);

  // 第 2 次请求：acc-1 仍在冷却，自动轮询命中 acc-3
  const r2 = await call();
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get("x-muse-account-id"), "acc-3");
  assert.equal((await r2.json()).choices[0].message.content, "ok-from-acc-3");
  assert.equal(reservedCount, 2);

  // 第 3 次请求：轮回 acc-2（跳过冷却中的 acc-1）
  const r3 = await call();
  assert.equal(r3.status, 200);
  assert.equal(r3.headers.get("x-muse-account-id"), "acc-2");

  // 重置冷却并恢复 acc-1 后可再次命中 acc-1
  failAcc1 = false;
  pool.clearCooldowns();
  const hit = new Set();
  for (let i = 0; i < 3; i++) {
    const r = await call();
    assert.equal(r.status, 200);
    hit.add(r.headers.get("x-muse-account-id"));
  }
  assert.deepEqual([...hit].sort(), ["acc-1", "acc-2", "acc-3"]);
});

test("account rotation never replays an uncertain chat submission", async (t) => {
  const gw = require("./gateway")(),
    port = 28630;
  const attempts = [];
  const key = await gw.start({
    port,
    acquire: async (_signal, tried) => {
      const id = tried.has("first") ? "second" : "first";
      return {
        accountId: id,
        chat: async () => {
          attempts.push(id);
          throw Error("page failed after send");
        },
      };
    },
  });
  t.after(() => gw.stop());
  const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: "POST",
    headers: { Authorization: "Bearer " + key },
    body: JSON.stringify({
      model: "muse-web",
      messages: [{ role: "user", content: "hi" }],
    }),
  });
  assert.equal(r.status, 502);
  assert.deepEqual(attempts, ["first"]);
});

test("account rotation never replays an uncertain image submission", async (t) => {
  const gw = require("./gateway")(),
    port = 28631;
  const attempts = [];
  const key = await gw.start({
    port,
    hasMedia: true,
    acquire: async (_signal, tried) => {
      const id = tried.has("first") ? "second" : "first";
      return {
        accountId: id,
        generate: async () => {
          attempts.push(id);
          throw Error("page failed after send");
        },
      };
    },
  });
  t.after(() => gw.stop());
  const r = await fetch(`http://127.0.0.1:${port}/v1/images/generations`, {
    method: "POST",
    headers: { Authorization: "Bearer " + key },
    body: JSON.stringify({ prompt: "hi" }),
  });
  assert.equal(r.status, 502);
  assert.deepEqual(attempts, ["first"]);
});
