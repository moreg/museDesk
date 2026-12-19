const { randomUUID } = require("node:crypto");
const model = "muse-web";
function parse(url, data) {
  const bad = () => {
    throw Error("仅支持 muse-web 纯文本对话，不支持工具、附件或引用旧响应 ID");
  };
  if (
    data?.model !== model ||
    data.tools?.length ||
    data.previous_response_id ||
    data.functions ||
    data.tool_choice ||
    (data.stream != null && typeof data.stream !== "boolean")
  )
    bad();
  function text(value) {
    if (typeof value === "string") return value;
    if (!Array.isArray(value)) bad();
    return value
      .map((p) => {
        if (
          !["text", "input_text", "output_text"].includes(p?.type) ||
          typeof p.text !== "string"
        )
          bad();
        return p.text;
      })
      .join("\n");
  }
  const responses = url === "/v1/responses",
    input = responses ? data.input : data.messages;
  const messages =
    responses && typeof input === "string"
      ? [{ role: "user", content: input }]
      : input;
  if (!Array.isArray(messages) || messages.at(-1)?.role !== "user") bad();
  const turns = [];
  const system = responses ? data.instructions : data.system;
  if (system) turns.push(["system", text(system)]);
  for (const m of messages) {
    if (
      !["system", "developer", "assistant", "user"].includes(m?.role) ||
      m.tool_calls ||
      (m.type && m.type !== "message")
    )
      bad();
    turns.push([m.role, text(m.content)]);
  }
  if (!turns.at(-1)[1].trim()) bad();
  return turns.length === 1
    ? turns[0][1]
    : turns.map(([r, t]) => `${r}: ${t}`).join("\n\n");
}
function output(url, stream, res) {
  const anthropic = url === "/v1/messages",
    responses = url === "/v1/responses";
  const id =
      (anthropic ? "msg_" : responses ? "resp_" : "chatcmpl-") + randomUUID(),
    mid = "msg_" + randomUUID(),
    created = Math.floor(Date.now() / 1000);
  let value = "",
    seq = 0;
  function event(name, payload) {
    if (!res.headersSent)
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
      });
    if (name) res.write(`event: ${name}\n`);
    res.write(
      "data: " +
        JSON.stringify(
          name
            ? {
                type: name,
                ...(responses ? { sequence_number: seq++ } : {}),
                ...payload,
              }
            : payload,
        ) +
        "\n\n",
    );
  }
  const block = () => ({ type: "text", text: value });
  const message = (done) => ({
    id,
    type: "message",
    role: "assistant",
    model,
    content: done ? [block()] : [],
    stop_reason: done ? "end_turn" : null,
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  });
  const part = () => ({ type: "output_text", text: value, annotations: [] });
  const item = (done) => ({
    id: mid,
    type: "message",
    role: "assistant",
    status: done ? "completed" : "in_progress",
    content: done ? [part()] : [],
  });
  const response = (done) => ({
    id,
    object: "response",
    model,
    created_at: created,
    status: done ? "completed" : "in_progress",
    output: done ? [item(true)] : [],
    error: null,
  });
  const pos = { item_id: mid, output_index: 0, content_index: 0 };
  const chunk = (delta, finish_reason = null) =>
    event(null, {
      id,
      created,
      model,
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta, finish_reason }],
    });
  function emit(t) {
    if (!t) return;
    if (stream) {
      if (anthropic) {
        if (!value) {
          event("message_start", { message: message(false) });
          event("content_block_start", { index: 0, content_block: block() });
        }
        event("content_block_delta", {
          index: 0,
          delta: { type: "text_delta", text: t },
        });
      } else if (responses) {
        if (!value) {
          event("response.created", { response: response(false) });
          event("response.in_progress", { response: response(false) });
          event("response.output_item.added", {
            output_index: 0,
            item: item(false),
          });
          event("response.content_part.added", { ...pos, part: part() });
        }
        event("response.output_text.delta", { ...pos, delta: t });
      } else chunk(value ? { content: t } : { role: "assistant", content: t });
    }
    value += t;
  }
  function finish() {
    if (!value) throw Error("empty response");
    if (!stream) {
      res.setHeader("Content-Type", "application/json");
      return res.end(
        JSON.stringify(
          anthropic
            ? message(true)
            : responses
              ? response(true)
              : {
                  id,
                  created,
                  model,
                  object: "chat.completion",
                  choices: [
                    {
                      index: 0,
                      message: { role: "assistant", content: value },
                      finish_reason: "stop",
                    },
                  ],
                },
        ),
      );
    }
    if (anthropic) {
      event("content_block_stop", { index: 0 });
      event("message_delta", {
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: { output_tokens: 0 },
      });
      event("message_stop", {});
    } else if (responses) {
      event("response.output_text.done", { ...pos, text: value });
      event("response.content_part.done", { ...pos, part: part() });
      event("response.output_item.done", { output_index: 0, item: item(true) });
      event("response.completed", { response: response(true) });
    } else {
      chunk({}, "stop");
      res.write("data: [DONE]\n\n");
    }
    res.end();
  }
  return { emit, finish };
}
module.exports = { parse, output };
