<!-- init-deep:synced@ba89e3b -->

# platform · 知识索引

## 概述

`VerdorDesktop` 渲染进程的跨运行时平台适配与宿主能力矩阵统一入口，自动识别 Electron 桌面窗口与纯浏览器 Web SPA 两种环境，将请求分发至 `ElectronIpcAdapter` 或 `WebConnectAdapter`，并对桌面独占能力执行诚实拒绝。

## 目录结构

```text
src/renderer/platform/
├── index.ts              # 统一出口：getVerdorClient、getPlatformCapabilities、测试注入辅助
├── runtime.ts            # 运行时探测（detectRuntime）与测试模拟覆盖
├── capabilities.ts       # 宿主能力矩阵与 UnsupportedInWebRuntimeError（UNSUPPORTED_IN_WEB_RUNTIME）
├── electron-adapter.ts   # ElectronIpcAdapter：桥接 preload 暴露的 window.verdor
├── web-adapter.ts        # WebConnectAdapter：Connect-Web 客户端（含 16–32ms 微批流合并与 dispose）
└── web/                  # 纯 Web 运行时本地持久化与降级辅助（如 storage.ts）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 获取统一客户端或能力矩阵 | `index.ts` | 唯一推荐入口：`getVerdorClient` / `getPlatformCapabilities` |
| 调整桌面与 Web 能力差异 | `capabilities.ts` | 严格区分 `canFloatPetWindow`、本地目录选择、传输模式 |
| 修改 Electron IPC 适配实现 | `electron-adapter.ts` | 消费 `window.verdor`（契约见 `../../shared/contracts/desktop-api.ts`） |
| 修改纯 Web 传输或流微批 | `web-adapter.ts` | `textDelta`/`thinkingDelta` 16–32ms 微批合并，销毁调用 `dispose()` |

## 约定

- 上层 `stores/`、`hooks` 与 `features/` **严禁直接访问 `window.verdor`**，必须统一通过 `getVerdorClient()` 与 `getPlatformCapabilities()` 调用；
- 在纯 Web 运行时调用 `probeLocalDaemon`、`selectDirectory` 或请求 `persistent`/`ephemeral`/`ssh_tunnel`/`direct_tcp` 连接时，必须明确抛出 `UnsupportedInWebRuntimeError`（错误码 `UNSUPPORTED_IN_WEB_RUNTIME`）；
- 所有 `on*` 事件订阅均返回幂等注销函数 `() => void`，独立创建的 `WebConnectAdapter` 销毁时须调用 `dispose()` 释放流与定时器。

## 反模式

- 在 `features/` 或 `stores/` 中用 `window.verdor` 做全局嗅探替代 `getPlatformCapabilities()`；
- 在纯 Web 环境下对不支持的本地桌面功能返回假成功或空占位数据。

## 调试路径

1. **Web 模式下报 `UNSUPPORTED_IN_WEB_RUNTIME`** → 核查调用方是否先用 `getPlatformCapabilities()` 判断能力再展示 UI 入口；
2. **渲染进程测试污染全局客户端** → 在测试清理钩子中调用 `resetVerdorClientForTests()`。
