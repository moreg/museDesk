const http = require("node:http"),
  { randomBytes } = require("node:crypto"),
  protocol = require("./protocol");
const media = require("./media");
const host = "127.0.0.1";
function gateway() {
  let cleanup,
    server,
    key,
    working = false;
  function stop() {
    cleanup?.();
    cleanup = null;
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
    generate,
    reserve = () => true,
    ready = () => true,
    acquire,
    hasMedia,
    maxAttempts = 3,
  }) {
    if (server) throw Error("请先停止 API");
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw Error("端口范围 1024–65535");
    if (typeof chat !== "function" && typeof acquire !== "function")
      throw Error("请绑定本机聊天窗口");
    const secret = localSecret ?? "md_" + randomBytes(24).toString("hex");
    if (!/^md_[a-f0-9]{48}$/.test(secret)) throw Error("无效本机密钥");
    const supportsMedia = hasMedia ?? Boolean(generate);
    const pickSlot =
      acquire ||
      (async (_signal, tried) => {
        if (tried.size) return { error: null };
        if (!ready()) return { error: "请等待 Muse 网页加载并登录" };
        return {
          accountId,
          chat,
          generate,
          succeed() {},
          fail() {},
        };
      });

    const cache = media.store(port),
      lifetime = new AbortController();
    cleanup = () => {
      lifetime.abort();
      cache.clear();
    };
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
      const submit = supportsMedia && post && media.routes.includes(url);
      const lookup =
        supportsMedia &&
        (get || method === "HEAD") &&
        /^\/v1\/(?:videos\/(video_[a-f0-9-]{36})(\/content)?|media\/(img_[a-f0-9-]{36}))$/.exec(
          url,
        );
      const models = get && url === "/v1/models";
      if (
        !models &&
        !submit &&
        !lookup &&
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
        signal = AbortSignal.any([
          ac.signal,
          lifetime.signal,
          AbortSignal.timeout(720000),
        ]);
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
            data: (supportsMedia
              ? ["muse-web", "muse-image", "muse-video"]
              : ["muse-web"]
            ).map((id) => ({ id, object: "model", owned_by: "local" })),
          });
        if (lookup) {
          const itemId = lookup[1] || lookup[3];
          const owner = cache.accountOf(itemId) || accountId;
          if (owner) entry?.web(owner);
          return cache.serve(
            itemId,
            lookup[2] || lookup[3],
            req,
            res,
            json,
            fail,
          );
        }
        if (working) return fail(409, "正在生成，请稍后重试");
        locked = working = true;
        let n = 0,
          parts = [];
        for await (const b of req) {
          if ((n += b.length) > (submit ? 15 * 1024 * 1024 : 262144))
            return fail(413, "输入过长");
          parts.push(b);
        }
        if (submit) {
          let job;
          try {
            job = await media.parse(
              url,
              h["content-type"] || "",
              Buffer.concat(parts),
            );
          } catch (e) {
            return fail(400, e.message);
          }
          const tried = new Set();
          let reserved = false;
          let lastErr = null;
          for (let attempt = 0; attempt < maxAttempts; attempt++) {
            if (signal.aborted || server !== srv)
              return fail(503, "服务已停止");
            const slot = await pickSlot(signal, tried);
            if (!slot || !slot.generate) {
              if (lastErr) throw lastErr;
              return fail(
                503,
                slot?.error || "请等待 Muse 网页加载并登录",
              );
            }
            if (!reserved) {
              if (!reserve()) return fail(429, "已达到本机每日 POST 上限");
              reserved = true;
            }
            if (slot.accountId) {
              tried.add(slot.accountId);
              entry?.web(slot.accountId);
            }
            if (job.video) {
              const task = cache.create(true, slot.accountId || null);
              const taskSignal = AbortSignal.any([
                lifetime.signal,
                AbortSignal.timeout(720000),
              ]);
              locked = false;
              Promise.resolve()
                .then(() => slot.generate(job, taskSignal))
                .then((bytes) => {
                  cache.complete(task, bytes, true);
                  slot.succeed?.();
                })
                .catch((e) => {
                  slot.fail?.(e);
                  cache.fail(task, e?.publicMessage || e?.message);
                })
                .finally(() => {
                  working = false;
                });
              res.statusCode = 202;
              return json(cache.describe(task));
            }
            try {
              const bytes = await slot.generate(job, signal);
              slot.succeed?.();
              return json(
                cache.image(bytes, job.response, slot.accountId || null),
              );
            } catch (e) {
              lastErr = e;
              slot.fail?.(e);
              if (
                signal.aborted || server !== srv || res.headersSent ||
                !acquire || !e.retrySafe
              ) throw e;
            }
          }
          if (lastErr) throw lastErr;
          return fail(503, "没有可用的 API 账号");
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
        const tried = new Set();
        let reserved = false;
        let lastErr = null;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          if (signal.aborted || server !== srv)
            return fail(503, "服务已停止");
          const slot = await pickSlot(signal, tried);
          if (!slot || !slot.chat) {
            if (lastErr) throw lastErr;
            return fail(503, slot?.error || "请等待 Muse 网页加载并登录");
          }
          if (!reserved) {
            if (!reserve()) return fail(429, "已达到本机每日 POST 上限");
            reserved = true;
          }
          if (slot.accountId) {
            tried.add(slot.accountId);
            entry?.web(slot.accountId);
          }
          const reply = protocol.output(url, data.stream, res);
          try {
            await slot.chat(prompt, signal, reply.emit);
            reply.finish();
            slot.succeed?.();
            return;
          } catch (e) {
            lastErr = e;
            slot.fail?.(e);
            if (signal.aborted || server !== srv || res.headersSent || !acquire || !e.retrySafe)
              throw e;
          }
        }
        if (lastErr) throw lastErr;
        return fail(503, "没有可用的 API 账号");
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
      cache.clear();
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
