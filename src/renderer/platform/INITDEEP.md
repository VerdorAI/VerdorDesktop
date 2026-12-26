<!-- init-deep:synced@f703a5ea -->

# platform · 知识索引

## 概述

`VerdorDesktop` 渲染进程的跨运行时平台适配与宿主能力矩阵统一入口，自动识别 Electron 桌面窗口与纯浏览器 Web SPA 两种环境，分发至 `ElectronIpcAdapter` 或 `WebConnectAdapter`（含浏览器端 VerdorHub E2EE 中继、IndexedDB TOFU、多设备定向 `forNode(nodeId)` 与浏览器通知/诊断降级），并对桌面独占能力执行诚实拒绝。

## 目录结构

```text
src/renderer/platform/
├── index.ts              # 统一出口：getVerdorClient、getPlatformCapabilities、getRuntimeProfile 与测试注入辅助
├── runtime.ts            # 运行时探测（detectRuntime）、运行档位（production/isolated）与测试模拟覆盖
├── capabilities.ts       # 宿主能力矩阵（PlatformCapabilities）与 UnsupportedInWebRuntimeError（UNSUPPORTED_IN_WEB_RUNTIME）
├── electron-adapter.ts   # ElectronIpcAdapter：桥接 window.verdor 全域命名空间与 forNode(nodeId) 定向视图
├── web-adapter.ts        # WebConnectAdapter 兼容重导出入口（实现拆分在 web/）
└── web/                  # 纯浏览器静态 Web 实现（16 文件，零 Node / Electron 依赖）
    ├── index.ts          # web/ 聚合出口
    ├── adapter.ts        # WebConnectAdapter（Connect-Web、16–32ms 微批合流、多设备 forNode 与 dispose）
    ├── connection.ts     # Web 端连接状态机与直连配置握手
    ├── rpc.ts            # Connect Unary 调用、x-verdor-locale 请求头注入与虚拟中继 URL 分发
    ├── service-rpc.ts    # 会话、续话、工作区、配置、项目、用量与自动化业务 RPC 封装
    ├── artifact-rpc.ts   # Web 端产物版本库、分块内容与评论线程 RPC 封装
    ├── plugin-rpc.ts     # Web 端插件、市场与链接预览 RPC 封装
    ├── streams.ts        # 服务端事件流解析、断流重连与错误映射
    ├── background-stream.ts # 后台任务与 PTY 流式订阅
    ├── hub-client.ts     # WebHubClient：多 Hub OAuth2 PKCE、sessionStorage 凭证与设备目录
    ├── hub-relay-fetch.ts # 浏览器端 WSS → Noise NK → yamux → HTTP/1.1 fetch 隧道桥接
    ├── hub-tofu-idb.ts   # IndexedDbTofuStore / MemoryTofuStore 公钥钉扎存储
    ├── diagnostics.ts    # Web 端诊断日志脱敏收集与前端 ZIP 导出实现
    ├── notifications.ts  # Web 端 Browser Notification API 降级适配与状态管理
    ├── updater.ts        # WebUpdaterBridge：Web 环境只读更新探测与引导状态
    └── storage.ts        # 浏览器本地偏好/档案存储与白名单清洗
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 获取统一客户端、定向节点客户端或能力矩阵 | `index.ts` | 唯一推荐入口：`getVerdorClient()`、`getVerdorClient().forNode(nodeId)`、`getPlatformCapabilities()` |
| 调整桌面与 Web 宿主能力边界 | `capabilities.ts` | 涵盖本地探活、边车、SSH 隧道、目录选择、本机文件/日志目录打开、原生浏览器、电脑控制、PTY、本地字体枚举与原生通知 |
| 修改 Electron IPC 适配层 | `electron-adapter.ts` | 消费 `window.verdor`（契约见 `../../shared/contracts/desktop-api.ts`） |
| 修改纯 Web 传输、流或分域 RPC | `web/adapter.ts` + `web/*-rpc.ts` | `textDelta`/`thinkingDelta` 16–32ms 微批合并，请求头自动透传当前界面语言 `x-verdor-locale`，销毁调用 `dispose()` |
| 修改浏览器端 Hub E2EE 中继与 TOFU 信任库 | `web/hub-client.ts` + `web/hub-relay-fetch.ts` + `web/hub-tofu-idb.ts` | 复用 `@shared/relay` 实现纯浏览器零知识加密隧道与断线重连 |
| 修改 Web 端通知或诊断日志导出降级 | `web/notifications.ts` + `web/diagnostics.ts` | 复用 `@shared/diagnostics` 脱敏与纯 JS ZIP 打包 |

## 约定

- 上层 `stores/`、`lib/`、`components/` 与 `features/` **严禁直接访问 `window.verdor`**，必须统一经 `getVerdorClient()` 与 `getPlatformCapabilities()` 调用；
- 在纯 Web 运行时调用 `probeLocalDaemon`、`selectDirectory`、`computer` 控制或请求 `persistent`/`ephemeral`/`ssh_tunnel`/`direct_tcp` 连接时，必须明确抛出 `UnsupportedInWebRuntimeError`（错误码 `UNSUPPORTED_IN_WEB_RUNTIME`）；
- 浏览器端 `WebHubClient` 仅将 `accessToken` 驻留内存，OAuth2 刷新凭证仅存同源 `sessionStorage`（严禁写入 `localStorage`），并在 `pagehide`/`beforeunload`/`unpair` 时释放中继隧道；
- 所有 `on*` 事件订阅均返回幂等注销函数 `() => void`，独立创建的 `WebConnectAdapter` 销毁时须调用 `dispose()` 释放流与定时器。

## 反模式

- 在 `features/` 或 `stores/` 中直接探测 `window.verdor` 替代 `getPlatformCapabilities()`；
- 在纯 Web 运行时对桌面独占能力静默返回假成功或空占位数据，或将 Hub 凭证写入 `localStorage`；
- 在异步回调中混用全局焦点客户端而非 `client.forNode(nodeId)`，导致多设备切换时写入错误节点。

## 调试路径

1. **Web 运行时抛出 `UNSUPPORTED_IN_WEB_RUNTIME`** → 检查调用方是否先以 `getPlatformCapabilities()` 裁剪 UI 入口；
2. **浏览器 Hub 中继重连、TOFU 或 Web 更新器故障** → 运行 `pnpm exec vitest run tests/unit/platform`（覆盖 `web-hub-relay.test.ts`、`bug-0184-web-relay-reconnect.test.ts`、`web-updater.test.ts`、`workspace-presets-bridge.test.ts`）；
3. **单测污染全局客户端单例或运行档位** → 在测试清理钩子调用 `resetVerdorClientForTests()` 与 `setRuntimeProfileForTests(null)`。
