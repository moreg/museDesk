const { randomUUID } = require("node:crypto");
const MiB = 1024 * 1024;
const routes = ["/v1/images/generations", "/v1/images/edits", "/v1/videos"];
function format(b) {
  if (b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a")
    return "image/png";
  if (b.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (
    b.toString("ascii", 0, 4) === "RIFF" &&
    b.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  if (
    b.toString("ascii", 4, 8) === "ftyp" &&
    /^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash)/.test(b.toString("ascii", 8, 12))
  )
    return "video/mp4";
  if (
    b.subarray(0, 4).toString("hex") === "1a45dfa3" &&
    b.subarray(0, 256).includes("webm")
  )
    return "video/webm";
}
async function parse(url, contentType, body) {
  const video = url === routes[2],
    edit = url === routes[1];
  let x;
  try {
    if (/^multipart\/form-data/i.test(contentType)) {
      const form = await new Response(body, {
        headers: { "content-type": contentType },
      }).formData();
      x = Object.fromEntries(form);
      if (
        form.getAll("image").length + form.getAll("input_reference").length >
        1
      )
        throw Error();
    } else x = JSON.parse(body);
  } catch {
    throw Error("请提交 JSON 或 multipart 表单，最多一张参考图");
  }
  if (
    !x ||
    typeof x.prompt !== "string" ||
    !x.prompt.trim() ||
    x.prompt.length > 12000
  )
    throw Error("请输入 1–12000 字的 prompt");
  const model = video ? "muse-video" : "muse-image";
  if (x.model && x.model !== model) throw Error("模型请填 " + model);
  if (
    x.mask ||
    x.images ||
    x["image[]"] ||
    (x.n != null && Number(x.n) !== 1) ||
    x.stream === true
  )
    throw Error("仅支持单张参考图，不支持蒙版、批量或流式输出");
  const response = x.response_format ?? "b64_json";
  if (!video && !["b64_json", "url"].includes(response))
    throw Error("response_format 应为 b64_json 或 url");
  const size = x.size ?? x.aspect_ratio ?? "auto";
  if (
    typeof size !== "string" ||
    !/^(auto|[1-9]\d{0,3}[x:][1-9]\d{0,3})$/.test(size)
  )
    throw Error("尺寸格式示例 1024x1024 或 16:9");
  const seconds = Number(x.seconds ?? x.duration ?? 8);
  if (video && (!Number.isInteger(seconds) || seconds < 4 || seconds > 30))
    throw Error("时长应为 4–30 秒");
  const source = x.image ?? x.input_reference;
  let image;
  if (edit && !source) throw Error("编辑需要 image 文件或 Base64 图片");
  if (source != null) {
    if ((!edit && !video) || (x.image && x.input_reference))
      throw Error("参考图请使用编辑或视频接口，每次一张");
    let bytes;
    if (typeof source === "string") {
      const raw = source.replace(/^data:image\/(png|jpeg|webp);base64,/i, "");
      if (!/^[a-z0-9+/]+={0,2}$/i.test(raw))
        throw Error("不接受外部 URL 或路径");
      bytes = Buffer.from(raw, "base64");
    } else if (source instanceof Blob)
      bytes = Buffer.from(await source.arrayBuffer());
    else throw Error("图片格式不正确");
    const mime = format(bytes);
    if (!mime?.startsWith("image/") || bytes.length > 10 * MiB)
      throw Error("参考图限 10 MiB 以内的 PNG、JPEG 或 WebP");
    image = { mime, data: bytes.toString("base64") };
  }
  const instruction = video
    ? `请生成一段 ${seconds} 秒的视频${image ? "，使用所附图片作为首帧" : ""}`
    : edit
      ? "请编辑所附图片并返回一张修改后的图片"
      : "请生成并返回一张图片";
  return {
    model,
    video,
    seconds,
    size,
    image,
    response,
    prompt: `${instruction}${size === "auto" ? "" : "，尺寸或画幅 " + size}。\n${x.prompt.trim()}`,
  };
}
function store(port) {
  const items = new Map(),
    base = `http://127.0.0.1:${port}/v1`;
  const ttl = 30 * 60 * 1000;
  function prune() {
    for (const [id, t] of items) if (t.expires < Date.now()) items.delete(id);
  }
  const timer = setInterval(prune, 60000);
  timer.unref();
  function create(video, accountId = null) {
    prune();
    while (items.size >= 16) items.delete(items.keys().next().value);
    const id = (video ? "video_" : "img_") + randomUUID(),
      item = {
        id,
        accountId,
        created_at: Math.floor(Date.now() / 1000),
        status: "in_progress",
        expires: Infinity,
      };
    items.set(id, item);
    return item;
  }
  function complete(item, bytes, video) {
    const mime = format(bytes);
    if (
      !mime?.startsWith(video ? "video/" : "image/") ||
      bytes.length > (video ? 96 : 20) * MiB
    )
      throw Error("invalid media");
    let total = bytes.length;
    for (const [id, t] of [...items].reverse()) {
      if (t === item || !t.bytes) continue;
      if (total + t.bytes.length > 192 * MiB) items.delete(id);
      else total += t.bytes.length;
    }
    Object.assign(item, {
      bytes,
      mime,
      status: "completed",
      expires: Date.now() + ttl,
    });
  }
  function describe(t) {
    return {
      object: "video",
      id: t.id,
      model: "muse-video",
      status: t.status,
      created_at: t.created_at,
      ...(t.bytes
        ? { content_type: t.mime, url: `${base}/videos/${t.id}/content` }
        : {}),
      ...(t.error ? { error: { message: t.error } } : {}),
    };
  }
  function serve(id, content, req, res, json, fail) {
    prune();
    const t = items.get(id);
    if (!t) return fail(404, "媒体不存在或已过期");
    if (!content) return json(describe(t));
    if (!t.bytes) return fail(409, "媒体尚不可用");
    const b = t.bytes;
    let start = 0,
      end = b.length - 1;
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!m || (!m[1] && !m[2])) return fail(416, "无效范围");
      if (m[1]) {
        start = Number(m[1]);
        if (m[2]) end = Math.min(end, Number(m[2]));
      } else start = Math.max(0, b.length - Number(m[2]));
      if (start > end) {
        res.setHeader("Content-Range", `bytes */${b.length}`);
        return fail(416, "超出范围");
      }
      res.statusCode = 206;
      res.setHeader("Content-Range", `bytes ${start}-${end}/${b.length}`);
    }
    res.setHeader("Content-Type", t.mime);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Length", end - start + 1);
    res.end(b.subarray(start, end + 1));
  }
  return {
    create,
    complete,
    describe,
    serve,
    accountOf(id) {
      prune();
      return items.get(id)?.accountId || null;
    },
    clear() {
      clearInterval(timer);
      items.clear();
    },
    image(bytes, mode, accountId = null) {
      const t = mode === "url" ? create(false, accountId) : {};
      complete(t, bytes, false);
      return {
        created: Math.floor(Date.now() / 1000),
        content_type: t.mime,
        data: [
          mode === "url"
            ? { url: `${base}/media/${t.id}` }
            : { b64_json: bytes.toString("base64") },
        ],
      };
    },
    fail(t, reason) {
      t.status = "failed";
      t.error =
        (typeof reason === "string" && reason.trim()) ||
        "未取得视频，请检查专用窗口，避免重复提交";
      t.expires = Date.now() + ttl;
    },
  };
}
module.exports = { routes, parse, store, format };
