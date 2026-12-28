/**
 * `[Renderer]` 融合签名组件：活态微缩幽篁书案实时预览窗（`design/0045`、`design/0024`）。
 *
 * @remarks
 * 隶属现行 `design/0045` 设置中心效果可视化体系，在「字体与排版」分区顶部挂载，
 * 一屏联动验证界面主题、软件界面字号、阅读字号、代码字号、公网链接自动预览、
 * 三域字体（`ui / prose / code`）、代码连字与右侧 Git 文件列表的真实视觉效果。
 */

import * as React from 'react';
import { Globe, Link2, Play, RotateCw } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { findFontPreset } from '@/lib/fonts';
import { cn } from '@/lib/utils';
import { useProjectStore } from '@/stores/project.store';
import {
  useUiStore,
  type FontPreferenceValue,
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
 * `[Renderer]` 活态微缩幽篁书案实时预览组件（支持反向点击定位下方设置行，对应 `design/0045`）。
 */
export const LiveAtelierDeskPreview: React.FC<LiveAtelierDeskPreviewProps> = ({
  host,
  onInspectRow,
  className,
}) => {
  const { t } = useAppTranslation('settings');
  const markdownScale = useUiStore((s) => s.markdownScale);
  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const fontPreferences = useUiStore((s) => s.fontPreferences);
  const resolvedFonts = useUiStore((s) => s.resolvedFonts);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);

  const registeredRepoCount = useProjectStore((s) => s.registeredRepos.length);
  const sampleProseText = t('preview.sampleProse');

  // 受控柔和流式回放状态
  const [visibleChars, setVisibleChars] = React.useState<number>(sampleProseText.length);
  const [isReplaying, setIsReplaying] = React.useState(false);
  const timerRef = React.useRef<number | null>(null);

  const clearReplayTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // 组件卸载或切换语言时自动清理定时器并恢复完整展示
  React.useEffect(() => {
    clearReplayTimer();
    setIsReplaying(false);
    setVisibleChars(sampleProseText.length);
    return clearReplayTimer;
  }, [clearReplayTimer, sampleProseText]);

  const handleReplay = () => {
    clearReplayTimer();

    if (resolvedMotionMode === 'off') {
      setIsReplaying(false);
      setVisibleChars(sampleProseText.length);
      return;
    }

    setIsReplaying(true);
    setVisibleChars(0);

    const stepChars = resolvedMotionMode === 'reduced' ? 6 : 3;
    const stepMs = resolvedMotionMode === 'reduced' ? 28 : 30;
    let cursor = 0;

    timerRef.current = window.setInterval(() => {
      cursor = Math.min(sampleProseText.length, cursor + stepChars);
      setVisibleChars(cursor);
      if (cursor >= sampleProseText.length) {
        clearReplayTimer();
        setIsReplaying(false);
      }
    }, stepMs);
  };

  const summaryMeta = React.useMemo(() => {
    const codeFontLabel = formatCodeFontShortName(fontPreferences.code);
    const ligatureLabel = fontPreferences.codeLigatures
      ? t('preview.ligaturesOn')
      : t('preview.ligaturesOff');
    return t('preview.summaryMeta', {
      uiSize: resolvedFonts.uiFontSizePx,
      proseSize: resolvedFonts.proseFontSizePx,
      codeSize: resolvedFonts.codeFontSizePx,
      codeFont: codeFontLabel,
      ligatures: ligatureLabel,
    });
  }, [
    fontPreferences.code,
    fontPreferences.codeLigatures,
    resolvedFonts.uiFontSizePx,
    resolvedFonts.proseFontSizePx,
    resolvedFonts.codeFontSizePx,
    t,
  ]);

  const proseTypography = React.useMemo(
    () =>
      resolveMiniProseTypography(
        resolvedFonts.proseFontSizePx,
        resolvedFonts.proseLineHeight,
      ),
    [resolvedFonts.proseFontSizePx, resolvedFonts.proseLineHeight],
  );
  const miniUiFontSizePx = Math.max(10, resolvedFonts.uiFontSizePx - 1.5);

  const revealedText = sampleProseText.slice(0, visibleChars);
  const showTrailingLink = visibleChars >= sampleProseText.length;

  return (
    <section
      aria-label={t('preview.ariaLabel')}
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
            {t('preview.title')}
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
              {t('preview.inspectHint')}
            </span>
          ) : null}
          <button
            type="button"
            data-slot="atelier-replay-btn"
            onClick={handleReplay}
            className={cn(
              'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-emphasis/30 bg-emphasis/12 px-2.5 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer',
              'hover:bg-primary hover:text-primary-foreground',
            )}
          >
            {isReplaying ? (
              <RotateCw className="size-3 spin-slow" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Play className="size-3" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{t('preview.replayButton')}</span>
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
        {/* 左微缩导航栏（绑定 --font-ui 与软件界面字号；点击定位软件界面字号） */}
        <div
          role={onInspectRow ? 'button' : undefined}
          tabIndex={onInspectRow ? 0 : undefined}
          aria-label={onInspectRow ? t('preview.regionUiAriaLabel') : undefined}
          aria-hidden={onInspectRow ? undefined : true}
          data-slot="atelier-region-ui"
          data-ui-font-size={resolvedFonts.uiFontSizePx}
          onClick={onInspectRow ? () => onInspectRow('settings-row-ui-font-size') : undefined}
          onKeyDown={
            onInspectRow
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onInspectRow('settings-row-ui-font-size');
                  }
                }
              : undefined
          }
          className={cn(
            'hidden min-w-0 flex-col gap-0.5 border-r border-border/70 bg-[var(--sidebar)] px-2 py-2.5 min-[820px]:flex',
            onInspectRow &&
              'cursor-pointer tx-fast hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
          )}
          style={{ fontFamily: 'var(--font-ui)', fontSize: `${miniUiFontSizePx}px` }}
        >
          <div className="px-1.5 pb-1 text-[0.9em] font-medium text-muted-foreground">
            {t('preview.sidebar.workbench')}
          </div>
          <div className="truncate rounded-md bg-emphasis/14 px-2 py-1 font-medium text-foreground">
            {t('preview.sidebar.activeChat')}
          </div>
          <div className="flex items-center justify-between gap-1 rounded-md px-2 py-1 text-muted-foreground">
            <span className="truncate">{t('preview.sidebar.projectLibrary')}</span>
            <span
              data-slot="atelier-project-count"
              className="tabular shrink-0 text-[0.9em] text-muted-foreground/85"
            >
              {registeredRepoCount}
            </span>
          </div>
          <div className="truncate rounded-md px-2 py-1 text-muted-foreground">
            {t('preview.sidebar.agentsModels')}
          </div>
          <div className="truncate rounded-md px-2 py-1 text-muted-foreground">
            {t('preview.sidebar.globalInstructions')}
          </div>
        </div>

        {/* 中微缩水墨对话与代码栏（绑定 --font-prose + --font-code） */}
        <div className="flex min-w-0 flex-col justify-between gap-2.5 px-3.5 py-3">
          {/* 水墨正文与链接预览区（点击定位对话阅读字号） */}
          <div
            role={onInspectRow ? 'button' : undefined}
            tabIndex={onInspectRow ? 0 : undefined}
            aria-label={onInspectRow ? t('preview.regionProseAriaLabel') : undefined}
            data-slot="atelier-prose-preview"
            data-md-scale={markdownScale}
            data-prose-font-size={resolvedFonts.proseFontSizePx}
            onClick={onInspectRow ? () => onInspectRow('settings-row-markdown-scale') : undefined}
            onKeyDown={
              onInspectRow
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onInspectRow('settings-row-markdown-scale');
                    }
                  }
                : undefined
            }
            className={cn(
              'min-w-0 rounded-md transition-opacity duration-150',
              onInspectRow &&
                '-mx-1.5 -my-1 cursor-pointer px-1.5 py-1 hover:bg-accent/35 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
            )}
            style={{
              fontFamily: 'var(--font-prose)',
              fontSize: proseTypography.fontSize,
              lineHeight: proseTypography.lineHeight,
            }}
          >
            <div
              className="mb-1 font-semibold text-foreground"
              style={{ fontSize: proseTypography.headingSize }}
            >
              {t('preview.sampleHeading')}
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
                <span className="truncate font-medium">{t('preview.linkPreviewTitle')}</span>
              </div>
            ) : (
              <div
                data-slot="atelier-link-preview-minimal"
                className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-sm border border-border/80 bg-card px-2 py-0.5 text-[11px] text-muted-foreground"
                style={{ fontFamily: 'var(--font-ui)' }}
              >
                <Link2 className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">{t('preview.linkPreviewDisabled')}</span>
              </div>
            )}
          </div>

          {/* 围栏代码块（显式绑定 --font-code / --code-font-size / --code-font-features；点击定位代码字体） */}
          <div
            role={onInspectRow ? 'button' : undefined}
            tabIndex={onInspectRow ? 0 : undefined}
            aria-label={onInspectRow ? t('preview.regionCodeAriaLabel') : undefined}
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
                'cursor-pointer tx-fast hover:border-emphasis/45 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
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
          aria-label={onInspectRow ? t('preview.regionGitAriaLabel') : undefined}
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
            <span className="truncate">{t('preview.gitChanges')}</span>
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
  proseFontSizePx: number,
  proseLineHeight: number,
): {
  readonly fontSize: string;
  readonly headingSize: string;
  readonly lineHeight: number;
} {
  // 微缩书案内按 0.9 倍紧凑映射，确保 12–20px 每次 1px 调节均即时可见且不撑破预览窗
  const baseSize = Number((proseFontSizePx * 0.9).toFixed(1));
  const lineHeight = Number(Math.max(1.5, proseLineHeight - 0.06).toFixed(2));

  return {
    fontSize: `${baseSize}px`,
    headingSize: `${Number((baseSize + 1).toFixed(1))}px`,
    lineHeight,
  };
}
