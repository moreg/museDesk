const $ = (id) => document.getElementById(id);
let historyOpen = false,
  historyPage = 0,
  seq = 0;
let adding = false,
  addMode = "login",
  pendingSettings = false,
  modalResolver = null,
  prev;
function closeConfirm(result) {
  if (!modalResolver) return;
  const done = modalResolver;
  modalResolver = null;
  $("confirmBackdrop").hidden = true;
  window.removeEventListener("keydown", onConfirmKey, true);
  desk.run("modal", false).catch(() => {});
  done(result);
}
function onConfirmKey(e) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    closeConfirm(false);
  }
}
async function confirmModal({ title, detail = "", okText = "确定", danger = false }) {
  if (modalResolver) closeConfirm(false);
  $("confirmTitle").textContent = title;
  $("confirmDetail").textContent = detail;
  $("confirmOk").textContent = okText;
  $("confirmOk").className = danger ? "danger-solid" : "primary";
  $("confirmIcon").classList.toggle("is-danger", danger);
  $("confirmDialog").classList.toggle("is-info", !danger);
  await desk.run("modal", true).catch(() => {});
  return new Promise((resolve) => {
    modalResolver = resolve;
    $("confirmBackdrop").hidden = false;
    window.addEventListener("keydown", onConfirmKey, true);
    $("confirmCancel").focus();
  });
}
$("confirmCancel").onclick = () => closeConfirm(false);
$("confirmOk").onclick = () => closeConfirm(true);
$("confirmBackdrop").onclick = (e) => {
  if (e.target === $("confirmBackdrop")) closeConfirm(false);
};
function setAddMode(mode) {
  addMode = mode === "cookie" ? "cookie" : "login";
  const isCookie = addMode === "cookie";
  $("modeLogin").classList.toggle("is-active", !isCookie);
  $("modeCookie").classList.toggle("is-active", isCookie);
  $("modeLogin").setAttribute("aria-selected", String(!isCookie));
  $("modeCookie").setAttribute("aria-selected", String(isCookie));
  $("cookieSection").hidden = !isCookie;
  $("cookieInput").required = isCookie;
  $("createError").textContent = "";
  $("createDesc").textContent = isCookie
    ? "输入备注并粘贴对应站点的 Cookie，创建后直接进入已登录会话。每个账号的数据相互隔离。"
    : "输入备注名称后，在右侧内嵌网页中正常登录。每个账号使用独立的 Cookie 和本地存储分区。";
  $("createSubmit").textContent = isCookie ? "导入 Cookie 并打开" : "打开登录页";
}
function detectCookieHint(raw) {
  const text = raw.trim();
  if (!text) return "";
  if (text.startsWith("[") || text.startsWith("{")) {
    try {
      const data = JSON.parse(text);
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.cookies)
          ? data.cookies
          : null;
      return list ? `已识别 JSON · ${list.length} 条` : "JSON 结构无效";
    } catch {
      return "JSON 尚未完整";
    }
  }
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const netscapeCount = lines.filter(
    (l) =>
      (l.startsWith("#HttpOnly_") || !l.startsWith("#")) &&
      l.split("\t").length >= 7,
  ).length;
  if (netscapeCount) return `已识别 Netscape · ${netscapeCount} 条`;
  const pairs = text
    .replace(/^\s*cookie\s*:\s*/i, "")
    .replace(/[\r\n]+/g, "; ")
    .split(";")
    .filter((s) => s.indexOf("=") > 0).length;
  return pairs ? `已识别 Header · ${pairs} 项` : "未识别到 Cookie 键值对";
}
async function run(op, arg) {
  $("error").textContent = "";
  try {
    await desk.run(op, arg);
  } catch (e) {
    $("error").textContent = e.message.split("Error: ").pop();
  }
}
const time = (t) => new Date(t).toLocaleTimeString("zh-CN");
const shortTime = (t) => {
  const d = new Date(t);
  return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
function openCreate() {
  historyOpen = false;
  apiPage = false;
  adding = true;
  pendingSettings = true;
  run("settings");
}
function createCloseIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon icon-sm");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M18 6 6 18M6 6l12 12");
  svg.append(path);
  return svg;
}
function createRefreshIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("style", "width:11px;height:11px");
  svg.setAttribute("viewBox", "0 0 24 24");
  const p1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p1.setAttribute("d", "M21 12a9 9 0 1 1-2.64-6.36L21 8");
  const p2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p2.setAttribute("d", "M21 3v5h-5");
  svg.append(p1, p2);
  return svg;
}
document.querySelectorAll("[data-op]").forEach(
  (el) =>
    (el.onclick = () => {
      apiPage = false;
      historyOpen = false;
      adding = false;
      pendingSettings = el.dataset.op === "settings";
      run(el.dataset.op);
    }),
);
$("new").onclick = openCreate;
$("welcomeAdd").onclick = openCreate;
$("retryLoad").onclick = () => run("retry");
$("modeLogin").onclick = () => setAddMode("login");
$("modeCookie").onclick = () => {
  setAddMode("cookie");
  $("cookieInput").focus();
};
$("cookieInput").oninput = () => {
  $("cookieHint").textContent = detectCookieHint($("cookieInput").value);
  $("createError").textContent = "";
};
function getBatchTargets(s) {
  const accounts = s?.accounts || [];
  const checked = accounts.filter((a) => a.enabled);
  if (checked.length) return { list: checked, fallback: false };
  return { list: accounts.filter((a) => !a.warning), fallback: true };
}
$("auto").onchange = async () => {
  const checked = $("auto").checked;
  if (!checked) {
    run("auto");
    return;
  }
  const { list, fallback } = getBatchTargets(prev);
  const n = list.length;
  if (!n) {
    $("auto").checked = false;
    return;
  }
  const ok = await confirmModal({
    title: `启用定时检查（${fallback ? "全部 " : ""}${n} 个账号）？`,
    detail: `${fallback ? "当前未勾选指定账号，将对全部正常账号执行。" : "包括其他分页和搜索隐藏的勾选项。"}每轮结束 ${prev.minutes} 分钟后逐一访问首页并读取用量，不保证续期，重启后自动关闭。`,
    okText: "启用定时",
    danger: false,
  });
  if (!ok) {
    $("auto").checked = false;
    return;
  }
  run("auto", { confirmed: true });
};
$("batch").onclick = async () => {
  const { list, fallback } = getBatchTargets(prev);
  const n = list.length;
  if (!n) return;
  const ok = await confirmModal({
    title: `立即检查${fallback ? "全部 " : " "}${n} 个账号？`,
    detail: `${fallback ? "当前未勾选指定账号，将对全部正常账号执行。" : "包括其他分页和搜索隐藏的勾选项。"}逐一访问首页，并读取可访问账号的用量，不保证续期。`,
    okText: "立即检查",
    danger: false,
  });
  if (ok) run("batch", { confirmed: true });
};
$("selectAll").onclick = () => {
  if (!prev?.accounts?.length) return;
  const q = $("search").value.trim().toLowerCase();
  const visible = prev.accounts.filter((a) => a.name.toLowerCase().includes(q));
  if (!visible.length) return;
  const allChecked = visible.every((a) => a.enabled);
  run("toggleAll", {
    ids: visible.map((a) => a.id),
    enabled: !allChecked,
  });
};
$("site").onsubmit = (e) => {
  e.preventDefault();
  run("save", {
    home: $("home").value,
    minutes: $("minutes").value,
    limit: $("limit").value,
  });
};
$("add").onsubmit = async (e) => {
  e.preventDefault();
  $("createError").textContent = "";
  if (addMode === "cookie") {
    $("createSubmit").disabled = true;
    try {
      await desk.run("addCookie", {
        name: $("name").value,
        cookie: $("cookieInput").value,
      });
      $("cookieInput").value = "";
      $("cookieHint").textContent = "";
    } catch (err) {
      $("createError").textContent = err.message.split("Error: ").pop();
    } finally {
      $("createSubmit").disabled = false;
    }
    return;
  }
  run("add", $("name").value);
};
let apiPage = false,
  apiMode = "single";
function setApiMode(mode) {
  apiMode = mode === "rotate" ? "rotate" : "single";
  const isRotate = apiMode === "rotate";
  $("apiModeSingle").classList.toggle("is-active", !isRotate);
  $("apiModeRotate").classList.toggle("is-active", isRotate);
  $("apiModeSingle").setAttribute("aria-selected", String(!isRotate));
  $("apiModeRotate").setAttribute("aria-selected", String(isRotate));
  $("rotateConfig").hidden = !isRotate;
  $("apiDesc").textContent = isRotate
    ? "自动在多个账号间轮换分配请求（未勾选时默认全部账号，勾选后仅用勾选项），后台按需维护独立窗口（最多保留 3 个）。单号失败会自动冷却并切下一个。"
    : "直接使用当前选中的 Muse 账号。启动后请在专用窗口确认登录并新建空白对话，不同请求共用网页上下文。";
  $("startApi").textContent = isRotate ? "启动轮换 API" : "启动本机 API";
  if (prev) render(prev);
}
$("apiModeSingle").onclick = () => setApiMode("single");
$("apiModeRotate").onclick = () => setApiMode("rotate");
$("apiOpen").onclick = () => {
  historyOpen = false;
  adding = false;
  apiPage = true;
  pendingSettings = true;
  run("settings");
};
$("apiForm").onsubmit = async (e) => {
  e.preventDefault();
  $("startApi").disabled = true;
  $("tip").textContent = "";
  try {
    await desk.run("apiStart", {
      port: $("port").value,
      mode: apiMode,
      strategy: $("apiStrategy").value,
    });
  } catch (err) {
    $("tip").textContent = err.message.split("Error: ").pop();
  }
  $("startApi").disabled = false;
};
$("showApiWin").onclick = async () => {
  $("tip").textContent = "";
  try {
    await desk.run("apiShowWindow");
  } catch (err) {
    $("tip").textContent = err.message.split("Error: ").pop();
  }
};
$("resetCooldown").onclick = async () => {
  await run("apiResetCooldown");
  $("tip").textContent = "已重置全部账号的失败冷却。";
};
$("copyKey").onclick = async () => {
  await desk.run("apiKey");
  $("tip").textContent = "本机密钥已复制，请粘贴到客户端 API Key 位置。";
};
$("stopApi").onclick = () => {
  run("apiStop");
  $("tip").textContent = "已停止。再次启动将复用本机密钥。";
};
$("resetKey").onclick = async () => {
  $("tip").textContent = "";
  if (prev?.apiInfo) {
    $("tip").textContent = "请先停止 API 再重置密钥";
    return;
  }
  const ok = await confirmModal({
    title: "重置本机 API 密钥？",
    detail: "旧密钥将永久失效，请重新启动 API 并更新所有客户端。此操作不会改变账号数据。",
    okText: "重置密钥",
    danger: true,
  });
  if (!ok) return;
  try {
    if (await desk.run("resetKey", { confirmed: true }))
      $("tip").textContent = "密钥已重置。请启动 API，复制新密钥并更新客户端。";
  } catch (e) {
    $("tip").textContent = e.message;
  }
};
let page = 0;
$("search").oninput = () => {
  page = 0;
  render(prev);
};
$("before").onclick = () => {
  page--;
  render(prev);
};
$("after").onclick = () => {
  page++;
  render(prev);
};
function render(s) {
  if (!s) return;
  if (s.settings) pendingSettings = false;
  else if (!pendingSettings) {
    historyOpen = false;
    adding = false;
    apiPage = false;
  }
  $("history").hidden = !historyOpen;
  $("historyOpen").classList.toggle("is-active", historyOpen);
  if (
    historyOpen &&
    (prev?.revision !== s.revision ||
      !prev?.settings ||
      !prev?.historyOpen ||
      prev?.accounts.length !== s.accounts.length)
  )
    loadHistory();
  $("api").hidden = !apiPage;
  $("apiOpen").classList.toggle("is-running", !!s.apiInfo);
  $("apiStatus").classList.toggle("is-running", !!s.apiInfo);
  const poolSnap = s.apiPoolStatus;
  if (s.apiInfo) {
    if (s.apiInfo.mode === "rotate" && poolSnap) {
      $("apiStatus").textContent =
        `运行中 · ${s.apiInfo.label}（可用 ${poolSnap.readyCount}/${poolSnap.totalCount}）`;
    } else {
      $("apiStatus").textContent = "运行中 · " + s.apiInfo.label;
    }
  } else {
    const enabledCount = s.accounts.filter((a) => a.enabled).length;
    $("apiStatus").textContent =
      apiMode === "rotate"
        ? enabledCount
          ? `未启动 · 轮换模式（已勾选 ${enabledCount} 个账号）`
          : `未启动 · 轮换模式（默认全部 ${s.accounts.length} 个账号）`
        : "未启动 · 当前账号：" +
          (s.accounts.find((a) => a.id === s.current)?.name || "无");
  }
  $("apiForm").hidden = !!s.apiInfo;
  $("resetKey").hidden = !!s.apiInfo;
  if (!s.apiInfo && apiMode === "rotate") {
    const checked = s.accounts.filter((a) => a.enabled);
    const poolPreview = checked.length ? checked : s.accounts;
    $("poolPreviewSummary").textContent = checked.length
      ? `当前轮换池：已勾选 ${checked.length} 个账号`
      : poolPreview.length
        ? `当前轮换池：未指定勾选，默认使用全部 ${poolPreview.length} 个账号`
        : "暂无账号：请先在左侧添加账号";
    const box = $("poolPreviewChips");
    box.replaceChildren();
    for (const a of poolPreview) {
      const chip = document.createElement("span");
      const full =
        a.quota?.found &&
        !a.quota.error &&
        a.quota.weekly_used_pct >= 98 &&
        !a.quota.extra_left;
      chip.className = "pool-chip" + (a.warning || full ? " is-bad" : "");
      const nm = document.createElement("span");
      nm.className = "pool-chip-name";
      nm.textContent = a.name;
      chip.append(nm);
      if (a.warning) {
        const tag = document.createElement("span");
        tag.className = "pool-chip-tag";
        tag.textContent = a.warning;
        chip.append(tag);
      } else if (full) {
        const tag = document.createElement("span");
        tag.className = "pool-chip-tag";
        tag.textContent = "周额度满";
        chip.append(tag);
      } else if (a.quota?.found && !a.quota.error && a.quota.weekly_used_pct != null) {
        const tag = document.createElement("span");
        tag.className = "pool-chip-tag";
        tag.textContent = `周 ${a.quota.weekly_used_pct}%`;
        chip.append(tag);
      }
      box.append(chip);
    }
  }
  const showPoolLive = Boolean(s.apiInfo?.mode === "rotate" && poolSnap);
  $("poolLive").hidden = !showPoolLive;
  if (showPoolLive) {
    const lastAcc = poolSnap.items.find((i) => i.id === poolSnap.lastUsedId);
    $("poolLiveTitle").textContent = lastAcc
      ? `轮换池（可用 ${poolSnap.readyCount}/${poolSnap.totalCount} · 最近：${lastAcc.name}）`
      : `轮换池（可用 ${poolSnap.readyCount}/${poolSnap.totalCount}）`;
    $("resetCooldown").disabled = !poolSnap.coolingCount;
    const liveBox = $("poolLiveChips");
    liveBox.replaceChildren();
    if (!poolSnap.items.length) {
      const empty = document.createElement("small");
      empty.textContent = "当前未勾选任何账号，请在左侧勾选账号加入轮换池。";
      liveBox.append(empty);
    }
    for (const item of poolSnap.items) {
      const chip = document.createElement("button");
      chip.type = "button";
      const isLast = item.id === poolSnap.lastUsedId && item.state === "ready";
      chip.className =
        "pool-chip is-btn" +
        (isLast
          ? " is-last"
          : item.state === "cooling"
            ? " is-cooling"
            : item.state !== "ready"
              ? " is-bad"
              : "");
      chip.title =
        (item.reason ? `${item.reason}\n` : "") + "点击打开该账号的专用窗口";
      chip.onclick = async () => {
        $("tip").textContent = "";
        try {
          await desk.run("apiShowWindow", item.id);
        } catch (err) {
          $("tip").textContent = err.message.split("Error: ").pop();
        }
      };
      const nm = document.createElement("span");
      nm.className = "pool-chip-name";
      nm.textContent = item.name;
      chip.append(nm);
      const tag = document.createElement("span");
      tag.className = "pool-chip-tag";
      if (item.state === "cooling") tag.textContent = `冷却 ${item.cooldownLeft}s`;
      else if (item.state === "full") tag.textContent = "满额";
      else if (item.state === "warning") tag.textContent = "异常";
      else if (isLast) tag.textContent = "最近命中";
      else if (item.weeklyPct != null) tag.textContent = `周 ${item.weeklyPct}%`;
      else tag.textContent = "就绪";
      chip.append(tag);
      liveBox.append(chip);
    }
  }
  $("keyPolicy").textContent = s.persistentKey
    ? "本机密钥只生成一次，由系统加密保存。重启后不变，停止服务后可手动重置。"
    : "系统安全存储不可用，不会明文保存密钥。仅在本次应用运行期间复用。";
  $("running").hidden = !s.apiInfo;
  if (s.apiInfo) $("base").value = `http://127.0.0.1:${s.apiInfo.port}/v1`;
  const creating = !!s.home && (adding || (!s.settings && !s.current));
  const showConfig = !(historyOpen || apiPage || !s.settings || creating);
  $("config").hidden = !showConfig;
  $("create").hidden = !creating;
  const showWelcome =
    !historyOpen && !apiPage && !showConfig && !creating && !s.current;
  const showLoadError =
    !historyOpen && !apiPage && !showConfig && !creating && s.current && !!s.loadError;
  $("welcome").hidden = !showWelcome;
  $("loadError").hidden = !showLoadError;
  if (s.loadError) {
    $("loadErrorTitle").textContent = s.loadError.title || "页面加载失败";
    $("loadErrorMsg").textContent = s.loadError.message || "";
    $("loadErrorTip").textContent = s.loadError.tip || "";
    $("loadErrorCode").textContent = s.loadError.code || "";
    $("loadErrorUrl").textContent = s.loadError.url || "";
    $("loadErrorUrl").title = s.loadError.url || "";
  }
  if (
    !prev ||
    !prev.settings ||
    prev.home !== s.home ||
    prev.creating !== creating
  ) {
    $("home").value = s.home;
    $("minutes").value = s.minutes;
    $("limit").value = s.limit;
    if (creating && !prev?.creating) {
      $("name").value = "";
      $("cookieInput").value = "";
      $("cookieHint").textContent = "";
      $("createError").textContent = "";
      setAddMode("login");
      $("name").focus();
    }
  }
  prev = { ...s, creating, historyOpen };
  $("cancel").hidden = !s.home;
  $("new").disabled = !s.home || s.busy;
  $("url").textContent = s.url || "尚未设置网址";
  $("url").title = s.url || "";
  $("back").disabled = !s.back;
  $("forward").disabled = !s.forward;
  $("reload").classList.toggle("is-loading", !!s.loading);
  const n = s.accounts.filter((a) => a.enabled).length;
  const targetCount = getBatchTargets(s).list.length;
  $("count").textContent =
    `共 ${s.accounts.length} · 勾选 ${n} · 已加载 ${s.loaded}/3`;
  $("import").disabled = s.busy;
  $("auto").checked = s.auto;
  $("auto").disabled = s.busy || (!targetCount && !s.auto);
  $("batch").disabled = !targetCount || s.busy;
  $("usage").textContent = `今日 API ${s.used}/${s.limit}`;
  const usageRatio = s.limit > 0 ? Math.min(100, (s.used / s.limit) * 100) : 0;
  const bar = $("usageBar");
  bar.style.width = `${usageRatio}%`;
  bar.classList.toggle("warn", usageRatio >= 80 && usageRatio < 100);
  bar.classList.toggle("full", usageRatio >= 100);
  $("quotaBtn").disabled = s.busy || !s.current;
  const noteEl = $("note");
  if (s.loadError) {
    noteEl.textContent = `加载失败：${s.loadError.code}`;
    noteEl.title = `${s.loadError.title} · ${s.loadError.tip}`;
    noteEl.classList.add("is-error");
  } else {
    noteEl.textContent = s.note;
    noteEl.title = s.note;
    noteEl.classList.remove("is-error");
  }
  $("next").textContent = s.next
    ? `下次 ${time(s.next)}`
    : `间隔 ${s.minutes} 分`;
  const list = $("list"),
    scroll = list.scrollTop;
  list.replaceChildren();
  const q = $("search").value.trim().toLowerCase();
  const rows = s.accounts.filter((a) => a.name.toLowerCase().includes(q));
  const selectAllBtn = $("selectAll");
  selectAllBtn.hidden = !rows.length;
  selectAllBtn.disabled = s.busy;
  if (rows.length) {
    const allChecked = rows.every((a) => a.enabled);
    selectAllBtn.textContent = q
      ? allChecked
        ? "取消筛选"
        : "全选筛选"
      : allChecked
        ? "取消全选"
        : "全选";
  }
  const pages = Math.max(1, Math.ceil(rows.length / 40));
  page = Math.max(0, Math.min(page, pages - 1));
  $("listPager").hidden = pages <= 1;
  $("page").textContent = `${page + 1}/${pages}`;
  $("before").disabled = page === 0;
  $("after").disabled = page === pages - 1;
  if (!rows.length) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    const title = document.createElement("strong");
    title.textContent = s.accounts.length ? "未找到匹配账号" : "还没有账号";
    const desc = document.createElement("span");
    desc.textContent = s.accounts.length
      ? "尝试换个关键词，或清空搜索框。"
      : "点击上方「添加账号」或「导入」TXT / CSV / XLSX。";
    empty.append(title, desc);
    list.append(empty);
  }
  for (const a of rows.slice(page * 40, page * 40 + 40)) {
    const row = document.createElement("div"),
      r = s.results[a.id];
    const stat = s.statistics[a.id];
    const pending = (s.quotaPending || []).includes(a.id);
    row.className = "row" + (s.current === a.id ? " selected" : "");

    const check = document.createElement("input");
    check.type = "checkbox";
    check.title = "加入批量检查";
    check.checked = a.enabled;
    check.disabled = s.busy;
    check.onchange = () => run("toggle", a.id);

    const main = document.createElement("div");
    main.className = "account-main";
    main.onclick = () => run("switch", a.id);

    const open = document.createElement("button");
    open.type = "button";
    open.className = "account-open";
    open.title = a.id;

    const head = document.createElement("div");
    head.className = "account-head";
    const dot = document.createElement("span");
    dot.className =
      "status-dot" +
      (r?.ok ? " ok" : r || a.warning ? " bad" : stat?.busy ? " warn" : "");
    const name = document.createElement("span");
    name.className = "account-name";
    name.textContent = a.name;
    head.append(dot, name);
    if (stat?.busy) {
      const badge = document.createElement("span");
      badge.className = "pill pill-busy";
      badge.textContent = "处理中";
      head.append(badge);
    } else if (s.apiInfo?.mode === "rotate" && (n ? a.enabled : true)) {
      const badge = document.createElement("span");
      const activeHit = s.apiInfo.currentId === a.id;
      badge.className = "pill " + (activeHit ? "pill-api" : "pill-pool");
      badge.textContent = activeHit ? "API" : "轮换";
      head.append(badge);
    } else if (s.apiInfo?.id === a.id) {
      const badge = document.createElement("span");
      badge.className = "pill pill-api";
      badge.textContent = "API";
      head.append(badge);
    }
    open.append(head);

    if (r || a.warning) {
      const status = document.createElement("small");
      status.className = "account-status" + (r?.ok ? " ok" : " bad");
      status.textContent = r ? `${time(r.time)} · ${r.text}` : a.warning;
      open.append(status);
    }
    main.append(open);

    const qb = document.createElement("div");
    const qLine = document.createElement("div");
    qLine.className = "quota-line";
    const qt = document.createElement("small");
    const makeQuotaBtn = (text, iconOnly, titleText) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quota-act" + (iconOnly ? " is-icon" : "");
      btn.disabled = s.busy;
      btn.title = titleText;
      if (iconOnly) btn.append(createRefreshIcon());
      else btn.textContent = text;
      btn.setAttribute("aria-label", titleText);
      btn.onclick = (e) => {
        e.stopPropagation();
        run("quota", a.id);
      };
      return btn;
    };
    if (pending) {
      qb.className = "account-quota pending";
      const sp = document.createElement("span");
      sp.className = "spinner";
      qt.append(sp, "额度读取中…");
      qLine.append(qt);
      qb.append(qLine);
    } else if (a.quota && a.quota.checked_at) {
      const failed = !!a.quota.error;
      qb.className = "account-quota" + (failed ? " bad" : "");
      const checkedStr = new Date(a.quota.checked_at).toLocaleString("zh-CN");
      qb.title = [
        a.quota.error ? `失败原因：${a.quota.error}` : "",
        a.quota.raw || "",
        `查询时间 ${checkedStr}`,
      ]
        .filter(Boolean)
        .join("\n");
      qt.textContent =
        failed && !a.quota.found
          ? a.quota.error
          : a.quotaText || "已读取";
      qLine.append(
        qt,
        failed
          ? makeQuotaBtn("重试", false, `重试读取「${a.name}」额度`)
          : makeQuotaBtn("", true, `刷新「${a.name}」额度`),
      );
      qb.append(qLine);
      if (a.quota.weekly_used_pct != null) {
        const pct = Math.max(0, Math.min(100, Number(a.quota.weekly_used_pct)));
        const track = document.createElement("div");
        track.className = "quota-track";
        const fill = document.createElement("div");
        fill.className =
          "quota-fill" + (pct >= 90 ? " high" : pct >= 70 ? " mid" : "");
        fill.style.width = `${pct}%`;
        track.append(fill);
        qb.append(track);
      }
    } else {
      qb.className = "account-quota empty";
      qt.textContent = "额度未查询";
      qLine.append(qt, makeQuotaBtn("读取", false, `读取「${a.name}」额度`));
      qb.append(qLine);
    }
    main.append(qb);

    const meta = document.createElement("div");
    meta.className = "account-meta";
    const calls = document.createElement("span");
    calls.textContent = `今日 ${stat?.today || 0} / 累计 ${stat?.total || 0}`;
    if (stat) {
      calls.title = `成功 ${stat.ok} · 失败或中断 ${stat.failed} · 平均 ${stat.avg ?? "—"} ms`;
    }
    meta.append(calls);
    if (stat?.last) {
      const last = document.createElement("span");
      last.textContent = shortTime(stat.last);
      last.title = "最近调用 " + new Date(stat.last).toLocaleString("zh-CN");
      meta.append(last);
    }
    main.append(meta);

    const del = document.createElement("button");
    del.className = "account-del";
    del.title = "移除账号";
    del.setAttribute("aria-label", "移除账号");
    del.disabled = s.busy;
    del.append(createCloseIcon());
    del.onclick = async () => {
      if ((s.quotaPending || []).includes(a.id)) {
        $("error").textContent = "请等待额度读取结束";
        return;
      }
      if (s.apiInfo?.id === a.id) {
        $("error").textContent = "请先停止此账号的 API";
        return;
      }
      const ok = await confirmModal({
        title: `移除账号「${a.name}」？`,
        detail: "将清除此账号在本地的浏览器分区与登录状态，不会注销网站账号。历史调用记录会保留。",
        okText: "移除账号",
        danger: true,
      });
      if (ok) run("remove", { id: a.id, confirmed: true });
    };

    row.append(check, main, del);
    list.append(row);
  }
  list.scrollTop = scroll;
}
desk.listen(render);
run("ready");
function filters() {
  return {
    account: $("byAccount").value,
    day: $("byDay").value,
    kind: $("byKind").value,
    status: $("byStatus").value,
    id: $("byId").value.trim(),
    page: historyPage,
  };
}
function options(el, title, values) {
  const val = el.value;
  el.replaceChildren(new Option(title, ""));
  for (const [id, name] of values) el.add(new Option(name, id));
  el.value = val;
}
async function loadHistory() {
  const stamp = ++seq;
  try {
    const data = await desk.run("history", filters());
    if (!historyOpen || stamp !== seq) return;
    const names = new Map(prev.accounts.map((a) => [a.id, a.name]));
    const label = (id) =>
      id === "local"
        ? "本机 · 未调用"
        : id === "unknown"
          ? "旧记录 · 未知"
          : id.startsWith("up_")
            ? "旧记录 " + id.slice(3, 13)
            : `${names.get(id) || "已移除"} · ${id.slice(0, 8)}`;
    options(
      $("byAccount"),
      "全部账号",
      data.accounts.map((id) => [id, label(id)]),
    );
    options(
      $("byKind"),
      "全部类型",
      data.kinds.map((k) => [k, k]),
    );
    const t = data.summary;
    historyPage = data.page;
    $("summary").textContent =
      `共 ${t.total} 次　成功 ${t.ok}　失败或中断 ${t.failed}　进行中 ${t.busy}　平均 ${t.avg ?? "—"} ms${t.last ? "　最近 " + new Date(t.last).toLocaleString("zh-CN") : ""}`;
    const body = $("historyRows");
    body.replaceChildren();
    if (!data.rows.length) {
      const tr = body.insertRow();
      const td = tr.insertCell();
      td.colSpan = 6;
      td.className = "history-empty";
      td.textContent = "当前筛选条件下暂无 API 调用记录";
    }
    for (const r of data.rows) {
      const tr = body.insertRow();
      const cell = (v) => {
        const c = tr.insertCell();
        c.textContent = v;
        return c;
      };
      cell(new Date(r.started).toLocaleString("zh-CN"));
      cell(label(r.account)).title = r.account;
      cell(r.method + " " + r.kind);
      const statusCell = tr.insertCell();
      const badge = document.createElement("span");
      badge.className =
        "badge " +
        (r.status === "成功" ? "ok" : r.status === "进行中" ? "pending" : "bad");
      badge.textContent =
        r.status +
        " " +
        (r.code ?? "") +
        (r.detail && !r.detail.startsWith("HTTP ") ? " · " + r.detail : "");
      statusCell.append(badge);
      cell(r.ms == null ? "—" : r.ms + " ms");
      cell(r.id);
    }
    const pages = Math.max(1, Math.ceil(t.total / 30));
    $("historyPage").textContent = `${data.page + 1}/${pages}`;
    $("olderBack").disabled = !data.page;
    $("olderNext").disabled = data.page + 1 >= pages;
  } catch (e) {
    $("error").textContent = e.message;
  }
}
$("historyOpen").onclick = () => {
  historyOpen = true;
  apiPage = adding = false;
  pendingSettings = true;
  run("settings");
  if (prev?.historyOpen) loadHistory();
};
for (const id of ["byAccount", "byDay", "byStatus", "byKind", "byId"])
  $(id).oninput = () => {
    historyPage = 0;
    loadHistory();
  };
$("resetFilters").onclick = () => {
  for (const id of ["byAccount", "byDay", "byStatus", "byKind", "byId"])
    $(id).value = "";
  historyPage = 0;
  loadHistory();
};
$("olderBack").onclick = () => {
  historyPage--;
  loadHistory();
};
$("olderNext").onclick = () => {
  historyPage++;
  loadHistory();
};
$("exportHistory").onclick = async () => {
  try {
    $("exportTip").textContent = (await desk.run("exportHistory", filters()))
      ? "已导出全部筛选结果"
      : "已取消";
  } catch {
    $("exportTip").textContent = "导出失败，请检查保存路径";
  }
};
