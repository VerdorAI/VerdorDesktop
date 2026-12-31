<!-- init-deep:synced@f703a5ea -->

# components · 知识索引

## 概述

`VerdorDesktop` 渲染进程的跨业务基础组件与渲染基础设施层，涵盖 `@base-ui/react` 无头交互原语、`motion/react` 动效基元、CodeMirror 6 统一代码编辑器、Tiptap v3 Markdown 所见即所得编辑器、四层统一 Markdown 渲染引擎（`VerdorMarkdown`）、悬浮查找替换栏、三级分层多色图标网关与物理标签拖拽体系。

## 目录结构

```text
src/renderer/components/
├── index.ts                # 组件层聚合出口（导出 ui / common / icons；推荐按子路径按需导入）
├── ui/                     # 50 个 @base-ui/react 无头原语、m.* 动效基元、anchored-portal、modal-layer-context、docked-rim、headless-popover、lucide-icon-picker 与 Prompt-Kit 复合原语
├── common/                 # 跨业务复合组件（CodeBlock / DiffViewer / CommandPalette / MermaidDiagram / MediaLightboxModal / QuickLookPreviewBubble / QuitGuardHud / ContextualDeviceScopePill / ScrollEdgeBlurFade / ToastViewport / VirtualList）
├── code-editor/            # 统一代码编辑器与连接带差异/三栏合并懒加载入口（UnifiedCodeEditor / CodeSourcePreview / RibbonDiffEditor / ThreeWayMergeEditor / highlightLines + extensions/ + languages/ 18+ 语言 + renderers/）
├── markdown/               # 统一四层 Markdown 渲染引擎（VerdorMarkdown / frontmatter / preprocessor / streamPacer / streamBlurPlugin / profiles / streamdownConfig / MarkdownBlockReveal + blocks/）
├── markdown-editor/        # Tiptap v3 块级所见即所得编辑器（MarkdownWysiwygEditor / ParagraphGutter / ReviewDraftPopover / SelectionBubbleToolbar / blockModel / serializer + nodes/）
├── find-bar/               # 统一悬浮查找与替换引擎（FloatingFindBar / useSheetFindController / findEngine / domFindAdapter）
├── icons/                  # 多色品牌/文件/Harness 图标网关（aiBrandRegistry / fileTypeIconRegistry / AiBrandIcon / FileTypeColorIcons / HarnessBrandIcons / NativeHarnessIcons / VerdorBrandIcon）
├── label-drag/             # 物理随风摇曳标签拖拽、投放区注册表与对话顶部悬浮拖拽回收坞（LabelDragOverlay / LabelTrashDropDock / manager / physics）
└── layout/                 # 跨面板复用布局组件（SessionSkillsPopover / WindowControls）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 调整或扩展基础无头原语与浮层遮挡 | `ui/` (`index.ts` / `modal-layer-context.tsx` / `headless-popover.tsx`) | 基于 `@base-ui/react` 与 `m.*`，提供 `data-slot`、无头浮层原语与 `ModalOcclusionTracker` |
| 修改统一代码编辑器或语法高亮 | `code-editor/` (`UnifiedCodeEditor.tsx` / `languages/registry.ts` / `highlightLines.ts`) | 基于 CodeMirror 6 + Lezer，同步复用于 `CodeBlock`（`common/useHighlightedCodeLines.tsx`）与右键审阅槽 |
| 修改四层流式 Markdown 渲染或表格/代码块 | `markdown/` (`VerdorMarkdown.tsx` + `blocks/`) | 含 `frontmatter.ts`、`preprocessor.ts`、`streamPacer.ts`、`streamBlurPlugin.ts`、`AdaptiveMarkdownTable.tsx`、`FencedCodeRouter.tsx` |
| 修改右侧文件预览的所见即所得 Markdown 编辑器 | `markdown-editor/` (`MarkdownWysiwygEditor.tsx` + `nodes/`) | 仅允许右侧面板通过 `React.lazy()` 懒加载，严禁聊天时间线静态导入 |
| 修改跨视图查找/替换栏 | `find-bar/` (`FloatingFindBar.tsx` / `useSheetFindController.ts`) | 同时支持 CodeMirror 6 源码/差异视图与渲染 DOM 高亮检索 |
| 新增 AI 品牌或文件/目录类型多色图标 | `icons/` (`aiBrandRegistry.ts` / `fileTypeIconRegistry.ts`) | 分 Tier 0/1/2 按需加载，全仓唯一允许导入第三方静态 SVG 资产包的收口网关 |
| 修改物理标签拖拽或对话顶部悬浮回收坞 | `label-drag/` (`manager.ts` / `LabelTrashDropDock.tsx`) | 支持正向投放区与逆向 `discard` 可移除契约、防自吞与 4s 撤回 |
| 修改 `⌘K` 命令面板、Diff 视图、媒体灯箱或退出胶囊 | `common/` (`CommandPalette.tsx` / `DiffViewer.tsx` / `MediaLightboxModal.tsx` / `QuitGuardHud.tsx`) | `DiffViewer` 统一懒加载委托 `code-editor/diff/`（CodeMirror 6 + Lezer 单引擎，零 `@pierre/diffs`） |

## 约定

- **单轨 UI 原语、动效与唯一弹簧真源**：全仓统一使用 `@base-ui/react`（严禁 `@radix-ui/*`）与 `motion/react` 的 `m.*`（配合根层 `<LazyMotion strict>`，严禁 `framer-motion`）；物理弹簧参数仅允许从 `@/lib/motion` 导入 `SPRING_VELVET_*`（规则 I 拦截业务与组件私写 `stiffness:`/`damping:`）；
- **第三方图标唯一导入网关（规则 E）**：全仓仅允许 `icons/aiBrandRegistry.ts` 导入 `@lobehub/icons-static-svg`，仅允许 `icons/fileTypeIconRegistry.ts` 导入 `@react-symbols/icons`（严禁 `@react-symbols/icons/utils`、`@lobehub/icons` 主包与 `@lobehub/ui`）；`lucide-react/dynamicIconImports` 经 `vite.config.mts` 独立拆包，供 `ui/lucide-icon-picker.tsx` 懒加载；
- **原语零业务耦合与懒加载边界**：`ui/` 组件仅由 Props、Context 与 `ModalOcclusionTracker` 驱动，严禁耦合业务 Store；`code-editor/` 与 `markdown-editor/` 须通过 `React.lazy()` 按需分包，严禁打入聊天首屏；
- **层级、圆角与无头浮层纪律**：遵守 `scripts/check-ui-sop.mjs` 规则 B/G/H，禁止硬编码 `z-40`/`z-50`/`z-[>=10]`、禁止越界或裸像素圆角、严禁使用已废止的 `--popover-footer`/`--popover-rail`/`--popover-hairline`/`--popover-subsurface` 令牌。

## 反模式

- 在 `features/` 或其他 `components/` 中绕过 `aiBrandRegistry.ts` / `fileTypeIconRegistry.ts` 直接导入第三方图标包；
- 在聊天时间线组件静态导入 `markdown-editor/` 或在 `ui/` 原语中直接订阅业务 Store（如 `useSessionStore`）；
- 在组件内私写 `stiffness:` / `damping:` 弹簧常量、遗漏 `ModalOcclusionTracker` 导致原生 `WebContentsView` 穿透全屏弹层，或在流式 Markdown 中每帧重建 `components` 映射破坏 `React.memo` 冻结。

## 调试路径

1. **静态 UI 规范、图标越界或弹簧违例** → 运行 `pnpm run check:ui-sop` 检查规则 A–I 定位；
2. **Markdown 渲染、所见即所得编辑或代码高亮回归** → 运行 `pnpm exec vitest run tests/unit/renderer` 筛选 `markdown-*`、`unified-code-editor-*`、`unified-diff-*`、`streamdown-*`；
3. **品牌/文件图标或查找栏问题** → 运行 `tests/unit/renderer/ai-brand-icons.test.tsx`、`file-type-icons.test.tsx` 与 `find-bar` 相关单测。
