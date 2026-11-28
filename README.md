# Pi-gui 人民币费用

简体中文 · [English](README.en.md)

在 Pi-gui 工作台查看 **DeepSeek 直连请求的人民币费用**。模型切换时更新当前费率，流式请求结束后记录用量。费用按中国标准时间的峰谷档计算，并按缓存命中、缓存未命中和输出分开统计。

已验证 Windows 版 Pi-gui **1.0.1**。支持 `openai-completions` 接口的 DeepSeek 官方直连 Flash 和 V4 Pro。给 Flash 配置多个上下文长度时，各档按同一个官方模型计价。

## 安装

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
