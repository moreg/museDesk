function isQuotaFull(a) {
  const q = a?.quota;
  if (!q || !q.found || q.error) return false;
  if (q.weekly_used_pct == null) return false;
  if (Number(q.weekly_used_pct) < 98) return false;
  return !q.extra_left;
}

function createPool({
  strategy = "round-robin",
  cooldownMs = 5 * 60 * 1000,
} = {}) {
  const mode = strategy === "lowest-usage" ? "lowest-usage" : "round-robin";
  const cooldowns = new Map();
  let cursor = 0;
  let lastUsedId = null;

  function prune(now) {
    for (const [id, info] of cooldowns) {
      if (info.until <= now) cooldowns.delete(id);
    }
  }

  function classify(a, now) {
    if (a.warning) return { state: "warning", reason: a.warning };
    const cool = cooldowns.get(a.id);
    if (cool && cool.until > now) {
      return {
        state: "cooling",
        reason: cool.reason || "临时冷却",
        cooldownLeft: Math.ceil((cool.until - now) / 1000),
      };
    }
    if (isQuotaFull(a)) {
      return { state: "full", reason: "周额度已满" };
    }
    return { state: "ready", reason: "" };
  }

  function pick(accounts, excludeIds = new Set(), now = Date.now()) {
    prune(now);
    const list = (accounts || []).filter(Boolean);
    if (!list.length) {
      return { account: null, reason: "轮换池内没有更多可尝试的账号" };
    }
    const eligible = [];
    let cooling = 0;
    let full = 0;
    let warned = 0;
    let excluded = 0;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (excludeIds.has(a.id)) {
        excluded++;
        continue;
      }
      const info = classify(a, now);
      if (info.state === "ready") eligible.push({ a, index: i });
      else if (info.state === "cooling") cooling++;
      else if (info.state === "full") full++;
      else warned++;
    }
    if (!eligible.length) {
      if (excluded === list.length)
        return { account: null, reason: "轮换池内没有更多可尝试的账号" };
      if (cooling)
        return {
          account: null,
          reason: "轮换池内账号均在失败冷却中，请稍候或重置冷却",
        };
      if (full)
        return {
          account: null,
          reason: "轮换池内账号周额度均已接近上限",
        };
      if (warned)
        return {
          account: null,
          reason: "轮换池内账号均存在异常，请检查登录状态",
        };
      return { account: null, reason: "轮换池内暂无可用账号" };
    }

    const total = Math.max(1, list.length);
    const start = cursor % total;
    const orderFromCursor = (idx) => (idx - start + total) % total;

    let chosen;
    if (mode === "lowest-usage") {
      eligible.sort((x, y) => {
        const px =
          x.a.quota?.found && !x.a.quota.error && x.a.quota.weekly_used_pct != null
            ? Number(x.a.quota.weekly_used_pct)
            : 50;
        const py =
          y.a.quota?.found && !y.a.quota.error && y.a.quota.weekly_used_pct != null
            ? Number(y.a.quota.weekly_used_pct)
            : 50;
        if (px !== py) return px - py;
        return orderFromCursor(x.index) - orderFromCursor(y.index);
      });
      chosen = eligible[0];
    } else {
      eligible.sort(
        (x, y) => orderFromCursor(x.index) - orderFromCursor(y.index),
      );
      chosen = eligible[0];
    }

    cursor = (chosen.index + 1) % total;
    return { account: chosen.a, reason: "" };
  }

  function markSuccess(id) {
    cooldowns.delete(id);
    lastUsedId = id;
  }

  function markFailed(id, reason = "调用失败", now = Date.now()) {
    cooldowns.set(id, { until: now + cooldownMs, reason: String(reason || "调用失败") });
  }

  function clearCooldowns() {
    cooldowns.clear();
  }

  function snapshot(accounts, now = Date.now()) {
    prune(now);
    const items = (accounts || []).map((a) => {
      const c = classify(a, now);
      return {
        id: a.id,
        name: a.name,
        state: c.state,
        reason: c.reason,
        cooldownLeft: c.cooldownLeft || 0,
        weeklyPct:
          a.quota?.found && !a.quota.error && a.quota.weekly_used_pct != null
            ? Number(a.quota.weekly_used_pct)
            : null,
      };
    });
    return {
      strategy: mode,
      lastUsedId,
      readyCount: items.filter((i) => i.state === "ready").length,
      coolingCount: items.filter((i) => i.state === "cooling").length,
      totalCount: items.length,
      items,
    };
  }

  return {
    strategy: mode,
    pick,
    markSuccess,
    markFailed,
    clearCooldowns,
    snapshot,
  };
}

module.exports = { createPool, isQuotaFull };
