<!-- init-deep:synced@0315bd3 -->

# components · 知识索引

## 概述

`VerdorDesktop` 渲染进程的跨业务基础组件与渲染基础设施层，整合 `@base-ui/react` 无头交互原语、`motion/react` 动效契约、四层统一 Markdown 渲染引擎（`VerdorMarkdown`）、三级分层多色图标网关与工作台全局浮层组件。

## 目录结构

```text
src/renderer/components/
├── index.ts                # 组件层聚合出口
├── common/                 # 跨业务复合组件（CodeBlock / DiffViewer / MermaidDiagram / CommandPalette / QuitGuardHud / ToastViewport / VirtualList）
├── icons/                  # 多色品牌/文件/Harness 图标网关（aiBrandRegistry / fileTypeIconRegistry / NativeHarnessIcons）
├── label-drag/             # 物理随风摇曳标签拖拽、投放区注册表与对话顶部悬浮拖拽回收坞（LabelTrashDropDock · design/0084）
├── layout/                 # 跨面板复用布局组件（SessionSkillsPopover）
├── markdown/               # 统一四层 Markdown 渲染引擎（VerdorMarkdown / preprocessor / streamPacer / profiles / streamdownConfig / blocks/）
└── ui/                     # @base-ui/react 无头原语、anchored-portal、modal-layer-context 与 Prompt-Kit 复合原语
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 调整或扩展基础交互原语 | `ui/` (`index.ts`) | 基于 `@base-ui/react` 与 `m.*`，提供标准 `data-slot` 与 `ModalLayerContext` 遮挡计数 |
| 修改统一 Markdown 渲染、表格或代码块 | `markdown/` (`VerdorMarkdown.tsx` + `blocks/`) | 含 `profiles.ts`、`preprocessor.ts`、`streamPacer.ts`、`AdaptiveMarkdownTable.tsx`、`FencedCodeRouter.tsx` |
| 新增 AI 品牌或文件/目录类型图标 | `icons/` (`aiBrandRegistry.ts` / `fileTypeIconRegistry.ts`) | 分 Tier 0/1/2 按需加载，唯一允许导入第三方静态 SVG 资产包的收口模块 |
| 修改物理标签拖拽或对话顶部悬浮回收坞 | `label-drag/` (`manager.ts` / `LabelTrashDropDock.tsx`) | 支持正向投放区（输入舱/编辑器/看板状态）与逆向 `discard` 可移除契约、防自吞与 4s 撤回（`design/0084`） |
| 修改 `⌘K` 命令面板、Diff 视图或退出胶囊 | `common/` (`CommandPalette.tsx` / `DiffViewer.tsx` / `pierreDiffConfig.tsx` / `QuitGuardHud.tsx`) | `CodeBlock` 经 `useHighlightedCodeLines.tsx` 复用 `code-editor/` Lezer 高亮；`DiffViewer` 经 `pierreDiffConfig.tsx` 单点懒加载 `@pierre/diffs` 并绑定 Verdor 双主题语义色盘（`spec/0011`） |

## 约定

- **单轨 UI 原语与动效**：`ui/` 与全仓组件统一使用 `@base-ui/react`（严禁引入 `@radix-ui/*`）与 `motion/react` 的 `m.*`（配合根层 `<LazyMotion strict>`，严禁 `framer-motion`）；
- **第三方图标唯一导入网关（规则 E）**：全仓仅允许 `icons/aiBrandRegistry.ts` 导入 `@lobehub/icons-static-svg`，仅允许 `icons/fileTypeIconRegistry.ts` 导入 `@react-symbols/icons`（严禁导入 `@react-symbols/icons/utils`）；
- **原语零业务耦合**：`ui/` 内组件仅由 Props、Context 与 `ModalOcclusionTracker`（`modalOpenCount`）驱动，严禁直接耦合会话/工作区业务 Store；
- **6 级 `--z-*` 与圆角七档阶梯**：遵循 `scripts/check-ui-sop.mjs` 规则 B/G，组件内禁止 `z-40`/`z-50`/`z-[>=10]` 硬编码与越界圆角值，弹层需借助 `modal-layer-context.tsx` 自动抬升在模态遮罩之上。

## 反模式

- 在 `features/` 或其他 `components/` 文件中直接 `import` `@lobehub/icons-static-svg` 或 `@react-symbols/icons`；
- 在 `ui/` 原语中直接订阅业务 Store（如 `useSessionStore`）或跳过 `ModalOcclusionTracker` 导致原生 `WebContentsView` 穿透全屏弹层；
- 在流式 Markdown 渲染中为 `components` 映射注入每帧变动的数组引用，破坏已完成块的 `React.memo` 冻结。

## 调试路径

1. **静态 UI 规范或图标越界报错** → 运行 `pnpm run check:ui-sop` 检查规则 A–G 违例定位；
2. **Markdown 预处理、表格模式或流式节奏异常** → 运行 `pnpm test` 对应 `tests/unit/renderer/markdown-*.test.*` 与 `streamdown-markdown.test.ts`；
3. **品牌或文件图标解析回归** → 运行 `tests/unit/renderer/ai-brand-icons.test.tsx` 与 `file-type-icons.test.tsx`。
