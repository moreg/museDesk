const {
  app,
  BrowserWindow,
  WebContentsView,
  session,
  ipcMain,
  dialog,
} = require("electron");
const fs = require("node:fs"),
  path = require("node:path");
const { profile, address, check } = require("./core");
let win,
  file,
  state,
  active,
  settings = false,
  busy = false,
  timer,
  next = 0,
  note = "尚未执行";
const views = new Map(),
  results = new Map(),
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
function confirmChecks(auto) {
  const n = state.accounts.filter((a) => a.enabled).length;
  return (
    n > 0 &&
    dialog.showMessageBoxSync(win, {
      type: "question",
      buttons: ["取消", "确认"],
      defaultId: 0,
      cancelId: 0,
      message: `${auto ? "启用定时检查" : "立即检查"} ${n} 个账号？`,
      detail: `包括其他分页和搜索隐藏的勾选项。逐一访问首页，不保证续期。${auto ? `每轮结束 ${state.minutes} 分钟后再运行，重启后关闭。` : ""}`,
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
  apiInfo = null;
function stopApi() {
  gateway.stop();
  apiInfo = null;
  const old = apiWindow;
  apiWindow = null;
  if (old && !old.isDestroyed()) old.destroy();
  send();
}
async function startApi(arg) {
  if (apiInfo) throw Error("请先停止 API");
  const a = state.accounts.find((a) => a.id === state.current),
    port = Number(arg.port);
  const web = arg.mode === "web";
  if (web && (!a || new URL(state.home).origin !== "https://muse.ai"))
    throw Error("请先选中一个 Muse 账号");
  let browser;
  await gateway.start({
    localSecret: keyStore.get(),
    port,
    audit,
    accountId: web ? a.id : null,
    reserve,
    ready: () =>
      !web ||
      !!(
        browser &&
        !browser.isDestroyed() &&
        !browser.webContents.isLoadingMainFrame() &&
        browser.webContents.getURL().startsWith("https://muse.ai/")
      ),
    onPause: (code) => {
      note = `上游 ${code} · API 已暂停，请人工检查后重启`;
      if (apiInfo) apiInfo.paused = true;
      send();
    },
    upstream: arg.upstream,
    token: arg.token,
    chat: web
      ? (...args) => require("./webchat")(browser.webContents, ...args)
      : null,
  });
  try {
    if (web) {
      browser = apiWindow = new BrowserWindow({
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
    }
    apiInfo = {
      port,
      id: web ? a.id : null,
      label: web ? "网页 · " + a.name : "上游转发",
    };
    send();
    return true;
  } catch (e) {
    stopApi();
    throw e;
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
  win.webContents.send("state", {
    statistics,
    revision,
    ...state,
    persistentKey: keyStore.persistent,
    loaded: views.size,
    used: state.usage?.date === today() ? state.usage.count : 0,
    apiInfo,
    settings,
    busy,
    next,
    note,
    results: Object.fromEntries(results),
    url: w?.getURL() || state.home,
    loading: w?.isLoading(),
    back: w?.navigationHistory.canGoBack(),
    forward: w?.navigationHistory.canGoForward(),
  });
}
function layout() {
  if (!active) return;
  const [width, height] = win.getContentSize();
  active.setBounds({ x: 272, y: 68, width: width - 272, height: height - 68 });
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
function load(w) {
  w.loadURL(state.home).catch((e) => {
    if (e.code !== "ERR_ABORTED" && active?.webContents === w) {
      note = "加载失败：" + e.code;
      send();
    }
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
      for (const e of [
        "did-start-loading",
        "did-stop-loading",
        "did-navigate",
        "did-navigate-in-page",
      ])
        w.on(e, send);
      w.on("render-process-gone", () => {
        note = "页面进程退出，请刷新";
        send();
      });
      load(w);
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
}
function schedule() {
  clearTimeout(timer);
  next = 0;
  if (state.auto && state.accounts.some((a) => a.enabled) && !busy) {
    next = Date.now() + state.minutes * 60000;
    timer = setTimeout(batch, state.minutes * 60000);
  }
  send();
}
async function batch() {
  if (busy) return;
  const list = state.accounts.filter((a) => a.enabled);
  if (!list.length) {
    note = "请先勾选账号";
    send();
    return;
  }
  busy = true;
  batchControl = new AbortController();
  const { signal } = batchControl;
  schedule();
  let count = 0,
    ok = 0;
  try {
    for (const a of list) {
      note = `正在访问 ${++count}/${list.length}`;
      send();
      const r = await check(partition(a.id), state.home, signal);
      signal.throwIfAborted();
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
      if (count < list.length) {
        send();
        await require("node:timers/promises").setTimeout(2000, null, {
          signal,
        });
      }
    }
    note = `可访问 ${ok}/${count} · 不代表已登录`;
  } catch (e) {
    if (!signal.aborted) {
      state.auto = false;
      note = "批量检查异常，已暂停";
    }
  } finally {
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
  const row = state.accounts.find((a) => a.id === arg),
    w = active?.webContents;
  if (
    busy &&
    ["import", "remove", "add", "save", "toggle", "auto"].includes(op)
  )
    throw Error("请等待本次保活结束");
  switch (op) {
    case "halt":
      return halt("已停止定时、批量检查和本机 API");
    case "history":
      return audit.query(arg);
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
        dialog.showMessageBoxSync(win, {
          type: "warning",
          buttons: ["取消", "重置密钥"],
          defaultId: 0,
          cancelId: 0,
          message: "重置本机 API 密钥？",
          detail:
            "旧密钥将永久失效。请重新启动 API 并更新所有客户端。不会改变上游密钥或账号数据。",
        }) !== 1
      )
        return false;
      keyStore.reset();
      return true;
    }
    case "apiStop":
      return stopApi();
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
    case "switch":
      if (row) {
        state.current = row.id;
        settings = false;
        save();
        show();
      }
      return;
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
    case "auto":
      state.auto = !state.auto && confirmChecks(true);
      save();
      schedule();
      return;
    case "batch":
      if (!busy && confirmChecks(false)) return batch();
      send();
      return;
    case "remove": {
      if (row && apiInfo?.id === row.id) throw Error("请先停止此账号的 API");
      if (
        !row ||
        dialog.showMessageBoxSync(win, {
          type: "warning",
          buttons: ["取消", "移除"],
          cancelId: 0,
          defaultId: 0,
          message: `移除「${row.name}」并清除此账号的本地站点数据？`,
        }) !== 1
      )
        return;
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
      if (w) load(w);
      return;
    case "reload":
      if (w) w.isLoading() ? w.stop() : w.reload();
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
        width: 1280,
        height: 840,
        minWidth: 900,
        minHeight: 640,
        autoHideMenuBar: true,
        title: "Muse Desk",
        webPreferences: {
          ...prefs,
          preload: path.join(__dirname, "preload.js"),
        },
      });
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
