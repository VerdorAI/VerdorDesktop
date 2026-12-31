/**
 * `[Renderer]` 幽篁五大业务场景 Markdown 渲染策略声明式注册表（`design/0023`）。
 */

import type { MarkdownProfileConfig, MarkdownProfileId } from './types';

// ==============================
// 导出五大场景 Profile 策略表
// ==============================

/**
 * 按场景 ID 索引的不可变渲染策略矩阵。
 *
 * @remarks
 * 所有业务模块严禁自行拼装 Streamdown 插件或手写正则，均通过本表声明的策略能力集
 * 交由 `<VerdorMarkdown />` 统一装配执行。
 */
export const MARKDOWN_PROFILES: Readonly<Record<MarkdownProfileId, MarkdownProfileConfig>> = {
  'chat-prose': {
    id: 'chat-prose',
    allowStreaming: true,
    enablePacer: true,
    animationMode: 'soft-blur',
    parseFrontmatter: true,
    parseAlerts: true,
    parseInlineRefs: false,
    parseSkillRefs: true,
    extractToc: false,
    repairNestedCodeFences: true,
    codeBlockMode: 'full',
    routeDiffFences: true,
    enableMermaid: true,
    enableMath: true,
    imagePolicy: 'workspace-and-guarded-remote',
    linkPolicy: 'smart-hover',
    allowUserPresetOverride: true,
  },
  'chat-thinking': {
    id: 'chat-thinking',
    allowStreaming: true,
    enablePacer: false,
    animationMode: 'fade-only',
    parseFrontmatter: false,
    parseAlerts: false,
    parseInlineRefs: false,
    extractToc: false,
    repairNestedCodeFences: true,
    codeBlockMode: 'compact',
    routeDiffFences: false,
    enableMermaid: false,
    enableMath: true,
    imagePolicy: 'alt-only',
    linkPolicy: 'smart-no-prefetch',
    allowUserPresetOverride: false,
  },
  'chat-user': {
    id: 'chat-user',
    allowStreaming: false,
    enablePacer: false,
    animationMode: 'none',
    parseFrontmatter: false,
    parseAlerts: false,
    parseInlineRefs: true,
    parseSkillRefs: true,
    extractToc: false,
    repairNestedCodeFences: true,
    codeBlockMode: 'compact',
    routeDiffFences: false,
    enableMermaid: false,
    enableMath: false,
    imagePolicy: 'alt-only',
    linkPolicy: 'smart-hover',
    allowUserPresetOverride: false,
  },
  'file-reader': {
    id: 'file-reader',
    allowStreaming: false,
    enablePacer: false,
    animationMode: 'none',
    parseFrontmatter: true,
    parseAlerts: true,
    parseInlineRefs: false,
    extractToc: true,
    repairNestedCodeFences: false,
    codeBlockMode: 'full',
    routeDiffFences: true,
    enableMermaid: true,
    enableMath: true,
    imagePolicy: 'workspace-and-guarded-remote',
    linkPolicy: 'smart-hover',
    allowUserPresetOverride: true,
  },
  'file-hover': {
    id: 'file-hover',
    allowStreaming: false,
    enablePacer: false,
    animationMode: 'none',
    parseFrontmatter: true,
    parseAlerts: true,
    parseInlineRefs: false,
    parseSkillRefs: true,
    extractToc: false,
    repairNestedCodeFences: false,
    codeBlockMode: 'compact',
    routeDiffFences: true,
    enableMermaid: true,
    enableMath: true,
    imagePolicy: 'workspace-and-guarded-remote',
    linkPolicy: 'smart-no-prefetch',
    allowUserPresetOverride: false,
  },
  'plugin-sdui': {
    id: 'plugin-sdui',
    allowStreaming: false,
    enablePacer: false,
    animationMode: 'none',
    parseFrontmatter: false,
    parseAlerts: true,
    parseInlineRefs: false,
    parseEntityRefs: true,
    extractToc: false,
    repairNestedCodeFences: true,
    codeBlockMode: 'compact',
    routeDiffFences: false,
    enableMermaid: false,
    enableMath: false,
    imagePolicy: 'guarded-remote',
    linkPolicy: 'external-safe-only',
    allowUserPresetOverride: false,
  },
};

/**
 * 读取指定业务场景的只读渲染策略配置。
 */
export function getMarkdownProfileConfig(profile: MarkdownProfileId): MarkdownProfileConfig {
  return MARKDOWN_PROFILES[profile];
}
