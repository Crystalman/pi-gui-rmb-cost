# DeepSeek Cost Meter for Pi-gui

[简体中文](README.md) · English · [Install with AI](#install-with-ai) · [Manual installation](#manual-installation) · [Credits and upstream references](#credits-and-upstream-references)

Track the **estimated cost of direct DeepSeek requests in Chinese yuan (CNY)** in the Pi-gui workbench. The panel updates the displayed rates when you switch models and records usage when a streaming request finishes. It uses Beijing time to select peak or off-peak rates and shows separate costs for cache hits, cache misses, and output tokens.

Tested with Pi-gui **1.0.1** on Windows. Supports DeepSeek Flash and V4 Pro through the official API using Pi's `openai-completions` provider. Flash configurations with different context window sizes use the same official Flash rates.

## Install with AI

![AI installation tips: copy the prompt, confirm the folder, restart Pi-gui, and open the RMB Cost tab](docs/ai-install-en.png)

On Windows, copy the complete prompt below into **Codex or another AI assistant with access to your local files**. If your assistant can only chat, follow the [manual installation](#manual-installation) steps.

```text
Install the DeepSeek Cost Meter for Pi-gui on this Windows computer.
Download pi-gui-rmb-cost-1.0.0.zip from https://github.com/Crystalman/pi-gui-rmb-cost/releases/tag/v1.0.0.
Find the Pi agent configuration directory that Pi-gui actually loads. If more than one directory matches and you cannot tell which is active, ask me first.
Extract rmb-cost into that directory. Back up settings.json before editing. Preserve the existing settings and append the absolute path to rmb-cost/index.ts to the extensions array only once. Keep any existing rmb-cost-data ledger.
Check that index.ts, dist/desktop.js, and the extension entry are present. Tell me the install and backup paths. Installation needs no API key. Please do not send a paid model request.
Tell me how to restart Pi-gui and open the 人民币费用 tab in the workbench.
```

After installation, restart Pi-gui, open any thread, and press **`Ctrl+Alt+B` → `+` → 人民币费用** (RMB Cost). Opening the tab confirms the extension loaded.

## Manual installation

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

## Credits and upstream references

### Projects this extension draws on

| Upstream project | What we used or learned from it | How this extension applies it |
| --- | --- | --- |
| [Pi-gui v1.0.1 desktop extension examples](https://github.com/minghinmatthewlam/pi-gui/tree/v1.0.1/examples/desktop-extensions), including [PR Review](https://github.com/minghinmatthewlam/pi-gui/tree/v1.0.1/examples/desktop-extensions/pr-review) and [Test Runs](https://github.com/minghinmatthewlam/pi-gui/tree/v1.0.1/examples/desktop-extensions/test-runs) | Workbench registration through `registerDesktopView`, a separately built frontend, and state synchronization over Chord. | The cost panel opens as a workbench tab in the same window. Desktop integration lives in a separate module, and `/rmb-cost` can still read the local ledger if a Pi-gui upgrade changes the workbench interface. |
| Pi-gui [Usage](https://github.com/minghinmatthewlam/pi-gui/tree/main/examples/desktop-extensions/usage) and [Trace](https://github.com/minghinmatthewlam/pi-gui/tree/main/examples/desktop-extensions/trace) | Usage demonstrates thread totals and auxiliary usage. Trace demonstrates observing model calls through Pi extension events. Both landed on upstream `main` in [the example extensions PR](https://github.com/minghinmatthewlam/pi-gui/pull/225). | The ledger records individual requests from installation onward and stores billing metadata. It uses available response identifiers to deduplicate entries, retains a thread's ledger across branch switches and restarts, and includes attributable compaction, branch-summary, and cache-warming usage. |
| [dsh-meter's per-request billing design](https://github.com/dshworks/dsh-meter#how-the-money-is-counted) | This extension for DeepSeek Harness illustrates selecting a tariff at dispatch time and pricing final usage in separate buckets for cache misses, cache hits, and output. | The billing implementation uses Pi's own events and usage fields. It maps Flash configurations with different context windows to one official rate and prices Pro separately. Retries and aggregated usage that cross a rate boundary are marked pending when they cannot be attributed to a single rate. |
| [Chord](https://github.com/earendil-works/pi/tree/main/packages/chord) | A direct dependency for communication between the workbench frontend and the extension backend. | The frontend bundles `@earendil-works/chord` 0.87.1 and the backend uses the host's Chord installation. The release package includes the [third-party notice](THIRD_PARTY_NOTICES.md). |
| [holiday-cn](https://github.com/NateScarlet/holiday-cn) | Yearly JSON data for public holidays in China. | The extension validates dates and the announcement link field, then applies the DeepSeek tariff schedule in Beijing time. Public holidays and weekends use off-peak rates, including weekend make-up workdays. |

### What this adds for Pi-gui users

- **Price usage with the official CNY rate card.** The ledger uses a separate rate card from the static `cost` fields in `models.json`. The four tested Flash configurations share the published Flash rates. Model changes apply to new requests, and existing entries use the rate version that corresponds to their recorded time.
- **Verify rates at runtime.** Check manually in the panel or let the extension run its six-hour check. Conditional requests use `ETag`, and validation checks CNY units, all three usage buckets, and the full peak schedule. The rate cache tracks effective and verification times. When a new table lacks an effective date, the ledger flags usage that may be affected between checks.
- **Put cost details and balance in one tab.** See the last request, thread total, current tariff, next transition, and the breakdown by model and token bucket. The extension uses Pi's model registry to look up existing credentials for the official balance API, coalesces refreshes after a batch of requests, and displays the account's original currency.

Thanks to @minghinmatthewlam and the Pi-gui contributors for the desktop extension system and examples, @lroolle and the @dshworks contributors for publishing their per-request billing design, the Chord team at @earendil-works, and @NateScarlet and the `holiday-cn` contributors for maintaining the holiday data.

The AI installation prompt takes inspiration from @l1amyi's [dsh_token_stats](https://github.com/l1amyi/dsh_token_stats#install-dynamic-plugin-form-current) instructions for handing a repository link to an AI agent. This version uses the prebuilt release ZIP and targets Pi-gui on Windows.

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
