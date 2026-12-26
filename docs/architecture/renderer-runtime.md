# 渲染层与双运行时平台适配

## 职责与入口

承担前端界面渲染、路由守卫、多设备状态归约、双运行时宿主适配与视觉/动效/双语基础设施，打包产物为 `dist/renderer/`（同时运行于 Electron 沙盒窗口与纯浏览器 Web SPA）：

- **应用壳层与路由（`src/renderer/app/`）**：`main.tsx`、`App.tsx`（`I18nextProvider`）、`Providers.tsx`（`<LazyMotion features={domMax} strict>`、流事件桥接、单节点断连清理与 Cookie 双门控）、`NotificationsCoordinator.tsx`、`ErrorBoundary.tsx`、`routes.tsx`（TanStack Router Hash 路由树：`/`、`/connect`、`/nodes/$nodeId` 及下属 `/`、`/sessions/$sessionId`、`/workspace`、`/settings`、`/market`、`/usage`、`/projects`、`/automations`、`/artifacts`）及 `layout/`；
- **双运行时平台适配（`src/renderer/platform/`）**：统一出口 `index.ts`（`getVerdorClient`、`getPlatformCapabilities`、`getRuntimeProfile`）、`runtime.ts`、`capabilities.ts`（能力矩阵与 `UnsupportedInWebRuntimeError`）、`electron-adapter.ts`（`ElectronIpcAdapter` 桥接 `window.verdor` 与 `forNode(nodeId)`）及 `web/`（16 文件纯浏览器实现：`WebConnectAdapter`、Connect-Web 分域 RPC、`x-verdor-locale` 透传、16–32ms 微批合流、`WebHubClient`、浏览器端 Noise NK + Yamux 中继 `hub-relay-fetch.ts`、IndexedDB TOFU `hub-tofu-idb.ts` 以及通知/诊断/更新器降级）；
- **状态层与跨库协调（`src/renderer/stores/`）**：15 个 Zustand 5 业务状态库（`connection`、`session`、`workspace`、`ui`、`project`、`workspace-canvas`、`plugin`、`market`、`browser`、`terminal`、`computer`、`artifact`、`archive`、`automation`、`usage`）及 5 个无循环跨库协调模块（`activeSessionBridge.ts`、`right-side-sanitizer.ts`、`right-side-session.coordinator.ts`、`session-recap.ts`、`session-title.ts`）；
- **领域实体与基础组件（`src/renderer/entities/`、`src/renderer/components/`）**：纯函数时间线/实况看板/Harness 领域实体；`@base-ui/react` 无头原语（`ui/`）、`common/`、CodeMirror 6 统一代码编辑器（`code-editor/`）、四层 `VerdorMarkdown`（`markdown/`）、Tiptap v3 块级所见即所得编辑器（`markdown-editor/`）、悬浮查找替换栏（`find-bar/`）、多色图标单点网关（`icons/`）与物理标签拖拽（`label-drag/`）；
- **20 个垂直业务特性模块（`src/renderer/features/`）**：`approval`、`archive`、`artifacts`、`automation`、`chat-timeline`、`composer`、`connection`、`harness-config`、`hub`、`link-preview`、`market`、`plugins`、`project-library`、`projects`、`right-side`、`settings`、`sidebar`、`terminal`、`usage`、`workspace-inspector`；
- **前端双语、动效真源与主题样式（`src/renderer/i18n/`、`src/renderer/lib/`、`src/renderer/styles/`）**：按语种懒加载 11 命名空间词典（全仓仅本层导入 `react-i18next`）、`lib/motion.ts` 唯一物理弹簧真源（`SPRING_VELVET_*`）、`styles/globals.css`（6 级 `--z-*`、七档 `--verdor-radius-*`）与 `styles/themes/` 双配色四主题（`moon-grove-{light,dark}` 与 `qinqi-seal-{light,dark}`）。

## 依赖与数据流

- **允许依赖方向**：`app/` → 各子层；`features/` → `entities/` / `components/` / `stores/` / `platform/` / `i18n/` / `lib/` / `shared/`；`platform/` → `shared/`（仅 `runtime.ts` 与 `electron-adapter.ts` 受控访问 `window.verdor`）；`entities/` 与 `platform/` 严格零反向依赖 `features/`。
- **禁止依赖方向**：`src/renderer/` 任何代码严禁导入 `src/main/`、`src/preload/`、`electron`、Node 内置模块或直接穿透导入 `src/shared/gen/`。
- **现状对齐说明**：当前 `stores/` 与 `components/` 中存在 17 处对 `@/features/*` 内部辅助模块（草稿解析、Git 布局、SDUI 视图缓存、悬停预览卡、审阅弹窗等）的历史/协同引用；架构目标禁止在此方向继续新增反向依赖，相关跨层纯函数应逐步下沉至 `entities/`、`lib/` 或 `shared/`。
- **数据流**：用户交互（`features/`）→ 触发 Zustand `stores/` action → 经 `getVerdorClient()` / `client.forNode(nodeId)` 分发至 `ElectronIpcAdapter` 或 `WebConnectAdapter` → 服务端流事件经归约器更新 Store 原子切片 → React 细粒度订阅刷新视图；多设备中单节点断连时，由 `Providers.tsx` 的 `cleanupDisconnectedNodeStores` 精准释放该节点分桶状态，不波及其他在线节点。

## 边界约束

- **严禁业务层直访 `window.verdor`**：除 `src/renderer/platform/` 探测与适配实现外，所有 Store、Hook、工具库、组件与 Feature 必须统一通过 `@/platform` 的 `getVerdorClient()`、`forNode(nodeId)` 与 `getPlatformCapabilities()` 调用宿主能力；违反可通过 `rg -n "window\.verdor\b" src/renderer/ --glob '!**/platform/**' --glob '!*.md' --glob '!*.d.ts'` 检出。
- **Web 运行时诚实拒绝与安全存储边界**：纯浏览器模式下调用 `probeLocalDaemon`、`selectDirectory`、`computer` 控制、本机路径/日志打开或请求 `persistent`/`ephemeral`/`ssh_tunnel`/`direct_tcp` 连接时，必须明确抛出 `UnsupportedInWebRuntimeError`（`UNSUPPORTED_IN_WEB_RUNTIME`），不得静默伪造成功；`WebHubClient` 仅将 `accessToken` 驻留内存，OAuth2 刷新凭证仅存同源 `sessionStorage`（严禁写 `localStorage`），TOFU 公钥库落盘 IndexedDB 并在缺失时退化内存；违反可在 `tests/unit/renderer/platform-capabilities.test.ts` 与 `tests/unit/platform/` 检出。
- **UI SOP 规则 A–I 与依赖原语硬门禁（`scripts/check-ui-sop.mjs`）**：
  - *原语与动效单轨（规则 D / E / I）*：Headless UI 统一 `@base-ui/react`（全仓零容忍禁止 `@radix-ui/*` 与 `framer-motion`）；动效统一 `motion/react` `m.*` 配合 `Providers.tsx` 根层 `<LazyMotion features={domMax} strict>`（严禁导入未裁剪 `motion`）；物理弹簧参数唯一真源为 `src/renderer/lib/motion.ts`（`SPRING_VELVET_*`），规则 I 拦截组件私写 `stiffness:`/`damping:`；禁止 `transition-all` 与独立 `ease-in`；
  - *多色图标唯一导入网关（规则 E）*：全仓仅允许 `components/icons/aiBrandRegistry.ts` 导入 `@lobehub/icons-static-svg`、仅允许 `components/icons/fileTypeIconRegistry.ts` 导入 `@react-symbols/icons`（严禁 `@lobehub/icons` 主包、`@lobehub/ui`、`@react-symbols/icons/utils`），`vite.config.mts` 通过虚拟模块插件将 Tier 2 图标与 `lucide-react/dynamicIconImports` 拆为独立懒加载 chunk；
  - *文案、层级、色值、选择基线、圆角与浮层（规则 A / B / C / F / G / H）*：L0–L2 禁用工程黑话与 Spec-Speak（L3 仅豁免 `DiagnosticsView.tsx` 与 `DiagnosticsModal.tsx`）；层级严格使用 6 级 `--z-*`（`--z-local-float: 10` 至 `--z-toast: 50`，禁 `z-40`/`z-50`/`z-[>=10]`）；禁止未豁免硬编码 Hex；`globals.css` 根层默认 `user-select: none` 仅内容与输入域显式放行；圆角仅用七档 `--verdor-radius-*`（2/4/6/8/12/16px，禁 `rounded-3xl`/`4xl` 与局部 `--radius` 覆写）；零容忍废止的 `--popover-footer`/`--popover-rail`/`--popover-hairline`/`--popover-subsurface` 令牌；
  - 以上全部由 `pnpm run check:ui-sop` 自动检出。
- **重型编辑器按需分包与首屏隔离**：CodeMirror 6（`components/code-editor/`）与 Tiptap v3（`components/markdown-editor/`）严禁被聊天时间线（`features/chat-timeline/`）静态导入，须经 `React.lazy()` 或动态 `import()` 独立分包（`FilePreviewSheet.tsx`、`FileHoverCard.tsx`、`useHighlightedCodeLines.tsx` 均采用动态导入；注：当前右侧产物查看器 `DocumentArtifactViewer.tsx` 静态导入 `MarkdownWysiwygEditor`，后续应一并收敛为懒加载）；违反可通过 `rg -n "markdown-editor|components/code-editor" src/renderer/features/chat-timeline/` 检出。
- **`react-i18next` 层级限定与双语齐备**：全仓仅允许渲染层入口（`src/renderer/i18n/index.ts` 与 `src/renderer/app/App.tsx`）导入 `react-i18next`，业务组件通过 `@/i18n/useAppTranslation` 消费双语词典；违反可通过 `rg -n "from ['\"]react-i18next['\"]" src/` 与 `pnpm run check:i18n` 检出。
- **无循环跨 Store 协调、沙盒隔离与 Cookie 双门控**：跨 Store 读取当前活跃会话须经 `stores/activeSessionBridge.ts` 阻断循环导入；插件宿主 `PluginIframeHost` 每次 `postMessage` 必须校验 `event.source` 与 `event.origin`；内置浏览器 Cookie 同步对远端节点默认关闭并经 `Providers.tsx` `shouldSyncBrowserCookiesToNode` 双门控拦截；`archive.store.ts` 仅采信服务端响应绝不本地缓存归档标记；违反可在对应单测与静态检查中检出。
- **路径别名与双配置测试一致性**：`@/*`（`src/renderer/*`）与 `@shared/*`（`src/shared/*`）必须在 `tsconfig.json`、`vite.config.mts`、`vitest.config.mts` 与 `tests/e2e/vitest.e2e.config.mts` 保持一致；常规单测运行于 Vitest `node` 环境并固定 `zh-CN` 语言基线；违反会在 `pnpm run typecheck`、`pnpm run build:renderer` 或 `pnpm exec vitest run tests/unit/renderer` 时暴露。

## 验证

- 执行门禁与构建：`pnpm run check:ui-sop && pnpm run check:i18n && pnpm run typecheck && pnpm run build:renderer`，预期全部 0 违规通过。
- 执行静态跨层扫描：
  - `rg -n "window\.verdor\b" src/renderer/ --glob '!**/platform/**' --glob '!*.md' --glob '!*.d.ts' | rg -v '^\S+:\d+:\s*(\*|//)'`（应无匹配）
  - `rg -n "import\s*\{[^}]*\bmotion\b[^}]*\}\s*from\s*['\"]motion/react['\"]" src/renderer/`（应无匹配）
  - `rg -n "from ['\"]react-i18next['\"]" src/`（仅命中 `src/renderer/i18n/index.ts` 与 `src/renderer/app/App.tsx`）
- 执行单测：`pnpm exec vitest run tests/unit/renderer tests/unit/platform tests/unit/i18n`，预期全部通过。

## 相关文件

- [架构总览](../../ARCHITECTURE.md)
- [renderer 知识索引](../../src/renderer/INITDEEP.md)
- [platform 知识索引](../../src/renderer/platform/INITDEEP.md)
- [stores 知识索引](../../src/renderer/stores/INITDEEP.md)
- [components 知识索引](../../src/renderer/components/INITDEEP.md)
- [features 知识索引](../../src/renderer/features/INITDEEP.md)
