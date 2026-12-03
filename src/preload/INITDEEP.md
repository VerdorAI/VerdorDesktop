<!-- init-deep:synced@ba89e3b -->

# preload · 知识索引

## 概述

Electron 受限沙盒预加载层（`contextIsolation: true`，打包产物 `dist/preload/index.cjs`），作为主进程与沙盒渲染进程之间唯一的通信桥梁，通过 `contextBridge.exposeInMainWorld('verdor', ...)` 暴露严格白名单化的 `VerdorDesktopApi`。

## 目录结构

```text
src/preload/
├── index.ts                # 组装并暴露 window.verdor 白名单对象
└── namespaces/             # 按业务域拆分的受控 IPC 桥接命名空间
    ├── index.ts            # 命名空间聚合导出
    ├── connection.api.ts   # 连接与本地 Daemon 探测桥接
    ├── session.api.ts      # 会话管理与事件流订阅桥接
    ├── background.api.ts   # 后台与交互 PTY 桥接
    ├── browser.api.ts      # 主窗口原生 WebContentsView 控制桥接
    ├── project.api.ts      # 虚拟项目空间与挂载管理桥接
    ├── workspace.api.ts    # 工作区、Git 与目录选择桥接
    ├── config.api.ts       # 配置摘要、Harness 开关与诊断桥接
    ├── hub.api.ts          # 远端中继/节点扩展桥接
    └── plugin.api.ts       # 插件列表、视图、动作与信任桥接
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 新增跨进程白名单方法 | `namespaces/*.api.ts` + `index.ts` | 同步更新 `../shared/contracts/` 与 `../main/ipc/` |
| 检查 `window.verdor` 顶层结构 | `index.ts` | 注意 `browser` 与 `project` 为嵌套命名空间字段 |
| 排查事件订阅泄漏 | `namespaces/*.api.ts` | 确保每个 `on*` 监听均返回幂等注销函数 `() => void` |

## 约定

- **严禁裸露 `ipcRenderer`**：绝对禁止向 `window` 暴露 `ipcRenderer`、`ipcRenderer.send` 或接收动态通道字符串的通用转发函数；
- **契约一致性**：暴露的对象结构必须严格满足 `../shared/contracts/desktop-api.ts` 定义的 `VerdorDesktopApi`；
- **注销函数规范**：所有主进程广播订阅（`on*`）必须返回清理回调 `() => void`，供渲染层卸载时移除监听器。

## 反模式

- 在 `preload/` 中引入 Node 原生文件/网络逻辑或主进程业务模块；
- 主进程 `ipcMain.handle` 抛出自定义错误字段并指望渲染层读取——Electron 结构化克隆通常仅保留 `Error.message`。

## 调试路径

1. **渲染层报 `window.verdor.xxx is not a function`** → 核查 `namespaces/*.api.ts` 是否导出并在 `src/preload/index.ts` 与 `shared/contracts/desktop-api.ts` 同步声明，且已重跑 `pnpm run build:electron`；
2. **构建检查** → 运行 `pnpm run typecheck && pnpm run build:electron`。
