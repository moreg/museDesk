const { setTimeout: wait } = require("node:timers/promises");
const { page } = require("./webchat");
const { format } = require("./media");
// Runs in an isolated JavaScript world on the dedicated Muse tab.
async function inspect(action, arg) {
  if (location.origin !== "https://muse.ai") throw Error("wrong origin");
  const assistant =
    '[data-message-author-role="assistant"],[data-role="assistant"],[data-testid*="assistant-message"],[data-hatch-message-role="assistant"],article[aria-label*="Muse"],.assistant-message';
  const roots = [...document.querySelectorAll(assistant)].filter(
    (el) => !el.parentElement.closest(assistant),
  );
  const sources = (el) =>
    [...el.querySelectorAll("img,video,video source")]
      .map((e) => e.currentSrc || e.src)
      .filter(Boolean);
  const attachments = () =>
    [
      ...document.querySelectorAll(
        '[data-testid*="attachment"], [aria-label*="Remove attachment"], [aria-label*="移除附件"]',
      ),
    ].filter((el) => el.getClientRects().length && !el.closest(assistant));
  if (action === "baseline") {
    globalThis.baseline = {
      roots: new Set(roots),
      attachments: new Set(attachments()),
      urls: new Set(sources(document)),
    };
    return true;
  }
  if (action === "upload") {
    const inputs = [...document.querySelectorAll("input[type=file]")].filter(
      (e) =>
        !e.disabled && (!e.accept || /image|png|jpeg|jpg|webp/i.test(e.accept)),
    );
    const input = inputs.at(-1);
    if (!input || input.files.length) return false;
    const bytes = Uint8Array.from(atob(arg.data), (c) => c.charCodeAt(0));
    const file = new File([bytes], "reference." + arg.mime.split("/")[1], {
      type: arg.mime,
    });
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  const baseline = globalThis.baseline;
  if (!baseline) throw Error("lost page");
  if (action === "confirm") {
    const preview = [...document.querySelectorAll("img")].some(
      (e) =>
        !e.closest(assistant) &&
        !baseline.urls.has(e.currentSrc || e.src) &&
        e.complete &&
        e.naturalWidth > 0 &&
        e.getClientRects().length,
    );
    const chip = attachments().some((el) => !baseline.attachments.has(el));
    return preview || chip;
  }
  if (action === "read") {
    const root = roots.at(-1);
    if (!root || baseline.roots.has(root)) return null;
    const candidates = [...root.querySelectorAll(arg ? "video" : "img")];
    for (const e of candidates.reverse()) {
      if (
        !arg &&
        (!e.complete ||
          e.naturalWidth < 128 ||
          e.naturalHeight < 128 ||
          /avatar|icon/i.test(e.alt))
      )
        continue;
      const src = e.currentSrc || e.src || e.querySelector("source")?.src;
      if (src && !baseline.urls.has(src)) return src;
    }
    return null;
  }
  if (action === "download") {
    const u = new URL(arg.src, location.href);
    if (
      !(
        (u.protocol === "blob:" && u.origin === location.origin) ||
        (u.protocol === "data:" && /^data:(image|video)\//.test(arg.src)) ||
        (u.protocol === "https:" &&
          /(^|\.)(muse\.ai|fbcdn\.net|fbsbx\.com|meta\.ai)$/.test(u.hostname))
      )
    )
      throw Error("unsupported source");
    const r = await fetch(u, {
      redirect: "error",
      credentials: "same-origin",
      signal: AbortSignal.timeout(60000),
    });
    if (!r.ok || !r.body) throw Error("media unavailable");
    const reader = r.body.getReader();
    let size = 0;
    const parts = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > arg.max) {
        await reader.cancel();
        throw Error("too large");
      }
      parts.push(value);
    }
    globalThis.asset = new Blob(parts);
    return size;
  }
  if (action === "chunk") {
    const b = new Uint8Array(
      await globalThis.asset.slice(arg, arg + 524288).arrayBuffer(),
    );
    let s = "";
    for (let i = 0; i < b.length; i += 16384)
      s += String.fromCharCode(...b.subarray(i, i + 16384));
    return btoa(s);
  }
  if (action === "clear") {
    delete globalThis.asset;
    delete globalThis.baseline;
    return true;
  }
}
module.exports = async function webmedia(w, job, signal) {
  const fail = (publicMessage) => {
    throw Object.assign(Error(publicMessage), { publicMessage });
  };
  const run = async (fn, action, arg) => {
    if (action !== "clear") signal.throwIfAborted();
    if (w.isDestroyed() || !w.getURL().startsWith("https://muse.ai/"))
      fail("请在专用窗口登录 Muse");
    return w.executeJavaScriptInIsolatedWorld(
      721,
      [{ code: `(${fn})(${JSON.stringify(action)},${JSON.stringify(arg)})` }],
      true,
    );
  };
  const pause = (ms) => wait(ms, undefined, { signal });
  try {
    if (job.image) {
      await run(inspect, "baseline");
      if (!(await run(inspect, "upload", job.image)))
        fail("未找到空闲的图片上传控件");
      let confirmed = false;
      for (let i = 0; i < 40; i++) {
        await pause(400);
        if (await run(inspect, "confirm")) {
          confirmed = true;
          break;
        }
      }
      if (!confirmed) fail("无法确认参考图预览，未提交提示词");
    }
    const fill = await run(page, "fill", job.prompt);
    if (fill.error) fail(fill.error);
    await pause(600);
    await run(inspect, "baseline");
    const sent = await run(page, "send", job.prompt);
    if (sent.error) fail(sent.error);
    const deadline = Date.now() + (job.video ? 600000 : 240000);
    let last;
    while (Date.now() < deadline) {
      await pause(1000);
      const src = await run(inspect, "read", job.video);
      if (!src || src !== last) {
        last = src;
        continue;
      }
      const max = (job.video ? 96 : 20) * 1048576;
      const size = await run(inspect, "download", { src, max });
      if (!Number.isInteger(size) || size <= 0 || size > max)
        fail("无法读取生成文件");
      const parts = [];
      for (let offset = 0; offset < size; offset += 524288)
        parts.push(Buffer.from(await run(inspect, "chunk", offset), "base64"));
      const data = Buffer.concat(parts);
      if (
        data.length !== size ||
        !format(data)?.startsWith(job.video ? "video/" : "image/")
      )
        fail("返回媒体格式不支持");
      if (job.image && data.equals(Buffer.from(job.image.data, "base64")))
        fail("返回内容与上传原图相同");
      return data;
    }
    fail("等待媒体超时，请检查专用窗口，不要重复提交");
  } finally {
    await run(inspect, "clear").catch(() => {});
  }
};
