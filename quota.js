// 读取 Muse 网页 Settings → Usage 面板里的账号额度。
// page() 会被序列化后在 Muse 页面里执行；parse() 是纯函数，方便测试。
async function page() {
  if (location.origin !== "https://muse.ai")
    return { error: "请先在 Muse 窗口登录" };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (e) =>
    !!e &&
    e.getClientRects().length > 0 &&
    getComputedStyle(e).visibility !== "hidden";
  const fire = (el) => {
    const r = el.getBoundingClientRect();
    const o = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: r.x + r.width / 2,
      clientY: r.y + r.height / 2,
      button: 0,
    };
    try {
      el.dispatchEvent(new PointerEvent("pointerdown", o));
    } catch {}
    el.dispatchEvent(new MouseEvent("mousedown", o));
    try {
      el.dispatchEvent(new PointerEvent("pointerup", o));
    } catch {}
    el.dispatchEvent(new MouseEvent("mouseup", o));
    el.dispatchEvent(new MouseEvent("click", o));
  };
  const labels = ["Settings", "設定", "设置"];
  const settingsBtn = () =>
    [...document.querySelectorAll('[data-testid="hatch-dock-more"]')].find(
      visible,
    ) ||
    [...document.querySelectorAll("button,[role=button]")].find(
      (e) =>
        visible(e) &&
        labels.includes((e.getAttribute("aria-label") || "").trim()),
    );
  const menuItem = () => {
    const exact = (e) => labels.includes((e.textContent || "").trim());
    return (
      [...document.querySelectorAll("[role=menuitem]")].find(
        (e) =>
          visible(e) &&
          (exact(e) || [...e.querySelectorAll("span,div")].some(exact)),
      ) ||
      [
        ...document.querySelectorAll(
          "[role=menu] button,[role=menu] span,[role=menu] div",
        ),
      ].find((e) => visible(e) && exact(e))
    );
  };
  const dialog = () =>
    [...document.querySelectorAll("[role=dialog],[aria-modal=true]")].find(
      visible,
    );
  const close = () => {
    for (let i = 0; i < 2; i++)
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          keyCode: 27,
          which: 27,
          bubbles: true,
        }),
      );
    const d = dialog();
    const btn =
      d &&
      [...d.querySelectorAll("button,[role=button]")].find(
        (e) =>
          visible(e) &&
          /close|关闭|關閉/i.test(
            (e.getAttribute("aria-label") || "") + " " + (e.textContent || ""),
          ),
      );
    if (btn) fire(btn);
  };
  try {
    let b = null;
    for (let i = 0; i < 60 && !(b = settingsBtn()); i++) await sleep(150);
    if (!b) return { error: "找不到设置入口，请确认页面已登录" };
    fire(b);
    let item = null;
    for (let i = 0; i < 40 && !(item = menuItem()); i++) await sleep(150);
    if (!item) {
      close();
      return { error: "设置菜单未出现可识别的设置项" };
    }
    fire(item);
    let text = "";
    for (let i = 0; i < 80; i++) {
      const d = dialog();
      text = d ? d.innerText || "" : "";
      if (
        /usage|用量|使用量|使用情况/i.test(text) &&
        /\d+(?:\.\d+)?\s*%/i.test(text)
      )
        break;
      await sleep(150);
    }
    close();
    if (!/usage|用量|使用量|使用情况/i.test(text))
      return { error: "额度面板未读到有效用量" };
    return { text };
  } catch (e) {
    close();
    return { error: "额度读取异常" };
  }
}

function parse(input) {
  const normalized = String(input || "").normalize("NFKC");
  let lines = normalized
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const start = lines.findIndex((ln) =>
    /^(usage|用量|使用量|使用情况|使用情況)$/i.test(ln),
  );
  if (start >= 0) lines = lines.slice(start + 1);
  const end = lines.findIndex((ln) =>
    /^(language|语言|語言)$/i.test(ln),
  );
  if (end >= 0) lines = lines.slice(0, end);
  const out = {};
  for (const ln of lines) {
    if (/^.{1,60}?(?:\s+plan|計劃|计划|方案|版)$/i.test(ln)) {
      out.plan = ln;
      break;
    }
  }
  const text = lines.join("\n");
  let reset = text.match(/Weekly limit resets? on ([^\n]+)/i);
  if (!reset)
    reset = text.match(
      /(?:每(?:週|周|星期)|週|周)(?:上限|限額|限额|額度|额度)(?:會|会|將|将)?(?:於|于|在)?\s*([^\n]+?)\s*(?:重設|重置)/,
    );
  if (!reset)
    reset = text.match(
      /(?:每)?(?:週|周|星期)(?:限額|限额|額度|额度)(?:重設|重置)(?:時間|时间)?[:：]?\s*([^\n]+)/,
    );
  if (reset) out.weekly_reset = reset[1].trim();

  const extraAt = lines.findIndex((ln) =>
    /^(?:(?:Additional|Extra)\s+(?:tokens|usage|credits?)|(?:額外|额外)(?:的)?(?:使用額度|使用额度|用量|符元|符記|代幣|代币|令牌|憑證|凭证|tokens))/i.test(
      ln,
    ),
  );
  const extraIndex = extraAt < 0 ? lines.length : extraAt;
  const percentage = (line) => {
    let m = line.match(/(\d+(?:\.\d+)?)\s*%\s*(?:used\b|已(?:使)?用)/i);
    if (!m) m = line.match(/已(?:使)?用\s*(\d+(?:\.\d+)?)\s*%/);
    if (!m) return null;
    const value = Number(m[1]);
    return value >= 0 && value <= 100 ? value : null;
  };
  for (const ln of lines.slice(0, extraIndex)) {
    const v = percentage(ln);
    if (v != null) {
      out.weekly_used_pct = v;
      break;
    }
  }
  for (const ln of lines.slice(extraIndex)) {
    const v = percentage(ln);
    if (v != null) {
      out.extra_used_pct = v;
      const left = ln.match(/\(([^)]+)\)/);
      if (left) out.extra_left = left[1].trim();
      break;
    }
  }
  if (/Never expires|永不過期|永不过期/i.test(text))
    out.extra_expires = "never";
  out.found =
    out.weekly_used_pct != null ||
    out.extra_used_pct != null ||
    !!out.extra_left;
  return out;
}

function format(q) {
  if (!q || !q.checked_at) return "额度未查询";
  const parts = [];
  if (q.plan) parts.push(/free/i.test(q.plan) ? "免费版" : q.plan);
  if (q.weekly_used_pct != null) parts.push(`周已用 ${q.weekly_used_pct}%`);
  if (q.weekly_reset) parts.push(`${q.weekly_reset}重置`);
  if (q.extra_left) parts.push(`额外${q.extra_left}`);
  else if (q.extra_used_pct != null) parts.push(`额外已用 ${q.extra_used_pct}%`);
  if (q.error) parts.push(q.found ? "（本次读取失败）" : "额度读取失败");
  return parts.join(" · ") || "额度未查询";
}

async function read(wc, signal) {
  let timer;
  try {
    signal?.throwIfAborted();
    const work = wc.executeJavaScript(`(${page})()`, true);
    const r = await Promise.race([
      work,
      new Promise((_, no) => {
        timer = setTimeout(() => no(Error("额度读取超时")), 30000);
        signal?.addEventListener("abort", () => no(signal.reason), {
          once: true,
        });
      }),
    ]);
    if (!r || r.error) throw Error((r && r.error) || "未读到额度");
    return r.text;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { page, parse, format, read };
