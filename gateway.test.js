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
