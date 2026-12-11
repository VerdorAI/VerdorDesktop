/**
 * `[Renderer]` 融合签名组件：活态微缩幽篁书案实时预览窗（`design/0025`）。
 *
 * @remarks
 * 在「通用与外观」与「字体设置」两页顶部共享挂载，一屏联动验证界面主题、排版风格、
 * 阅读字号、流式呈现、公网链接自动预览、三域字体（`ui / prose / code`）、代码字号、
 * 代码连字与右侧 Git 文件列表的真实视觉效果。
 */

import * as React from 'react';
import { Globe, Link2, Play, RotateCw } from 'lucide-react';
import { findFontPreset } from '@/lib/fonts';
import { cn } from '@/lib/utils';
import { useProjectStore } from '@/stores/project.store';
import {
  useUiStore,
  type FontPreferenceValue,
  type MarkdownReadingScale,
  type MarkdownTypographyPreset,
} from '@/stores/ui.store';

// ==============================
// 导出属性类型与活态微缩幽篁书案组件
// ==============================

/** {@link LiveAtelierDeskPreview} 组件属性。 */
export interface LiveAtelierDeskPreviewProps {
  /** 当前挂载所在的设置分区，便于稳定测试与状态标记区分。 */
  readonly host: 'appearance' | 'fonts' | 'typography';
  /** 可选双向高亮回调：点击沙盒内微缩区域时通知宿主定位并脉冲高亮对应设置行。 */
  readonly onInspectRow?: (rowId: string) => void;
  /** 可选附加外容器类名。 */
  readonly className?: string;
}

/** 预览正文示例段落，涵盖中英文混排与链接语境。 */
const SAMPLE_PROSE_TEXT =
  '幽篁工作台会自动保持对话现场与排版设置实时同步，长文阅读从容舒展，中英文混排 Reading & Writing 2026 清晰利落，设计细则详见 ';

/** 预览代码块固定示例，包含典型编程连字运算符 `=>`、`!==`、`>=`、`===`、`->`。 */
const SAMPLE_CODE_LINES = [
  'const isReady = (n: number) => n !== 0 && n >= 1;',
  "// 0O1lI · state === 'ready' -> syncDesk(isReady)",
] as const;

/** 右侧微缩 Git 变更示例清单（单行截断，防横向溢出）。 */
const SAMPLE_GIT_FILES: ReadonlyArray<{
  readonly name: string;
  readonly add: string;
  readonly del: string;
}> = Object.freeze([
  { name: 'SettingsModal.tsx', add: '+42', del: '-8' },
  { name: 'AtelierDesk.tsx', add: '+28', del: '-3' },
  { name: 'FontsSection.tsx', add: '+16', del: '-4' },
]);

/**
 * `[Renderer]` 活态微缩幽篁书案实时预览组件（`appearance` 与 `fonts` 分区共享）。
 */
export const LiveAtelierDeskPreview: React.FC<LiveAtelierDeskPreviewProps> = ({
  host,
  onInspectRow,
  className,
}) => {
  const markdownPreset = useUiStore((s) => s.markdownPreset);
  const markdownScale = useUiStore((s) => s.markdownScale);
  const markdownStreamingStyle = useUiStore((s) => s.markdownStreamingStyle);
  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const fontPreferences = useUiStore((s) => s.fontPreferences);
  const resolvedFonts = useUiStore((s) => s.resolvedFonts);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);

  const registeredRepoCount = useProjectStore((s) => s.registeredRepos.length);

  // 受控流式/直出回放状态
  const [visibleChars, setVisibleChars] = React.useState<number>(SAMPLE_PROSE_TEXT.length);
  const [isReplaying, setIsReplaying] = React.useState(false);
  const [instantFlash, setInstantFlash] = React.useState(false);
  const timerRef = React.useRef<number | null>(null);

  const clearReplayTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // 组件卸载或切换流式呈现策略时自动清理定时器并恢复完整展示
  React.useEffect(() => {
    clearReplayTimer();
    setIsReplaying(false);
    setInstantFlash(false);
    setVisibleChars(SAMPLE_PROSE_TEXT.length);
    return clearReplayTimer;
  }, [clearReplayTimer, markdownStreamingStyle]);

  const handleReplay = () => {
    clearReplayTimer();

    if (markdownStreamingStyle === 'instant' || resolvedMotionMode === 'off') {
      setIsReplaying(false);
      setVisibleChars(SAMPLE_PROSE_TEXT.length);
      if (resolvedMotionMode !== 'off') {
        setInstantFlash(true);
        timerRef.current = window.setTimeout(() => {
          setInstantFlash(false);
          timerRef.current = null;
        }, 160);
      }
      return;
    }

    setInstantFlash(false);
    setIsReplaying(true);
    setVisibleChars(0);

    const stepChars = resolvedMotionMode === 'reduced' ? 6 : 3;
    const stepMs = resolvedMotionMode === 'reduced' ? 28 : 30;
    let cursor = 0;

    timerRef.current = window.setInterval(() => {
      cursor = Math.min(SAMPLE_PROSE_TEXT.length, cursor + stepChars);
      setVisibleChars(cursor);
      if (cursor >= SAMPLE_PROSE_TEXT.length) {
        clearReplayTimer();
        setIsReplaying(false);
      }
    }, stepMs);
  };

  const summaryMeta = React.useMemo(() => {
    const presetLabel = formatPresetLabel(markdownPreset);
    const scaleLabel = formatScaleLabel(markdownScale);
    const codeFontLabel = formatCodeFontShortName(fontPreferences.code);
    const ligatureLabel = fontPreferences.codeLigatures ? '连字开' : '连字关';
    return `${presetLabel} · ${scaleLabel} · ${codeFontLabel} ${resolvedFonts.codeFontSizePx}px · ${ligatureLabel}`;
  }, [
    fontPreferences.code,
    fontPreferences.codeLigatures,
    markdownPreset,
    markdownScale,
    resolvedFonts.codeFontSizePx,
  ]);

  const proseTypography = React.useMemo(
    () => resolveMiniProseTypography(markdownPreset, markdownScale),
    [markdownPreset, markdownScale],
  );

  const isEditorialSerifHeading = markdownPreset === 'editorial' && !resolvedFonts.isProseCustom;
  const revealedText = SAMPLE_PROSE_TEXT.slice(0, visibleChars);
  const showTrailingLink = visibleChars >= SAMPLE_PROSE_TEXT.length;

  return (
    <section
      aria-label="活态微缩幽篁书案实时预览"
      data-slot="live-atelier-desk-preview"
      data-host={host}
      className={cn(
        'flex flex-col overflow-hidden rounded-lg border border-border bg-card',
        className,
      )}
    >
      {/* 顶部微状态栏 */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-[var(--sidebar)] px-3.5 py-2"
        style={{ fontFamily: 'var(--font-ui)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full bg-primary" />
          <span className="shrink-0 text-[12px] font-semibold text-foreground">
            活态微缩幽篁书案
          </span>
          <span
            data-slot="atelier-meta-summary"
            className="min-w-0 truncate text-[11.5px] text-muted-foreground"
            title={summaryMeta}
          >
            {summaryMeta}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {onInspectRow ? (
            <span
              data-slot="atelier-inspect-hint"
              className="hidden rounded-sm border border-border/80 bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground sm:inline-flex"
            >
              点击区域定位设置
            </span>
          ) : null}
          <button
            type="button"
            data-slot="atelier-replay-btn"
            onClick={handleReplay}
            className={cn(
              'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-primary/30 bg-primary/12 px-2.5 text-[11.5px] font-medium text-primary tx-fast cursor-pointer',
              'hover:bg-primary hover:text-primary-foreground',
            )}
          >
            {isReplaying ? (
              <RotateCw className="size-3 spin-slow" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Play className="size-3" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>
              {markdownStreamingStyle === 'smooth' ? '柔和流式回放' : '即时直出预览'}
            </span>
          </button>
        </div>
      </div>

      {/* 三栏微缩画布（>= 820px 三栏联动，< 820px 自动隐藏左右辅栏专注中栏） */}
      <div
        className={cn(
          'grid min-h-[204px] grid-cols-1 bg-background',
          'min-[820px]:grid-cols-[108px_minmax(0,1fr)_172px]',
        )}
      >
        {/* 左微缩导航栏（绑定 --font-ui；点击定位软件界面字体） */}
        <div
          role={onInspectRow ? 'button' : undefined}
          tabIndex={onInspectRow ? 0 : undefined}
          aria-label={onInspectRow ? '点击定位软件界面字体设置' : undefined}
          aria-hidden={onInspectRow ? undefined : true}
          data-slot="atelier-region-ui"
          onClick={onInspectRow ? () => onInspectRow('settings-row-font-ui') : undefined}
          onKeyDown={
            onInspectRow
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onInspectRow('settings-row-font-ui');
                  }
                }
              : undefined
          }
          className={cn(
            'hidden min-w-0 flex-col gap-0.5 border-r border-border/70 bg-[var(--sidebar)] px-2 py-2.5 min-[820px]:flex',
            onInspectRow &&
              'cursor-pointer tx-fast hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
          )}
          style={{ fontFamily: 'var(--font-ui)' }}
        >
          <div className="px-1.5 pb-1 text-[10.5px] font-medium text-muted-foreground">工作台</div>
          <div className="truncate rounded-md bg-primary/14 px-2 py-1 text-[11.5px] font-medium text-foreground">
            当前对话
          </div>
          <div className="flex items-center justify-between gap-1 rounded-md px-2 py-1 text-[11.5px] text-muted-foreground">
            <span className="truncate">项目库</span>
            <span
              data-slot="atelier-project-count"
              className="tabular shrink-0 text-[10.5px] text-muted-foreground/85"
            >
              {registeredRepoCount}
            </span>
          </div>
          <div className="truncate rounded-md px-2 py-1 text-[11.5px] text-muted-foreground">
            智能体与模型
          </div>
          <div className="truncate rounded-md px-2 py-1 text-[11.5px] text-muted-foreground">
            全局指令
          </div>
        </div>

        {/* 中微缩水墨对话与代码栏（绑定 --font-prose + --font-code） */}
        <div className="flex min-w-0 flex-col justify-between gap-2.5 px-3.5 py-3">
          {/* 水墨正文与链接预览区（点击定位对话阅读排版） */}
          <div
            role={onInspectRow ? 'button' : undefined}
            tabIndex={onInspectRow ? 0 : undefined}
            aria-label={onInspectRow ? '点击定位对话阅读排版设置' : undefined}
            data-slot="atelier-prose-preview"
            data-md-preset={markdownPreset}
            data-md-scale={markdownScale}
            onClick={onInspectRow ? () => onInspectRow('settings-row-markdown-preset') : undefined}
            onKeyDown={
              onInspectRow
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onInspectRow('settings-row-markdown-preset');
                    }
                  }
                : undefined
            }
            className={cn(
              'min-w-0 rounded-md transition-opacity duration-150',
              instantFlash ? 'opacity-60' : 'opacity-100',
              onInspectRow &&
                '-mx-1.5 -my-1 cursor-pointer px-1.5 py-1 hover:bg-accent/35 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
            )}
            style={{
              fontFamily: 'var(--font-prose)',
              fontSize: proseTypography.fontSize,
              lineHeight: proseTypography.lineHeight,
              letterSpacing: proseTypography.letterSpacing,
            }}
          >
            <div
              className={cn(
                'mb-1 text-foreground',
                isEditorialSerifHeading
                  ? 'border-b border-border pb-0.5 font-serif font-medium tracking-[0.02em]'
                  : 'font-semibold',
              )}
              style={{ fontSize: proseTypography.headingSize }}
            >
              幽篁清影 · 书案排版联动
            </div>

            <p className="m-0 text-foreground/95">
              {revealedText}
              {showTrailingLink ? (
                <span className="text-lapis underline decoration-lapis/55 underline-offset-2">
                  verdor.dev
                </span>
              ) : null}
              {isReplaying ? (
                <span
                  aria-hidden="true"
                  className="ml-0.5 inline-block h-[12px] w-[4px] rounded-xs bg-primary align-[-1px] dot-running"
                />
              ) : null}
            </p>

            {/* 公网链接预览芯片：开启呈青金石摘要芯片，关闭收敛为轻域名提示 */}
            {webPreviewEnabled ? (
              <div
                data-slot="atelier-link-preview-card"
                className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-sm border border-lapis-soft bg-lapis-soft px-2 py-0.5 text-[11px] text-lapis"
                style={{ fontFamily: 'var(--font-ui)' }}
              >
                <Globe className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate font-medium">verdor.dev · 幽篁工作台设计指南</span>
              </div>
            ) : (
              <div
                data-slot="atelier-link-preview-minimal"
                className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-sm border border-border/80 bg-card px-2 py-0.5 text-[11px] text-muted-foreground"
                style={{ fontFamily: 'var(--font-ui)' }}
              >
                <Link2 className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">verdor.dev（已关闭自动抓取摘要）</span>
              </div>
            )}
          </div>

          {/* 围栏代码块（显式绑定 --font-code / --code-font-size / --code-font-features；点击定位代码字体） */}
          <div
            role={onInspectRow ? 'button' : undefined}
            tabIndex={onInspectRow ? 0 : undefined}
            aria-label={onInspectRow ? '点击定位代码字体设置' : undefined}
            data-slot="atelier-code-preview"
            onClick={onInspectRow ? () => onInspectRow('settings-row-font-code') : undefined}
            onKeyDown={
              onInspectRow
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onInspectRow('settings-row-font-code');
                    }
                  }
                : undefined
            }
            className={cn(
              'overflow-x-auto rounded-lg border border-border bg-muted/55 px-2.5 py-2 text-foreground',
              onInspectRow &&
                'cursor-pointer tx-fast hover:border-primary/45 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
            )}
          >
            <pre
              className="verdor-code-surface m-0 whitespace-pre"
              style={{
                fontFamily: 'var(--font-code)',
                fontSize: 'var(--code-font-size)',
                lineHeight: 'var(--code-line-height)',
                fontVariantLigatures: 'var(--code-font-ligatures)',
                fontFeatureSettings: 'var(--code-font-features)',
              }}
            >
              <code>{SAMPLE_CODE_LINES.join('\n')}</code>
            </pre>
          </div>
        </div>

        {/* 右微缩 Git 变更栏（绑定 --font-code / --code-font-size / tabular-nums；点击定位代码字体） */}
        <div
          role={onInspectRow ? 'button' : undefined}
          tabIndex={onInspectRow ? 0 : undefined}
          aria-label={onInspectRow ? '点击定位代码字体与字号设置' : undefined}
          aria-hidden={onInspectRow ? undefined : true}
          data-slot="atelier-region-git"
          onClick={onInspectRow ? () => onInspectRow('settings-row-font-code') : undefined}
          onKeyDown={
            onInspectRow
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onInspectRow('settings-row-font-code');
                  }
                }
              : undefined
          }
          className={cn(
            'hidden min-w-0 flex-col gap-1 border-l border-border/70 bg-[var(--sidebar)] px-2.5 py-2.5 min-[820px]:flex',
            onInspectRow &&
              'cursor-pointer tx-fast hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
          )}
        >
          <div
            className="flex items-center justify-between px-1 pb-1 text-[11px] font-medium text-muted-foreground"
            style={{ fontFamily: 'var(--font-ui)' }}
          >
            <span>Git 变更</span>
            <span className="tabular">{SAMPLE_GIT_FILES.length}</span>
          </div>

          <div
            className="flex min-w-0 flex-col gap-1 tabular"
            style={{
              fontFamily: 'var(--font-code)',
              fontSize: 'var(--code-font-size)',
              fontFeatureSettings: 'var(--code-font-features)',
            }}
          >
            {SAMPLE_GIT_FILES.map((file) => (
              <div
                key={file.name}
                className="flex min-w-0 items-center justify-between gap-1.5 rounded-md px-1.5 py-0.5 leading-snug"
              >
                <span className="min-w-0 flex-1 truncate text-foreground">{file.name}</span>
                <span className="flex shrink-0 items-center gap-1 text-[10.5px]">
                  <span className="text-diff-add-fg">{file.add}</span>
                  <span className="text-diff-del-fg">{file.del}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
LiveAtelierDeskPreview.displayName = 'LiveAtelierDeskPreview';

// ==============================
// 私有摘要文案与微缩排版参数辅助
// ==============================

function formatPresetLabel(preset: MarkdownTypographyPreset): string {
  switch (preset) {
    case 'editorial':
      return '纸墨书卷';
    case 'compact':
      return '紧凑工程';
    default:
      return '清朗现代';
  }
}

function formatScaleLabel(scale: MarkdownReadingScale): string {
  switch (scale) {
    case 'sm':
      return '紧凑';
    case 'lg':
      return '舒展';
    default:
      return '标准';
  }
}

function formatCodeFontShortName(value: FontPreferenceValue): string {
  if (value === 'default') {
    return 'JetBrains Mono';
  }
  if (value.startsWith('preset:')) {
    const preset = findFontPreset('code', value.slice('preset:'.length));
    return preset ? preset.label : 'JetBrains Mono';
  }
  if (value.startsWith('system:')) {
    return value.slice('system:'.length);
  }
  return 'JetBrains Mono';
}

function resolveMiniProseTypography(
  preset: MarkdownTypographyPreset,
  scale: MarkdownReadingScale,
): {
  readonly fontSize: string;
  readonly headingSize: string;
  readonly lineHeight: number;
  readonly letterSpacing: string;
} {
  const baseSize = scale === 'sm' ? 12.5 : scale === 'lg' ? 14.5 : 13.5;
  const headingSize = baseSize + (preset === 'editorial' ? 1.5 : 1);
  const lineHeight =
    preset === 'editorial'
      ? scale === 'sm'
        ? 1.7
        : scale === 'lg'
          ? 1.84
          : 1.78
      : preset === 'compact'
        ? scale === 'sm'
          ? 1.48
          : scale === 'lg'
            ? 1.6
            : 1.54
        : scale === 'sm'
          ? 1.58
          : scale === 'lg'
            ? 1.74
            : 1.66;
  const letterSpacing =
    preset === 'editorial' ? '0.012em' : preset === 'compact' ? '-0.005em' : '0em';

  return {
    fontSize: `${baseSize}px`,
    headingSize: `${headingSize}px`,
    lineHeight,
    letterSpacing,
  };
}
