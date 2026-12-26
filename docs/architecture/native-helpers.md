# 原生辅助进程层

## 职责与入口

承担独立于 `VerdorDaemon` 与 Chromium 渲染沙盒的平台原生能力执行，包含两大轻量独立子进程及配套协议、测试替身与编译验签脚本：

- **三端本机电脑控制辅助程序（`verdor-computer-helper`，`native/computer-helper/`）**：
  - 协议与一致性向量：`native/computer-helper/protocol.md`（`protocol_version: 1`）、`native/computer-helper/conformance/vectors.json` 与纯 Node 测试替身 `native/computer-helper/fake/fake-helper.mjs`；
  - **macOS（`macos/`）**：Swift 5.9+ SwiftPM（macOS 14+，6 份源码：`ComputerHelperMain.swift`、`AXWindowEngine.swift`、`WindowCapture.swift`、`WindowMonitor.swift`、`SessionSecurity.swift`、`Protocol.swift`）；
  - **Windows（`windows/`）**：CMake 3.22+ / MSVC C++20 静态 CRT（UIA + WGC，7 份源码：`main.cpp`、`uia_engine.{hpp,cpp}`、`wgc_probe.cpp`、`session_guard.hpp`、`protocol.hpp`、`json_codec.hpp`）；
  - **Linux（`linux/`）**：CMake 3.20+ / C++17 `libatspi` + `gio`/`glib`（7 份源码：`main.cpp`、`atspi_engine.{hpp,cpp}`、`session_probe.{hpp,cpp}`、`protocol.hpp`、`json_codec.hpp`）。
- **macOS 原生刘海灵动岛辅助程序（`verdor-notch-helper`，`native/notch-helper/`）**：
  - **macOS（`macos/`）**：Swift 5.9+ SwiftPM（SwiftUI + AppKit，macOS 14+，5 份源码：`NotchHelperMain.swift`、`NotchPanel.swift`、`NotchView.swift`、`ScreenGeometry.swift`、`Protocol.swift`）与测试替身 `native/notch-helper/fake/fake-notch-helper.mjs`。
- **独立构建与验签脚本**：`scripts/build-computer-helper.mjs`（产出至 `resources/computer-helper/` 及 `computer-helper-manifest.json`）与 `scripts/build-notch-helper.mjs`（产出至 `resources/notch-helper/` 及 `notch-helper-manifest.json`），经 `electron-builder.yml` 与 `scripts/after-pack.cjs` 随桌面包分发（macOS 落位 `Contents/Helpers/`，Windows/Linux 落位 `resources/computer-helper/`）。

## 依赖与数据流

- **允许交互方向**：仅由 Electron 主进程（`src/main/computer/helper-client.ts` 与 `src/main/notifications/notch-helper-client.ts`）通过 `child_process.spawn` 校验后拉起，并经继承的 `stdin`（请求）/`stdout`（响应与推送事件）单行紧凑 UTF-8 NDJSON 管道双向通信；运维诊断信息仅输出至 `stderr`。
- **严格隔离边界**：两类辅助进程之间完全分进程隔离，且均不直接连接 `VerdorDaemon`、不暴露任何渲染层接口；预加载层与渲染层严禁直接访问或拉起原生辅助程序。
- **数据流**：主进程编排器（`ComputerController` / `NotchIslandChannel`）携带单调截止时间或界面状态经 NDJSON 管道发送指令 → 原生助手调用 OS 无障碍/窗口捕获或 AppKit 非激活面板 API 执行 → 返回结构化结果或三态投递回执 → 主进程按需转发至 `VerdorDaemon` 或渲染层。

## 边界约束

- **零网络端口监听与父退出即收尾**：两类原生辅助程序严禁打开任何 TCP/UDP 套接字、HTTP 服务或命名 IPC 端口；一旦读取到 `stdin` EOF 或断管，必须立即中止未派发动作（标记 `delivery: "not_dispatched"`）、清空内存快照引用、释放图形会话单占锁（POSIX `flock` / Windows `CreateMutexW`）并以退出码 `0` 退出；违反可通过 `protocol.md` 一致性校验与主进程 `helper-client` / `notch-helper-client` 断管单测检出。
- **电脑控制职责切分与精确指纹绑定**：应用发现、首次每应用授权白名单（`computer_use.allowed_apps`）与安全无 Shell 启动归属 Electron 主进程（`src/main/computer/app-launcher.ts`），`verdor-computer-helper` 仅执行会话探活（Linux 含 `systemd-logind` `ListSessions` 回退）、窗口枚举/精确指纹绑定（`PID + 进程启动时间 + 原生句柄/WindowID`，严禁仅按标题或序号模糊绑定）、无障碍树观测与单窗口原子动作派发；所有请求遵守单调时钟 `remaining_ms` 截止预算（OS 调用上限 5s）并返回 `not_dispatched` / `dispatched` / `unknown` 三态投递；违反可在 `computer-use-e2e.test.ts` 与协议向量校验中检出。
- **准入黑名单与隐私脱敏红线**：`verdor-computer-helper` 强制在 `list_windows` 中排除并在 `bind_window` 中拒绝 5 类目标——Web 浏览器、Verdor 自身（含自身与父进程 PID）、终端/Shell、系统设置与密码管理器/系统凭据弹窗、以及 Windows 高权限/高完整性进程；密码框统一映射为 `role: "password_field"`、省略 `value` 且 `actions: []`；**`stderr` 严禁写入任何用户文本、窗口标题、控件值、密码或截图字节**；违反可在原生源码审查与协议一致性测试中检出。
- **`verdor-notch-helper` 零第三方依赖与零敏感权限**：仅依赖 macOS 系统 SwiftUI/AppKit，零第三方 SwiftPM 包、零辅助功能权限、零屏幕录制权限；异常崩溃或锁屏时由主进程 `NotificationOrchestrator` 自动无感降级回系统通知；违反可在 `native/notch-helper/macos/Package.swift` 与 `notch-helper-client.test.ts` 检出。
- **单架构魔数、Linux ABI 上限与运行时 SHA-256 验签**：`build-computer-helper.mjs` 与 `build-notch-helper.mjs` 强制校验单架构 64 位 Mach-O / PE / ELF 魔数与 CPU 类型（拒绝 macOS universal/fat 以保证单架构精确核验）；Linux 构建强制检查 `ldd` 零缺失、零 `libxdo`/`xdotool` 链接且 `objdump -T` 最大符号版本 `<= GLIBC_2.36`（Debian 12 基线）；打包态运行前主进程通过 `lstatSync` 拒绝符号链接并核验 `*-manifest.json` 的 SHA-256；两类助手的构建与清单管线 100% 独立于 `resources/bin/verdor.gz`；违反可在 `tests/unit/main/computer-helper-packaging.test.ts` 与打包脚本中检出。

## 验证

- 执行 `pnpm exec vitest run tests/unit/main/computer-use-e2e.test.ts tests/unit/main/computer-helper-packaging.test.ts tests/unit/main/notch-helper-client.test.ts`，验证无真机替身协议闭环、魔数/ABI 校验器与清单 SHA-256 验签逻辑。
- 在对应宿主平台上可执行 `node scripts/build-computer-helper.mjs --platform=<mac|win|linux> --arch=<arm64|x64>` 与 `node scripts/build-notch-helper.mjs --arch=<arm64|x64>`（仅 macOS），预期魔数、glibc 基线与 SHA-256 清单校验通过。

## 相关文件

- [架构总览](../../ARCHITECTURE.md)
- [Electron 主进程与边车连接层](./main-sidecar.md)
- [native 知识索引](../../native/INITDEEP.md)
