const { randomUUID } = require("node:crypto");
function address(raw) {
  const u = new URL(raw.trim());
  if (u.protocol !== "https:" || u.username || u.password)
    throw Error("请使用不含账号密码的 HTTPS 地址");
  return u.href;
}
function profile(name) {
  name = name.trim();
  if (!name || name.length > 32) throw Error("账号备注需要 1–32 个字");
  return { name, id: randomUUID(), enabled: true };
}
async function check(session, url) {
  try {
    const r = await session.fetch(url, {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (
      r.ok &&
      new URL(url).origin === "https://muse.ai" &&
      r.headers.get("content-type")?.includes("text/html") &&
      r.body
    ) {
      const reader = r.body.getReader(),
        decoder = new TextDecoder();
      let html = "";
      try {
        while (html.length < 524288) {
          const { value, done } = await reader.read();
          if (done) break;
          html += decoder.decode(value, { stream: true });
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const text = html
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ");
      if (
        /Log in or create an account/i.test(text) &&
        /Mobile number or email/i.test(text)
      )
        return { text: "疑似登录页", ok: false };
    } else if (r.body) await r.body.cancel().catch(() => {});
    return {
      text: r.ok
        ? `可访问 · ${r.status}`
        : [401, 403].includes(r.status)
          ? `请检查登录 · ${r.status}`
          : !r.status || Math.floor(r.status / 100) === 3
            ? "发生跳转"
            : `HTTP ${r.status}`,
      ok: r.ok,
      stop: r.status === 429,
    };
  } catch {
    return { text: "连接失败", ok: false };
  }
}
module.exports = { address, profile, check };
