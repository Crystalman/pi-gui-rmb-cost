import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  billableModel, money, nextTariffChange, parseEffectiveDate, parsePricePage,
  priceCall, PRICE_URL, readBuckets, tariffAt,
} from "../pricing.mjs";
import { Meter, summarizeSession } from "../meter.mjs";
import { BalanceService, mergePriceCard, officialBalance, PriceService, Store } from "../store.mjs";

const MS = Date.parse;
const markdown = `模型含每百万 tokens 的价格。
## 模型细节
| 模型 | 模型 | 模型 | deepseek-flash(1) | deepseek-v4-pro |
| 价格 | 百万tokens输入 / 缓存未命中 | 空闲时段 | 1元 | 4.5元 |
| 价格 | 百万tokens输入 / 缓存未命中 | 高峰时段 | 2元 | 9元 |
| 价格 | 百万tokens输入 / 缓存命中 | 空闲时段 | 0.02元 | 0.15元 |
| 价格 | 百万tokens输入 / 缓存命中 | 高峰时段 | 0.04元 | 0.30元 |
| 价格 | 百万tokens输出 | 空闲时段 | 4元 | 13.5元 |
| 价格 | 百万tokens输出 | 高峰时段 | 8元 | 27元 |
空闲时段为高峰时段的一半。北京时间周一至周五（中国法定节假日除外）9:00 - 12:00、14:00 - 18:00 为高峰时段；周末全天为空闲时段。
***
## 不相关费用
自北京时间 2026年11月18日 12:00 起，搜索规则调整。
`;

const card = parsePricePage(markdown);
const holidays = new Map([[2026, new Set(["2026-10-01"])]]);
const created = MS("2026-11-26T00:00:00Z");
const calendar = {
  year: 2026, papers: ["https://www.gov.cn/official-calendar-test"],
  days: Array.from({ length: 12 }, (_, i) => ({ date: "2026-10-" + String(i + 1).padStart(2, "0"), isOffDay: true })),
};
const flash = { provider: "deepseek-256k", id: "deepseek-flash", baseUrl: "https://api.deepseek.com", api: "openai-completions" };
const pro = { ...flash, provider: "deepseek", id: "deepseek-v4-pro" };
const use = { input: 100_000, cacheRead: 500_000, output: 10_000 };

function withStore(t) {
  const dir = mkdtempSync(join(import.meta.dirname, ".fixture-"));
  let current = new Store(dir);
  t.after(() => {
    current.close();
    assert.equal(readdirSync(dir).filter((name) => !name.startsWith("rmb-cost.sqlite")).length, 0);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return { get store() { return current; }, reopen() { current.close(); current = new Store(dir); } };
}

test("official pricing table validates currency, completeness, explicit date and timezone", () => {
  assert.deepEqual(card.rates["deepseek-flash"].valley, { miss: 1_000_000, hit: 20_000, output: 4_000_000 });
  assert.equal(card.rates["deepseek-v4-pro"].peak.hit, 300_000);
  assert.equal(card.publishedAt, null);
  assert.equal(parseEffectiveDate("新价格自北京时间 2026年12月1日 09:30 生效"), MS("2026-12-01T01:30:00Z"));
  assert.equal(parseEffectiveDate("新价格自北京时间 2026年2月30日 09:30 生效"), null);
  assert.throws(() => parsePricePage(markdown.replace("0.02元", "$0.02")));
  assert.throws(() => parsePricePage(markdown.replace("周一至周五", "周一至周日")));
  assert.throws(() => parsePricePage(markdown.replace("缓存未命中 | 高峰", "缓存命中 | 高峰")));
  assert.deepEqual(parsePricePage(markdown.replace(/\/ (缓存(?:未)?命中)/g, "/ （$1）")).rates, card.rates);
  assert.throws(() => parsePricePage(markdown.replace("百万tokens输出 | 空闲", "千tokens输出 | 空闲")));
  assert.throws(() => parsePricePage(markdown.replace("中国法定节假日除外", "含中国法定节假日")));
  assert.throws(() => parsePricePage(markdown.replace("14:00 - 18:00", "14时到18时")));
  for (const [at, expected] of [
    ["2026-11-27T00:59:59Z", "valley"], ["2026-11-27T01:00:00Z", "peak"],
    ["2026-11-27T04:00:00Z", "valley"], ["2026-11-27T06:00:00Z", "peak"],
    ["2026-11-27T10:00:00Z", "valley"], ["2026-11-28T02:00:00Z", "valley"],
    ["2026-10-10T02:00:00Z", "valley"], ["2026-10-01T02:00:00Z", "valley"],
    ["2027-02-05T02:00:00Z", null],
  ]) assert.equal(tariffAt(MS(at), card.windows, holidays), expected, at);
  assert.equal(nextTariffChange(MS("2026-11-28T02:00:00Z"), card.windows, holidays).at, MS("2026-11-30T01:00:00Z"));
});

test("mixed model bills use dispatch time, cache buckets and effective rate versions", () => {
  const prices = mergePriceCard(null, card, created, created, "first");
  const calls = [
    { id: "f", model: billableModel("deepseek-v4.1-flash-1017"), tokens: readBuckets(use),
      startAt: MS("2026-11-27T00:59:59Z"), endAt: MS("2026-11-27T01:00:04Z"), timing: "dispatch", kind: "chat" },
    { id: "p", model: pro.id, tokens: readBuckets({ input: 50_000, cacheRead: 100_000, output: 5_000 }),
      startAt: MS("2026-11-27T01:00:00Z"), endAt: MS("2026-11-27T01:00:05Z"), timing: "dispatch", kind: "chat" },
  ];
  const value = summarizeSession(calls, prices, holidays);
  assert.equal(value.total, "¥0.765");
  assert.equal(value.billed, 2);
  assert.equal(money(priceCall(calls[0], prices, holidays).amount), "¥0.15");
  assert.match(priceCall({ ...calls[0], timing: "aggregate" }, prices, holidays).pending, /跨费率/);
  assert.match(priceCall({ ...calls[0], timing: "aggregate", endAt: MS("2026-11-27T04:00:01Z") }, prices, holidays).pending, /跨费率/);
  assert.match(priceCall({ ...calls[0], timing: "retry", endAt: MS("2026-11-27T04:00:01Z") }, prices, holidays).pending, /重试跨计价/);
  assert.equal(readBuckets({ input: 10, cacheRead: 20, cacheWrite: 7, output: 2 }).miss, 17);
  assert.equal(readBuckets({ input: 0, cacheRead: 0, output: 0 }), null);

  const update = MS("2026-11-28T00:00:00Z");
  const changed = parsePricePage(markdown.replace("| 1元 |", "| 1.2元 |"));
  const updated = mergePriceCard(prices, changed, update, created, "second");
  assert.equal(money(priceCall(calls[0], updated, holidays).amount), "¥0.15");
  assert.equal(priceCall(calls[0], updated, holidays).approximate, true);
  assert.equal(money(priceCall({ ...calls[0], startAt: update, endAt: update + 1 }, updated, holidays).amount), "¥0.17");
  const scheduled = mergePriceCard(prices, { ...changed, publishedAt: update + 3_600_000 }, update, created, "scheduled");
  assert.equal(money(priceCall({ ...calls[0], startAt: update, endAt: update + 1 }, scheduled, holidays).amount), "¥0.15");
  const corrected = mergePriceCard(updated, { ...changed, publishedAt: update + 3_600_000 }, update + 100, created, "corrected");
  assert.equal(money(priceCall({ ...calls[0], startAt: update + 200, endAt: update + 201 }, corrected, holidays).amount), "¥0.15");
  assert.equal(money(priceCall({ ...calls[0], startAt: update + 3_600_001, endAt: update + 3_600_002 }, corrected, holidays).amount), "¥0.17");
  const withdrawn = mergePriceCard(scheduled, card, update + 100, created, "withdrawn");
  assert.equal(money(priceCall({ ...calls[0], startAt: update + 3_600_001, endAt: update + 3_600_002 }, withdrawn, holidays).amount), "¥0.15");
});

test("official refresh is conditional, retains last rates after a markup change or a timeout", async (t) => {
  const fixture = withStore(t);
  let view = "valid";
  let now = created;
  let seenHeader;
  const service = new PriceService(fixture.store, async (url, options) => {
    if (url.includes("holiday-cn")) return Response.json(calendar);
    assert.equal(url, PRICE_URL);
    seenHeader = options.headers["If-None-Match"];
    if (view === "valid") return new Response(markdown, { headers: { ETag: "quoted" } });
    if (view === "same") return new Response(null, { status: 304 });
    if (view === "broken") return new Response("wrong table");
    throw new Error("timeout");
  }, () => now);
  await service.refresh(true);
  assert.equal(service.snapshot().versions.length, 1);
  assert.ok(service.holidaySets().get(2026).has("2026-10-01"));
  view = "same"; now += 1000;
  await service.refresh(true);
  assert.equal(seenHeader, "quoted");
  assert.equal(service.snapshot().verifiedAt, now);
  view = "broken"; now += 1000;
  await service.refresh(true);
  assert.equal(service.snapshot().verifiedAt, now - 1000);
  assert.ok(service.snapshot().error);
  view = "offline";
  await service.refresh(true);
  assert.equal(service.snapshot().versions.length, 1);
});

test("recorder keeps only new entries, deduplicates retries and persists across restart", async (t) => {
  const fixture = withStore(t);
  let now = fixture.store.installedAt + 1000;
  const entries = [{ id: "before", type: "message", message: {
    role: "assistant", provider: flash.provider, model: flash.id, timestamp: now - 1000, usage: use,
  } }];
  const manager = { getSessionId: () => "original-thread", getEntries: () => entries };
  const ctx = { model: flash, modelRegistry: { find: (p, id) => [flash, pro].find((m) => m.provider === p && m.id === id) },
    sessionManager: manager };
  const prices = mergePriceCard(null, card, now, now - 1000, null);
  const pricing = { snapshot: () => prices, holidaySets: () => holidays, refresh: async () => {} };
  const meter = new Meter({ store: fixture.store, pricing, clock: () => now });
  meter.start(ctx);
  assert.equal(fixture.store.receipts("original-thread").length, 0);
  meter.captureRequest({ model: flash.id, messages: [{ content: "DO-NOT-STORE" }] }, ctx);
  meter.providerResponse(503);
  meter.providerResponse(200);
  const message = { role: "assistant", provider: flash.provider, model: flash.id,
    responseId: "paid-once", timestamp: now, usage: use, content: "DO-NOT-STORE" };
  meter.endMessage(message, ctx);
  entries.push({ id: "new", type: "message", message });
  meter.scan(ctx);

  now += 1000;
  meter.beginAux("compaction", flash);
  entries.push({ id: "compact", type: "compaction", usage: use, timestamp: new Date(now + 100).toISOString() });
  meter.scan(ctx, "compaction");
  meter.beginAux("branch_summary", flash);
  entries.push({ id: "tree", type: "branch_summary", usage: use, timestamp: new Date(now + 100).toISOString() });
  entries.push({ id: "warm", type: "usage", kind: "cache_warm", provider: flash.provider, model: flash.id,
    usage: use, timestamp: new Date(now + 100).toISOString() });
  meter.scan(ctx, "branch_summary");
  meter.captureRequest({ model: flash.id }, ctx);
  meter.providerResponse(200);
  meter.finishBatch(ctx);
  const rows = fixture.store.receipts("original-thread");
  assert.deepEqual(rows.map((item) => item.kind).sort(), ["branch_summary", "cache_warm", "chat", "chat", "compaction"]);
  assert.equal(rows.filter((item) => item.reason).length, 1);
  assert.equal(JSON.stringify(rows).includes("DO-NOT-STORE"), false);
  meter.dispose();
  fixture.reopen();
  assert.equal(fixture.store.receipts("original-thread").length, 5);
  const fork = new Meter({ store: fixture.store, pricing, clock: () => now });
  const forkContext = { ...ctx, sessionManager: { ...manager, getSessionId: () => "forked-thread" } };
  fork.start(forkContext);
  fork.scan(forkContext);
  assert.equal(fixture.store.receipts("forked-thread").length, 0);
  fork.dispose();
});

test("balance uses original currency, fail-closed origin and a coalesced delay", async () => {
  const registry = { getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "fixture-secret", baseUrl: flash.baseUrl }) };
  const account = { is_available: true, balance_infos: [{
    currency: "USD", total_balance: "7.10", topped_up_balance: "7.00", granted_balance: "0.10",
  }] };
  let fetches = 0;
  const answer = await officialBalance(flash, registry, async (url, options) => {
    fetches++;
    assert.equal(url, "https://api.deepseek.com/user/balance");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer fixture-secret");
    return Response.json(account);
  });
  assert.deepEqual(answer.rows[0], { currency: "USD", total: "7.10", toppedUp: "7.00", granted: "0.10" });
  await assert.rejects(officialBalance({ ...flash, baseUrl: "https://api.deepseek.com.other.invalid" }, registry,
    async () => { fetches++; throw Error("should not be reached"); }));
  assert.equal(fetches, 1);

  let task;
  let calls = 0;
  let fail = false;
  const balance = new BalanceService({
    lookup: async () => { calls++; if (fail) throw Error("官方余额查询暂不可用"); return answer; },
    schedule: (fn, timeout) => { assert.equal(timeout, 30_000); task = fn; return 1; },
    cancel: () => { task = null; },
  });
  balance.select(flash, registry);
  balance.afterBatch();
  balance.afterBatch();
  assert.equal(calls, 0);
  task();
  await balance.refresh();
  assert.equal(calls, 1);
  fail = true;
  await balance.refresh();
  assert.equal(balance.snapshot.state, "stale");
  assert.equal(balance.snapshot.rows[0].total, "7.10");
  balance.dispose();
});
