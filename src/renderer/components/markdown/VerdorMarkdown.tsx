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
  type BlockProps,
} from 'streamdown';
import { cn } from '@/lib/utils';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';
import { FrontmatterCard } from './blocks/FrontmatterCard';
import {
  MarkdownPreviewContext,
  useMarkdownPreviewContext,
  type MarkdownPreviewContextValue,
} from './blocks/markdownPreviewContext';
import { MarkdownStreamingMotionContext } from './MarkdownBlockReveal';
import { preprocessMarkdown } from './preprocessor';
import { getMarkdownProfileConfig } from './profiles';
import {
  createBlockStreamBlurPlugin,
  createStreamBlurTimeline,
  type StreamBlurConfig,
  type StreamBlurTimeline,
} from './streamBlurPlugin';
import { createStreamPacer, type StreamPacer } from './streamPacer';
import {
  HeadingIdAllocatorContext,
  InsideMarkdownLinkContext,
  InsideMarkdownPreContext,
  MarkdownRenderRuntimeContext,
  VERDOR_CONTROLS_MINIMAL,
  VERDOR_CONTROLS_WITH_TABLE,
  VERDOR_LITERAL_TAG_CONTENT,
  VERDOR_PLUGINS_CJK_ONLY,
  VERDOR_PLUGINS_WITH_MATH,
  VERDOR_RAW_CODE_LANGUAGES,
  VERDOR_STREAMDOWN_ICONS,
  VERDOR_STREAMDOWN_TRANSLATIONS,
  createHeadingIdAllocator,
  getStableMarkdownComponents,
  getVerdorAllowedTags,
  getVerdorRehypePlugins,
} from './streamdownConfig';
import type {
  MarkdownDocumentMeta,
  MarkdownProfileConfig,
  VerdorMarkdownProps,
} from './types';

// ==============================
// 导出统一 Markdown 渲染入口组件
// ==============================

/** 长回复超过此总块数时，对全部非末尾已完成历史块开启 `content-visibility: auto` 跳过离屏重排。 */
const DEFERRED_BLOCK_COUNT_THRESHOLD = 60;

/** 控制超长回复历史块是否开启 `content-visibility: auto` 的只读上下文。 */
const DeferCompletedBlocksContext = React.createContext<boolean>(false);

interface StreamBlurRuntimeContextValue {
  readonly enabled: boolean;
  readonly configRef: React.MutableRefObject<StreamBlurConfig | null>;
  readonly timeline: StreamBlurTimeline;
}

/** 向每个流式 `VerdorDeferredBlock` 传递在途保护高斯模糊插件配置与共享波纹时间线。 */
const StreamBlurRuntimeContext = React.createContext<StreamBlurRuntimeContextValue | null>(null);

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
  mentions,
  baseDir,
  workspaceRoot,
  scaleOverride,
  onQuoteCodeLines,
  onDocumentMetaChange,
  inert = false,
  className,
}: VerdorMarkdownProps) {
  const profile = getMarkdownProfileConfig(profileId);
  const storeScale = useUiStore((s) => s.markdownScale);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const renderFrameRateMode = useUiStore((s) => s.renderFrameRateMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const useNativeFrameRate = resolvedMotionMode === 'full' && renderFrameRateMode === 'native';

  const effectiveStreaming = profile.allowStreaming && isStreaming;
  const shouldUsePacer =
    effectiveStreaming &&
    profile.enablePacer &&
    resolvedMotionMode !== 'off';

  const [pacedText, setPacedText] = React.useState<string>(() => content);
  const pacedTextRef = React.useRef<string>(pacedText);
  pacedTextRef.current = pacedText;

  const pacerRef = React.useRef<StreamPacer | null>(null);
  const prevStreamingRef = React.useRef<boolean>(effectiveStreaming);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);

  const prevWindowVisibleRef = React.useRef(isWindowVisible);

  // 管理 StreamPacer 实例生命周期与离屏暂停（重新启用时从当前已显示文本续接，防倒放）
  React.useEffect(() => {
    const wasVisible = prevWindowVisibleRef.current;
    prevWindowVisibleRef.current = isWindowVisible;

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
        nativeFrameRate: useNativeFrameRate,
      });
      pacerRef.current = pacer;
    }
    pacer.setNativeFrameRate?.(useNativeFrameRate);
    pacer.setPaused(!isWindowVisible);
    pacer.setTarget(content);
    // 窗口由明确不可见（最小化/隐藏）恢复可见时，直接同步最新正文，不回放积压逐词动画（BUG 0087 主线 D）。
    if (!wasVisible && isWindowVisible) {
      pacer.flush();
    }
  }, [shouldUsePacer, content, isWindowVisible, resolvedMotionMode, useNativeFrameRate]);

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
    () => preprocessMarkdown(visibleSource, profile, { isStreaming: effectiveStreaming, mentions }),
    [visibleSource, profile, effectiveStreaming, mentions],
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

  // BUG 0207 (P0-Perf-1): Streamdown `components` 采用模块级冻结稳定映射表，
  // 易变的 `workspaceRoot` / `baseDir` / `onQuoteCodeLines` 经 `MarkdownRenderRuntimeContext` 下发，
  // 彻底阻断工作区切换或流式更新时触发整树 Shiki 代码块、表格与图片的卸载重挂。
  const components = getStableMarkdownComponents(profile.extractToc);
  const renderRuntimeContextValue = React.useMemo(
    () => ({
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

  const streamBlurConfig = React.useMemo(
    () =>
      resolveStreamBlurConfig(
        profile,
        effectiveStreaming,
        resolvedMotionMode,
        renderFrameRateMode,
      ),
    [profile, effectiveStreaming, resolvedMotionMode, renderFrameRateMode],
  );

  const streamBlurConfigRef = React.useRef<StreamBlurConfig | null>(streamBlurConfig);
  streamBlurConfigRef.current = streamBlurConfig;

  const streamBlurTimelineRef = React.useRef<StreamBlurTimeline | null>(null);
  if (streamBlurTimelineRef.current === null) {
    streamBlurTimelineRef.current = createStreamBlurTimeline();
  }

  React.useEffect(() => {
    if (!effectiveStreaming) {
      streamBlurTimelineRef.current?.reset();
    }
  }, [effectiveStreaming]);

  const streamBlurRuntime = React.useMemo<StreamBlurRuntimeContextValue>(
    () => ({
      enabled: streamBlurConfig !== null,
      configRef: streamBlurConfigRef,
      timeline: streamBlurTimelineRef.current!,
    }),
    [streamBlurConfig !== null],
  );

  // 评估超长回复（总块数 > 60）以启用历史已完成块的视口外跳排优化：
  // 改用 O(N) 零 AST 早退启发式扫描并在流式单调增长期锁存结果，彻底消除每帧重复跑 parseMarkdownIntoBlocks（BUG 0087）。
  const deferredBlocksLatchRef = React.useRef<{ latched: boolean; lastLength: number }>({
    latched: false,
    lastLength: 0,
  });
  const deferCompletedBlocks = React.useMemo(() => {
    const md = preprocessed.markdown;
    const state = deferredBlocksLatchRef.current;
    if (md.length < 2400) {
      state.latched = false;
      state.lastLength = md.length;
      return false;
    }
    if (state.latched && md.length >= state.lastLength) {
      state.lastLength = md.length;
      return true;
    }
    const exceeded = hasExcessiveMarkdownBlocks(md, DEFERRED_BLOCK_COUNT_THRESHOLD);
    state.latched = exceeded;
    state.lastLength = md.length;
    return exceeded;
  }, [preprocessed.markdown]);

  const plugins = profile.enableMath ? VERDOR_PLUGINS_WITH_MATH : VERDOR_PLUGINS_CJK_ONLY;
  const controls =
    profile.id === 'chat-prose' || profile.id === 'file-reader'
      ? VERDOR_CONTROLS_WITH_TABLE
      : VERDOR_CONTROLS_MINIMAL;

  const effectiveScale = profile.allowUserPresetOverride
    ? (scaleOverride ?? storeScale)
    : profile.id === 'file-hover'
      ? 'sm'
      : 'md';

  // 零环依赖注入受限 Markdown 围栏预览器（通过 Ref 读取易变路径参数，绝不因 workspaceRoot 变化震荡 Context）
  const parentPreview = useMarkdownPreviewContext();
  const previewDynamicRef = React.useRef({ baseDir, workspaceRoot, effectiveScale });
  previewDynamicRef.current = { baseDir, workspaceRoot, effectiveScale };
  const previewContextValue = React.useMemo<MarkdownPreviewContextValue>(() => {
    const allowsPreviewByProfile =
      profile.id === 'chat-prose' ||
      profile.id === 'file-reader' ||
      profile.id === 'chat-user' ||
      profile.id === 'plugin-sdui';

    if (inert || !allowsPreviewByProfile || parentPreview.depth >= parentPreview.maxDepth) {
      return {
        depth: parentPreview.depth,
        maxDepth: parentPreview.maxDepth,
        renderPreview: null,
      };
    }

    const nextDepth = parentPreview.depth + 1;
    const nextContext: MarkdownPreviewContextValue = {
      depth: nextDepth,
      maxDepth: parentPreview.maxDepth,
      renderPreview: null,
    };

    const previewProfileId = profile.id === 'plugin-sdui' ? 'plugin-sdui' : 'chat-prose';

    return {
      depth: parentPreview.depth,
      maxDepth: parentPreview.maxDepth,
      renderPreview: (snippet: string) => {
        const dyn = previewDynamicRef.current;
        const previewBaseDir = profile.id === 'plugin-sdui' ? undefined : dyn.baseDir;
        const previewWorkspaceRoot = profile.id === 'plugin-sdui' ? undefined : dyn.workspaceRoot;
        return (
          <InsideMarkdownPreContext.Provider value={false}>
            <InsideMarkdownLinkContext.Provider value={false}>
              <MarkdownPreviewContext.Provider value={nextContext}>
                <VerdorMarkdown
                  content={snippet}
                  profile={previewProfileId}
                  isStreaming={false}
                  baseDir={previewBaseDir}
                  workspaceRoot={previewWorkspaceRoot}
                  scaleOverride={dyn.effectiveScale}
                />
              </MarkdownPreviewContext.Provider>
            </InsideMarkdownLinkContext.Provider>
          </InsideMarkdownPreContext.Provider>
        );
      },
    };
  }, [
    inert,
    parentPreview.depth,
    parentPreview.maxDepth,
    profile.id,
  ]);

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
        <FrontmatterCard
          frontmatter={preprocessed.meta.frontmatter}
          variant={profile.id === 'file-hover' ? 'compact' : 'default'}
          inert={inert}
          className={profile.id === 'file-hover' ? 'mb-2.5' : 'mb-3.5'}
        />
      ) : null}

      <div ref={bodyRef} data-verdor-md-body="">
        <MarkdownRenderRuntimeContext.Provider value={renderRuntimeContextValue}>
          <MarkdownPreviewContext.Provider value={previewContextValue}>
            <MarkdownStreamingMotionContext.Provider value={effectiveStreaming}>
              <StreamBlurRuntimeContext.Provider value={streamBlurRuntime}>
                <DeferCompletedBlocksContext.Provider value={deferCompletedBlocks}>
                  <HeadingIdAllocatorContext.Provider value={headingAllocator}>
                    <Streamdown
                      className="space-y-0"
                      mode={effectiveStreaming ? 'streaming' : 'static'}
                      parseIncompleteMarkdown={effectiveStreaming}
                      isAnimating={effectiveStreaming}
                      animated={false}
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
              </StreamBlurRuntimeContext.Provider>
            </MarkdownStreamingMotionContext.Provider>
          </MarkdownPreviewContext.Provider>
        </MarkdownRenderRuntimeContext.Provider>
      </div>
    </div>
  );
});

// ==============================
// 私有块级冻结封装与动画策略映射
// ==============================

/**
 * 复用 `streamdown` 内置 `React.memo` 的 `Block`：
 * 1. 为流式块注入带「在途动画保护」的连续高斯模糊 Rehype 插件，避免高频更新打断正在播放的柔焦波纹；
 * 2. 当回复总块数超过 60 块时，对所有非末尾已完成历史块（`!props.isIncomplete`）启用
 *    `verdor-md-block-deferred`（`content-visibility: auto`）跳过离屏重排。
 */
const VerdorDeferredBlock = React.memo(function VerdorDeferredBlock(props: BlockProps) {
  const deferCompleted = React.useContext(DeferCompletedBlocksContext);
  const blurRuntime = React.useContext(StreamBlurRuntimeContext);

  const blockBlurPluginRef = React.useRef<
    NonNullable<BlockProps['rehypePlugins']>[number] | null
  >(null);
  if (blurRuntime?.enabled && blockBlurPluginRef.current === null) {
    blockBlurPluginRef.current = createBlockStreamBlurPlugin(
      () => blurRuntime.configRef.current,
      blurRuntime.timeline,
    ) as unknown as NonNullable<BlockProps['rehypePlugins']>[number];
  }

  const effectiveRehypePlugins = React.useMemo(() => {
    if (!blurRuntime?.enabled || !blockBlurPluginRef.current) {
      return props.rehypePlugins;
    }
    return [...(props.rehypePlugins ?? []), blockBlurPluginRef.current];
  }, [props.rehypePlugins, blurRuntime?.enabled]);

  const shouldDefer = deferCompleted && !props.isIncomplete;
  if (!shouldDefer) {
    return <Block {...props} rehypePlugins={effectiveRehypePlugins} />;
  }
  return (
    <div className="verdor-md-block-deferred">
      <Block {...props} rehypePlugins={effectiveRehypePlugins} />
    </div>
  );
});

function resolveStreamBlurConfig(
  profile: MarkdownProfileConfig,
  isStreaming: boolean,
  motionMode: ResolvedMotionMode,
  renderFrameRateMode: 'native' | 'balanced' = 'native',
): StreamBlurConfig | null {
  if (!isStreaming || profile.animationMode === 'none' || motionMode === 'off') {
    return null;
  }

  if (motionMode === 'reduced') {
    return {
      animation: 'fadeIn',
      durationMs: 120,
      easing: 'ease-out',
      staggerMs: 0,
      maxBacklogMs: 100,
    };
  }

  if (profile.animationMode === 'fade-only') {
    return {
      animation: 'fadeIn',
      durationMs: 140,
      easing: 'ease-out',
      staggerMs: 0,
      maxBacklogMs: 120,
    };
  }

  // 均衡节能档位使用轻量化纯 opacity 渐入波纹；原生高刷 + 标准动效档位启用细腻连续高斯模糊波纹（spec/0020 条款 6）。
  if (renderFrameRateMode === 'balanced') {
    return {
      animation: 'fadeIn',
      durationMs: 150,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      staggerMs: 10,
      maxBacklogMs: 180,
    };
  }

  return {
    animation: 'blurIn',
    durationMs: 200,
    easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
    staggerMs: 12,
    maxBacklogMs: 200,
  };
}

/**
 * 零 AST 线性块数估算：遇到顶层空行分隔或代码围栏结束即计 1 块，超过阈值立即早退。
 * 相比每帧调用完整 `parseMarkdownIntoBlocks` 解析器，耗时可忽略且避免双份 Markdown 解析开销。
 */
function hasExcessiveMarkdownBlocks(markdown: string, threshold: number): boolean {
  let blocks = 0;
  let inBlock = false;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let start = 0;
  const len = markdown.length;

  while (start < len) {
    let end = markdown.indexOf('\n', start);
    if (end === -1) end = len;
    const line = markdown.slice(start, end);
    start = end + 1;

    const trimmed = line.trim();
    if (inFence) {
      if (trimmed.length >= fenceLen && trimmed[0] === fenceChar) {
        let count = 0;
        while (count < trimmed.length && trimmed[count] === fenceChar) count += 1;
        if (count >= fenceLen && trimmed.slice(count).trim().length === 0) {
          inFence = false;
          inBlock = false;
        }
      }
      continue;
    }

    if (trimmed.length >= 3 && (trimmed[0] === '`' || trimmed[0] === '~')) {
      const ch = trimmed[0];
      let count = 0;
      while (count < trimmed.length && trimmed[count] === ch) count += 1;
      if (count >= 3) {
        inFence = true;
        fenceChar = ch;
        fenceLen = count;
        blocks += 1;
        inBlock = true;
        if (blocks > threshold) return true;
        continue;
      }
    }

    if (trimmed.length === 0) {
      inBlock = false;
      continue;
    }

    if (!inBlock) {
      inBlock = true;
      blocks += 1;
      if (blocks > threshold) return true;
    }
  }
  return false;
}

function serializeMetaSignature(meta: MarkdownDocumentMeta): string {
  const fmPart = meta.frontmatter ? meta.frontmatter.raw : '';
  const headingPart = meta.headings.map((h) => `${h.level}:${h.id}:${h.text}`).join('|');
  return `${fmPart}\n@@\n${headingPart}`;
}
