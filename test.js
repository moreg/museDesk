const { test } = require("node:test"),
  assert = require("node:assert/strict");
const {
  address,
  profile,
  check,
  parseCookies,
  describeLoadError,
} = require("./core");
test("address", () => {
  assert.equal(address("https://example.org"), "https://example.org/");
  for (const u of [
    "file:///a",
    "https://a:b@example.org",
    "javascript:alert(1)",
  ])
    assert.throws(() => address(u));
});
test("profiles", () => {
  assert.notEqual(profile("A").id, profile("A").id);
  assert.throws(() => profile("  "));
});
test("batch status", async () => {
  for (const status of [200, 302, 401, 403, 429]) {
    const result = await check(
      { fetch: async () => new Response("", { status }) },
      "https://example.org",
    );
    assert.equal(result.pause, [401, 403].includes(status));
    assert.equal(result.ok, status === 200);
    assert.equal(result.stop, [403, 429].includes(status));
  }
});
test("quota parse", () => {
  const { parse, format } = require("./quota");
  const en = parse(
    "Settings\nGeneral\nUsage\nFree plan\nWeekly limit resets on Sep 30\n1% used\nAdditional tokens\nNever expires\n0% used (2B tokens left)\nLanguage",
  );
  assert.equal(en.plan, "Free plan");
  assert.equal(en.weekly_used_pct, 1);
  assert.equal(en.weekly_reset, "Sep 30");
  assert.equal(en.extra_used_pct, 0);
  assert.equal(en.extra_left, "2B tokens left");
  assert.equal(en.extra_expires, "never");
  assert.equal(en.found, true);
  const zh = parse(
    "设置\n通用\n使用情况\n免费版\n周限额重置时间:12月21日\n已使用 21%\n额外的使用额度\n从不过期\n已使用 0%(剩余 70 亿个词元)",
  );
  assert.equal(zh.weekly_used_pct, 21);
  assert.equal(zh.weekly_reset, "12月21日");
  assert.equal(zh.extra_left, "剩余 70 亿个词元");
  assert.match(format({ ...zh, checked_at: 1 }), /周已用 21%/);
  assert.equal(parse("Settings\nLanguage").found, false);
  assert.equal(format(undefined), "额度未查询");
});
test("parseCookies", () => {
  const now = 1700000000;
  // Header 字符串（含 Cookie: 前缀）
  const h = parseCookies("Cookie: sid=abc=123; theme=dark; ", "https://muse.ai/", now);
  assert.equal(h.format, "header");
  assert.equal(h.cookies.length, 2);
  assert.equal(h.cookies[0].name, "sid");
  assert.equal(h.cookies[0].value, "abc=123");
  assert.equal(h.cookies[0].url, "https://muse.ai/");
  assert.equal(h.cookies[0].domain, undefined);

  // JSON 数组（含域名过滤、过期过滤、sameSite=None、__Host-、毫秒时间戳、hostOnly）
  const j = parseCookies(
    JSON.stringify([
      {
        name: "__Host-auth",
        value: "tok",
        domain: ".muse.ai",
        path: "/chat",
        secure: false,
        sameSite: "none",
        expirationDate: (now + 3600) * 1000,
      },
      {
        name: "pref",
        value: "zh",
        domain: ".muse.ai",
        httpOnly: true,
        hostOnly: false,
        sameSite: "Lax",
        expirationDate: now + 7200,
      },
      {
        name: "other",
        value: "x",
        domain: ".evil.com",
      },
      {
        name: "old",
        value: "y",
        domain: "muse.ai",
        expirationDate: now - 10,
      },
      {
        name: "hostonly",
        value: "z",
        domain: "app.muse.ai",
        hostOnly: true,
      },
    ]),
    "https://muse.ai/",
    now,
  );
  assert.equal(j.format, "json");
  assert.equal(j.cookies.length, 3);
  assert.equal(j.skippedDomain, 1);
  assert.equal(j.skippedExpired, 1);
  assert.equal(j.cookies[0].secure, true);
  assert.equal(j.cookies[0].path, "/");
  assert.equal(j.cookies[0].domain, undefined);
  assert.equal(j.cookies[0].sameSite, "no_restriction");
  assert.equal(j.cookies[0].expirationDate, now + 3600);
  assert.equal(j.cookies[1].domain, ".muse.ai");
  assert.equal(j.cookies[1].sameSite, "lax");
  assert.equal(j.cookies[2].url, "https://app.muse.ai/");
  assert.equal(j.cookies[2].domain, undefined);

  // Netscape cookies.txt（含 #HttpOnly_ 前缀）
  const ns = parseCookies(
    [
      "# Netscape HTTP Cookie File",
      `#HttpOnly_.muse.ai\tTRUE\t/\tTRUE\t${now + 500}\tsess\tval=1`,
      `other.org\tFALSE\t/\tTRUE\t${now + 500}\tbad\t2`,
    ].join("\n"),
    "https://muse.ai/",
    now,
  );
  assert.equal(ns.format, "netscape");
  assert.equal(ns.cookies.length, 1);
  assert.equal(ns.cookies[0].httpOnly, true);
  assert.equal(ns.cookies[0].value, "val=1");
  assert.equal(ns.skippedDomain, 1);

  // 异常场景
  assert.throws(() => parseCookies("   ", "https://muse.ai/", now));
  assert.throws(() => parseCookies("[bad json", "https://muse.ai/", now));
  assert.throws(() =>
    parseCookies(
      JSON.stringify([{ name: "x", value: "1", domain: "notmuse.ai" }]),
      "https://muse.ai/",
      now,
    ),
  );
  assert.throws(() =>
    parseCookies(
      JSON.stringify([{ name: "x", value: "1", domain: "muse.ai", expirationDate: now - 1 }]),
      "https://muse.ai/",
      now,
    ),
  );
});
test("describeLoadError", () => {
  const proxy = describeLoadError("ERR_PROXY_CONNECTION_FAILED", -130);
  assert.equal(proxy.title, "代理连接失败");
  assert.equal(proxy.code, "ERR_PROXY_CONNECTION_FAILED");
  assert.equal(
    describeLoadError(-130, "ERR_PROXY_CONNECTION_FAILED").title,
    "代理连接失败",
  );
  assert.equal(
    describeLoadError(-105, "ERR_NAME_NOT_RESOLVED").code,
    "ERR_NAME_NOT_RESOLVED",
  );
  assert.match(proxy.tip, /代理/);
  assert.equal(describeLoadError("ERR_TIMED_OUT").title, "连接超时");
  assert.equal(describeLoadError("ERR_NAME_NOT_RESOLVED").title, "域名解析失败");
  assert.equal(describeLoadError("ERR_INTERNET_DISCONNECTED").title, "网络连接异常");
  assert.equal(describeLoadError("ERR_CONNECTION_RESET").title, "安全连接中断");
  assert.equal(describeLoadError("ERR_SOMETHING_ELSE").title, "页面加载失败");
});
test("account pool rotation, lowest-usage, full skip and cooldown", () => {
  const { createPool } = require("./pool");
  const now = 1000000;
  const accounts = [
    { id: "a1", name: "A1", quota: { found: true, weekly_used_pct: 60 } },
    { id: "a2", name: "A2", quota: { found: true, weekly_used_pct: 10 } },
    { id: "a3", name: "A3", quota: { found: true, weekly_used_pct: 99 } },
    { id: "a4", name: "A4", warning: "疑似登录页" },
    {
      id: "a5",
      name: "A5",
      quota: { found: true, weekly_used_pct: 100, extra_left: "2B tokens" },
    },
  ];

  // 顺序轮询：跳过满额且无额外剩余的 a3，跳过异常的 a4，保留有额外额度的 a5
  const rr = createPool({ strategy: "round-robin", cooldownMs: 60000 });
  assert.equal(rr.pick(accounts, new Set(), now).account.id, "a1");
  assert.equal(rr.pick(accounts, new Set(), now).account.id, "a2");
  assert.equal(rr.pick(accounts, new Set(), now).account.id, "a5");
  assert.equal(rr.pick(accounts, new Set(), now).account.id, "a1");

  // 失败冷却 & 自动恢复 & 手动清空
  rr.markFailed("a1", "超时", now);
  rr.markFailed("a2", "掉登录", now);
  assert.equal(rr.pick(accounts, new Set(), now + 1000).account.id, "a5");
  rr.markFailed("a5", "异常", now);
  const none = rr.pick(accounts, new Set(), now + 1000);
  assert.equal(none.account, null);
  assert.match(none.reason, /冷却/);
  // 过期后自动恢复
  assert.equal(rr.pick(accounts, new Set(), now + 61000).account.id, "a1");
  // 手动清空冷却
  rr.markFailed("a1", "fail", now + 61000);
  rr.clearCooldowns();
  assert.equal(rr.snapshot(accounts, now + 61000).coolingCount, 0);

  // 低用量优先：a2(10%) 最优先，exclude 后选 a1(60%)，再 exclude 选 a5(100% 有额外)
  const low = createPool({ strategy: "lowest-usage" });
  assert.equal(low.pick(accounts, new Set(), now).account.id, "a2");
  assert.equal(low.pick(accounts, new Set(["a2"]), now).account.id, "a1");
  assert.equal(low.pick(accounts, new Set(["a2", "a1"]), now).account.id, "a5");
});

test("webchat only marks pre-submission errors safe to retry", async () => {
  const chat = require("./webchat");
  const signal = new AbortController().signal;
  const tab = (run) => ({
    isDestroyed: () => false,
    getURL: () => "https://muse.ai/",
    executeJavaScript: (script) => run(script),
  });
  await assert.rejects(
    chat(
      tab(() => ({ error: "请先处理 API 窗口中的草稿" })),
      "hi", signal, () => {},
    ),
    (e) => e.retrySafe === true,
  );
  await assert.rejects(
    chat(
      tab((script) => script.includes(')("fill",')
        ? { count: 0, text: "" }
        : { error: "无法确认填入的提示词文本" }),
      "hi", signal, () => {},
    ),
    (e) => e.retrySafe === true,
  );
  await assert.rejects(
    chat(
      tab((script) => {
        if (script.includes(')("fill",')) return { count: 0, text: "" };
        throw Error("unknown result after clicking send");
      }),
      "hi", signal, () => {},
    ),
    (e) => !e.retrySafe,
  );
});

test("webmedia distinguishes rejected sends from uncertain submissions", async () => {
  const generate = require("./webmedia");
  const signal = new AbortController().signal;
  const tab = (send) => ({
    isDestroyed: () => false,
    getURL: () => "https://muse.ai/",
    executeJavaScriptInIsolatedWorld: (_id, [{ code }]) => {
      if (code.includes(')("fill",')) return { count: 0, text: "" };
      if (code.includes(')("send",')) return send();
      return true;
    },
  });
  const job = { prompt: "hi", video: false };
  await assert.rejects(
    generate(tab(() => ({ error: "无法确认填入的提示词文本" })), job, signal),
    (e) => e.retrySafe === true,
  );
  await assert.rejects(
    generate(tab(() => { throw Error("unknown result after clicking send"); }), job, signal),
    (e) => !e.retrySafe,
  );
});
