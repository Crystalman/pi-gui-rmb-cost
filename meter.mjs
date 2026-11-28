import { createHash, randomUUID } from "node:crypto";
import {
  billableModel, isDirectDeepSeek, money, nextTariffChange, priceCall,
  rateAt, rateLabel, readBuckets, tariffAt,
} from "./pricing.mjs";
import { BalanceService } from "./store.mjs";

const FALLBACK_NOTICE = "Pi-gui 自动标题、未上报用量的尝试及外部工具调用不参与线程估算。";
const kinds = { chat: "对话", compaction: "上下文压缩", branch_summary: "分支摘要", cache_warm: "缓存预热" };

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function addTokens(target, tokens) {
  for (const bucket of ["miss", "hit", "output"]) target[bucket] += tokens[bucket];
}

function emptyTokens() {
  return { miss: 0, hit: 0, output: 0 };
}

function receiptIdentifier(message) {
  const identity = message.responseId
    ? [message.provider, message.responseId]
    : [message.provider, message.model, message.timestamp];
  return "reply:" + hash(JSON.stringify(identity));
}

function safeModel(ctx, provider, id) {
  if (!provider || !id) return null;
  if (ctx.model?.provider === provider && ctx.model.id === id) return ctx.model;
  return ctx.modelRegistry.find(provider, id) ?? null;
}

function labelModel(model) {
  return model ? `${model.provider}/${model.id}` : "尚未选择";
}

export function summarizeSession(receipts, prices, holidaySets) {
  let total = 0n;
  let billed = 0;
  let approximate = 0;
  let pending = 0;
  const groups = new Map();
  const pendingReasons = new Map();
  const latest = receipts.toSorted((a, b) => b.endAt - a.endAt).map((row) => {
    const fee = priceCall(row, prices, holidaySets);
    if (fee.pending) {
      pending++;
      pendingReasons.set(fee.pending, (pendingReasons.get(fee.pending) ?? 0) + 1);
    } else {
      total += fee.amount;
      billed++;
      if (fee.approximate) approximate++;
      const key = row.model + ":" + fee.tier;
      const group = groups.get(key) ?? {
        model: row.model, tier: fee.tier, calls: 0, estimate: 0,
        tokens: emptyTokens(), parts: { miss: 0n, hit: 0n, output: 0n },
      };
      group.calls++;
      if (fee.approximate) group.estimate++;
      addTokens(group.tokens, row.tokens);
      for (const key of Object.keys(group.parts)) group.parts[key] += fee.parts[key];
      groups.set(key, group);
    }
    return {
      when: row.endAt, label: kinds[row.kind] ?? row.kind, model: row.model ?? row.rawModel ?? "未知",
      tier: fee.tier ?? null, amount: fee.amount === undefined ? null : money(fee.amount),
      tokens: row.tokens ?? null, pending: fee.pending ?? null, approximate: fee.approximate ?? false,
    };
  }).slice(0, 20);

  return {
    total: money(total), billed, approximate, pending,
    pendingReasons: [...pendingReasons].map(([reason, count]) => ({ reason, count })),
    latest, groups: [...groups.values()].map((group) => ({
      ...group,
      total: money(Object.values(group.parts).reduce((a, b) => a + b, 0n)),
      parts: Object.fromEntries(Object.entries(group.parts).map(([bucket, amount]) => [bucket, money(amount)])),
    })),
  };
}

export class Meter {
  constructor({ store, pricing, clock = Date.now, balance }) {
    Object.assign(this, { store, pricing, clock });
    this.listeners = new Set();
    this.auxiliary = new Map();
    this.seen = new Set();
    this.balance = balance ?? new BalanceService({ clock, onChange: () => this.publish() });
  }

  start(ctx) {
    this.ctx = ctx;
    this.session = ctx.sessionManager.getSessionId();
    this.entryOffset = ctx.sessionManager.getEntries().length;
    this.select(ctx.model, ctx);
    void this.refreshPrices();
    this.tick = setInterval(() => {
      this.guard(() => this.scan(ctx));
      if (this.listeners.size > 0) this.publish();
    }, 5_000);
    this.tick.unref();
    this.priceTick = setInterval(() => void this.refreshPrices(), 6 * 60 * 60_000);
    this.priceTick.unref();
  }

  select(model, ctx) {
    this.model = model;
    this.balance.select(model, ctx.modelRegistry);
    if (this.listeners.size && this.balance.snapshot.state === "idle") void this.balance.refresh();
    this.publish();
  }

  async refreshPrices(force = false) {
    try {
      await this.pricing.refresh(force);
    } catch {
      this.storageError = true;
    }
    this.publish();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  guard(fn) {
    try {
      return fn();
    } catch {
      this.storageError = true;
      this.publish();
    }
  }

  publish() {
    if (this.disposed || this.listeners.size === 0) return;
    let state;
    try {
      state = this.snapshot();
    } catch {
      state = this.empty("无法读取本地费用账本");
    }
    for (const fn of this.listeners) {
      try { fn(state); } catch { /* A disconnected view must not affect a request. */ }
    }
  }

  empty(error) {
    return {
      installedAt: this.store.installedAt, summary: summarizeSession([], { versions: [] }, new Map()),
      model: { label: labelModel(this.model), direct: false, tier: null, next: null, rates: null },
      pricing: { checkedAt: null, verifiedAt: null, error: null, nextEffective: null },
      balance: this.balance.snapshot, busy: false, error, notice: FALLBACK_NOTICE,
    };
  }

  snapshot() {
    if (!this.session) return this.empty(null);
    const time = this.clock();
    const prices = this.pricing.snapshot();
    const holidays = this.pricing.holidaySets();
    const active = rateAt(prices.versions, time);
    const canonical = billableModel(this.model?.id);
    const direct = isDirectDeepSeek(this.model?.baseUrl) && this.model?.api === "openai-completions";
    const tier = direct && active ? tariffAt(time, active.windows, holidays) : null;
    const displayRates = canonical && active?.rates[canonical] ? {
      peak: Object.fromEntries(Object.entries(active.rates[canonical].peak).map(([key, value]) => [key, rateLabel(value)])),
      valley: Object.fromEntries(Object.entries(active.rates[canonical].valley).map(([key, value]) => [key, rateLabel(value)])),
    } : null;
    const nextEffective = prices.versions.find((card) => card.effectiveAt > time)?.effectiveAt ?? null;
    const next = tier === null ? null : nextTariffChange(time, active.windows, holidays);
    return {
      installedAt: this.store.installedAt,
      summary: summarizeSession(this.store.receipts(this.session), prices, holidays),
      model: { label: labelModel(this.model), direct, canonical: direct ? canonical : null,
        tier, next, rates: direct ? displayRates : null },
      pricing: { checkedAt: prices.checkedAt, verifiedAt: prices.verifiedAt, error: prices.error, nextEffective },
      balance: this.balance.snapshot,
      busy: Boolean(this.request || this.auxiliary.has("compaction") || this.auxiliary.has("branch_summary")),
      error: this.storageError ? "有本地账本读写未完成，费用可能不完整" : null,
      notice: FALLBACK_NOTICE,
    };
  }

  put(row) {
    if (row.startAt < this.store.installedAt || this.seen.has(row.id)) return;
    if (this.store.putReceipt(this.session, row)) this.publish();
    if (row.tokens) this.seen.add(row.id);
  }

  captureRequest(payload, ctx) {
    if (this.request?.seenResponse === "ok" && !this.request.completed) {
      this.recordUnfinished(this.request, "上一请求的最终用量未上报");
    }
    const model = ctx.model;
    if (!isDirectDeepSeek(model?.baseUrl) || model.api !== "openai-completions") {
      this.request = null;
      return;
    }
    this.request = {
      startAt: this.clock(), provider: model.provider, rawModel: typeof payload?.model === "string" ? payload.model : model.id,
      key: randomUUID(), seenResponse: null, retryAmbiguous: false,
    };
    this.publish();
  }

  providerResponse(status) {
    if (!this.request) return;
    if (this.request.seenResponse !== null) this.request.retryAmbiguous = true;
    this.request.seenResponse = status >= 200 && status < 300 ? "ok" : "error";
  }

  recordUnfinished(request, reason) {
    if (request?.seenResponse !== "ok") return;
    this.put({ id: "unknown:" + request.key, kind: "chat", startAt: request.startAt,
      endAt: this.clock(), model: billableModel(request.rawModel), rawModel: request.rawModel,
      timing: "dispatch", reason, tokens: null });
  }

  endMessage(message, ctx, restored = false) {
    if (message?.role !== "assistant") return;
    const selected = safeModel(ctx, message.provider, message.model);
    const request = restored ? null : this.request;
    if (!restored) this.request = null;
    const matching = request?.provider === message.provider;
    if (request && !matching) this.recordUnfinished(request, "未能将请求和响应关联");
    const isDirect = matching || (isDirectDeepSeek(selected?.baseUrl) && selected.api === "openai-completions");
    if (!isDirect) {
      this.publish();
      return;
    }
    const receivedModel = message.responseModel ?? message.model;
    const model = billableModel(receivedModel);
    const startAt = matching ? request.startAt : message.timestamp;
    const endAt = this.clock();
    const tokens = readBuckets(message.usage);
    let reason = !tokens ? "请求结束但未返回完整计费用量" : null;
    if (!model) reason = "返回模型没有可核实的官价";
    if (!Number.isFinite(startAt)) reason = "请求开始时间不可用";
    this.put({
      id: receiptIdentifier(message), kind: "chat", model, rawModel: receivedModel, provider: message.provider,
      startAt: Number.isFinite(startAt) ? startAt : endAt, endAt, tokens, reason,
      timing: matching ? (request.retryAmbiguous ? "retry" : "dispatch") : "estimated",
    });
    this.publish();
  }

  beginAux(kind, model) {
    if (isDirectDeepSeek(model?.baseUrl) && model.api === "openai-completions") {
      this.auxiliary.set(kind, { model, startAt: this.clock() });
      this.publish();
    }
  }

  scan(ctx, completing) {
    if (this.disposed || !this.session || ctx.sessionManager.getSessionId() !== this.session) return;
    const entries = ctx.sessionManager.getEntries();
    const added = entries.slice(this.entryOffset);
    for (const entry of added) {
      if (entry.type === "message") {
        // Supported even when a fork/reload reconciles a persisted response after the hook.
        this.endMessage(entry.message, ctx, true);
        continue;
      }
      const kind = entry.type === "usage" && entry.kind === "cache_warm" ? "cache_warm" : entry.type;
      if (!["compaction", "branch_summary", "cache_warm"].includes(kind)) continue;
      const active = this.auxiliary.get(kind);
      const selected = kind === "cache_warm" ? safeModel(ctx, entry.provider, entry.model) : active?.model;
      const model = billableModel(entry.model ?? selected?.id);
      const endAt = Date.parse(entry.timestamp);
      if (!Number.isFinite(endAt)) continue;
      if (!selected && !entry.usage) continue;
      if (selected && (!isDirectDeepSeek(selected.baseUrl) || selected.api !== "openai-completions")) continue;
      if (!selected && kind === "cache_warm") continue;
      const tokens = readBuckets(entry.usage);
      const reason = entry.fromHook ? "第三方摘要的计费模型未确认"
        : !model ? "辅助请求使用的模型未确认"
        : !tokens ? "辅助请求未上报完整用量" : null;
      this.put({
        id: "entry:" + entry.id, kind, provider: selected?.provider, rawModel: entry.model ?? selected?.id,
        model, startAt: active?.startAt ?? endAt, endAt, tokens, reason,
        timing: active ? "aggregate" : "estimated",
      });
      this.auxiliary.delete(kind);
    }
    this.entryOffset = entries.length;
    if (completing) this.auxiliary.delete(completing);
    this.publish();
  }

  finishBatch(ctx) {
    this.recordUnfinished(this.request, "请求停止且最终用量未上报");
    this.request = null;
    this.scan(ctx);
    if (this.model && this.balance.identity) this.balance.afterBatch();
    this.publish();
  }

  dispose() {
    this.disposed = true;
    clearInterval(this.tick);
    clearInterval(this.priceTick);
    this.balance.dispose();
    this.listeners.clear();
  }
}
