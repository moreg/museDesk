const http = require("node:http"),
  { randomBytes, randomUUID } = require("node:crypto"),
  { pipeline } = require("node:stream/promises");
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
    upstream,
    token,
    chat,
    reserve = () => true,
    ready = () => true,
    onPause = () => {},
  }) {
    if (server) throw Error("请先停止 API");
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw Error("端口范围 1024–65535");
    if (!chat) {
      const u = new URL(upstream);
      if (
        (u.protocol !== "https:" &&
          !(u.protocol === "http:" && u.hostname === host)) ||
        u.username ||
        u.password ||
        u.search ||
        u.hash ||
        !token?.trim() ||
        (u.hostname === host && +u.port === port)
      )
        throw Error("请检查上游地址和密钥，不能转发给自己");
      upstream = u.href.replace(/\/+$/, "").replace(/\/v1$/, "");
    }
    const secret = localSecret ?? "md_" + randomBytes(24).toString("hex");
    if (!/^md_[a-f0-9]{48}$/.test(secret)) throw Error("无效本机密钥");
    let paused = false;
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
        !(post && url === "/v1/chat/completions") &&
        (chat ||
          !(
            (post &&
              /^\/v1\/(responses|messages|images\/(generations|edits|tasks)|videos)$/.test(
                url,
              )) ||
            (get &&
              /^\/v1\/(videos\/[\w-]+(\/content)?|images\/tasks\/[\w-]+|media\/[\w-]+\.[\w]+)$/.test(
                url,
              ))
          ))
      )
        return fail(404, "当前模式不提供此接口");
      try {
        entry = audit?.begin(req, res, chat ? "web" : "proxy");
      } catch {
        return fail(503, "无法创建调用记录");
      }
      if (paused) return fail(503, "上游鉴权异常或限流，请人工确认后重启服务");
      const ac = new AbortController(),
        signal = AbortSignal.any([ac.signal, AbortSignal.timeout(720000)]);
      res.on("close", () => ac.abort());
      let locked = false;
      try {
        if (!chat) {
          const headers = { Authorization: "Bearer " + token.trim() };
          for (const k of [
            "content-type",
            "accept",
            "range",
            "anthropic-version",
            "idempotency-key",
          ])
            if (h[k]) headers[k] = h[k];
          if (post && !reserve()) return fail(429, "已达到本机每日 POST 上限");
          const resp = await fetch(upstream + url, {
            method,
            headers,
            body: post ? req : undefined,
            duplex: "half",
            signal,
            redirect: "error",
          });
          entry?.upstream(resp.headers.get("x-muse-account-id"));
          for (const k of [
            "content-type",
            "content-range",
            "accept-ranges",
            "retry-after",
          ])
            if (resp.headers.has(k)) res.setHeader(k, resp.headers.get(k));
          if ([401, 403, 429].includes(resp.status) && server === srv) {
            paused = true;
            onPause(resp.status);
          }
          res.writeHead(resp.status);
          if (resp.body) await pipeline(resp.body, res);
          else res.end();
          return;
        }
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
        if (
          data?.model !== "muse-web" ||
          !Array.isArray(data.messages) ||
          data.messages.at(-1)?.role !== "user" ||
          data.tools ||
          data.messages.some(
            (m) =>
              !["user", "system", "assistant", "developer"].includes(m?.role) ||
              typeof m.content !== "string",
          )
        )
          return fail(400, "仅支持 muse-web 文本消息，最后一条需为 user");
        const prompt =
          data.messages.length === 1
            ? data.messages[0].content
            : data.messages.map((m) => `${m.role}: ${m.content}`).join("\n\n");
        if (!prompt.trim()) return fail(400, "消息为空");
        const meta = {
          id: "chatcmpl-" + randomUUID(),
          created: Math.floor(Date.now() / 1000),
          model: "muse-web",
        };
        function chunk(delta, finish_reason = null) {
          if (!res.headersSent)
            res.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
            });
          res.write(
            "data: " +
              JSON.stringify({
                ...meta,
                object: "chat.completion.chunk",
                choices: [{ index: 0, delta, finish_reason }],
              }) +
              "\n\n",
          );
        }
        let content = "";
        if (!ready()) return fail(503, "请等待网页加载完成并确认已登录");
        if (!reserve()) return fail(429, "已达到本机每日 POST 上限");
        if (accountId) entry?.web(accountId);
        await chat(prompt, signal, (text) => {
          if (data.stream)
            chunk(
              content
                ? { content: text }
                : { role: "assistant", content: text },
            );
          content += text;
        });
        if (!content) return fail(502, "网页未返回文本");
        if (data.stream) {
          chunk({}, "stop");
          res.end("data: [DONE]\n\n");
        } else
          json({
            ...meta,
            object: "chat.completion",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content },
                finish_reason: "stop",
              },
            ],
          });
      } catch (e) {
        fail(
          502,
          chat
            ? e.publicMessage || "网页连接中断，请检查 API 窗口"
            : "上游连接失败或超时",
        );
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
