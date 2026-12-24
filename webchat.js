const { setTimeout: wait } = require("node:timers/promises");
function page(action, prompt) {
  if (location.origin !== "https://muse.ai")
    return { error: "请先在 API 窗口登录 muse.ai" };
  const visible = (e) => e.getClientRects().length > 0;
  const buttons = [...document.querySelectorAll("button,[role=button]")].filter(
    visible,
  );
  const name = (b) =>
    [b.ariaLabel, b.title, b.textContent, b.dataset.testid].map(
      (s) => s?.trim() || "",
    );
  const stop = buttons.some((b) =>
    name(b).some((t) =>
      /^(stop( generating| response)?|停止(生成|回答|回复)?)$/i.test(t),
    ),
  );
  const replies = [
    ...document.querySelectorAll(
      '[data-message-author-role="assistant"],[data-role="assistant"],[data-testid*="assistant-message"],[data-hatch-message-role="assistant"],article[aria-label*="Muse"],.assistant-message',
    ),
  ].filter(visible);
  const state = {
    stop,
    count: replies.length,
    text: replies.at(-1)?.innerText?.trim() || "",
  };
  if (action === "read") return state;
  if (stop) return { error: "网页正在生成" };
  const input = [
    ...document.querySelectorAll(
      'textarea,[contenteditable="true"],[contenteditable="plaintext-only"]',
    ),
  ]
    .filter(visible)
    .at(-1);
  if (!input) return { error: "找不到聊天框，请检查 API 窗口是否已登录" };
  const value = () => (input.value ?? input.innerText).trim();
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  if (action === "fill") {
    if (value()) return { error: "请先处理 API 窗口中的草稿" };
    input.focus();
    if (input.tagName === "TEXTAREA") {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set.call(input, prompt);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } else document.execCommand("insertText", false, prompt);
    return state;
  }
  const send = buttons.find(
    (b) =>
      !b.disabled &&
      b.getAttribute("aria-disabled") !== "true" &&
      name(b).some((t) =>
        /^(send( message| prompt)?|submit|generate|create|发送(消息)?|提交|传送|生成|send-button|send-message-button|composer-submit-button)$/i.test(
          t,
        ),
      ),
  );
  if (norm(value()) !== norm(prompt))
    return { error: "无法确认填入的提示词文本，请检查 API 窗口" };
  if (!send) {
    input.focus();
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
      }),
    );
    return state;
  }
  send.click();
  return state;
}
module.exports = async function webchat(w, prompt, signal, emit) {
  const fail = (publicMessage, retrySafe = false) => {
    throw Object.assign(Error(publicMessage), { publicMessage, retrySafe });
  };
  async function run(action) {
    signal.throwIfAborted();
    if (w.isDestroyed() || new URL(w.getURL()).origin !== "https://muse.ai")
      fail("请先在 API 窗口登录 muse.ai");
    const r = await w.executeJavaScript(
      `(${page})(${JSON.stringify(action)},${JSON.stringify(action === "read" ? "" : prompt)})`,
      true,
    );
    if (r.error && action !== "send") fail(r.error);
    return r;
  }
  let before;
  try {
    for (let i = 0; i < 16; i++) {
      try {
        before = await run("fill");
        break;
      } catch (e) {
        if (i === 15 || !String(e.publicMessage || "").includes("找不到聊天框"))
          throw e;
        await wait(500, undefined, { signal });
      }
    }
    await wait(320);
  } catch (e) {
    e.retrySafe = true;
    throw e;
  }
  const sent = await run("send");
  if (sent.error) fail(sent.error, true);
  let last = "",
    since = 0;
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    await wait(350);
    const s = await run("read");
    if (!s.text || (s.count <= before.count && s.text === before.text))
      continue;
    if (s.text !== last) {
      if (!s.text.startsWith(last)) fail("网页回复发生重排，请在窗口查看结果");
      emit(s.text.slice(last.length));
      last = s.text;
      since = Date.now();
    }
    if (!s.stop && Date.now() - since > 3500) return;
  }
  fail("未能识别回答，请在 API 窗口查看，避免重复发送");
};

module.exports.page = page;
