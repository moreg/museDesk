const http = require("node:http"),
  { randomBytes } = require("node:crypto"),
  protocol = require("./protocol");
const host = "127.0.0.1";
function gateway() {
  let server,
    key,
    working = false;
  function stop() {
    server?.close();
    server?.closeAllConnections();
    server = null;
    key = null;
  }
  async function start({
    port,
    audit,
    accountId,
    localSecret,
    chat,
    reserve = () => true,
    ready = () => true,
  }) {
    if (server) throw Error("请先停止 API");
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw Error("端口范围 1024–65535");
    if (typeof chat !== "function") throw Error("请绑定本机聊天窗口");
    const secret = localSecret ?? "md_" + randomBytes(24).toString("hex");
    if (!/^md_[a-f0-9]{48}$/.test(secret)) throw Error("无效本机密钥");

    const srv = http.createServer(async (req, res) => {
      let entry;
      const fail = (status, message) => {
        entry?.error(status === 502 ? "服务连接或生成异常" : message);
        if (res.headersSent) return res.destroy();
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message } }));
      };
      const { url, method, headers: h } = req;
      if (
        h.host !== host + ":" + port ||
        h.origin ||
        !(h.authorization === "Bearer " + secret || h["x-api-key"] === secret)
      )
        return fail(401, "仅支持本机客户端，请检查 API Key");
      const get = method === "GET",
        post = method === "POST";
      const models = get && url === "/v1/models";
      if (
        !models &&
        !(
          post &&
          ["/v1/chat/completions", "/v1/messages", "/v1/responses"].includes(
            url,
          )
        )
      )
        return fail(404, "未提供此接口");
      try {
        entry = audit?.begin(req, res, "web");
      } catch {
        return fail(503, "无法创建调用记录");
      }
      const ac = new AbortController(),
        signal = AbortSignal.any([ac.signal, AbortSignal.timeout(720000)]);
      res.on("close", () => ac.abort());
      let locked = false;
      try {
        const json = (x) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(x));
        };
        if (models)
          return json({
            object: "list",
            data: [{ id: "muse-web", object: "model", owned_by: "local" }],
          });
        if (working) return fail(409, "正在生成，请稍后重试");
        locked = working = true;
        let n = 0,
          parts = [];
        for await (const b of req) {
          if ((n += b.length) > 262144) return fail(413, "输入过长");
          parts.push(b);
        }
        let data;
        try {
          data = JSON.parse(Buffer.concat(parts));
        } catch {
          return fail(400, "无效 JSON");
        }
        let prompt;
        try {
          prompt = protocol.parse(url, data);
        } catch (e) {
          return fail(400, e.message);
        }
        if (!ready()) return fail(503, "请等待 Muse 网页加载并登录");
        if (signal.aborted || server !== srv) return fail(503, "服务已停止");
        if (!reserve()) return fail(429, "已达到本机每日 POST 上限");
        if (accountId) entry?.web(accountId);
        const reply = protocol.output(url, data.stream, res);
        await chat(prompt, signal, reply.emit);
        reply.finish();
      } catch (e) {
        fail(502, e.publicMessage || "未收到完整回复，请检查 API 窗口");
      } finally {
        if (locked) working = false;
      }
    });
    server = srv;
    try {
      await new Promise((ok, no) =>
        srv.once("error", no).listen(port, host, ok),
      );
      if (server !== srv) {
        srv.close();
        throw Error("已取消启动");
      }
      key = secret;
      return key;
    } catch (e) {
      server = null;
      throw e;
    }
  }
  return {
    start,
    stop,
    get key() {
      return key;
    },
  };
}
module.exports = gateway;
