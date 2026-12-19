const $ = (id) => document.getElementById(id);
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
      adding = false;
      run(el.dataset.op);
    }),
);
$("new").onclick = () => {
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
  $("tip").textContent = "已停止，旧密钥失效。";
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
    adding = false;
    apiPage = false;
  }
  $("api").hidden = !apiPage;
  $("apiOpen").textContent = s.apiInfo ? "API ●" : "API";
  $("apiStatus").textContent = s.apiInfo
    ? (s.apiInfo.paused ? "已暂停 · " : "运行中 · ") + s.apiInfo.label
    : "未启动 · 当前账号：" +
      (s.accounts.find((a) => a.id === s.current)?.name || "无");
  $("apiForm").hidden = !!s.apiInfo;
  $("running").hidden = !s.apiInfo;
  if (s.apiInfo) $("base").value = `http://127.0.0.1:${s.apiInfo.port}/v1`;
  const creating = !!s.home && (adding || (!s.settings && !s.current));
  $("config").hidden = apiPage || !s.settings || creating;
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
  prev = { ...s, creating };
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
    open.onclick = () => run("switch", a.id);
    del.onclick = () => run("remove", a.id);
    list.append(row);
  }
  list.scrollTop = scroll;
}
desk.listen(render);
run("ready");
