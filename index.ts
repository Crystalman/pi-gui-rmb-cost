import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Meter } from "./meter.mjs";
import { sharedServices } from "./store.mjs";
import { registerRmbView } from "./view-host.mjs";
import { tierLabel } from "./wire.mjs";

export default async function rmbCost(pi) {
  const directory = resolve(process.env.PI_RMB_COST_DATA_DIR ??
    fileURLToPath(new URL("../rmb-cost-data/", import.meta.url)));
  let meter;
  try {
    meter = new Meter(sharedServices(directory));
  } catch {
    pi.registerCommand("rmb-cost", {
      description: "查看人民币费用账本状态",
      handler(_args, ctx) { ctx.ui.notify("人民币费用账本无法打开，请检查扩展数据目录。", "error"); },
    });
    return;
  }
  const use = (action) => (...args) => { meter.guard(() => action(...args)); };
  pi.on("session_start", use((_event, ctx) => meter.start(ctx)));
  pi.on("model_select", use((event, ctx) => meter.select(event.model ?? ctx.model, ctx)));
  pi.on("before_provider_request", use((event, ctx) => meter.captureRequest(event.payload, ctx)));
  pi.on("after_provider_response", use((event) => meter.providerResponse(event.status)));
  pi.on("message_end", use((event, ctx) => meter.endMessage(event.message, ctx)));
  pi.on("session_before_compact", use((_event, ctx) => meter.beginAux("compaction", ctx.model)));
  pi.on("session_compact", use((_event, ctx) => {
    meter.scan(ctx, "compaction");
    if (meter.balance.identity) meter.balance.afterBatch();
  }));
  pi.on("session_compact_failed", use((_event, ctx) => meter.scan(ctx, "compaction")));
  pi.on("session_before_tree", use((event, ctx) => {
    if (event.preparation?.userWantsSummary) meter.beginAux("branch_summary", ctx.model);
  }));
  pi.on("session_tree", use((_event, ctx) => {
    meter.scan(ctx, "branch_summary");
    if (meter.balance.identity) meter.balance.afterBatch();
  }));
  pi.on("agent_start", use(() => {
    meter.auxiliary.delete("branch_summary");
    meter.balance.unschedule();
  }));
  pi.on("agent_settled", use((_event, ctx) => meter.finishBatch(ctx)));
  pi.on("session_shutdown", use(() => meter.dispose()));

  let desktop = false;
  pi.registerCommand("rmb-cost", {
    description: "查看本线程人民币费用（--refresh 可同步官价）",
    async handler(args, ctx) {
      try {
        if (args.trim() === "--refresh") await meter.refreshPrices(true);
        const state = meter.snapshot();
        const last = state.summary.latest[0];
        const verified = state.pricing.verifiedAt
          ? new Date(state.pricing.verifiedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })
          : "未核验";
        ctx.ui.notify([
          `本线程 ${state.summary.total}（官方人民币价估算，安装后）`,
          `上一笔 ${last?.amount ?? (last?.pending ? "待确认" : "暂无")} · ${state.summary.billed} 笔已计入 · ${state.summary.pending} 笔待确认`,
          `${state.model.label} · ${tierLabel(state.model.tier)} · 官价校验 ${verified}`,
          state.pricing.error, state.error,
          desktop ? "可从工作台「添加标签页」打开人民币费用。" : "桌面标签页当前不可用，文本入口继续提供估算。",
        ].filter(Boolean).join("\n"), "info");
      } catch {
        ctx.ui.notify("人民币费用账本读取失败。", "error");
      }
    },
  });
  try {
    desktop = await registerRmbView(pi, meter, import.meta.url);
  } catch {
    // The separate text command is usable if a desktop upgrade changes Chord.
  }
}
