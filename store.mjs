import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  PRICE_URL, beijingDate, isDirectDeepSeek, parseHolidays, parsePricePage,
} from "./pricing.mjs";

const stores = new Map();
const DAY = 86_400_000;
const REFRESH_MS = 6 * 60 * 60_000;
const BALANCE_URL = "https://api.deepseek.com/user/balance";

export class Store {
  constructor(directory) {
    mkdirSync(directory, { recursive: true });
    this.db = new DatabaseSync(join(directory, "rmb-cost.sqlite"));
    this.db.exec(`
      PRAGMA busy_timeout = 750;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS configuration (name TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (
        session TEXT NOT NULL, id TEXT NOT NULL, priority INTEGER NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY (session, id)
      );
    `);
    this.getState = this.db.prepare("SELECT body FROM configuration WHERE name = ?");
    this.setState = this.db.prepare("INSERT INTO configuration VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET body = excluded.body");
    this.getAllReceipts = this.db.prepare("SELECT body FROM receipts WHERE session = ?");
    this.upsertReceipt = this.db.prepare(`
      INSERT INTO receipts VALUES (?, ?, ?, ?)
      ON CONFLICT(session, id) DO UPDATE SET body = excluded.body, priority = excluded.priority
      WHERE excluded.priority > receipts.priority
    `);
    this.db.prepare("INSERT OR IGNORE INTO configuration VALUES ('installedAt', ?)").run(JSON.stringify(Date.now()));
    this.installedAt = this.get("installedAt");
  }

  get(name) {
    const row = this.getState.get(name);
    return row ? JSON.parse(row.body) : null;
  }

  set(name, value) {
    this.setState.run(name, JSON.stringify(value));
  }

  update(name, transform) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const next = transform(this.get(name));
      this.set(name, next);
      this.db.exec("COMMIT");
      return next;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  receipts(session) {
    return this.getAllReceipts.all(session).map((row) => JSON.parse(row.body));
  }

  putReceipt(session, receipt) {
    const priority = receipt.tokens ? receipt.timing === "dispatch" ? 3 : 2 : 1;
    return Number(this.upsertReceipt.run(session, receipt.id, priority, JSON.stringify(receipt)).changes) > 0;
  }

  close() {
    this.db.close();
  }
}

const emptyPrices = () => ({ versions: [], verifiedAt: null, checkedAt: null, etag: null, error: null });

export function mergePriceCard(previous, card, now, installedAt, etag) {
  const old = previous ?? emptyPrices();
  const cardKey = JSON.stringify([card.rates, card.windows]);
  const lastObserved = old.versions.findLast((version) => version.cardKey === old.observedCard);
  const sameCard = old.observedCard === cardKey;
  const unchanged = sameCard && (card.publishedAt === null || lastObserved?.publishedAt === card.publishedAt);
  let versions = old.versions;
  // A price may return to a previous value. Compare against the last observed card,
  // so a reversion still creates another version in the timeline.
  if (!unchanged) {
    const effectiveAt = card.publishedAt ?? (old.versions.length ? now : installedAt);
    const version = {
      ...card, effectiveAt, checkedAt: now, cardKey,
      uncertainFrom: card.publishedAt === null && old.versions.length ? old.verifiedAt : null,
    };
    // A new official card supersedes unstarted schedules. An explicit date can
    // also correct the most recent inferred start for the same card.
    const correctInferredStart = sameCard && card.publishedAt !== null && lastObserved?.publishedAt === null;
    versions = [...versions.filter((item) => item.effectiveAt <= now && item.effectiveAt !== effectiveAt &&
      !(correctInferredStart && item === lastObserved)), version]
      .sort((a, b) => a.effectiveAt - b.effectiveAt);
  }
  return { versions, observedCard: cardKey, verifiedAt: now, checkedAt: now, etag, error: null };
}

export class PriceService {
  constructor(store, request = fetch, clock = Date.now) {
    this.store = store;
    this.request = request;
    this.clock = clock;
  }

  snapshot() {
    return this.store.get("prices") ?? emptyPrices();
  }

  holidaySets() {
    const snapshots = this.store.get("holidays") ?? {};
    return new Map(Object.entries(snapshots).map(([year, item]) => [Number(year), new Set(item.dates)]));
  }

  refresh(force = false) {
    if (this.pending) return this.pending;
    this.pending = this.load(force).finally(() => { this.pending = null; });
    return this.pending;
  }

  async load(force) {
    const current = this.snapshot();
    const now = this.clock();
    const year = beijingDate(now).getUTCFullYear();
    await Promise.allSettled([
      this.loadPrices(current, now, force),
      this.loadHolidays(year, now),
      this.loadHolidays(year + 1, now),
    ]);
  }

  async loadPrices(current, now, force) {
    if (!force && current.checkedAt != null && now - current.checkedAt < REFRESH_MS) return;
    try {
      const response = await this.request(PRICE_URL, {
        headers: current.etag ? { "If-None-Match": current.etag } : {},
        redirect: "error", signal: AbortSignal.timeout(8000),
      });
      const checked = this.clock();
      if (response.status === 304 && current.versions.length) {
        this.store.update("prices", (old) => ({ ...old, checkedAt: checked, verifiedAt: checked, error: null }));
        return;
      }
      if (!response.ok) throw new Error("官网价格请求失败");
      const data = await response.text();
      if (data.length > 1_000_000) throw new Error("官网价格页超出预期");
      const card = parsePricePage(data);
      this.store.update("prices", (old) => mergePriceCard(old, card, checked, this.store.installedAt, response.headers.get("etag")));
    } catch (error) {
      const hint = /费率|规则|峰时|模型|人民币|计价单位|生效/.test(error.message) ? "官网费率格式或规则待核验" : "无法同步官网费率";
      this.store.update("prices", (old) => ({ ...(old ?? emptyPrices()), checkedAt: this.clock(), error: hint }));
    }
  }

  async loadHolidays(year, now) {
    const existing = this.store.get("holidays")?.[year];
    if (existing && now - existing.checkedAt < DAY) return;
    const url = `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`;
    try {
      const response = await this.request(url, { redirect: "error", signal: AbortSignal.timeout(8000) });
      if (!response.ok) return;
      const dates = [...parseHolidays(await response.json(), year)];
      this.store.update("holidays", (old) => ({ ...old, [year]: { dates, checkedAt: this.clock() } }));
    } catch {
      // A missing calendar makes candidate peak requests unpriced until it is verified.
    }
  }
}

export function sharedServices(directory) {
  if (!stores.has(directory)) {
    const store = new Store(directory);
    stores.set(directory, { store, pricing: new PriceService(store) });
  }
  return stores.get(directory);
}

export async function officialBalance(model, registry, request = fetch) {
  if (!isDirectDeepSeek(model?.baseUrl) || typeof registry?.getApiKeyAndHeaders !== "function") {
    throw new Error("当前模型未配置直连 DeepSeek 的凭据");
  }
  const auth = await registry.getApiKeyAndHeaders(model);
  if (!auth?.ok || !auth.apiKey || !isDirectDeepSeek(auth.baseUrl ?? model.baseUrl)) {
    throw new Error("当前模型没有可用于官方余额的凭据");
  }
  let response;
  try {
    response = await request(BALANCE_URL, {
      headers: { Authorization: `Bearer ${auth.apiKey}` },
      redirect: "error", signal: AbortSignal.timeout(7000),
    });
  } catch {
    throw new Error("官方余额查询暂不可用");
  }
  if (!response.ok) throw new Error(`官方余额查询失败（HTTP ${response.status}）`);
  const data = await response.json().catch(() => null);
  const rows = [];
  for (const item of Array.isArray(data?.balance_infos) ? data.balance_infos : []) {
    const values = [item?.total_balance, item?.topped_up_balance, item?.granted_balance];
    if (["CNY", "USD"].includes(item?.currency) &&
        values.every((n) => typeof n === "string" && /^-?\d{1,16}(?:\.\d{1,8})?$/.test(n))) {
      rows.push({ currency: item.currency, total: values[0], toppedUp: values[1], granted: values[2] });
    }
  }
  if (!rows.length) throw new Error("官方返回的余额格式有变化");
  return { rows, available: data.is_available === true };
}

export class BalanceService {
  constructor({ lookup = officialBalance, clock = Date.now, onChange, schedule = setTimeout, cancel = clearTimeout }) {
    Object.assign(this, { lookup, clock, onChange, schedule, cancel });
    this.snapshot = { state: "idle", checkedAt: null, rows: [], error: null };
  }

  select(model, registry) {
    const identity = isDirectDeepSeek(model?.baseUrl) ? `${model.provider}/${model.id}` : null;
    if (identity !== this.identity) {
      this.unschedule();
      this.generation = (this.generation ?? 0) + 1;
      this.identity = identity;
      this.running = null;
      this.set({ state: identity ? "idle" : "unsupported", checkedAt: null, rows: [], error: null });
    }
    this.model = model;
    this.registry = registry;
  }

  set(snapshot) {
    this.snapshot = snapshot;
    this.onChange?.();
  }

  unschedule() {
    if (this.timer !== undefined) this.cancel(this.timer);
    this.timer = undefined;
  }

  afterBatch() {
    this.unschedule();
    if (!this.identity) return;
    this.timer = this.schedule(() => {
      this.timer = undefined;
      void this.refresh();
    }, 30_000);
    this.timer?.unref?.();
  }

  refresh() {
    if (!this.identity || this.disposed) return Promise.resolve();
    if (this.running) return this.running;
    const generation = this.generation;
    const old = this.snapshot;
    this.set({ ...old, state: "loading", error: null });
    const request = Promise.resolve().then(() => this.lookup(this.model, this.registry)).then(
      (data) => {
        if (generation === this.generation) this.set({ ...data, checkedAt: this.clock(), state: "ready", error: null });
      },
      (error) => {
        if (generation === this.generation) this.set({ ...old, state: old.rows.length ? "stale" : "error",
          error: /^官方|^当前模型/.test(error.message) ? error.message : "官方余额查询暂不可用" });
      },
    ).finally(() => { if (this.running === request) this.running = null; });
    this.running = request;
    return request;
  }

  dispose() {
    this.disposed = true;
    this.generation = (this.generation ?? 0) + 1;
    this.unschedule();
  }
}
