# Pi-gui RMB Cost

[简体中文](README.md) · English

Track the **estimated cost of direct DeepSeek requests in Chinese yuan (CNY)** in the Pi-gui workbench. The panel updates the displayed rates when you switch models and records usage when a streaming request finishes. It uses Beijing time to select peak or off-peak rates and shows separate costs for cache hits, cache misses, and output tokens.

Tested with Pi-gui **1.0.1** on Windows. Supports DeepSeek Flash and V4 Pro through the official API using Pi's `openai-completions` provider. Flash configurations with different context window sizes use the same official Flash rates.

## Install

1. [Download the Windows package `pi-gui-rmb-cost-1.0.0.zip`](https://github.com/Crystalman/pi-gui-rmb-cost/releases/download/v1.0.0/pi-gui-rmb-cost-1.0.0.zip).
2. Quit Pi-gui and extract the `rmb-cost` folder into your Pi agent configuration directory. The default Windows directory is `%USERPROFILE%\.pi\agent`. If you use `PI_CODING_AGENT_DIR` or moved your configuration, use the directory Pi-gui currently loads.
3. Back up `settings.json` in that directory. Append the absolute path to `rmb-cost/index.ts` to the `extensions` array. If the array is missing, add it. Keep your existing settings.

   ```json
   {
     "extensions": ["C:/Users/YourName/.pi/agent/rmb-cost/index.ts"]
   }
   ```

4. Start Pi-gui and open a thread. Press **`Ctrl+Alt+B`** to open the workbench, click **`+`**, and select **人民币费用** (RMB Cost).

The panel uses the DeepSeek credentials already configured in Pi's model registry to query your balance.

## How estimates work

- **Thread total.** The ledger starts recording when the extension is enabled. Switching models or branches within the same thread keeps existing records. A fork records usage from its own new requests.
- **Peak, off-peak, and rate changes.** The extension checks DeepSeek's official CNY price table every six hours and uses Beijing time and China's public holiday calendar. Weekend make-up workdays use off-peak rates. Click **立即刷新费率** to check for rate changes immediately. If verification fails, the last valid rate table stays in use. The panel flags requests that may be affected by a rate change with an unknown effective time.
- **Account balance.** The panel queries your balance when opened and about 30 seconds after a batch of requests finishes. It shows paid and granted balances in the account's original currency. The balance includes account-wide activity. Thread totals are estimates based on the official CNY price table.
- **Additional usage.** The ledger includes reported usage for context compaction, branch summaries, and cache warming when it can attribute the requests. It marks usage with missing billing information as pending. Pi-gui's automatic thread titles, requests invisible to the extension, and external tool calls can incur additional charges.

[DeepSeek CNY pricing](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) · [DeepSeek balance API](https://api-docs.deepseek.com/api/get-user-balance/) · [China public holiday calendar](https://github.com/NateScarlet/holiday-cn)

## Data, updates, and removal

The extension stores usage and rates in `rmb-cost-data/rmb-cost.sqlite` under the Pi agent configuration directory. The database keeps billing metadata such as request times, model IDs, and token counts. The extension sends credentials for balance queries only to the official DeepSeek balance endpoint. Use `/rmb-cost` to see a text summary or `/rmb-cost --refresh` to check the latest rates first.

To update the extension, quit Pi-gui and replace the `rmb-cost` folder. Keep the adjacent `rmb-cost-data` folder to retain your ledger. If a Pi-gui update changes the workbench interface, use `/rmb-cost` to view the estimate. To uninstall, remove the extension's entry from the `extensions` array in `settings.json` and restart Pi-gui. Keep `rmb-cost-data` if you want to recover your usage history after reinstalling.

## Build from source

With Node.js 22.19 or newer, run these commands in the repository root:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd test
```

Copy `index.ts`, `pricing.mjs`, `store.mjs`, `meter.mjs`, `view-host.mjs`, `wire.mjs`, and `dist/desktop.js` into `rmb-cost`, preserving their relative paths. Then register the extension as described above. The workbench view communicates with its backend through the [Pi-gui desktop extension interface](https://github.com/minghinmatthewlam/pi-gui/blob/main/docs/chord-desktop-extension-design.md).

Tests cover tariff boundaries, holidays, rate changes, offline fallback, cache rates, additional usage, retry deduplication, and balance refresh. Live verification covered one DeepSeek Flash streaming request and the official balance API. Pro model switching was also verified, and Pro pricing was tested with fixtures.

## License

This project uses the [MIT license](LICENSE). The desktop bundle includes Chord, which is covered by the [third-party notices](THIRD_PARTY_NOTICES.md).
