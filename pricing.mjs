export const PRICE_URL = "https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md";
export const USAGE_URL = "https://platform.deepseek.com/usage";
export const MODEL_IDS = ["deepseek-flash", "deepseek-v4-pro"];
export const BUCKETS = ["miss", "hit", "output"];

const HOUR = 3_600_000;
const BEIJING_OFFSET = 8 * HOUR;
const RATE_SCALE = 1_000_000;
const FEE_SCALE = 1_000_000_000_000;

export function isDirectDeepSeek(baseUrl) {
  try {
    const url = new URL(baseUrl);
    return url.origin === "https://api.deepseek.com" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function billableModel(id) {
  const name = String(id ?? "").toLowerCase();
  if (/^deepseek-(?:flash|v4-flash(?:-vision-exp)?|v4\.1-flash(?:-\d+)?)$/.test(name)) return MODEL_IDS[0];
  if (/^deepseek-v4-pro(?:-\d+)?$/.test(name)) return MODEL_IDS[1];
  return null;
}

function units(value) {
  const m = /^(\d{1,4})(?:\.(\d{1,6}))?\s*元$/.exec(value);
  if (!m) throw new Error("价格不是预期的人民币单价");
  return Number(m[1]) * RATE_SCALE + Number((m[2] ?? "").padEnd(6, "0"));
}

// Only an explicit date tied to this rate card can set its effective instant.
export function parseEffectiveDate(text) {
  const time = /(?:北京时间|\(北京时间\))\s*(20\d\d)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(?:(\d{1,2})[:：](\d\d)|(\d{1,2})\s*时(?:\s*(\d{1,2})\s*分)?)/g;
  const candidates = new Set();
  for (const line of text.split("\n")) {
    if (!/(上述|本表|下表|上表|以上|新价格|新价目表|下列|以下|调整后的价格)/.test(line) ||
        !/(生效|起执行|起施行|正式启用|起采用|起调整|起实行)/.test(line) ||
        /(周末|节假日|搜索|抓取|余额)/.test(line)) continue;
    for (const m of line.matchAll(time)) {
      const [y, mon, day, hour, min] = [m[1], m[2], m[3], m[4] ?? m[6], m[5] ?? m[7] ?? 0].map(Number);
      const beijing = new Date(Date.UTC(y, mon - 1, day, hour, min));
      if (beijing.getUTCFullYear() === y && beijing.getUTCMonth() + 1 === mon &&
          beijing.getUTCDate() === day && hour <= 23 && min <= 59) candidates.add(+beijing - BEIJING_OFFSET);
    }
  }
  if (candidates.size > 1) throw new Error("官网公布了多个可能的价格生效时间");
  return candidates.values().next().value ?? null;
}

export function parsePricePage(markdown) {
  const text = markdown.normalize("NFKC");
  if (!/百(?:万|萬)\s*tokens?/i.test(text)) throw new Error("未找到每百万 Token 的计价单位");
  const heading = text.search(/^##\s+模型细节\s*$/m);
  if (heading < 0) throw new Error("未找到模型价格区");
  const segment = text.slice(heading).split(/\n(?:##\s|\*\*\*\s*$)/m)[0];
  const rows = segment.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|") && line.endsWith("|"))
    .map((line) => line.slice(1, -1).split("|").map((cell) => cell.trim()));
  const headers = rows.filter((row) => row[0] === "模型" && row.some((cell) => /^deepseek-flash\b/.test(cell)));
  if (headers.length !== 1) throw new Error("模型列不明确");
  const header = headers[0];
  const rates = {};
  const buckets = [
    ["miss", /^百万\s*tokens?\s*输入\s*\/?\s*(?:缓存未命中|\(缓存未命中\))$/i],
    ["hit", /^百万\s*tokens?\s*输入\s*\/?\s*(?:缓存命中|\(缓存命中\))$/i],
    ["output", /^百万\s*tokens?\s*输出$/i],
  ];
  for (const id of MODEL_IDS) {
    const columns = header.flatMap((cell, i) => cell.replace(/\s*\(\d+\)$/, "") === id ? [i] : []);
    if (columns.length !== 1) throw new Error("缺少模型价格列");
    rates[id] = {};
    for (const [tier, label] of [["peak", "高峰时段"], ["valley", "空闲时段"]]) {
      rates[id][tier] = {};
      for (const [bucket, match] of buckets) {
        const candidates = rows.filter((row) => row.length === header.length && /^价格/.test(row[0]) &&
          match.test(row[1].replace(/<br\s*\/?>/gi, " ")) && row[2] === label);
        if (candidates.length !== 1) throw new Error("缺少或重复的峰谷费率行");
        rates[id][tier][bucket] = units(candidates[0][columns[0]]);
      }
    }
  }

  const rule = /北京时间\s*周一至周五\s*\(\s*(?:不含中国法定节假日|中国法定节假日除外)\s*\)\s*(.+?)\s*为高峰时段\s*;[^\n]*周末(?:及中国法定节假日)?全天(?:均)?为空闲时段/.exec(segment);
  if (!rule) throw new Error("官网峰谷或节假日规则已变更");
  const times = rule[1].split(/\s*[、,]\s*/).map((period) =>
    /^(\d{1,2}):(\d\d)\s*[-–—~至]\s*(\d{1,2}):(\d\d)$/.exec(period.trim()));
  const windows = times.map((m) => {
    if (!m) throw new Error("无法完整读取官网峰时区间");
    const [fromHour, fromMin, toHour, toMin] = m.slice(1).map(Number);
    if (fromHour > 23 || toHour > 24 || (toHour === 24 && toMin !== 0) || fromMin > 59 || toMin > 59) {
      throw new Error("无效的峰时区间");
    }
    return [fromHour * 60 + fromMin, toHour * 60 + toMin];
  });
  if (!windows.length || windows.some(([from, to], i) => from >= to || (i > 0 && from < windows[i - 1][1]))) {
    throw new Error("峰时区间缺失或重叠");
  }
  return { rates, windows, publishedAt: parseEffectiveDate(text.slice(0, heading) + segment) };
}

export function beijingDate(time) {
  return new Date(time + BEIJING_OFFSET);
}

export function tariffAt(time, windows, holidays) {
  const local = beijingDate(time);
  const weekday = local.getUTCDay();
  const date = local.toISOString().slice(0, 10);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (weekday === 0 || weekday === 6 || !windows.some(([from, to]) => minute >= from && minute < to)) return "valley";
  const days = holidays.get(local.getUTCFullYear());
  return days ? days.has(date) ? "valley" : "peak" : null;
}

function nextTariffBoundary(time, windows, holidays) {
  const now = tariffAt(time, windows, holidays);
  if (now === null) return null;
  const local = beijingDate(time);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - BEIJING_OFFSET;
  for (let day = 0; day < 32; day++) {
    for (const minute of windows.flat()) {
      const boundary = midnight + day * 24 * HOUR + minute * 60_000;
      if (boundary <= time) continue;
      const tier = tariffAt(boundary, windows, holidays);
      if (tier !== now) return { at: boundary, tier };
    }
  }
  return null;
}

export function nextTariffChange(time, windows, holidays) {
  const boundary = nextTariffBoundary(time, windows, holidays);
  return boundary?.tier ? boundary : null;
}

export function parseHolidays(value, year) {
  if (value?.year !== year || !Array.isArray(value.days) || !Array.isArray(value.papers) ||
      !value.papers.some((url) => /^https:\/\/(?:www\.)?gov\.cn\//.test(url))) throw new Error("节假日日历不完整");
  const days = new Set();
  for (const day of value.days) {
    if (typeof day?.isOffDay !== "boolean" || !new RegExp(`^${year}-\\d{2}-\\d{2}$`).test(day.date) ||
        !Number.isFinite(Date.parse(day.date)) || new Date(day.date).toISOString().slice(0, 10) !== day.date) {
      throw new Error("节假日日期无效");
    }
    if (day.isOffDay) days.add(day.date);
  }
  if (days.size < 10) throw new Error("节假日日历缺失");
  return days;
}

export function readBuckets(usage) {
  const { input, output, cacheRead, cacheWrite = 0 } = usage ?? {};
  if (![input, output, cacheRead, cacheWrite].every((n) => Number.isSafeInteger(n) && n >= 0)) return null;
  // Pi disjoins cache writes from input. DeepSeek has no separate cache-write tariff.
  const tokens = { miss: input + cacheWrite, hit: cacheRead, output };
  return Object.values(tokens).some(Boolean) ? tokens : null;
}

export function rateAt(versions, time) {
  return versions.findLast((version) => version.effectiveAt <= time) ?? null;
}

export function priceCall(receipt, prices, holidays) {
  const { model, tokens, startAt, endAt, timing, reason } = receipt;
  if (reason) return { pending: reason };
  if (!model || !tokens || !Number.isFinite(startAt)) return { pending: "缺少可归属的模型、时间或用量" };
  const card = rateAt(prices.versions, startAt);
  if (!card || !card.rates[model]) return { pending: "该时间的官方费率未确认" };
  const tier = tariffAt(startAt, card.windows, holidays);
  if (!tier) return { pending: "该年的官方节假日尚未核验" };
  if (timing === "aggregate" || timing === "retry") {
    const boundary = nextTariffBoundary(startAt, card.windows, holidays);
    if (!Number.isFinite(endAt) || (boundary && boundary.at <= endAt) ||
        rateAt(prices.versions, endAt)?.effectiveAt !== card.effectiveAt) {
      return { pending: timing === "retry" ? "重试跨计价边界，无法确认开始时间" : "合计用量跨费率边界，无法逐笔拆分" };
    }
  }
  const parts = Object.fromEntries(BUCKETS.map((bucket) => [bucket, BigInt(tokens[bucket]) * BigInt(card.rates[model][tier][bucket])]));
  return {
    tier, parts,
    amount: Object.values(parts).reduce((a, b) => a + b, 0n),
    approximate: timing !== "dispatch" || prices.versions.some((v) =>
      v.uncertainFrom != null && startAt >= v.uncertainFrom && startAt < v.effectiveAt),
  };
}

export function money(amount) {
  const rounded = (amount + 500_000n) / 1_000_000n;
  const fraction = String(rounded % 1_000_000n).padStart(6, "0").replace(/0+$/, "").padEnd(2, "0");
  return `¥${rounded / 1_000_000n}.${fraction}`;
}

export function rateLabel(scaled) {
  return `¥${scaled / RATE_SCALE}`;
}

export function rmbNumber(amount) {
  return Number(amount) / FEE_SCALE;
}
