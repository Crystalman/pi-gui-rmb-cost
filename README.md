# Pi-gui DeepSeek 人民币费用

简体中文 · [English](README.en.md) · [AI 许愿安装](#用-ai-许愿安装) · [手动安装](#手动安装) · [上游参考与致谢](#上游参考与致谢)

在 Pi-gui 工作台查看 **DeepSeek 直连请求的人民币费用**。模型切换时更新当前费率，流式请求结束后记录用量。费用按中国标准时间的峰谷档计算，并按缓存命中、缓存未命中和输出分开统计。

已验证 Windows 版 Pi-gui **1.0.1**。支持 `openai-completions` 接口的 DeepSeek 官方直连 Flash 和 V4 Pro。给 Flash 配置多个上下文长度时，各档按同一个官方模型计价。

## 用 AI 许愿安装

![AI 安装提示：复制提示词、确认安装目录、重启 Pi-gui，在工作台打开人民币费用](docs/ai-install-zh.png)

在 Windows 上，把下面的整段提示词复制到 **Codex 或其他能操作本机文件的 AI 助手**。如果助手只能聊天，可以直接按[手动安装](#手动安装)操作。

```text
帮我在这台 Windows 电脑安装 Pi-gui DeepSeek 人民币费用扩展。
从 https://github.com/Crystalman/pi-gui-rmb-cost/releases/tag/v1.0.0 下载 pi-gui-rmb-cost-1.0.0.zip。
找出 Pi-gui 实际加载的 Pi agent 配置目录。如果有多个目录且无法确认，请先问我。
解压 rmb-cost 到该目录。修改前备份 settings.json，保留现有设置，只在 extensions 数组中追加一次 rmb-cost/index.ts 的绝对路径。保留已有的 rmb-cost-data 账本。
验证 index.ts、dist/desktop.js 和扩展注册项，并告诉我安装目录和备份路径。安装无需提供 API Key，也请不要发起付费模型请求。
完成后告诉我如何重启 Pi-gui，并在工作台打开「人民币费用」。
```

安装后重启 Pi-gui，打开任意线程，按 **`Ctrl+Alt+B` → `+` →「人民币费用」**。能看到标签页即可确认扩展加载成功。

## 手动安装

1. [下载 Windows 安装包 `pi-gui-rmb-cost-1.0.0.zip`](https://github.com/Crystalman/pi-gui-rmb-cost/releases/download/v1.0.0/pi-gui-rmb-cost-1.0.0.zip)。
2. 退出 Pi-gui，把压缩包里的 `rmb-cost` 文件夹解压到 Pi 的 agent 配置目录。Windows 默认目录为 `%USERPROFILE%\.pi\agent`。如果你指定了 `PI_CODING_AGENT_DIR` 或迁移了配置，就使用 Pi-gui 实际加载的目录。
3. 备份同一目录下的 `settings.json`。在现有 `extensions` 数组末尾追加 `rmb-cost/index.ts` 的绝对路径。如果没有 `extensions` 字段，添加该字段。保留自己的其他设置。

   ```json
   {
     "extensions": ["C:/Users/YourName/.pi/agent/rmb-cost/index.ts"]
   }
   ```

4. 启动 Pi-gui，打开任意线程，按 **`Ctrl+Alt+B`** 打开工作台，点击 **`+` →「人民币费用」**。

现有 DeepSeek 官方凭据由 Pi 的模型注册表管理。面板使用同一套凭据查询余额。

## 金额怎么计算

- **本线程累计。** 从安装启用时开始累计。换模型或在同一线程切分支会保留已记账的请求。派生线程从自己的新请求开始累计。
- **峰谷和价格。** 扩展每 6 小时核验 DeepSeek 官方人民币价目表，并按北京时间和节假日日历选档。周末补班按谷价。可用「立即刷新费率」手动核验。核验失败时沿用上次有效价目表，遇到生效时间不明的调价会标记可能受影响的记录。
- **余额。** 打开面板时查询，一批请求结束约 30 秒后合并刷新。充值与赠金按账户原币种显示。账户余额覆盖整个账户，线程金额按官方人民币价估算。
- **可归属的辅助用量。** 扩展收到可归属的压缩、分支摘要或缓存预热用量时计入。缺少有效计价信息的请求显示「待确认」。Pi-gui 的自动标题、扩展无法观察的请求和外部工具调用可能产生额外费用。

[DeepSeek 人民币价目表](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) · [DeepSeek 余额接口](https://api-docs.deepseek.com/zh-cn/api/get-user-balance/) · [中国节假日数据](https://github.com/NateScarlet/holiday-cn)

## 上游参考与致谢

### 参考了哪些项目

| 上游项目 | 借鉴或使用的内容 | 在本扩展里的实现 |
| --- | --- | --- |
| [Pi-gui v1.0.1 桌面扩展示例](https://github.com/minghinmatthewlam/pi-gui/tree/v1.0.1/examples/desktop-extensions)，以及 [PR Review](https://github.com/minghinmatthewlam/pi-gui/tree/v1.0.1/examples/desktop-extensions/pr-review) 和 [Test Runs](https://github.com/minghinmatthewlam/pi-gui/tree/v1.0.1/examples/desktop-extensions/test-runs) | 参考 `registerDesktopView`、独立前端构建及 Chord 的前后端状态同步方式。 | 把费用面板注册为同一窗口的工作台标签页，并把桌面适配放在独立模块。Pi 扩展入口同时提供 `/rmb-cost`，应用升级后若工作台接口发生变化，仍可访问本地费用摘要。 |
| [Pi-gui Usage](https://github.com/minghinmatthewlam/pi-gui/tree/main/examples/desktop-extensions/usage) 和 [Trace](https://github.com/minghinmatthewlam/pi-gui/tree/main/examples/desktop-extensions/trace) | Usage 展示了如何汇总线程及辅助用量。Trace 展示了如何观察模型调用和扩展事件。两者位于上游 `main`，见 [示例引入记录](https://github.com/minghinmatthewlam/pi-gui/pull/225)。 | 从安装后开始逐笔记录，仅保存计价所需的元数据。根据可用的响应标识去重，在切换分支和重启后保留同一线程的账本，有可归属用量的压缩、分支摘要和缓存预热也能计入。 |
| [dsh-meter 的逐笔计费设计](https://github.com/dshworks/dsh-meter#how-the-money-is-counted) | 借鉴以请求发起时间选峰谷档，以及把最终 Token 数分为缓存未命中、缓存命中和输出三类的做法。它是 DeepSeek Harness 的扩展。 | 在 Pi 的事件及用量字段上独立实现计费。为 Flash 的多种上下文配置匹配同一官方费率，Pro 单独计价。跨档重试或合计用量无法拆分时标记「待确认」。 |
| [Chord](https://github.com/earendil-works/pi/tree/main/packages/chord) | 直接使用 Chord 作为工作台前端与扩展后端之间的通信依赖。 | 前端构建包含 `@earendil-works/chord` 0.87.1，后端使用 Pi-gui 提供的 Chord。发布包保留 [第三方许可](THIRD_PARTY_NOTICES.md)。 |
| [holiday-cn](https://github.com/NateScarlet/holiday-cn) | 读取项目维护的中国节假日年度 JSON 数据。 | 校验日期和公告链接字段，按 DeepSeek 的北京时间规则选档。中国法定节假日和周末使用谷价，包括周末补班。 |

### 针对 Pi-gui 做了哪些改进

- **计价由官价和实际用量驱动。** 本地价目表独立于 `models.json` 中的静态 `cost` 字段。四个已验证的 Flash 档位可使用同一 Flash 费率，模型切换后只影响新请求。已发生的请求用其记录时间匹配对应费率版本。
- **把官价更新接入运行时。** 面板可以立即刷新，后台每 6 小时检查一次。用 `ETag` 避免重复下载，逐行核验人民币单位、三类费率和完整峰谷时段。缓存保存生效时间和核验时间。官网只公布现行价时，标记两次核验之间可能受调价影响的记录。
- **把核对费用需要的信息放进同一标签页。** 显示上一笔、线程累计、当前档位、下次峰谷切换时间，以及按模型和缓存类型拆分的明细。直接通过 Pi 的模型注册表取得现有凭据查询官方余额。连续请求结束后合并刷新余额，并保留账户原币种。

感谢 @minghinmatthewlam 和 Pi-gui 贡献者提供桌面扩展机制及示例，感谢 @lroolle 和 @dshworks 的贡献者公开逐笔计费设计，感谢 @earendil-works 的 Chord 团队，以及 @NateScarlet 和 `holiday-cn` 的贡献者维护节假日数据。

AI 许愿安装的写法参考了 @l1amyi 在 [dsh_token_stats](https://github.com/l1amyi/dsh_token_stats#install-dynamic-plugin-form-current) 中让 AI 根据仓库链接安装扩展的做法。本项目的提示词针对 Windows 上的 Pi-gui，使用已经构建好的 Release 安装包。

## 数据、升级和卸载

用量和费率保存在 agent 配置目录下的 `rmb-cost-data/rmb-cost.sqlite`。账本保存请求时间、模型和 Token 用量等计费元数据。余额查询凭据只用于请求 DeepSeek 官方余额接口，账本只保存计费用量和费率。命令 `/rmb-cost` 可查看线程摘要，`/rmb-cost --refresh` 会先同步官价再显示结果。

升级扩展时，退出 Pi-gui，替换 `rmb-cost` 文件夹并保留相邻的 `rmb-cost-data`。如果新版本的 Pi-gui 改动了工作台接口，先用 `/rmb-cost` 查看费用。卸载时，从 `settings.json` 的 `extensions` 数组移除此扩展的那一项，然后重启 Pi-gui。保留 `rmb-cost-data` 可在重新安装时接着查看历史记录。

## 从源码构建

需要 Node.js 22.19 或更新版本。在仓库根目录运行：

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd test
```

将 `index.ts`、`pricing.mjs`、`store.mjs`、`meter.mjs`、`view-host.mjs`、`wire.mjs` 和 `dist/desktop.js` 按原来的目录结构放进 `rmb-cost`，再按上面的安装步骤注册扩展。工作台页面通过 [Pi-gui 桌面扩展机制](https://github.com/minghinmatthewlam/pi-gui/blob/main/docs/chord-desktop-extension-design.md)与后端通信。

测试覆盖峰谷边界、节假日、调价、离线回退、缓存费率、辅助用量、重试去重和余额刷新。真实验证包括一笔 DeepSeek Flash 流式用量与官方余额接口。Pro 的模型切换已验证，计费规则用固定样例测试。

## 许可证

本项目使用 [MIT 许可证](LICENSE)。构建后的桌面文件包含 Chord，许可见 [第三方声明](THIRD_PARTY_NOTICES.md)。
