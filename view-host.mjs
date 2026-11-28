import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SERVICE_ID } from "./wire.mjs";

// Pi-gui v1.0.1 examples use these host-owned modules. A standalone Pi
// installation can load the billing service without carrying a desktop host.
export async function registerRmbView(pi, meter, source) {
  if (!process.versions.electron || !process.resourcesPath) return false;
  const modules = join(process.resourcesPath, "app.asar", "node_modules");
  const helper = join(modules, "@pi-gui", "extension-ui", "dist", "index.js");
  const chord = join(modules, "@earendil-works", "chord", "dist");
  if (!existsSync(helper) || !existsSync(join(chord, "index.js"))) return false;
  const fromHost = (path) => import(pathToFileURL(path).href);
  const [{ registerDesktopView }, { defineFacet, defineService }, { BACKGROUND_CONTEXT }] = await Promise.all([
    fromHost(helper), fromHost(join(chord, "index.js")), fromHost(join(chord, "context", "index.js")),
  ]);
  const Billing = defineService(SERVICE_ID);
  registerDesktopView(pi, {
    id: "rmb-cost",
    title: "人民币费用",
    source,
    frontend: new URL("./dist/desktop.js", source),
    backend: () => defineFacet({
      id: "local.pi-rmb-cost.backend",
      setup(env) {
        const state = env.replicatedState(meter.snapshot());
        env.own(meter.subscribe((snapshot) => state.replace(BACKGROUND_CONTEXT, snapshot)));
        env.provide(Billing, {
          state,
          async opened(context) {
            context.abortSignal?.throwIfAborted();
            await meter.balance.refresh();
          },
          async refreshPrices(context) {
            context.abortSignal?.throwIfAborted();
            await meter.refreshPrices(true);
          },
          async refreshBalance(context) {
            context.abortSignal?.throwIfAborted();
            await meter.balance.refresh();
          },
        });
      },
    }),
  });
  return true;
}
