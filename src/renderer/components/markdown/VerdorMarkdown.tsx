/**
 * `[Renderer]` 幽篁全仓统一 Markdown 渲染入口组件 `<VerdorMarkdown />`（`design/0023`）。
 *
 * @remarks
 * 四层协同架构：
 * 1. **Layer 1 场景策略（`profiles.ts`）**：依据 `profile` 声明式决定流式、预处理、富块与安全策略；
 * 2. **Layer 2 自适应流式节奏（`streamPacer.ts`）**：流式平滑档按人眼舒适节奏推进（任意突发 <= 320ms 追平），`isWindowVisible === false` 时可暂停推进（当前主壳层依 `design/0006` §5.4 默认保持激活运行），结束同步 flush；
 * 3. **Layer 3 语义预处理（`preprocessor.ts`）**：纯 TS 确定性剥离 Frontmatter、转译 GFM Alerts / `{{ref:...}}` / 围栏 meta、保护金额 `$` 与抽取 H1–H4 TOC；
 * 4. **Layer 4 Streamdown 渲染与富块呈现**：激活 `AnimateTimeline` 逐词柔焦、前置已完成块 `React.memo` 冻结（超 60 块长回复对全部已完成历史块启用 `content-visibility: auto`）与 Lucide `1.75px` 图标统一。
 */

import * as React from 'react';
import {
  Block,
  Streamdown,
  parseMarkdownIntoBlocks,
  type AnimateOptions,
  type BlockProps,
} from 'streamdown';
import { cn } from '@/lib/utils';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';
import { FrontmatterCard } from './blocks/FrontmatterCard';
import { preprocessMarkdown } from './preprocessor';
import { getMarkdownProfileConfig } from './profiles';
import { createStreamPacer, type StreamPacer } from './streamPacer';
import {
  HeadingIdAllocatorContext,
  VERDOR_CONTROLS_MINIMAL,
  VERDOR_CONTROLS_WITH_TABLE,
  VERDOR_LITERAL_TAG_CONTENT,
  VERDOR_PLUGINS_CJK_ONLY,
  VERDOR_PLUGINS_WITH_MATH,
  VERDOR_RAW_CODE_LANGUAGES,
  VERDOR_STREAMDOWN_ICONS,
  VERDOR_STREAMDOWN_TRANSLATIONS,
  buildMarkdownComponents,
  createHeadingIdAllocator,
  getVerdorAllowedTags,
  getVerdorRehypePlugins,
} from './streamdownConfig';
import type {
  MarkdownDocumentMeta,
  MarkdownProfileConfig,
  MarkdownStreamingStyle,
  VerdorMarkdownProps,
} from './types';

// ==============================
// 导出统一 Markdown 渲染入口组件
// ==============================

/** 长回复超过此总块数时，对全部非末尾已完成历史块开启 `content-visibility: auto` 跳过离屏重排。 */
const DEFERRED_BLOCK_COUNT_THRESHOLD = 60;

/** 控制超长回复历史块是否开启 `content-visibility: auto` 的只读上下文。 */
const DeferCompletedBlocksContext = React.createContext<boolean>(false);

/**
 * 幽篁全仓统一 Markdown 渲染组件。
 *
 * @remarks
 * - 所有历史冻结轮次（`isStreaming === false`）强制以 `mode="static"` + `animated={false}` 零开销渲染；
 * - 严格遵守 React Hook 顺序，绝不在 Hooks 之前早退；
 * - `components` 映射不依赖每帧变化的 `headings` 数组，确保流式期间已完成富块 100% 命中 memo 零重新挂载；
 * - `chat-user` 自动检测内容是否包含多行块级语法，纯行内消息保持单层紧凑气泡，粘贴多行代码/列表则自动块级排布。
 */
export const VerdorMarkdown = React.memo(function VerdorMarkdown({
  content,
  profile: profileId,
  isStreaming = false,
  baseDir,
  workspaceRoot,
  presetOverride,
  scaleOverride,
  onQuoteCodeLines,
  onDocumentMetaChange,
  className,
}: VerdorMarkdownProps) {
  const profile = getMarkdownProfileConfig(profileId);
  const storePreset = useUiStore((s) => s.markdownPreset);
  const storeScale = useUiStore((s) => s.markdownScale);
  const streamingStyle = useUiStore((s) => s.markdownStreamingStyle);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const effectiveStreaming = profile.allowStreaming && isStreaming;
  const shouldUsePacer =
    effectiveStreaming &&
    profile.enablePacer &&
    streamingStyle === 'smooth' &&
    resolvedMotionMode !== 'off';

  const [pacedText, setPacedText] = React.useState<string>(() => content);
  const pacedTextRef = React.useRef<string>(pacedText);
  pacedTextRef.current = pacedText;

  const pacerRef = React.useRef<StreamPacer | null>(null);
  const prevStreamingRef = React.useRef<boolean>(effectiveStreaming);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);

  // 管理 StreamPacer 实例生命周期与离屏暂停（从即时直出切回柔和流式时从当前已显示文本续接，防倒放）
  React.useEffect(() => {
    if (!shouldUsePacer) {
      if (pacerRef.current) {
        pacerRef.current.dispose();
        pacerRef.current = null;
      }
      setPacedText(content);
      return;
    }

    let pacer = pacerRef.current;
    if (!pacer) {
      const initialDisplayed = content.startsWith(pacedTextRef.current)
        ? pacedTextRef.current
        : content;
      pacer = createStreamPacer({
        initialDisplayed,
        onUpdate: (next) => setPacedText(next),
        reducedLag: resolvedMotionMode === 'reduced',
      });
      pacerRef.current = pacer;
    }
    pacer.setPaused(!isWindowVisible);
    pacer.setTarget(content);
  }, [shouldUsePacer, content, isWindowVisible, resolvedMotionMode]);

  // 回合从流式转为结束时立即同步 flush，避免尾字滞留
  React.useEffect(() => {
    const wasStreaming = prevStreamingRef.current;
    prevStreamingRef.current = effectiveStreaming;
    if (wasStreaming && !effectiveStreaming) {
      if (pacerRef.current) {
        pacerRef.current.flush();
        pacerRef.current.dispose();
        pacerRef.current = null;
      }
      setPacedText(content);
    }
  }, [effectiveStreaming, content]);

  // 组件卸载时无条件释放挂起的 rAF
  React.useEffect(() => {
    return () => {
      if (pacerRef.current) {
        pacerRef.current.dispose();
        pacerRef.current = null;
      }
    };
  }, []);

  const visibleSource = shouldUsePacer ? pacedText : content;

  const preprocessed = React.useMemo(
    () => preprocessMarkdown(visibleSource, profile, { isStreaming: effectiveStreaming }),
    [visibleSource, profile, effectiveStreaming],
  );

  // 仅当元信息结构实际变化时才通知外层（防止重复 setState）
  const lastMetaSigRef = React.useRef<string>('');
  React.useEffect(() => {
    if (!onDocumentMetaChange) return;
    const sig = serializeMetaSignature(preprocessed.meta);
    if (sig === lastMetaSigRef.current) return;
    lastMetaSigRef.current = sig;
    onDocumentMetaChange(preprocessed.meta);
  }, [onDocumentMetaChange, preprocessed.meta]);

  // DOM 侧按预处理器提取顺序兜底对齐同级同名标题的唯一 ID 与锚点链接（兼容 StrictMode）
  React.useLayoutEffect(() => {
    if (!profile.extractToc || preprocessed.meta.headings.length === 0) return;
    const host = bodyRef.current;
    if (!host) return;
    const domHeadings = host.querySelectorAll<HTMLHeadingElement>('h1, h2, h3, h4');
    const count = Math.min(domHeadings.length, preprocessed.meta.headings.length);
    for (let i = 0; i < count; i += 1) {
      const targetId = preprocessed.meta.headings[i].id;
      const headingEl = domHeadings[i];
      if (headingEl.id !== targetId) {
        headingEl.id = targetId;
      }
      const anchorEl = headingEl.querySelector<HTMLAnchorElement>('a.verdor-md-heading-anchor');
      if (anchorEl && anchorEl.getAttribute('href') !== `#${targetId}`) {
        anchorEl.setAttribute('href', `#${targetId}`);
      }
    }
  }, [profile.extractToc, preprocessed.meta.headings, preprocessed.markdown]);

  // components 严格不依赖每帧变化的 headings，确保流式更新期间已完成块 100% 命中 memo 零重新挂载
  const components = React.useMemo(
    () =>
      buildMarkdownComponents({
        profile,
        baseDir,
        workspaceRoot,
        onQuoteCodeLines,
      }),
    [profile, baseDir, workspaceRoot, onQuoteCodeLines],
  );

  const allowedTags = React.useMemo(() => getVerdorAllowedTags(profile), [profile]);
  const rehypePlugins = React.useMemo(() => getVerdorRehypePlugins(profile), [profile]);
  const literalTagContent = profile.parseInlineRefs ? VERDOR_LITERAL_TAG_CONTENT : undefined;

  const animatedConfig = React.useMemo(
    () => resolveStreamdownAnimated(profile, effectiveStreaming, resolvedMotionMode, streamingStyle),
    [profile, effectiveStreaming, resolvedMotionMode, streamingStyle],
  );

  // 评估超长回复（总块数 > 60）以启用历史已完成块的视口外跳排优化
  const deferCompletedBlocks = React.useMemo(() => {
    if (preprocessed.markdown.length < 2400) return false;
    return parseMarkdownIntoBlocks(preprocessed.markdown).length > DEFERRED_BLOCK_COUNT_THRESHOLD;
  }, [preprocessed.markdown]);

  const plugins = profile.enableMath ? VERDOR_PLUGINS_WITH_MATH : VERDOR_PLUGINS_CJK_ONLY;
  const controls =
    profile.id === 'chat-prose' || profile.id === 'file-reader'
      ? VERDOR_CONTROLS_WITH_TABLE
      : VERDOR_CONTROLS_MINIMAL;

  const effectivePreset = profile.allowUserPresetOverride
    ? (presetOverride ?? storePreset)
    : profile.id === 'file-hover'
      ? 'compact'
      : 'crisp';
  const effectiveScale = profile.allowUserPresetOverride
    ? (scaleOverride ?? storeScale)
    : profile.id === 'file-hover'
      ? 'sm'
      : 'md';

  // 空内容静默不占位
  if (!content.trim()) {
    return null;
  }

  // 为当前渲染创建确定性标题 ID 分配器（SSR 与首帧即严格区分同名标题）
  const headingAllocator = profile.extractToc
    ? createHeadingIdAllocator(preprocessed.meta.headings)
    : null;

  return (
    <div
      data-slot="verdor-markdown"
      data-md-profile={profile.id}
      data-md-preset={effectivePreset}
      data-md-scale={effectiveScale}
      data-md-streaming={effectiveStreaming ? 'true' : 'false'}
      data-md-has-blocks={preprocessed.hasBlockSyntax ? 'true' : 'false'}
      className={cn(
        'verdor-markdown min-w-0',
        profile.id === 'chat-user' && !preprocessed.hasBlockSyntax && '[&_p]:my-0',
        className,
      )}
    >
      {preprocessed.meta.frontmatter ? (
        <FrontmatterCard frontmatter={preprocessed.meta.frontmatter} className="mb-3.5" />
      ) : null}

      <div ref={bodyRef} data-verdor-md-body="">
        <DeferCompletedBlocksContext.Provider value={deferCompletedBlocks}>
          <HeadingIdAllocatorContext.Provider value={headingAllocator}>
            <Streamdown
              mode={effectiveStreaming ? 'streaming' : 'static'}
              parseIncompleteMarkdown={effectiveStreaming}
              isAnimating={effectiveStreaming}
              animated={animatedConfig}
              controls={controls}
              plugins={plugins}
              translations={VERDOR_STREAMDOWN_TRANSLATIONS}
              icons={VERDOR_STREAMDOWN_ICONS}
              rehypePlugins={rehypePlugins}
              allowedTags={allowedTags}
              literalTagContent={literalTagContent}
              codeBlockRawLanguages={VERDOR_RAW_CODE_LANGUAGES}
              components={components}
              BlockComponent={VerdorDeferredBlock}
            >
              {preprocessed.markdown}
            </Streamdown>
          </HeadingIdAllocatorContext.Provider>
        </DeferCompletedBlocksContext.Provider>
      </div>
    </div>
  );
});

// ==============================
// 私有块级冻结封装与动画策略映射
// ==============================

/**
 * 复用 `streamdown` 内置 `React.memo` 的 `Block`，当回复总块数超过 60 块时，
 * 对所有非末尾已完成历史块（`!props.isIncomplete`，含最早滚出视口的 0..59 块）启用
 * `verdor-md-block-deferred`（`content-visibility: auto`）跳过离屏重排。
 */
const VerdorDeferredBlock = React.memo(function VerdorDeferredBlock(props: BlockProps) {
  const deferCompleted = React.useContext(DeferCompletedBlocksContext);
  const shouldDefer = deferCompleted && !props.isIncomplete;
  if (!shouldDefer) {
    return <Block {...props} />;
  }
  return (
    <div className="verdor-md-block-deferred">
      <Block {...props} />
    </div>
  );
});

function resolveStreamdownAnimated(
  profile: MarkdownProfileConfig,
  isStreaming: boolean,
  motionMode: ResolvedMotionMode,
  streamingStyle: MarkdownStreamingStyle,
): boolean | AnimateOptions {
  if (!isStreaming || profile.animationMode === 'none' || motionMode === 'off') {
    return false;
  }

  if (motionMode === 'reduced') {
    return {
      animation: 'fadeIn',
      duration: 120,
      easing: 'ease-out',
      sep: 'word',
      stagger: 0,
      maxBacklogMs: 100,
    };
  }

  if (profile.animationMode === 'fade-only' || streamingStyle === 'instant') {
    return {
      animation: 'fadeIn',
      duration: 140,
      easing: 'ease-out',
      sep: 'word',
      stagger: 0,
      maxBacklogMs: 120,
    };
  }

  return {
    animation: 'blurIn',
    duration: 220,
    easing: 'cubic-bezier(0.2, 0, 0, 1)',
    sep: 'word',
    stagger: 18,
    maxBacklogMs: 260,
  };
}

function serializeMetaSignature(meta: MarkdownDocumentMeta): string {
  const fmPart = meta.frontmatter ? meta.frontmatter.raw : '';
  const headingPart = meta.headings.map((h) => `${h.level}:${h.id}:${h.text}`).join('|');
  return `${fmPart}\n@@\n${headingPart}`;
}
