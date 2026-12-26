# 贡献指南（Contributing to VerdorDesktop）

**简体中文** · [English](./CONTRIBUTING.en.md)

感谢你关注 **幽篁（Verdor，`verdor.dev`）桌面与 Web 双运行时工作台（VerdorDesktop）**！

## PR 与 Issue 协作政策（必读）

1. **当前阶段暂不接受外部 PR**：项目正处于主体能力建设与核心架构完善期，**当前阶段拒绝所有外部 Pull Request**；如遇缺陷、交互异常或有功能建议，请统一提交 **Issue**。
2. **主体完善后仅开放 `Fix` 类型 PR**：待软件主体完善并正式开放 PR 后，**仅允许提交 `Fix` 类型（缺陷修复、回归止血、翻译/文案纠偏等）的 PR**，用于对现有内容进行快速补丁修复。
3. **`Feature` 新特性不接受直接 PR，统一走 Issue 审定**：外部直接提交的 `Feature` 往往代表各自不同的产品与交互想法，容易让软件变得臃肿、体验相互排斥并最终不可维护。所有新功能或交互设想请先提交 **Issue**，经核心团队审定并作出决策后再安排开发。

> 下文保留的本地运行、工程硬门禁与校验命令，用于核心开发协作、本地复现排查，以及未来开放 `Fix` 补丁 PR 时的统一基线。查阅结构与索引请先浏览 [AGENTS.md](./AGENTS.md)、[INITDEEP.md](./INITDEEP.md) 与 [ARCHITECTURE.md](./ARCHITECTURE.md)。

---

## 环境要求与本地运行

- **Node.js 22+**
- **pnpm**（本仓锁定 `pnpm-lock.yaml`，请勿使用 `npm` 或 `yarn` 生成其他锁文件）
- 如需本地重新编译 `native/` 原生辅助程序：macOS 需 Swift 5.9+（macOS 14+），Windows 需 CMake 3.22+ 与 MSVC，Linux 需 CMake 3.20+、`pkg-config` 及 `atspi-2` / `gio-2.0` / `glib-2.0` 开发头。

```bash
# 安装依赖
pnpm install

# 构建主进程、预加载与渲染层，并启动 Electron 桌面端（开发态默认隔离，不触碰线上 ~/.verdor/）
pnpm start

# 或仅启动 Vite 渲染层开发服务器（默认端口 5173，用于 Web SPA / UI 调试）
pnpm run dev:renderer
```

---

## 核心工程约束与硬门禁

所有贡献均须满足以下仓库红线（与 CI 门禁一致）：

1. **严格四层进程与依赖隔离**：
   - `src/renderer/` 统一经 `@/platform`（`getVerdorClient()` / `getPlatformCapabilities()`）与宿主交互，**严禁业务层直访 `window.verdor`**；
   - `src/preload/` 严禁暴露裸 `ipcRenderer` 或动态通道转发函数；
   - `src/shared/` 严禁引入 Node、Electron、DOM 或 React 运行时依赖；
   - **严禁手工修改 `src/shared/gen/`**——同步 `proto/verdor/core/v1/*.proto` 后必须运行 `pnpm run proto:gen` 重新生成。
2. **UI/UX 文案、视觉与动效 SOP**：
   - 遵循中央规范 `spec/0007`（面向用户的界面表达与 UX Writing：L0–L2 界面零工程黑话与 Spec-Speak，底层排障信息统一下沉 L3 诊断视图，测试优先使用 `data-slot` 与合规文案）与 `spec/0008`（100% 语义 Token、6 级 `--z-*`、七档 `--verdor-radius-*` 圆角、全局默认 `user-select: none` 仅内容/输入域放行、零 `transition-all` 与独立 `ease-in`、唯一弹簧真源 `@/lib/motion` `SPRING_VELVET_*`）；
   - 所有 UI 改动均须通过 `pnpm run check:ui-sop`（规则 A–I 零违规）并在明暗/双配色下复核。
3. **全栈双语国际化（i18n）**：
   - 新增或修改面向用户的文案须同步更新 `src/shared/i18n/locales/zh-CN/` 与 `en-US/` 对应命名空间 JSON，并保持 `{{param}}` 占位符对称；
   - 变更 `src/shared/types/error-reasons.ts` 时须同步双语 `errors.json` 并通过 `pnpm run check:i18n`。
4. **依赖库治理硬门禁**：
   - 遵循中央规范 `spec/0009` 与 `spec/0011`：优先复用已登记底座，**严禁未经评审擅自 `pnpm add` 或改动 `package.json` 依赖**；
   - Headless UI 原语统一 `@base-ui/react`（严禁重新引入 `@radix-ui/*`），动效统一 `motion/react`（`m.*` + `<LazyMotion strict>`，严禁 `framer-motion` 与渲染层直接导入未裁剪 `motion`）；
   - 第三方多色品牌/文件图标严禁绕过 `src/renderer/components/icons/aiBrandRegistry.ts` 与 `fileTypeIconRegistry.ts` 直接导入。
5. **原生辅助程序与打包安全**：
   - 修改 `native/computer-helper/` 或 `native/notch-helper/` 源码后，请通过 `node scripts/build-computer-helper.mjs` / `node scripts/build-notch-helper.mjs` 执行架构魔数与 SHA-256 清单验签；
   - 修改 `src/main/` 或 `src/preload/` 后须重新运行 `pnpm run build:electron`。

---

## 提交前本地校验

请在发起 Pull Request 前依次运行以下命令并确保全部通过：

```bash
# 1. 双语词典对称性与 ErrorReason 对账门禁
pnpm run check:i18n

# 2. UI/UX 文案、Token、层级、动效、圆角、弹簧与依赖治理静态门禁
pnpm run check:ui-sop

# 3. 全仓 TypeScript 类型检查
pnpm run typecheck

# 4. 完整构建 Electron 主进程/预加载与渲染层
pnpm run build

# 5. 运行独立单元测试（与 GitHub Actions CI 对齐）
pnpm exec vitest run tests/unit

# 6. 如本地具备 VerdorDaemon 或改动涉及关键交互路径，可额外运行全量测试与 E2E
pnpm test
pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts
```

---

## 提交流程（开放 `Fix` PR 后适用 / 核心开发基线）

> 再次提醒：**当前阶段拒绝外部 PR**，请优先提交 Issue 反馈问题或提出 Feature 设想；待主体完善开放 PR 后，外部贡献仅限 `Fix` 补丁类型。

1. Fork 本仓库并从 `master` 切出聚焦单一问题的修复分支（如 `fix/...`），不夹带未经审定的新特性；
2. 保持单次补丁职责聚焦，补充覆盖该缺陷的回归单元测试（主进程与 E2E 测试须隔离临时 `$HOME`，双语用例须在 `afterEach` 恢复 `'zh-CN'`）；
3. 确认全部本地校验通过、未提交未跟踪的临时产物后发起 `Fix` Pull Request，在说明中写明复现步骤、根因、验证命令与双主题复核截图（如涉及 UI 修复）。

---

## 安全报告与行为准则

- 如发现安全漏洞，请**切勿**直接提公开 Issue 或 PR，请参阅 [SECURITY.md](./SECURITY.md) 通过私密渠道上报；
- 所有参与协作的开发者均须遵守 [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。
