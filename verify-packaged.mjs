import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { summarizeSession } from "./meter.mjs";
import { billableModel, isDirectDeepSeek, readBuckets } from "./pricing.mjs";
import { officialBalance, sharedServices } from "./store.mjs";

const app = join(process.resourcesPath, "app.asar", "node_modules");
const fromApp = (file) => import(pathToFileURL(join(app, file)).href);
const args = new Set(process.argv.slice(2));
const useLive = args.has("--live");
const chosenProvider = "deepseek-256k";
const flashId = "deepseek-flash";
const liveAgent = process.env.PI_RMB_COST_TEST_AGENT_DIR;
if (useLive && !liveAgent) throw new Error("--live requires PI_RMB_COST_TEST_AGENT_DIR");
const fixture = mkdtempSync(join(import.meta.dirname, ".validation-"));
const fixtureAgent = join(fixture, "agent");
const project = join(fixture, "sample");
mkdirSync(fixtureAgent);
mkdirSync(project);
mkdirSync(join(fixtureAgent, "extensions"));
process.env.PI_RMB_COST_DATA_DIR = join(fixture, "cost-data");
process.env.PI_CODING_AGENT_DIR = fixtureAgent;
process.env.PI_OFFLINE = "1"; // Stay on the bundled Pi model catalog.
const { ModelRuntime } = await fromApp("@earendil-works/pi-coding-agent/dist/index.js");
const { createPiSdkDriver } = await fromApp("@pi-gui/pi-sdk-driver/dist/index.js");

const definitions = Object.fromEntries([160, 256, 350, 600].map((size) => [`deepseek-${size}k`, {
  baseUrl: "https://api.deepseek.com", api: "openai-completions",
  apiKey: useLive ? "$PI_RMB_TEST_API_KEY" : "fixture-no-requests",
  models: [{ id: flashId, name: `Flash ${size}K`, contextWindow: size * 1000, maxTokens: 128 }],
}]));

let chosenUserModel;
let authRuntime;
if (useLive) {
  authRuntime = await ModelRuntime.create({ authPath: join(liveAgent, "auth.json"), modelsPath: join(liveAgent, "models.json") });
  chosenUserModel = authRuntime.getModel(chosenProvider, flashId);
  assert.ok(isDirectDeepSeek(chosenUserModel?.baseUrl));
  const auth = await authRuntime.getAuth(chosenUserModel);
  assert.ok(auth?.auth.apiKey && isDirectDeepSeek(auth.auth.baseUrl ?? chosenUserModel.baseUrl));
  process.env.PI_RMB_TEST_API_KEY = auth.auth.apiKey;
  process.env.DEEPSEEK_API_KEY = auth.auth.apiKey;
} else {
  process.env.DEEPSEEK_API_KEY = "fixture-no-requests";
}

const settings = {
  extensions: [join(import.meta.dirname, "index.ts")],
  defaultProvider: chosenProvider, defaultModel: flashId, defaultThinkingLevel: "off", defaultTools: [],
  retry: { enabled: false }, compaction: { enabled: false },
};
writeFileSync(join(fixtureAgent, "settings.json"), JSON.stringify(settings));
writeFileSync(join(fixtureAgent, "models.json"), JSON.stringify({ providers: definitions }));
writeFileSync(join(project, "example.txt"), "Synthetic verification workspace.\n");
console.log("Validation folder:", fixture);

let view = null;
const driver = createPiSdkDriver({
  agentDir: fixtureAgent,
  catalogFilePath: join(fixture, "runtime-catalog.json"),
  desktopExtensions: { onChanged(runtime) { view = runtime.declarations.find((item) => item.id === "rmb-cost") ?? null; }, onInvalidated() {} },
});
const { workspace } = await driver.syncWorkspace(project, "费用验证");
const session = await driver.createSession(workspace, { title: "人民币费用隔离验证" });
const ref = session.ref;
const probe = (text) => driver.sendUserMessage(ref, { text, attachments: [] });
const { store, pricing } = sharedServices(process.env.PI_RMB_COST_DATA_DIR);
try {
  const deadline = Date.now() + 5000;
  while (!view && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(view?.title === "人民币费用", "Pi-gui did not discover the real workbench view");
  const commands = await driver.getSessionCommands(ref);
  assert.ok(commands.some((item) => item.name === "rmb-cost"));
  for (const [provider, modelId] of [...Object.keys(definitions).map((provider) => [provider, flashId]), ["deepseek", "deepseek-v4-pro"]]) {
    await driver.setSessionModel(ref, { provider, modelId });
    assert.ok(billableModel(modelId), "No official CNY rate");
    const snapshot = await driver.openSession(ref);
    assert.equal(snapshot.config.provider, provider);
  }
  await driver.setSessionModel(ref, { provider: chosenProvider, modelId: flashId });
  await pricing.refresh(true);
  assert.ok(pricing.snapshot().verifiedAt && pricing.snapshot().versions.length);
  console.log("PASS: packaged Windows driver registered 人民币费用 and /rmb-cost; all five model selections resolved.");

  if (useLive) {
    await probe("Reply exactly OK. This is a synthetic price-meter check. Do not use any tools.");
    const timeLimit = Date.now() + 25_000;
    while (!store.receipts(ref.sessionId).some((entry) => entry.tokens) && Date.now() < timeLimit) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const sessionFile = await driver.getSessionFilePath(ref);
    const entries = readFileSync(sessionFile, "utf8").trim().split(/\r?\n/).map(JSON.parse);
    const assistant = entries.findLast((entry) => entry.type === "message" && entry.message.role === "assistant")?.message;
    assert.ok(assistant && assistant.stopReason !== "error" && readBuckets(assistant.usage), "No usable live usage");
    const rows = store.receipts(ref.sessionId);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].tokens, readBuckets(assistant.usage));
    const summary = summarizeSession(rows, pricing.snapshot(), pricing.holidaySets());
    assert.equal(summary.billed, 1);
    const balance = await officialBalance(flashModel(), {
      async getApiKeyAndHeaders(model) {
        const auth = await authRuntime.getAuth({ ...chosenUserModel, baseUrl: model.baseUrl });
        return { ok: Boolean(auth?.auth.apiKey), apiKey: auth?.auth.apiKey, baseUrl: auth?.auth.baseUrl };
      },
    });
    assert.ok(balance.rows.length);
    console.log(JSON.stringify({ confirmed: "original provider usage & balance API", tokens: rows[0].tokens,
      model: rows[0].model, fee: summary.total, tier: summary.latest[0].tier, currencies: balance.rows.map((row) => row.currency) }));

    await driver.reloadSession(ref);
    const restored = summarizeSession(store.receipts(ref.sessionId), pricing.snapshot(), pricing.holidaySets());
    assert.equal(restored.total, summary.total);
    assert.equal(restored.billed, 1);
    console.log("PASS: runtime reload retained the live receipt once.");
  } else {
    // A real new session persists only after its first reply. This local synthetic
    // message allows the isolated GUI to display the pre-existing test thread.
    const path = await driver.getSessionFilePath(ref);
    const entries = readFileSync(path, "utf8").trim().split(/\r?\n/).map(JSON.parse);
    const previous = entries.findLast((entry) => entry.id)?.id ?? null;
    appendFileSync(path, JSON.stringify({
      type: "message", id: "4acbfe13", parentId: previous, timestamp: new Date().toISOString(),
      message: { role: "user", content: [{ type: "text", text: "本地验证线程，无模型请求。" }], timestamp: Date.now() },
    }) + "\n");
  }
  writeFileSync(join(fixture, "validation.json"), JSON.stringify({ project, fixtureAgent, sessionId: ref.sessionId }));
} finally {
  await driver.closeSession(ref);
  delete process.env.PI_RMB_TEST_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
}

function flashModel() {
  return { provider: chosenProvider, id: flashId, baseUrl: "https://api.deepseek.com" };
}
