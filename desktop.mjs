import { defineService } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { SERVICE_ID, tierLabel } from "./wire.mjs";

const Billing = defineService(SERVICE_ID);
const labels = { miss: "输入未命中", hit: "输入缓存命中", output: "输出" };
const dates = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const counts = new Intl.NumberFormat("zh-CN");

const CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; }
  .meter { min-height: 100vh; color: var(--fg); background: var(--bg); font: 13px/1.55 system-ui,sans-serif; padding: clamp(12px,3vw,24px); }
  .meter > * + * { margin-top: 14px; }
  .meter header, .title { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; flex-wrap: wrap; }
  h1, h2, p { margin: 0; }
  h1 { font-size: 21px; } h2, summary { font-size: 14px; font-weight: 650; }
  button { font: inherit; color: inherit; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 5px 8px; cursor: pointer; }
  button:disabled { opacity: .55; cursor: default; }
  .muted { opacity: .72; } .notice { border-left: 3px solid var(--accent); padding-left: 9px; overflow-wrap: anywhere; }
  .hero, .card { border: 1px solid var(--line); border-radius: 12px; padding: 13px; min-width: 0; }
  .hero { background: color-mix(in srgb,var(--accent) 7%,var(--bg)); border-top: 2px solid var(--accent); }
  .amount { font-size: clamp(24px,6vw,38px); line-height: 1.35; letter-spacing: -.035em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .model { overflow-wrap: anywhere; margin: 3px 0; }
  .badge { border: 1px solid var(--line); border-radius: 20px; padding: 1px 7px; white-space: nowrap; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,190px),1fr)); gap: 10px; }
  .kv { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 3px 0; }
  .kv strong { text-align: right; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .lined > * + * { border-top: 1px solid var(--line); padding-top: 8px; margin-top: 7px; }
  .tools { display: flex; gap: 6px; flex-wrap: wrap; }
  .card details > summary { cursor: pointer; }
  details > :not(summary) { margin-top: 9px; }
  .record { overflow-wrap: anywhere; }
  [hidden] { display: none; }
`;

function el(tag, value = "", className = "") {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (value) item.textContent = value;
  return item;
}

function row(label, value) {
  const result = el("div", "", "kv");
  result.append(el("span", label), el("strong", value));
  return result;
}

function section(title) {
  const result = el("section", "", "card");
  result.append(el("h2", title));
  return result;
}

function detail(parent, label) {
  const wrapper = el("details");
  const body = el("div", "", "lined");
  wrapper.append(el("summary", label), body);
  parent.append(wrapper);
  return body;
}

function formatTime(value) {
  return Number.isFinite(value) ? dates.format(value) + " 北京时间" : "—";
}

function formatBalance(value, currency) {
  return currency === "CNY" ? `¥${value} CNY` : `$${value} USD`;
}

export async function mount(root, host) {
  host.signal.throwIfAborted();
  const style = el("style", CSS);
  const page = el("main", "", "meter");
  page.style.setProperty("--bg", host.theme.background);
  page.style.setProperty("--fg", host.theme.foreground);
  page.style.setProperty("--accent", host.theme.accent);
  page.style.setProperty("--line", "color-mix(in srgb,var(--fg) 19%,transparent)");

  const header = el("header");
  header.append(el("h1", "人民币费用"));
  const priceButton = el("button", "立即刷新费率");
  header.append(priceButton);
  const hero = el("section", "", "hero");
  const total = el("div", "—", "amount");
  total.setAttribute("aria-live", "polite");
  const running = el("p", "等待费用数据", "muted");
  hero.append(el("h2", "本线程累计"), total, running);
  const headline = el("div", "", "grid");
  const rates = section("当前模型");
  const rateBody = el("div");
  rates.append(rateBody);
  const last = section("上一笔");
  const lastBody = el("div");
  last.append(lastBody);
  headline.append(rates, last);

  const balance = section("DeepSeek 官方账户余额");
  const balanceButton = el("button", "刷新余额");
  const controls = el("div", "", "title");
  controls.append(balance.firstChild, balanceButton);
  const balanceBody = el("div", "", "lined");
  balance.append(controls, balanceBody);
  const breakdown = el("section", "", "card");
  const grouped = detail(breakdown, "按模型、时段和缓存拆分");
  const recent = detail(breakdown, "最近请求");
  const unknown = detail(breakdown, "待确认用量与统计范围");
  const diagnostic = el("p", "", "notice");
  diagnostic.setAttribute("role", "status");
  page.append(header, hero, headline, balance, breakdown, diagnostic);
  root.replaceChildren(style, page);

  let state;
  let disposed = false;
  let actionError = "";
  const busy = new Set();
  function render() {
    if (disposed || !state) return;
    const s = state.summary;
    const notes = [
      state.busy ? "本次计费中" : "", "按官方人民币价估算 · 仅计安装后用量",
      `${s.billed} 笔已计入 · ${s.pending} 笔待确认`, s.approximate ? `${s.approximate} 笔使用估计时间或历史费率` : "",
    ];
    total.textContent = s.total;
    running.textContent = notes.filter(Boolean).join(" · ");
    const active = state.model;
    const activeRates = active.tier && active.rates?.[active.tier];
    rateBody.replaceChildren(
      el("p", active.label, "model"),
      el("span", active.direct ? tierLabel(active.tier) : "未纳入官方直连计费", "badge"),
      el("div", active.next ? `${formatTime(active.next.at)} 转${tierLabel(active.next.tier)}` : "下次切换 —", "muted"),
      el("div", `官价核验 ${formatTime(state.pricing.verifiedAt)}`, "muted"),
      ...activeRates ? Object.entries(labels).map(([key, label]) => row(label, activeRates[key] + " / 百万")) : [],
      ...state.pricing.nextEffective ? [el("p", `新费率生效 ${formatTime(state.pricing.nextEffective)}`, "muted")] : [],
    );
    const previous = s.latest[0];
    lastBody.replaceChildren(...(previous ? [
      el("div", previous.amount ?? "待确认", "amount"),
      el("p", `${previous.label} · ${previous.model} · ${tierLabel(previous.tier)}`, "model"),
      el("p", previous.pending ?? formatTime(previous.when), "muted"),
    ] : [el("p", "安装后暂无请求记录", "muted")]));

    const account = state.balance;
    balanceBody.replaceChildren(
      el("p", !account.rows.length ? ({
        unsupported: "当前模型不支持直接查询 DeepSeek 余额", loading: "正在读取官方余额…", idle: "等待查询",
      })[account.state] ?? account.error ?? "余额暂不可用"
        : `${account.state === "stale" ? "查询失败，显示最近一次余额 · " : ""}更新时间 ${formatTime(account.checkedAt)}`, "muted"),
      ...account.rows.map((accountRow) => {
        const part = el("div");
        part.append(
          row("总余额", formatBalance(accountRow.total, accountRow.currency)),
          row("充值余额", formatBalance(accountRow.toppedUp, accountRow.currency)),
          row("赠金", formatBalance(accountRow.granted, accountRow.currency)),
        );
        return part;
      }),
    );
    grouped.replaceChildren(...(s.groups.length ? s.groups.map((group) => {
      const groupRow = el("div", "", "record");
      groupRow.append(
        row(`${group.model} · ${tierLabel(group.tier)} · ${group.calls} 笔`, group.total),
        ...Object.entries(labels).map(([key, label]) => row(
          `${label} · ${counts.format(group.tokens[key])} Token`, group.parts[key],
        )),
      );
      return groupRow;
    }) : [el("p", "暂无可计价用量", "muted")]));
    recent.replaceChildren(...(s.latest.length ? s.latest.map((entry) => {
      const record = el("div", "", "record");
      record.append(row(`${entry.label} · ${entry.model}`, entry.amount ?? "待确认"),
        el("p", `${formatTime(entry.when)} · ${tierLabel(entry.tier)}${entry.approximate ? " · 估计" : ""}`, "muted"));
      if (entry.tokens) {
        record.append(el("p", Object.entries(labels).map(([key, label]) =>
          `${label} ${counts.format(entry.tokens[key])}`).join(" · "), "muted"));
      }
      if (entry.pending) record.append(el("p", entry.pending, "muted"));
      return record;
    }) : [el("p", "暂无请求", "muted")]));
    unknown.replaceChildren(
      ...s.pendingReasons.map(({ reason, count }) => row(reason, `${count} 笔`)),
      el("p", state.notice, "muted"),
      el("p", "账户余额包含其他会话的消费，可能延迟结算。", "muted"),
    );
    diagnostic.textContent = [state.error, state.pricing.error, account.rows.length ? account.error : "", actionError]
      .filter(Boolean).join(" · ");
    diagnostic.hidden = !diagnostic.textContent;
    priceButton.disabled = busy.has("prices");
    balanceButton.disabled = busy.has("balance") || account.state === "loading" || account.state === "unsupported";
  }

  const showError = () => {
    actionError = "工作台连接暂不可用，可用 /rmb-cost 查看估算。";
    render();
  };
  const binding = host.services.open({ services: [Billing], assertAccess: () => host.signal.throwIfAborted(), onError: showError });
  const service = binding.use(Billing);
  let unsubscribe = () => {};
  const perform = async (job, method) => {
    if (disposed || busy.has(job)) return;
    busy.add(job);
    actionError = "";
    render();
    try { await service[method](BACKGROUND_CONTEXT); }
    catch { showError(); }
    finally { busy.delete(job); render(); }
  };
  priceButton.onclick = () => void perform("prices", "refreshPrices");
  balanceButton.onclick = () => void perform("balance", "refreshBalance");
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    host.signal.removeEventListener("abort", dispose);
    void binding.dispose(BACKGROUND_CONTEXT).catch(() => {});
    root.replaceChildren();
  };
  host.signal.addEventListener("abort", dispose, { once: true });
  try {
    await binding.ready(BACKGROUND_CONTEXT);
    host.signal.throwIfAborted();
    unsubscribe = service.state.subscribe((value) => { state = value; render(); });
    state = service.state.value;
    render();
    void perform("balance", "opened");
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}
