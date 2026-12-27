<!-- init-deep:synced@f703a5ea -->

# preload · 知识索引

## 概述

Electron 受限沙盒预加载层（`contextIsolation: true`），经 `scripts/build-electron.mjs` 并行产出三份独立脚本：主工作台窗口预加载 `dist/preload/index.cjs`（暴露白名单 `window.verdor` 与多设备定向 `forNode(nodeId)`）、独立电脑控制浮窗极简预加载 `dist/preload/computer-control.cjs`（仅暴露 `window.verdorComputerControl`）以及插件独立窗口轻壳极简预加载 `dist/preload/plugin-window.cjs`（仅暴露 `window.verdorPluginWindow`）。

## 目录结构

```text
src/preload/
├── index.ts                # 主工作台窗口入口：组装并暴露 window.verdor 白名单对象与 forNode(nodeId) 定向视图
├── computer-control.ts     # 电脑控制浮窗专用极简入口：仅暴露 window.verdorComputerControl（与 window.verdor 完全隔离）
├── plugin-window.ts        # 插件独立窗口与附属气泡专用极简入口：仅暴露 window.verdorPluginWindow（与 window.verdor 完全隔离）
└── namespaces/             # 按 18 个业务域拆分的受控 IPC 桥接命名空间
    ├── index.ts            # 命名空间聚合导出与 defaultPreloadInvoke / subscribeIpcEvent 基础设施
    ├── artifact.api.ts     # 产物版本库、分块内容与评论线程桥接（嵌套命名空间 artifact）
    ├── automation.api.ts   # 自动化计划与运行历史桥接（嵌套命名空间 automation）
    ├── background.api.ts   # 后台任务与交互式 PTY 终端桥接
    ├── browser.api.ts      # 主窗口原生 WebContentsView 控制与自动化事件桥接（嵌套命名空间 browser）
    ├── computer.api.ts     # 本机电脑控制白名单请求与状态订阅（嵌套命名空间 computer）
    ├── config.api.ts       # 脱敏配置摘要、Write-Only 服务商凭据与诊断桥接
    ├── connection.api.ts   # 连接管理、本机探活、非密偏好、目录选择与全局通知订阅（含 onQuitGuardState）
    ├── deep-link.api.ts    # verdor:// 魔术地址冷热唤醒与零明文确认桥接（嵌套命名空间 deepLink）
    ├── devices.api.ts      # 多设备并行连接池、路由策略与直连凭据桥接（嵌套命名空间 devices）
    ├── diagnostics.api.ts  # 诊断日志脱敏导出与本机日志目录定位桥接（嵌套命名空间 diagnostics）
    ├── hub.api.ts          # VerdorHub 账号认证、OAuth2、配对兑换与 TOFU 桥接（嵌套命名空间 hub）
    ├── notifications.api.ts # 跨平台系统通知与 macOS 刘海灵动岛桥接（嵌套命名空间 notifications）
    ├── plugin.api.ts       # 链接预览、插件信任治理、市场操作与 SDUI 视图桥接
    ├── project.api.ts      # 虚拟项目空间与项目库挂载桥接（嵌套命名空间 project）
    ├── session.api.ts      # 会话管理、流式建会、续话、分叉与事件流订阅桥接
    ├── updater.api.ts      # 双栖更新检查、频道持久化、服务升级与首次引导桥接（嵌套命名空间 updater）
    ├── usage.api.ts        # 订阅配额与本地用量统计桥接（嵌套命名空间 usage）
    └── workspace.api.ts    # 工作区 @ 补全、Git 状态、Worktree、Skills 与斜杠命令桥接
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 新增主工作台跨进程白名单方法 | `namespaces/*.api.ts` + `index.ts` | 同步更新 `../shared/contracts/` 与 `../main/ipc/`；支持按节点路由的方法应使用工厂函数接收 `PreloadInvokeFn` |
| 检查 `window.verdor` 顶层与嵌套结构 | `index.ts` | 注意 `browser`、`computer`、`project`、`updater`、`hub`、`deepLink`、`devices`、`usage`、`automation`、`artifact`、`notifications`、`diagnostics` 为嵌套命名空间，另含 `forNode(nodeId)` |
| 修改独立电脑控制浮窗桥接 | `computer-control.ts` | 严格白名单校验 `ALLOWED_INTENTS` 与 `ALLOWED_CONFIRM_DECISIONS`，禁止扩展至其他业务 IPC |
| 修改插件独立窗口极简桥接 | `plugin-window.ts` | 仅挂载于 `plugin-window.html`，严禁向插件子窗注入主工作台 `window.verdor` 或裸 `ipcRenderer` |
| 排查事件订阅泄漏 | `namespaces/*.api.ts` | 确认每个 `on*` 均返回幂等注销函数 `() => void` |

## 约定

- **严禁裸露 `ipcRenderer`**：绝对禁止向 `window` 暴露 `ipcRenderer`、`ipcRenderer.send`、`IpcRendererEvent` 或接收任意动态通道字符串的转发函数；`forNode(nodeId)` 仅对白名单命名空间附加 `{ __verdorNodeId }` 路由参数；
- **多窗口桥接隔离**：电脑控制辅助浮窗（`src/main/computer/control-window.ts`）只挂载 `computer-control.cjs`，插件独立窗口与附属气泡（`src/main/plugin-window/`）只挂载 `plugin-window.cjs`，均严禁注入主桥接 `window.verdor`；
- **契约与注销一致性**：`window.verdor` 必须严格满足 `../shared/contracts/desktop-api.ts` 定义的 `VerdorDesktopApi`，所有 `on*` 订阅返回幂等注销回调 `() => void`。

## 反模式

- 在 `preload/` 中引入 Node 文件/网络模块或直接引用 `src/main/` 业务代码；
- 在支持多设备的命名空间直接写死 `ipcRenderer.invoke` 而忽略注入的 `PreloadInvokeFn`，导致 `forNode(nodeId)` 定向调用失效；
- 主进程 `ipcMain.handle` 抛出带自定义属性的 Error 并指望渲染层读取——Electron 结构化克隆通常仅保留 `Error.message`，可区分错误须采用稳定前缀或结构化返回。

## 调试路径

1. **渲染层报 `window.verdor.xxx is not a function` 或新增通道未生效** → 确认已在 `namespaces/*.api.ts`、`index.ts`、`shared/contracts/desktop-api.ts` 与 `main/ipc/` 同步接入，并重新运行 `pnpm run build:electron`；
2. **电脑控制浮窗按钮无响应** → 检查 `computer-control.ts` 白名单集合与 `shared/contracts/channels.ts` 的 `IPC_COMPUTER_CONTROL` 常量对齐，并确认 `dist/preload/computer-control.cjs` 已重新构建；
3. **构建与类型校验** → 运行 `pnpm run typecheck && pnpm run build:electron`。
