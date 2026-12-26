<!-- init-deep:synced@f703a5ea -->

# native · 知识索引

## 概述

`VerdorDesktop` 的平台原生辅助程序源码目录，包含两大独立于 `VerdorDaemon` 的轻量原生活体子进程：**三端本机电脑控制辅助程序（`verdor-computer-helper`，macOS Swift / Windows C++20 UIA / Linux C++17 AT-SPI）**与 **macOS 刘海灵动岛辅助程序（`verdor-notch-helper`，SwiftUI + AppKit）**，均仅通过父子进程 `stdin`/`stdout` NDJSON 管道与 Electron 主进程通信。

## 目录结构

```text
native/
├── computer-helper/              # 本机电脑控制（Computer Use）三端单窗口辅助程序（design/0062）
│   ├── protocol.md               # protocol_version: 1 NDJSON 管道协议、准入黑名单、单调截止时间与三态投递规范
│   ├── conformance/vectors.json  # 跨平台协议一致性测试向量
│   ├── fake/fake-helper.mjs      # 纯 Node NDJSON 测试替身（供单测与无真机环境验证）
│   ├── macos/                    # Swift 5.9+ SwiftPM（macOS 14+，Sources/VerdorComputerHelper/ 6 份源码）
│   ├── windows/                  # CMake 3.22+ / MSVC C++20 静态 CRT（UIA + WGC，src/ 7 份源码）
│   └── linux/                    # CMake 3.20+ / C++17 libatspi + gio/glib（零 xdotool，glibc <= 2.36，src/ 7 份源码）
└── notch-helper/                 # macOS 原生刘海灵动岛辅助程序（design/0073，零第三方依赖、零敏感系统权限）
    ├── fake/fake-notch-helper.mjs # 支持环境变量注入故障/动作的 NDJSON 测试替身
    └── macos/                    # Swift 5.9+ SwiftPM（macOS 14+，Sources/VerdorNotchHelper/ 5 份源码）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 查阅或修改电脑控制管道协议与黑名单 | `computer-helper/protocol.md` + `computer-helper/conformance/vectors.json` | 变更方法或错误码须同步三端实现、测试替身与 `src/main/computer/helper-client.ts` |
| 修改 macOS 电脑控制辅助实现 | `computer-helper/macos/Sources/VerdorComputerHelper/` | `AXWindowEngine.swift`、`WindowCapture.swift`、`WindowMonitor.swift`、`SessionSecurity.swift`、`Protocol.swift`、`ComputerHelperMain.swift` |
| 修改 Windows 电脑控制辅助实现 | `computer-helper/windows/src/` | `uia_engine.{hpp,cpp}`、`wgc_probe.cpp`、`session_guard.hpp`、`protocol.hpp`、`json_codec.hpp`、`main.cpp` |
| 修改 Linux 电脑控制辅助实现 | `computer-helper/linux/src/` | `atspi_engine.{hpp,cpp}`、`session_probe.{hpp,cpp}`（含 `systemd-logind` `ListSessions` 回退）、`protocol.hpp`、`json_codec.hpp`、`main.cpp` |
| 修改 macOS 刘海灵动岛 UI、几何或协议 | `notch-helper/macos/Sources/VerdorNotchHelper/` | `NotchHelperMain.swift`、`NotchPanel.swift`（非激活 `UnconstrainedNotchPanel`）、`NotchView.swift`、`ScreenGeometry.swift`、`Protocol.swift` |
| 编译、架构验签并生成打包清单 | `../scripts/build-computer-helper.mjs` · `../scripts/build-notch-helper.mjs` | 分别产出至 `resources/computer-helper/` 与 `resources/notch-helper/` 并写入对应 `*-manifest.json` |

## 约定

- **零网络监听与父退出即收尾**：两类原生辅助程序严禁打开任何 TCP/UDP/HTTP 或命名 IPC 端口，仅通过继承的 `stdin`/`stdout` 进行紧凑单行 NDJSON 通信；读取到 `stdin` EOF 或断管时必须立即中止未派发动作、释放图形会话锁并以退出码 `0` 退出；
- **隐私脱敏与安全黑名单**：运维诊断仅输出至 `stderr`，**严禁向 `stderr` 打印任何用户文本、窗口标题、控件值、密码或截图字节**；`computer-helper` 强制排除浏览器、Verdor 自身、终端/Shell、系统设置与密码管理器以及 Windows 高权限进程，密码框统一映射为 `role: "password_field"`、省略 `value` 且 `actions: []`；
- **三端架构与 ABI 硬门禁**：构建脚本强检单架构 64 位 Mach-O / PE / ELF 魔数与 CPU 类型（拒绝 macOS universal/fat 包以保证单架构精确校验），Linux 严禁链接 `libxdo`/`xdotool` 且 glibc 符号上限锁定 `<= GLIBC_2.36`（Debian 12 基线），macOS 安装写盘采用临时文件原子 `rename` 避免 Apple Silicon cs_blob 缓存失效触发 `SIGKILL (137)`；
- **职责边界清晰**：应用发现、每应用首次授权（`computer_use.allowed_apps`）与安全无 Shell 启动归属 Electron 主进程 `src/main/computer/app-launcher.ts`，`computer-helper` 仅负责会话探活、窗口枚举/精确指纹绑定、无障碍树观测与单窗口原子派发；`notch-helper` 保持零敏感系统权限。

## 反模式

- 通过窗口标题或序号模糊匹配绑定窗口（必须基于进程 PID + 启动时间 + 原生句柄/WindowID 精确指纹绑定）；
- 在被绑定窗口处于后台或被遮挡时劫持物理鼠标焦点，或在单窗口截图权限不可用时退化为全屏截屏裁剪；
- 手动拷贝未经过 `build-computer-helper.mjs` / `build-notch-helper.mjs` 验签和写清单的二进制至 `resources/`，导致打包或运行时 SHA-256 校验失败；
- 将 `computer-helper` / `notch-helper` 产物混入 `resources/bin/verdor.gz`（三者清单与打包管线必须完全独立）。

## 调试路径

1. **纯 Node 无原生构建环境验证主进程桥接** → 使用 `fake/fake-helper.mjs` 与 `fake/fake-notch-helper.mjs`，运行 `pnpm exec vitest run tests/unit/main/computer-use-e2e.test.ts tests/unit/main/computer-helper-packaging.test.ts tests/unit/main/notch-helper-client.test.ts`；
2. **本地重新编译并验签原生辅助程序** → macOS 上运行 `node scripts/build-computer-helper.mjs --platform=mac --arch=arm64` 与 `node scripts/build-notch-helper.mjs --arch=arm64`（Windows/Linux 传对应 `--platform` 与 `--arch`）；
3. **排查打包产物签名或清单一校失败** → 核查 `resources/computer-helper/computer-helper-manifest.json`、`resources/notch-helper/notch-helper-manifest.json` 及 `electron-builder.yml` 中的 `extraResources`/`extraFiles`/`signIgnore` 配置。
