# 安全策略（Security Policy）

**简体中文** · [English](./SECURITY.en.md)

**幽篁（Verdor）桌面与 Web 双运行时工作台（VerdorDesktop）** 遵循 **最小权限隔离**、**零信任沙箱** 与 **凭据不落地渲染进程** 安全基线，保护本地工作区、系统密钥链凭据、跨设备通信链路以及第三方插件与交互产物沙箱边界。

## 客户端与进程安全底线

1. **Electron 强沙盒与四层隔离**：
   - 全部受管 `BrowserWindow` 强制锁定 `contextIsolation: true`、`nodeIntegration: false` 与 `sandbox: true`；
   - `src/preload/` 仅通过 `contextBridge` 暴露严格白名单的 `window.verdor`（主工作台）与极简独立的 `window.verdorComputerControl`（电脑控制浮窗），严禁暴露裸 `ipcRenderer`、`IpcRendererEvent` 或接收任意通道字符串的通用转发器；
   - `src/renderer/` 业务层严禁直接访问 `window.verdor`、Node 或 Electron API，统一经 `@/platform` 适配层并接受运行时能力矩阵门控；`src/shared/` 保持零 Node / Electron / DOM 依赖。
2. **CSP、特权协议与插件/产物沙箱边界**：
   - 应用顶层 `index.html` 声明严格 `Content-Security-Policy`（`default-src 'self'; script-src 'self'`）；`src/main/app/permissions.ts` 仅对主窗口同源放行 `local-fonts` 与 `clipboard-sanitized-write`，拒绝插件与预览分区越权；
   - `ui.iframe@v1` 插件界面运行于 `<iframe sandbox="allow-scripts">` 与按 `(daemonId, pluginId)` 26 位哈希隔离的 `verdor-plugin://` 独占 Origin，并通过 `event.source` / `event.origin` 双向校验 `postMessage`；
   - 网页产物在 Electron 端运行于每产物独占 26 位哈希 Origin 的 `verdor-artifact://`（路径穿越于 `new URL()` 折叠前预拦截，HTML 响应强制 `Cache-Control: no-store`），在纯 Web SPA 端运行于去除 `allow-same-origin` 的 Opaque Origin `/artifact-sandbox.html`；
   - 主进程由 `src/main/app/network-guard.ts` 集中持有 `session.defaultSession.webRequest.onBeforeRequest` 与 `will-download` 守卫，沿祖先帧链拦截 `<iframe srcdoc>`/`data:` 外联绕过、强控 7 个只读 HTTPS CDN 白名单 / 纯离线模式，并强制所有产物下载经系统「另存为」对话框确认。
3. **凭据隔离、本地通信校验与供应链验签**：
   - 任何模型 API Key、OAuth 刷新令牌、`vhub_` 节点令牌或 `vdir_` 直连令牌**绝不落盘至渲染进程或 `localStorage`**；
   - `~/.verdor/desktop/` 私有目录锁定 `0700`、敏感文件 `0600` 并经 `lstatSync` 拒绝符号链接：`DesktopStore` 仅持久化非密偏好、远端档案与窗口几何；Hub 凭证（`hub_session.enc.json`）与直连凭据（`direct_credentials.enc.json`）仅在操作系统 `safeStorage` 可用时加密落盘，否则显式降级至进程内存；
   - 远端与多设备连接强制执行 Direct TLS 叶证书 SHA-256 钉扎、TOFU 公钥库校验（`known_daemons.json`，损坏拒绝静默回落）、直连端点 SSRF 过滤与 ECDSA P-256 签名验证；`verdor://` 公开深链凭据仅暂存主进程短期内存槽单次消费并全程脱敏日志；
   - 随包基线守护服务（`resources/bin/verdor.gz`）、按需下载与轨道 B 应用内自替换更新强制执行 SHA-256 + Ed25519 离线公钥双验签及防降级校验（打包态禁用环境变量覆盖内置公钥）；
   - 本机电脑控制与 macOS 刘海灵动岛原生辅助程序（`native/`）零网络端口监听，仅经父子 `stdin`/`stdout` NDJSON 管道通信，`stderr` 严禁打印用户明文内容、密码或截图数据，并在父进程退出时自动终止。

## 如何负责任地报告安全漏洞

如果你在 `VerdorDesktop` 中发现沙箱逃逸、Preload/IPC 越权、XSS、路径穿越、SSRF、凭据泄露、验签绕过或原生辅助程序提权风险，**请勿在公开 Issue 或 Pull Request 中披露利用细节**。

请通过以下私密渠道联系我们：

1. **GitHub Security Advisories（推荐）**：在 [VerdorDesktop Security 页面](https://github.com/VerdorAI/VerdorDesktop/security/advisories/new) 提交私密漏洞报告；
2. **安全响应邮箱**：发送详情（含影响版本、运行平台/模式与最小复现步骤）至 <gm@x-lf.cn>（邮件主题建议以 `[VerdorDesktop Security]` 开头）。

我们将在 **72 小时内** 确认收到报告，核实后尽快推进修复、回归测试与安全公告发布。
