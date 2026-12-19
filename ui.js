const $ = (id) => document.getElementById(id);
let historyOpen = false,
  historyPage = 0,
  seq = 0;
let adding = false,
  prev;
async function run(op, arg) {
  $("error").textContent = "";
  try {
    await desk.run(op, arg);
  } catch (e) {
    $("error").textContent = e.message.split("Error: ").pop();
  }
}
const time = (t) => new Date(t).toLocaleTimeString("zh-CN");
document.querySelectorAll("[data-op]").forEach(
  (el) =>
    (el.onclick = () => {
      apiPage = false;
      historyOpen = false;
      adding = false;
      run(el.dataset.op);
    }),
);
$("new").onclick = () => {
  historyOpen = false;
  apiPage = false;
  adding = true;
  run("settings");
};
$("auto").onchange = () => run("auto");
$("site").onsubmit = (e) => {
  e.preventDefault();
  run("save", {
    home: $("home").value,
    minutes: $("minutes").value,
    limit: $("limit").value,
  });
};
$("add").onsubmit = (e) => {
  e.preventDefault();
  run("add", $("name").value);
};
let apiPage = false;
$("apiOpen").onclick = () => {
  historyOpen = false;
  adding = false;
  apiPage = true;
  run("settings");
};
$("mode").onchange = () => {
  $("remote").hidden = $("mode").value === "web";
  $("webTip").hidden = !$("remote").hidden;
};
$("apiForm").onsubmit = async (e) => {
  e.preventDefault();
  $("startApi").disabled = true;
  $("tip").textContent = "";
  await run("apiStart", {
    port: $("port").value,
    mode: $("mode").value,
    upstream: $("upstream").value,
    token: $("token").value,
  });
  $("token").value = "";
  $("startApi").disabled = false;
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
  try {
    if (await desk.run("resetKey"))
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
  if (!s.settings) {
    historyOpen = false;
    adding = false;
    apiPage = false;
  }
  $("history").hidden = !historyOpen;
  if (
    historyOpen &&
    (prev?.revision !== s.revision ||
      !prev?.settings ||
      !prev?.historyOpen ||
      prev?.accounts.length !== s.accounts.length)
  )
    loadHistory();
  $("api").hidden = !apiPage;
  $("apiOpen").textContent = s.apiInfo ? "API ●" : "API";
  $("apiStatus").textContent = s.apiInfo
    ? (s.apiInfo.paused ? "已暂停 · " : "运行中 · ") + s.apiInfo.label
    : "未启动 · 当前账号：" +
      (s.accounts.find((a) => a.id === s.current)?.name || "无");
  $("apiForm").hidden = !!s.apiInfo;
  $("resetKey").hidden = !!s.apiInfo;
  $("keyPolicy").textContent = s.persistentKey
    ? "本机密钥只生成一次，由系统加密保存。重启后不变，停止服务后可手动重置。"
    : "系统安全存储不可用，不会明文保存密钥。仅在本次应用运行期间复用。";
  $("running").hidden = !s.apiInfo;
  if (s.apiInfo) $("base").value = `http://127.0.0.1:${s.apiInfo.port}/v1`;
  const creating = !!s.home && (adding || (!s.settings && !s.current));
  $("config").hidden = historyOpen || apiPage || !s.settings || creating;
  $("create").hidden = !creating;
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
      $("name").focus();
    }
  }
  prev = { ...s, creating, historyOpen };
  $("cancel").hidden = !s.home;
  $("new").disabled = !s.home || s.busy;
  $("url").textContent = s.url || "尚未设置网址";
  $("back").disabled = !s.back;
  $("forward").disabled = !s.forward;
  $("reload").textContent = s.loading ? "×" : "↻";
  const n = s.accounts.filter((a) => a.enabled).length;
  $("count").textContent =
    `账号 ${s.accounts.length} · 勾选 ${n} · 已加载 ${s.loaded}/3`;
  $("import").disabled = s.busy;
  $("auto").checked = s.auto;
  $("auto").disabled = s.busy || (!n && !s.auto);
  $("batch").disabled = !n || s.busy;
  $("usage").textContent = `今日 API POST ${s.used}/${s.limit}`;
  $("note").textContent = s.note;
  $("next").textContent = s.next
    ? `下次访问 ${time(s.next)}`
    : `间隔 ${s.minutes} 分钟`;
  const list = $("list"),
    scroll = list.scrollTop;
  list.replaceChildren();
  const rows = s.accounts.filter((a) =>
    a.name.toLowerCase().includes($("search").value.trim().toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(rows.length / 40));
  page = Math.max(0, Math.min(page, pages - 1));
  $("page").textContent = `${page + 1}/${pages}`;
  $("before").disabled = page === 0;
  $("after").disabled = page === pages - 1;
  for (const a of rows.slice(page * 40, page * 40 + 40)) {
    const row = document.createElement("div"),
      r = s.results[a.id];
    row.className = "row" + (s.current === a.id ? " selected" : "");
    row.innerHTML =
      '<input type="checkbox" title="加入批量保活"><button><span></span><small></small></button><button title="移除账号">×</button>';
    const [check, open, del] = row.children;
    check.checked = a.enabled;
    check.disabled = del.disabled = s.busy;
    check.onchange = () => run("toggle", a.id);
    open.firstChild.textContent = a.name;
    open.lastChild.textContent = r
      ? `${time(r.time)} ${r.text}`
      : a.warning || "未检测";
    if (r?.ok) open.lastChild.className = "ok";
    const stat = s.statistics[a.id],
      hint = document.createElement("small");
    hint.textContent = `${stat?.busy ? "处理中 · " : s.apiInfo?.id === a.id ? "API 绑定 · " : ""}今日 ${stat?.today || 0} / 累计 ${stat?.total || 0}`;
    if (stat) {
      hint.title = `成功 ${stat.ok} · 失败或中断 ${stat.failed} · 平均 ${stat.avg ?? "—"} ms`;
      const last = document.createElement("small");
      last.textContent = "最近 " + new Date(stat.last).toLocaleString("zh-CN");
      open.append(last);
    }
    open.append(hint);
    open.title = a.id;
    open.onclick = () => run("switch", a.id);
    del.onclick = () => run("remove", a.id);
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
          ? "上游未提供"
          : id.startsWith("up_")
            ? "上游 " + id.slice(3, 13)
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
      const status = cell(
        r.status +
          " " +
          (r.code ?? "") +
          (r.detail && !r.detail.startsWith("HTTP ") ? " · " + r.detail : ""),
      );
      status.className =
        r.status === "成功" ? "ok" : r.status === "进行中" ? "pending" : "bad";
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
