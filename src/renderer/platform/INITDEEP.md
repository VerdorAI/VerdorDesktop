<!-- init-deep:synced@0315bd3 -->

# platform · 知识索引

## 概述

`VerdorDesktop` 渲染进程的跨运行时平台适配与宿主能力矩阵统一入口，自动识别 Electron 桌面窗口与纯浏览器 Web SPA 两种环境，将请求分发至 `ElectronIpcAdapter` 或 `WebConnectAdapter`（含纯浏览器 VerdorHub E2EE 中继、IndexedDB TOFU 与双栖更新器），并对桌面独占能力执行诚实拒绝。

## 目录结构

```text
src/renderer/platform/
├── index.ts              # 统一出口：getVerdorClient、getPlatformCapabilities、测试注入辅助
├── runtime.ts            # 运行时探测（detectRuntime）与测试模拟覆盖
├── capabilities.ts       # 宿主能力矩阵与 UnsupportedInWebRuntimeError（UNSUPPORTED_IN_WEB_RUNTIME）
├── electron-adapter.ts   # ElectronIpcAdapter：桥接 preload 暴露的 window.verdor（含 updater / hub / quitGuard）
├── web-adapter.ts        # WebConnectAdapter 兼容重导出入口（实现已拆分至 web/）
└── web/                  # 纯浏览器静态 Web 实现（零 Node/Electron 依赖）
    ├── index.ts          # web/ 聚合出口
    ├── adapter.ts        # WebConnectAdapter（Connect-Web + 16–32ms 微批流合并与 dispose）
    ├── connection.ts     # Web 端连接与直连配置握手
    ├── rpc.ts            # Connect Unary 调用与虚拟中继 URL 分发（resolveEndpointFetcher）
    ├── service-rpc.ts    # 会话/工作区/配置/项目业务 RPC 封装
    ├── plugin-rpc.ts     # Web 端插件与链接预览 RPC 封装
    ├── streams.ts        # 服务端事件流解析与错误映射
    ├── background-stream.ts # 后台任务与 PTY 流式订阅
    ├── hub-client.ts     # WebHubClient：多 Hub OAuth2 PKCE、sessionStorage 凭证与设备目录
    ├── hub-relay-fetch.ts # 浏览器端 WSS → Noise NK → yamux → HTTP/1.1 fetch 隧道桥接
    ├── hub-tofu-idb.ts   # IndexedDbTofuStore / MemoryTofuStore 公钥钉扎存储
    ├── updater.ts        # WebUpdaterBridge：Web 环境更新探测与只读引导状态
    └── storage.ts        # 浏览器本地偏好/档案存储与清洗
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 获取统一客户端或能力矩阵 | `index.ts` | 唯一推荐入口：`getVerdorClient` / `getPlatformCapabilities` |
| 调整桌面与 Web 能力差异 | `capabilities.ts` | 区分本地探活、边车、SSH 隧道、目录选择、原生浏览器、PTY 与 `canAutoEnumerateLocalFonts` |
| 修改 Electron IPC 适配实现 | `electron-adapter.ts` | 消费 `window.verdor`（契约见 `../../shared/contracts/desktop-api.ts`） |
| 修改纯 Web 传输、流或业务 RPC | `web/adapter.ts` + `web/*-rpc.ts` | `textDelta`/`thinkingDelta` 16–32ms 微批合并，销毁调用 `dispose()` |
| 修改浏览器端 Hub E2EE 与 TOFU | `web/hub-client.ts` + `web/hub-relay-fetch.ts` + `web/hub-tofu-idb.ts` | 复用 `@shared/relay` 原语实现纯浏览器零知识隧道 |

## 约定

- 上层 `stores/`、`lib/`、`components/` 与 `features/` **严禁直接访问 `window.verdor`**，必须统一通过 `getVerdorClient()` 与 `getPlatformCapabilities()` 调用；
- 在纯 Web 运行时调用 `probeLocalDaemon`、`selectDirectory` 或请求 `persistent`/`ephemeral`/`ssh_tunnel`/`direct_tcp` 连接时，必须明确抛出 `UnsupportedInWebRuntimeError`（错误码 `UNSUPPORTED_IN_WEB_RUNTIME`）；
- 浏览器端 `WebHubClient` 仅将 `accessToken` 驻留内存，OAuth2 刷新凭证仅存同源 `sessionStorage`（绝不写入 `localStorage`），并在 `pagehide`/`beforeunload`/`unpair` 时释放隧道；
- 所有 `on*` 事件订阅均返回幂等注销函数 `() => void`，独立创建的 `WebConnectAdapter` 销毁时须调用 `dispose()` 释放流与定时器。

## 反模式

- 在 `features/` 或 `stores/` 中用 `window.verdor` 做全局嗅探替代 `getPlatformCapabilities()`；
- 在纯 Web 环境下对不支持的本地桌面功能返回假成功或空占位数据，或将 Hub 凭证写入 `localStorage`。

## 调试路径

1. **Web 模式下报 `UNSUPPORTED_IN_WEB_RUNTIME`** → 核查调用方是否先用 `getPlatformCapabilities()` 判断能力再展示 UI 入口；
2. **浏览器 Hub 中继或 TOFU 测试排障** → 运行 `pnpm test` 对应 `tests/unit/platform/web-hub-relay.test.ts` 与 `web-updater.test.ts`；
3. **渲染进程测试污染全局客户端** → 在测试清理钩子中调用 `resetVerdorClientForTests()`。
