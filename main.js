const {
  app,
  BrowserWindow,
  WebContentsView,
  session,
  ipcMain,
  dialog,
  nativeImage,
} = require("electron");
const fs = require("node:fs"),
  path = require("node:path");
const {
  profile,
  address,
  check,
  parseCookies,
  describeLoadError,
} = require("./core");
const quota = require("./quota");
const { createPool } = require("./pool");
if (process.platform === "win32") {
  app.setAppUserModelId("io.github.moreg.musedesk");
}
const appIconPath = path.join(
  __dirname,
  "assets",
  process.platform === "win32" ? "icon.ico" : "icon.png",
);
let appIconCache;
function getAppIcon() {
  if (process.platform === "win32") return appIconPath;
  if (!appIconCache) {
    const img = nativeImage.createFromPath(appIconPath);
    appIconCache = img.isEmpty() ? appIconPath : img;
  }
  return appIconCache;
}
let win,
  file,
  state,
  active,
  modalOpen = false,
  settings = false,
  busy = false,
  timer,
  next = 0,
  note = "尚未执行";
const quotaPending = new Set();
let quotaChain = Promise.resolve();
let quotaBatch = null;
const views = new Map(),
  results = new Map(),
  loadErrors = new Map(),
  navFailed = new Map(),
  popups = new Set();
const prefs = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webSecurity: true,
};
let batchControl,
  audit,
  auditTimer,
  revision = 0,
  statistics = {},
  statsDay;
function auditChanged(error) {
  if (error) note = error;
  if (auditTimer) return;
  auditTimer = setTimeout(() => {
    auditTimer = null;
    statsDay = null;
    revision++;
    send();
  }, 150);
}
function getTargetAccounts({ skipWarning = false } = {}) {
  const checked = state.accounts.filter((a) => a.enabled);
  if (checked.length) return { list: checked, fallback: false };
  const all = skipWarning
    ? state.accounts.filter((a) => !a.warning)
    : state.accounts;
  return { list: all, fallback: true };
}
function confirmChecks(auto) {
  const { list, fallback } = getTargetAccounts({ skipWarning: true });
  const n = list.length;
  return (
    n > 0 &&
    dialog.showMessageBoxSync(win, {
      type: "question",
      title: "Muse Desk",
      buttons: ["取消", "确认"],
      defaultId: 0,
      cancelId: 0,
      message: `${auto ? "启用定时检查" : "立即检查"}${fallback ? "全部 " : " "}${n} 个账号？`,
      detail: `${fallback ? "当前未勾选指定账号，将检查全部正常账号。" : "包括其他分页和搜索隐藏的勾选项。"}逐一访问首页，并读取可访问账号的用量，不保证续期。${auto ? `每轮结束 ${state.minutes} 分钟后再运行，重启后关闭。` : ""}`,
    }) === 1
  );
}
function halt(reason) {
  state.auto = false;
  clearTimeout(timer);
  next = 0;
  batchControl?.abort();
  note = reason;
  stopApi();
  save();
  send();
}
function today() {
  return new Date().toLocaleDateString("sv-SE");
}
function reserve() {
  const date = today();
  if (state.usage?.date !== date) state.usage = { date, count: 0 };
  if (state.usage.count >= state.limit) return false;
  state.usage.count++;
  save();
  send();
  return true;
}
const gateway = require("./gateway")();
let keyStore,
  starting = false;
let apiWindow,
  apiPool = null,
  apiInfo = null;
const apiWindows = new Map();
function getPoolAccounts() {
  const checked = state.accounts.filter((a) => a.enabled);
  return checked.length ? checked : state.accounts;
}
function closeApiWindow(id) {
  const bw = apiWindows.get(id);
  if (!bw) return;
  apiWindows.delete(id);
  if (!bw.isDestroyed()) bw.destroy();
}
function stopApi() {
  gateway.stop();
  apiInfo = null;
  apiPool = null;
  const old = apiWindow;
  apiWindow = null;
  if (old && !old.isDestroyed()) old.destroy();
  for (const id of [...apiWindows.keys()]) closeApiWindow(id);
  send();
}
async function ensureApiWindow(account, signal) {
  let bw = apiWindows.get(account.id);
  if (bw && !bw.isDestroyed()) {
    apiWindows.delete(account.id);
    apiWindows.set(account.id, bw);
    if (!bw.webContents.isLoadingMainFrame()) {
      const cur = bw.webContents.getURL();
      if (cur.startsWith("https://muse.ai/")) return bw;
    }
  } else {
    apiWindows.delete(account.id);
    while (apiWindows.size >= 3) {
      closeApiWindow(apiWindows.keys().next().value);
    }
    bw = new BrowserWindow({
      icon: getAppIcon(),
      show: false,
      width: 960,
      height: 760,
      autoHideMenuBar: true,
      webPreferences: {
        ...prefs,
        backgroundThrottling: false,
        session: partition(account.id),
      },
    });
    secure(bw.webContents);
    bw.on("page-title-updated", (e) => e.preventDefault());
    bw.setTitle("Muse API（轮换） · " + account.name);
    bw.on("closed", () => {
      if (apiWindows.get(account.id) === bw) apiWindows.delete(account.id);
    });
    apiWindows.set(account.id, bw);
  }
  const wc = bw.webContents;
  const cur = wc.getURL();
  const needsLoad = !cur || !cur.startsWith("https://muse.ai/");
  if (needsLoad || wc.isLoadingMainFrame()) {
    let timer;
    let onAbort;
    let onDone;
    let onFail;
    let onClosed;
    const ready = new Promise((ok, no) => {
      onDone = () => ok();
      onFail = (_e, code, desc, _u, isMain) => {
        if (!isMain || code === -3) return;
        const info = describeLoadError(code, desc);
        no(Error(`${info.title}（${info.code}）`));
      };
      onClosed = () => no(Error("窗口已关闭"));
      wc.once("did-finish-load", onDone);
      wc.once("did-stop-loading", onDone);
      wc.on("did-fail-load", onFail);
      bw.once("closed", onClosed);
      if (signal) {
        onAbort = () => no(signal.reason || Error("请求已取消"));
        signal.addEventListener("abort", onAbort, { once: true });
      }
      timer = setTimeout(onDone, 15000);
      if (needsLoad) {
        bw.loadURL("https://muse.ai/").catch((e) => {
          if (e.code === "ERR_ABORTED") return;
          const info = describeLoadError(e.code, e.message);
          no(Error(`${info.title}（${info.code}）`));
        });
      }
    });
    try {
      await ready;
    } catch (e) {
      closeApiWindow(account.id);
      throw e;
    } finally {
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
      if (!bw.isDestroyed() && onClosed) bw.removeListener("closed", onClosed);
      if (!wc.isDestroyed()) {
        if (onDone) {
          wc.removeListener("did-finish-load", onDone);
          wc.removeListener("did-stop-loading", onDone);
        }
        if (onFail) wc.removeListener("did-fail-load", onFail);
      }
    }
  }
  if (
    bw.isDestroyed() ||
    wc.isDestroyed() ||
    !wc.getURL().startsWith("https://muse.ai/")
  ) {
    closeApiWindow(account.id);
    throw Error("账号页面未就绪");
  }
  return bw;
}
async function startApi(arg) {
  if (apiInfo) throw Error("请先停止 API");
  const port = Number(arg?.port);
  const mode = arg?.mode === "rotate" ? "rotate" : "single";
  const strategy =
    arg?.strategy === "lowest-usage" ? "lowest-usage" : "round-robin";
  if (new URL(state.home).origin !== "https://muse.ai")
    throw Error("内置 API 仅支持 https://muse.ai/");
  if (mode === "rotate") {
    const poolAccounts = getPoolAccounts();
    if (!poolAccounts.length) throw Error("请先添加至少 1 个 Muse 账号");
    const pool = createPool({ strategy });
    if (!pool.snapshot(poolAccounts).readyCount)
      throw Error(pool.pick(poolAccounts).reason);
    apiPool = pool;
    const acquire = async (signal, tried) => {
      while (!signal?.aborted) {
        const currentAccounts = getPoolAccounts();
        const picked = pool.pick(currentAccounts, tried);
        if (!picked.account) return { error: picked.reason };
        const account = picked.account;
        try {
          const bw = await ensureApiWindow(account, signal);
          return {
            accountId: account.id,
            chat: (...args) => require("./webchat")(bw.webContents, ...args),
            generate: (...args) =>
              require("./webmedia")(bw.webContents, ...args),
            succeed() {
              pool.markSuccess(account.id);
              if (apiInfo?.mode === "rotate") {
                apiInfo.currentId = account.id;
                apiInfo.currentName = account.name;
              }
              send();
            },
            fail(e) {
              pool.markFailed(
                account.id,
                e?.publicMessage || e?.message || "调用失败",
              );
              send();
            },
          };
        } catch (e) {
          if (signal?.aborted) throw e;
          pool.markFailed(account.id, e.message || "窗口加载失败");
          tried.add(account.id);
          send();
        }
      }
      return { error: "请求已取消" };
    };
    try {
      await gateway.start({
        localSecret: keyStore.get(),
        port,
        audit,
        reserve,
        acquire,
        hasMedia: true,
        maxAttempts: 3,
      });
      apiInfo = {
        port,
        mode: "rotate",
        strategy,
        id: null,
        currentId: null,
        currentName: "",
        label:
          "轮换 · " +
          (strategy === "lowest-usage" ? "低用量优先" : "顺序轮询"),
      };
      send();
      return true;
    } catch (e) {
      stopApi();
      throw e;
    }
  }
  const a = state.accounts.find((a) => a.id === state.current);
  if (!a) throw Error("请先选中一个 Muse 账号");
  let browser;
  await gateway.start({
    localSecret: keyStore.get(),
    port,
    audit,
    accountId: a.id,
    reserve,
    ready: () =>
      !!(
        browser &&
        !browser.isDestroyed() &&
        !browser.webContents.isLoadingMainFrame() &&
        browser.webContents.getURL().startsWith("https://muse.ai/")
      ),
    generate: (...args) => require("./webmedia")(browser.webContents, ...args),
    chat: (...args) => require("./webchat")(browser.webContents, ...args),
  });
  try {
    browser = apiWindow = new BrowserWindow({
      icon: getAppIcon(),
      width: 960,
      height: 760,
      autoHideMenuBar: true,
      webPreferences: {
        ...prefs,
        backgroundThrottling: false,
        session: partition(a.id),
      },
    });
    secure(browser.webContents);
    browser.on("page-title-updated", (e) => e.preventDefault());
    browser.setTitle("Muse API · " + a.name + " · 请使用专用空白会话");
    browser.on("closed", () => {
      if (apiWindow === browser) stopApi();
    });
    browser.loadURL("https://muse.ai/").catch(() => {});
    apiInfo = { port, mode: "single", id: a.id, label: "内置 · " + a.name };
    send();
    return true;
  } catch (e) {
    stopApi();
    throw e;
  }
}
// 读取一个账号的额度。只用它自己的浏览器分区，不影响当前显示的页面。
function readQuota(row, force, signal) {
  if (!row) return Promise.resolve(false);
  if (quotaPending.has(row.id)) return Promise.resolve(false);
  if (
    !force &&
    row.quota?.found &&
    !row.quota.error &&
    Date.now() - (row.quota.checked_at || 0) < 5 * 60 * 1000
  )
    return Promise.resolve(true);
  const run = quotaChain.then(() => doReadQuota(row, signal));
  quotaChain = run.catch(() => {});
  return run;
}
async function doReadQuota(row, signal) {
  quotaPending.add(row.id);
  send();
  let qwin;
  try {
    signal?.throwIfAborted();
    // 用该账号自己的分区开一个隐藏窗口，不碰正在聊天或生成中的页面。
    qwin = new BrowserWindow({
      show: false,
      width: 1000,
      height: 800,
      webPreferences: {
        ...prefs,
        backgroundThrottling: false,
        session: partition(row.id),
      },
    });
    secure(qwin.webContents);
    const loadUrl = state.home || "https://muse.ai/";
    let loadTimer;
    let onAbort;
    const loaded = new Promise((ok, no) => {
      const done = () => ok();
      const fail = (err) => no(err);
      qwin.webContents.once("did-stop-loading", done);
      qwin.webContents.on(
        "did-fail-load",
        (_e, errorCode, errorDescription, _url, isMainFrame) => {
          if (!isMainFrame || errorCode === -3) return;
          const info = describeLoadError(errorCode, errorDescription);
          fail(Error(`${info.title}（${info.code}）`));
        },
      );
      if (signal) {
        onAbort = () => fail(signal.reason || Error("已取消"));
        signal.addEventListener("abort", onAbort, { once: true });
      }
      loadTimer = setTimeout(done, 15000);
      qwin.loadURL(loadUrl).catch((e) => {
        if (e.code === "ERR_ABORTED") return;
        const info = describeLoadError(e.code, e.message);
        fail(Error(`${info.title}（${info.code}）`));
      });
    });
    try {
      await loaded;
    } finally {
      clearTimeout(loadTimer);
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    }
    signal?.throwIfAborted();
    const text = await quota.read(qwin.webContents, signal);
    const parsed = quota.parse(text);
    row.quota = { ...parsed, checked_at: Date.now() };
    if (!parsed.found) row.quota.error = "额度面板未读到有效用量";
    save();
    return !!parsed.found;
  } catch (e) {
    if (!signal?.aborted) {
      row.quota = {
        ...(row.quota || {}),
        found: !!row.quota?.found,
        checked_at: Date.now(),
        error: e.message || "额度读取失败",
      };
      save();
    }
    return false;
  } finally {
    quotaPending.delete(row.id);
    if (qwin && !qwin.isDestroyed()) qwin.destroy();
    send();
  }
}
function save() {
  fs.writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
function send() {
  if (!win || win.isDestroyed()) return;
  const w = active?.webContents;
  if (statsDay !== today()) {
    statsDay = today();
    statistics = audit.stats(statsDay);
  }
  const rawUrl = w?.getURL() || "";
  const activeErr =
    !settings && state.current ? loadErrors.get(state.current) || null : null;
  const displayUrl =
    rawUrl && !rawUrl.startsWith("chrome-error://")
      ? rawUrl
      : activeErr?.url || state.home;
  win.webContents.send("state", {
    statistics,
    revision,
    ...state,
    persistentKey: keyStore.persistent,
    loaded: views.size,
    used: state.usage?.date === today() ? state.usage.count : 0,
    apiInfo,
    apiPoolStatus:
      apiInfo?.mode === "rotate" && apiPool
        ? apiPool.snapshot(getPoolAccounts())
        : null,
    settings,
    busy,
    next,
    note,
    loadError: activeErr,
    quotaBatch,
    quotaPending: [...quotaPending],
    accounts: state.accounts.map((a) => ({
      ...a,
      quotaText: quota.format(a.quota),
    })),
    results: Object.fromEntries(results),
    url: displayUrl,
    loading: w?.isLoading(),
    back: w?.navigationHistory.canGoBack(),
    forward: w?.navigationHistory.canGoForward(),
  });
}
const SIDEBAR_WIDTH = 288,
  TOPBAR_HEIGHT = 56;
function syncActiveVisibility() {
  if (!active) return;
  active.setVisible(!modalOpen && !loadErrors.has(state.current));
}
function layout() {
  if (!active) return;
  const [width, height] = win.getContentSize();
  active.setBounds({
    x: SIDEBAR_WIDTH,
    y: TOPBAR_HEIGHT,
    width: Math.max(0, width - SIDEBAR_WIDTH),
    height: Math.max(0, height - TOPBAR_HEIGHT),
  });
  syncActiveVisibility();
}
function partition(id) {
  return session.fromPartition("persist:muse-" + id);
}
function secure(w) {
  const allowed = (url) => /^https:\/\//i.test(url) || url === "about:blank";
  for (const event of ["will-navigate", "will-redirect"])
    w.on(event, (e, url) => {
      if (!allowed(url)) e.preventDefault();
    });
  w.setWindowOpenHandler(({ url }) =>
    allowed(url)
      ? {
          action: "allow",
          overrideBrowserWindowOptions: {
            icon: getAppIcon(),
            autoHideMenuBar: true,
            webPreferences: { ...prefs, session: w.session },
          },
        }
      : { action: "deny" },
  );
  w.on("did-create-window", (child) => {
    popups.add(child);
    child.on("closed", () => popups.delete(child));
    secure(child.webContents);
  });
}
function recordLoadError(id, code, description, failedUrl) {
  navFailed.set(id, true);
  loadErrors.set(id, {
    ...describeLoadError(code, description),
    url: failedUrl || state.home,
    time: Date.now(),
  });
  if (state.current === id) syncActiveVisibility();
  send();
}
function load(w, id = state.current) {
  if (id) {
    loadErrors.delete(id);
    navFailed.set(id, false);
    if (state.current === id) syncActiveVisibility();
    send();
  }
  w.loadURL(state.home).catch((e) => {
    if (e.code === "ERR_ABORTED") return;
    if (id && !loadErrors.has(id))
      recordLoadError(id, e.code, e.message, state.home);
  });
}
function show() {
  if (active) win.contentView.removeChildView(active);
  active = null;
  if (!settings && state.current) {
    const id = state.current;
    if (!views.has(id)) {
      while (views.size >= 3) dispose(views.keys().next().value);
      const ses = partition(id);
      ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
      ses.setPermissionCheckHandler(() => false);
      const view = new WebContentsView({
        webPreferences: { ...prefs, session: ses },
      });
      views.set(id, view);
      const w = view.webContents;
      secure(w);
      w.on("did-start-loading", () => {
        navFailed.set(id, false);
        send();
      });
      w.on("did-stop-loading", send);
      w.on("did-navigate", send);
      w.on("did-navigate-in-page", send);
      w.on(
        "did-fail-load",
        (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
          if (!isMainFrame || errorCode === -3) return;
          recordLoadError(id, errorCode, errorDescription, validatedURL);
        },
      );
      w.on("did-finish-load", () => {
        const cur = w.getURL();
        if (!navFailed.get(id) && cur && !cur.startsWith("chrome-error://")) {
          loadErrors.delete(id);
          if (state.current === id) syncActiveVisibility();
        }
        send();
      });
      w.on("render-process-gone", () => {
        recordLoadError(id, "RENDER_PROCESS_GONE", "页面进程意外退出");
      });
      load(w, id);
    }
    active = views.get(id);
    views.delete(id);
    views.set(id, active);
    win.contentView.addChildView(active);
    layout();
  }
  send();
}
function dispose(id) {
  const v = views.get(id);
  if (!v) return;
  if (v === active) {
    win.contentView.removeChildView(v);
    active = null;
  }
  for (const p of popups)
    if (p.webContents.session === v.webContents.session) p.destroy();
  v.webContents.close();
  views.delete(id);
  loadErrors.delete(id);
  navFailed.delete(id);
}
function schedule() {
  clearTimeout(timer);
  next = 0;
  if (
    state.auto &&
    getTargetAccounts({ skipWarning: true }).list.length > 0 &&
    !busy
  ) {
    next = Date.now() + state.minutes * 60000;
    timer = setTimeout(batch, state.minutes * 60000);
  }
  send();
}
async function batch() {
  if (busy) return;
  const { list } = getTargetAccounts({ skipWarning: true });
  if (!list.length) {
    note = state.accounts.length ? "暂无可检查的正常账号" : "请先添加账号";
    send();
    return;
  }
  busy = true;
  batchControl = new AbortController();
  const { signal } = batchControl;
  schedule();
  let count = 0,
    ok = 0,
    read = 0,
    failed = 0;
  quotaBatch = { done: 0, total: list.length, ok: 0 };
  try {
    for (const a of list) {
      note = `正在访问 ${++count}/${list.length}`;
      send();
      const r = await check(partition(a.id), state.home, signal);
      signal.throwIfAborted();
      const okAccess = r.ok && !r.pause && !r.stop;
      if (r.pause) {
        a.enabled = false;
        a.warning = r.text;
        save();
      }
      results.set(a.id, { ...r, time: Date.now() });
      if (r.ok) ok++;
      if (r.stop) {
        halt(`${r.text} · 已停止检查和 API`);
        return;
      }
      if (okAccess) {
        note = `正在读取额度 ${count}/${list.length}`;
        send();
        if (await readQuota(a, false, signal)) read++;
        else failed++;
        quotaBatch.done++;
        quotaBatch.ok = read;
        signal.throwIfAborted();
      }
      if (count < list.length) {
        send();
        await require("node:timers/promises").setTimeout(2000, null, {
          signal,
        });
      }
    }
    note = `可访问 ${ok}/${count} · 已读到额度 ${read}/${count}`;
  } catch (e) {
    if (!signal.aborted) {
      state.auto = false;
      note = "批量检查异常，已暂停";
    }
  } finally {
    quotaBatch = null;
    batchControl = null;
    busy = false;
    schedule();
  }
}
async function action(e, op, arg) {
  if (
    e.sender !== win.webContents ||
    e.senderFrame !== win.webContents.mainFrame
  )
    return;
  const targetId =
    arg && typeof arg === "object" && "id" in arg ? arg.id : arg;
  const confirmed = Boolean(arg && typeof arg === "object" && arg.confirmed);
  const row = state.accounts.find((a) => a.id === targetId),
    w = active?.webContents;
  if (
    busy &&
    [
      "import",
      "remove",
      "add",
      "addCookie",
      "save",
      "toggle",
      "toggleAll",
      "auto",
      "quota",
    ].includes(op)
  )
    throw Error("请等待本次保活结束");
  switch (op) {
    case "halt":
      return halt("已停止定时、批量检查和本机 API");
    case "modal":
      modalOpen = Boolean(arg);
      syncActiveVisibility();
      return;
    case "history":
      return audit.query(arg);
    case "quota": {
      if (busy) throw Error("请等待本次批量检查结束");
      return readQuota(row, true);
    }
    case "exportHistory": {
      const dest = await dialog.showSaveDialog(win, {
        defaultPath: `MuseDesk-${today()}.csv`,
        filters: [{ name: "CSV", extensions: ["csv"] }],
      });
      if (dest.canceled) return false;
      await fs.promises.writeFile(dest.filePath, audit.csv(arg), "utf8");
      return true;
    }
    case "apiStart":
      if (starting) throw Error("服务正在启动");
      starting = true;
      try {
        return await startApi(arg);
      } finally {
        starting = false;
      }
    case "resetKey": {
      if (starting || apiInfo || gateway.key)
        throw Error("请先停止 API 再重置密钥");
      if (
        !confirmed &&
        dialog.showMessageBoxSync(win, {
          type: "warning",
          title: "Muse Desk",
          buttons: ["取消", "重置密钥"],
          defaultId: 0,
          cancelId: 0,
          message: "重置本机 API 密钥？",
          detail:
            "旧密钥将永久失效。请重新启动 API 并更新所有客户端。不会改变账号数据。",
        }) !== 1
      )
        return false;
      keyStore.reset();
      return true;
    }
    case "apiStop":
      return stopApi();
    case "apiResetCooldown":
      apiPool?.clearCooldowns();
      send();
      return true;
    case "apiShowWindow": {
      if (!apiInfo) return false;
      if (apiInfo.mode !== "rotate") {
        if (apiWindow && !apiWindow.isDestroyed()) {
          apiWindow.show();
          apiWindow.focus();
          return true;
        }
        return false;
      }
      const target =
        state.accounts.find((a) => a.id === targetId) ||
        state.accounts.find((a) => a.id === apiInfo.currentId) ||
        getPoolAccounts()[0];
      if (!target) throw Error("轮换池内没有可打开的账号");
      const bw = await ensureApiWindow(target);
      bw.show();
      bw.focus();
      return true;
    }
    case "apiKey":
      if (gateway.key) require("electron").clipboard.writeText(gateway.key);
      return;

    case "ready":
      show();
      return;
    case "settings":
      settings = true;
      show();
      return;
    case "cancel":
      if (!state.home && !state.accounts.length)
        state.home = "https://muse.ai/";
      settings = !state.home;
      show();
      return;
    case "save": {
      const home = address(arg.home),
        minutes = Number(arg.minutes);
      if (!Number.isInteger(minutes) || minutes < 10 || minutes > 1440)
        throw Error("间隔应为 10–1440 分钟");
      if (home !== state.home) {
        if (
          state.accounts.length &&
          new URL(home).origin !== new URL(state.home).origin
        )
          throw Error("更换站点前请先移除原站点账号");
        for (const id of views.keys()) dispose(id);
        results.clear();
        state.home = home;
      }
      const limit = Number(arg.limit ?? state.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 10000)
        throw Error("每日上限应为 1–10000");
      state.limit = limit;
      state.auto = false;
      state.minutes = minutes;
      settings = false;
      break;
    }
    case "import": {
      const picker = await dialog.showOpenDialog(win, {
        title: "导入清单（只读取第一列，不填密码）",
        properties: ["openFile"],
        filters: [{ name: "账号清单", extensions: ["txt", "csv", "xlsx"] }],
      });
      if (picker.canceled) return;
      const fresh = await require("./records")(
        picker.filePaths[0],
        state.accounts,
      );
      if (busy) throw Error("请等待保活结束后再导入");
      state.accounts.push(...fresh);
      note = `新增 ${fresh.length} 条 · 点击账号登录`;
      state.current ??= fresh[0]?.id ?? null;
      settings = false;
      break;
    }
    case "add": {
      if (!state.home) throw Error("请先设置 Muse 网址");
      const a = profile(arg);
      state.accounts.push(a);
      state.current = a.id;
      settings = false;
      break;
    }
    case "addCookie": {
      if (!state.home) throw Error("请先设置 Muse 网址");
      const a = profile(arg?.name || "");
      const parsed = parseCookies(arg?.cookie, state.home);
      const ses = partition(a.id);
      let ok = 0;
      for (const c of parsed.cookies) {
        try {
          await ses.cookies.set(c);
          ok++;
        } catch {}
      }
      if (!ok) {
        await ses.clearData().catch(() => {});
        throw Error("Cookie 写入浏览器失败，请检查格式或域名是否正确");
      }
      await ses.cookies.flushStore();
      if (busy) {
        await ses.clearData().catch(() => {});
        throw Error("请等待本次保活结束后再导入");
      }
      state.accounts.push(a);
      state.current = a.id;
      settings = false;
      setTimeout(() => {
        if (
          !busy &&
          !win?.isDestroyed() &&
          state.accounts.includes(a) &&
          !quotaPending.has(a.id)
        )
          readQuota(a, true).catch(() => {});
      }, 600);
      break;
    }
    case "switch":
      if (row) {
        if (quotaPending.has(row.id)) throw Error("该账号正在读取额度，请稍候");
        state.current = row.id;
        settings = false;
        save();
        show();
      }
      return;
    case "quotaCurrent":
      if (busy) throw Error("请等待本次批量检查结束");
      return readQuota(
        state.accounts.find((a) => a.id === state.current),
        true,
      );
    case "toggle":
      if (row) {
        row.enabled = !row.enabled;
        if (row.enabled) {
          delete row.warning;
          results.delete(row.id);
        }
        state.auto = false;
      }
      save();
      schedule();
      return;
    case "toggleAll": {
      const enabled = Boolean(arg?.enabled);
      const ids = Array.isArray(arg?.ids) ? new Set(arg.ids) : null;
      for (const a of state.accounts) {
        if (ids && !ids.has(a.id)) continue;
        a.enabled = enabled;
        if (enabled) {
          delete a.warning;
          results.delete(a.id);
        }
      }
      state.auto = false;
      save();
      schedule();
      return;
    }
    case "auto":
      state.auto = !state.auto && (confirmed || confirmChecks(true));
      save();
      schedule();
      return;
    case "batch":
      if (!busy && (confirmed || confirmChecks(false))) return batch();
      send();
      return;
    case "remove": {
      if (quotaPending.has(row?.id)) throw Error("请等待额度读取结束");
      if (row && apiInfo?.mode !== "rotate" && apiInfo?.id === row.id)
        throw Error("请先停止此账号的 API");
      if (
        !row ||
        (!confirmed &&
          dialog.showMessageBoxSync(win, {
            type: "warning",
            title: "Muse Desk",
            buttons: ["取消", "移除"],
            cancelId: 0,
            defaultId: 0,
            message: `移除「${row.name}」并清除此账号的本地站点数据？`,
          }) !== 1)
      )
        return;
      closeApiWindow(row.id);
      dispose(row.id);
      results.delete(row.id);
      state.accounts = state.accounts.filter((a) => a !== row);
      if (state.current === row.id)
        state.current = state.accounts[0]?.id || null;
      const ses = partition(row.id);
      save();
      show();
      schedule();
      await ses.clearData();
      return;
    }
    case "home":
    case "retry":
      if (w) load(w, state.current);
      return;
    case "reload":
      if (w) {
        if (w.isLoading()) {
          w.stop();
        } else {
          const cur = w.getURL();
          if (
            loadErrors.has(state.current) ||
            !cur ||
            cur.startsWith("chrome-error://")
          ) {
            load(w, state.current);
          } else {
            w.reload();
          }
        }
      }
      return;
    case "back":
      if (w?.navigationHistory.canGoBack()) w.navigationHistory.goBack();
      return;
    case "forward":
      if (w?.navigationHistory.canGoForward()) w.navigationHistory.goForward();
      return;
    default:
      return;
  }
  save();
  show();
  schedule();
}
if (!app.requestSingleInstanceLock()) app.quit();
else
  app
    .whenReady()
    .then(() => {
      file = path.join(app.getPath("userData"), "accounts.json");
      state = fs.existsSync(file)
        ? JSON.parse(fs.readFileSync(file, "utf8"))
        : {
            home: "https://muse.ai/",
            minutes: 30,
            auto: false,
            current: null,
            accounts: [],
          };
      if (!state.home && !state.accounts.length)
        state.home = "https://muse.ai/";
      state.auto = false;
      audit = require("./audit")(
        path.join(app.getPath("userData"), "calls.sqlite"),
        auditChanged,
      );
      keyStore = require("./local-key")(
        path.join(app.getPath("userData"), "local-api-key.enc"),
        require("electron").safeStorage,
      );
      state.limit ??= 50;
      if (!state.guarded) {
        for (const a of state.accounts) a.enabled = false;
        state.guarded = true;
        save();
      }
      settings = !state.home;
      win = new BrowserWindow({
        icon: getAppIcon(),
        width: 1280,
        height: 840,
        minWidth: 960,
        minHeight: 640,
        backgroundColor: "#f4f6fb",
        autoHideMenuBar: true,
        title: "Muse Desk",
        webPreferences: {
          ...prefs,
          preload: path.join(__dirname, "preload.js"),
        },
      });
      if (process.platform === "win32") win.setIcon(getAppIcon());
      win.webContents.on("will-navigate", (e) => e.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.on("resize", layout);
      win.on("closed", () => {
        stopApi();
        clearTimeout(timer);
        app.quit();
      });
      app.on("second-instance", () => {
        win.restore();
        win.focus();
      });
      ipcMain.handle("action", action);
      schedule();
      win.loadFile("index.html");
    })
    .catch((e) => {
      dialog.showErrorBox("Muse Desk", e.message);
      app.quit();
    });
