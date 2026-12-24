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
  return { name, id: randomUUID(), enabled: false };
}
async function check(session, url, cancel) {
  try {
    const r = await session.fetch(url, {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      signal: cancel
        ? AbortSignal.any([cancel, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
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
        /verify you are human|security check required|请完成人机验证|请完成安全验证/i.test(
          text,
        )
      )
        return { text: "请人工验证", ok: false, stop: true, pause: true };
      if (
        /Log in or create an account/i.test(text) &&
        /Mobile number or email/i.test(text)
      )
        return { text: "疑似登录页", ok: false, pause: true };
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
      stop: [403, 429].includes(r.status),
      pause: [401, 403].includes(r.status),
    };
  } catch {
    cancel?.throwIfAborted();
    return { text: "连接失败", ok: false };
  }
}
function matchHost(domain, host) {
  const clean = String(domain || "")
    .trim()
    .toLowerCase()
    .replace(/^\.+/, "");
  const target = String(host || "")
    .trim()
    .toLowerCase()
    .replace(/^\.+/, "");
  if (!clean || !target) return false;
  return (
    clean === target ||
    clean.endsWith("." + target) ||
    target.endsWith("." + clean)
  );
}
function normalizeSameSite(raw) {
  const s = String(raw || "")
    .trim()
    .toLowerCase();
  if (s === "none" || s === "no_restriction") return "no_restriction";
  if (s === "lax") return "lax";
  if (s === "strict") return "strict";
  return "unspecified";
}
function parseExpiry(raw) {
  if (raw == null || raw === "") return undefined;
  let num = Number(raw);
  if (!Number.isFinite(num)) {
    const ms = Date.parse(String(raw));
    if (!Number.isFinite(ms)) return undefined;
    num = ms / 1000;
  }
  if (num > 1e12) num /= 1000;
  if (num <= 0) return undefined;
  return Math.floor(num);
}
function parseCookies(raw, home, nowSec = Math.floor(Date.now() / 1000)) {
  const text = String(raw || "").trim();
  if (!text) throw Error("请粘贴 Cookie 内容");
  if (text.length > 262144) throw Error("Cookie 内容过大（不超过 256 KB）");
  const targetUrl = new URL(address(home));
  const homeHost = targetUrl.hostname.toLowerCase();
  let items = [];
  let format = "header";
  if (text.startsWith("[") || text.startsWith("{")) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw Error("Cookie JSON 格式不正确，请检查是否复制完整");
    }
    if (Array.isArray(data)) items = data;
    else if (data && Array.isArray(data.cookies)) items = data.cookies;
    else throw Error("JSON 需为 Cookie 数组，或包含 cookies 数组的对象");
    format = "json";
  } else {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const looksNetscape = lines.some(
      (l) => !l.startsWith("#") && l.split("\t").length >= 7,
    );
    if (looksNetscape) {
      format = "netscape";
      for (const line of lines) {
        let httpOnly = false;
        let body = line;
        if (body.startsWith("#HttpOnly_")) {
          httpOnly = true;
          body = body.slice("#HttpOnly_".length);
        } else if (body.startsWith("#")) {
          continue;
        }
        const cols = body.split("\t");
        if (cols.length < 7) continue;
        items.push({
          domain: cols[0],
          path: cols[2] || "/",
          secure: cols[3].toUpperCase() === "TRUE",
          expirationDate: cols[4],
          name: cols[5],
          value: cols.slice(6).join("\t"),
          httpOnly,
        });
      }
    } else {
      const cleaned = text
        .replace(/^\s*cookie\s*:\s*/i, "")
        .replace(/[\r\n]+/g, "; ");
      for (const part of cleaned.split(";")) {
        const seg = part.trim();
        if (!seg) continue;
        const eq = seg.indexOf("=");
        if (eq <= 0) continue;
        const name = seg.slice(0, eq).trim();
        const value = seg.slice(eq + 1).trim();
        items.push({ name, value, path: "/", secure: true });
      }
    }
  }
  if (!items.length) throw Error("未识别到有效的 Cookie 条目");
  if (items.length > 200) throw Error("单次最多导入 200 条 Cookie");
  const cookies = [];
  let skippedDomain = 0;
  let skippedExpired = 0;
  let skippedInvalid = 0;
  for (const item of items) {
    if (!item || typeof item !== "object") {
      skippedInvalid++;
      continue;
    }
    const name = String(item.name || "").trim();
    const value = item.value == null ? "" : String(item.value);
    if (!name || /[\s;=]/.test(name) || /[\r\n]/.test(value)) {
      skippedInvalid++;
      continue;
    }
    const rawDomain = item.domain ? String(item.domain).trim() : "";
    if (rawDomain && !matchHost(rawDomain, homeHost)) {
      skippedDomain++;
      continue;
    }
    const isSession = item.session === true;
    const expiry = isSession
      ? undefined
      : parseExpiry(item.expirationDate ?? item.expires ?? item.expiry);
    if (expiry != null && expiry <= nowSec) {
      skippedExpired++;
      continue;
    }
    const sameSite = normalizeSameSite(item.sameSite);
    let path = String(item.path || "/").trim() || "/";
    if (!path.startsWith("/")) path = "/" + path;
    let secure = item.secure != null ? Boolean(item.secure) : true;
    if (sameSite === "no_restriction") secure = true;
    if (name.startsWith("__Host-")) {
      secure = true;
      path = "/";
    } else if (name.startsWith("__Secure-")) {
      secure = true;
    }
    const hostForUrl = rawDomain
      ? rawDomain.replace(/^\.+/, "").toLowerCase()
      : homeHost;
    const detail = {
      url: `https://${hostForUrl}${path}`,
      name,
      value,
      path,
      secure,
      httpOnly: Boolean(item.httpOnly),
      sameSite,
    };
    if (
      rawDomain &&
      !name.startsWith("__Host-") &&
      item.hostOnly !== true
    ) {
      detail.domain = rawDomain;
    }
    if (expiry != null) detail.expirationDate = expiry;
    cookies.push(detail);
  }
  if (!cookies.length) {
    if (skippedExpired && !skippedDomain)
      throw Error("所有 Cookie 均已过期，请重新复制");
    if (skippedDomain && !skippedExpired)
      throw Error(`未找到匹配 ${homeHost} 的 Cookie`);
    throw Error("没有可导入的有效 Cookie");
  }
  return { format, cookies, skippedDomain, skippedExpired, skippedInvalid };
}
function describeLoadError(code, description) {
  const c = String(
    typeof code === "number" ? description || code : code || description || "UNKNOWN",
  ).trim();
  const base = { code: c, url: "" };
  if (/PROXY|TUNNEL/i.test(c)) {
    return {
      ...base,
      title: "代理连接失败",
      message:
        "无法通过当前系统代理访问目标站点，可能是代理节点瞬时波动、端口未监听或代理软件刚重启。",
      tip: "请确认代理软件（如 Clash）正在运行且端口正常，尝试切换节点后再点「重试加载」。",
    };
  }
  if (/INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE|NETWORK_CHANGED/i.test(c)) {
    return {
      ...base,
      title: "网络连接异常",
      message: "当前网络不可用或刚刚发生切换，请求未能发出。",
      tip: "请检查本机网络连接恢复后重试。",
    };
  }
  if (/TIMED_OUT|TIMEOUT/i.test(c)) {
    return {
      ...base,
      title: "连接超时",
      message: "等待目标站点响应超时，可能是网络拥塞或代理节点延迟过高。",
      tip: "稍等片刻或切换更稳定的节点后再试。",
    };
  }
  if (/NAME_NOT_RESOLVED|DNS/i.test(c)) {
    return {
      ...base,
      title: "域名解析失败",
      message: "无法解析目标站点域名。",
      tip: "请检查连接设置中的首页地址是否正确，或检查 DNS / 代理配置。",
    };
  }
  if (/CONNECTION_RESET|CONNECTION_CLOSED|SSL|CERT|TLS|QUIC/i.test(c)) {
    return {
      ...base,
      title: "安全连接中断",
      message: "与目标站点建立安全连接时被重置或证书校验异常。",
      tip: "通常是代理节点不稳定或系统时间不准导致，请切换节点后重试。",
    };
  }
  return {
    ...base,
    title: "页面加载失败",
    message: "未能正常打开目标页面。",
    tip: "请检查网络与代理状态后点击「重试加载」。",
  };
}
module.exports = { address, profile, check, parseCookies, describeLoadError };
