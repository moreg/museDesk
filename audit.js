const { DatabaseSync } = require("node:sqlite");
const { randomUUID, createHmac } = require("node:crypto");
const types = {
  "/v1/chat/completions": "对话",
  "/v1/messages": "消息",
  "/v1/responses": "Responses",
  "/v1/images/generations": "生图",
  "/v1/images/edits": "编辑图片",
  "/v1/images/tasks": "图片任务",
  "/v1/videos": "视频",
  "/v1/models": "模型列表",
};
function kind(url, method) {
  return types[url] || (method === "GET" ? "查询或下载" : "其他");
}
const totals = `count(*) total,coalesce(sum(status='成功'),0) ok,coalesce(sum(status IN ('失败','中断')),0) failed,coalesce(sum(status='进行中'),0) busy,round(avg(ms)) avg,max(started) last`;
function audit(file, notify = () => {}) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY,started INTEGER,day TEXT,account TEXT,kind TEXT,method TEXT,status TEXT,code INTEGER,ms INTEGER,detail TEXT);
 CREATE INDEX IF NOT EXISTS calls_time ON calls(started DESC);
 CREATE INDEX IF NOT EXISTS calls_account ON calls(account,started DESC);
 CREATE INDEX IF NOT EXISTS calls_day ON calls(day,started DESC);
 CREATE TABLE IF NOT EXISTS salt(value BLOB);
 INSERT INTO salt SELECT randomblob(32) WHERE NOT EXISTS (SELECT 1 FROM salt);
 UPDATE calls SET status='中断',detail='程序退出或异常中断' WHERE status='进行中'`);
  const salt = db.prepare("SELECT value FROM salt").get().value;
  const insert = db.prepare(
    `INSERT INTO calls VALUES(?,?,?,?,?,?,'进行中',NULL,NULL,'')`,
  );
  const update = db.prepare(
    "UPDATE calls SET account=?,status=?,code=?,ms=?,detail=? WHERE id=?",
  );
  function begin(req, res, mode) {
    const id = "req_" + randomUUID(),
      started = Date.now(),
      day = new Date(started).toLocaleDateString("sv-SE");
    let account = mode === "web" ? "local" : "unknown",
      detail = "",
      done = false;
    insert.run(
      id,
      started,
      day,
      account,
      kind(req.url, req.method),
      req.method,
    );
    res.setHeader("X-Muse-Request-ID", id);
    notify();
    function bind(value) {
      if (done || res.headersSent) return;
      account = value;
      res.setHeader("X-Muse-Account-ID", account);
      db.prepare("UPDATE calls SET account=? WHERE id=?").run(account, id);
      notify();
    }
    function end() {
      if (done) return;
      done = true;
      const code = res.headersSent ? res.statusCode : null;
      const status = !res.writableFinished
        ? "中断"
        : detail || code >= 400
          ? "失败"
          : "成功";
      try {
        update.run(
          account,
          status,
          code,
          Math.max(0, Date.now() - started),
          detail ||
            (status === "中断"
              ? "连接提前关闭"
              : status === "失败"
                ? `HTTP ${code}`
                : ""),
          id,
        );
        notify();
      } catch {
        notify("调用记录写入失败，请检查磁盘空间");
      }
    }
    res.once("finish", end);
    res.once("close", end);
    return {
      web: (id) => bind(id),
      upstream: (raw) => {
        if (raw && raw.length <= 256)
          bind(
            "up_" +
              createHmac("sha256", salt).update(raw).digest("hex").slice(0, 20),
          );
      },
      error: (label) => {
        detail = label;
      },
    };
  }
  function filter(f = {}) {
    const clauses = [],
      params = [];
    for (const key of ["account", "day", "kind", "status", "id"])
      if (f[key]) {
        clauses.push(key + "=?");
        params.push(String(f[key]));
      }
    return {
      where: clauses.length ? " WHERE " + clauses.join(" AND ") : "",
      params,
    };
  }
  function query(f = {}) {
    const { where, params } = filter(f);
    const summary = db
      .prepare(`SELECT ${totals} FROM calls${where}`)
      .get(...params);
    const page = Math.min(
      Math.max(0, Math.floor(Number(f.page) || 0)),
      Math.max(0, Math.ceil(summary.total / 30) - 1),
    );
    const rows = db
      .prepare(
        `SELECT * FROM calls${where} ORDER BY started DESC,rowid DESC LIMIT 30 OFFSET ?`,
      )
      .all(...params, page * 30);
    const accounts = db
      .prepare("SELECT DISTINCT account FROM calls ORDER BY account")
      .all()
      .map((a) => a.account);
    return {
      summary,
      page,
      rows,
      accounts,
      kinds: [...Object.values(types), "查询或下载"],
    };
  }
  function stats(day) {
    return Object.fromEntries(
      db
        .prepare(
          `SELECT account,${totals},sum(day=?) today FROM calls WHERE method='POST' GROUP BY account`,
        )
        .all(day)
        .map((s) => [s.account, s]),
    );
  }
  function csv(f) {
    const { where, params } = filter(f);
    const quote = (x) => '"' + String(x ?? "").replaceAll('"', '""') + '"';
    const lines = [
      "请求ID,本地时间,账号编号,方法,类型,状态,HTTP,耗时毫秒,说明",
    ];
    for (const r of db
      .prepare(`SELECT * FROM calls${where} ORDER BY started DESC,rowid DESC`)
      .iterate(...params))
      lines.push(
        [
          r.id,
          new Date(r.started).toLocaleString("sv-SE"),
          r.account,
          r.method,
          r.kind,
          r.status,
          r.code,
          r.ms,
          r.detail,
        ]
          .map(quote)
          .join(","),
      );
    return "\ufeff" + lines.join("\r\n");
  }
  return { begin, query, stats, csv, close: () => db.close() };
}
module.exports = audit;
