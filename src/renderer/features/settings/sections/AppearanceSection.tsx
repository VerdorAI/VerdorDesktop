/**
 * `[Renderer]` 设置悬浮大卡片「外观与布局」分区面板（1:1 复刻 `design/0045` Stitch 定稿）。
 *
 * @remarks
 * 本分区采用开放式章节排布（零套娃边框）：
 * 1. 「界面主题」：无外层卡片包裹，3 张浅色 / 深色 / 跟随系统桌面缩略图卡直铺于页面底面，
 *    其下「配色」以 {@link ColorPalettePickerGrid} 双卡切换「月下竹影」/「琴漆朱批」，
 *    两组缩略图均随当前配色与生效基调实时预览；
 * 2. 「对话与布局」：对话时间线展示偏好；
 * 3. 「实况看板形态与尺寸」：统一分组卡承载双栏空间示意图，悬浮态平滑展开单行横向 `.verdor-slider` 控制条；
 * 4. 「动效与交互节奏」：统一分组卡承载 4 档动效分段控制、水平物理示范滑轨 {@link MotionMicroDemo}、背景光影三档切换与渲染流畅度。
 */

import * as React from 'react';
import { BOARD_STATUS_MAX, BOARD_STATUS_MIN } from '@shared/board-preferences';
import {
  SIDEBAR_GROUP_LIMIT_DEFAULT,
  SIDEBAR_GROUP_LIMIT_MAX,
  SIDEBAR_GROUP_LIMIT_MIN,
  SIDEBAR_GROUP_LIMIT_UNLIMITED,
} from '@shared/sidebar-preferences';
import { isUiLanguagePreference, type UiLanguagePreference } from '@shared/i18n/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import {
  isTimelineRecentCount,
  TIMELINE_RECENT_COUNT_MAX,
  TIMELINE_RECENT_COUNT_MIN,
  type TimelineDisplayMode,
} from '@shared/types/preferences';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '@/components/ui/segmented-control';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { useSettingsInnerEscape } from '../SettingsModal';
import { cn } from '@/lib/utils';
import { useUiStore, type AmbientBackgroundMode, type MotionMode } from '@/stores/ui.store';
import { MotionMicroDemo } from '../components/MotionMicroDemo';
import {
  SettingsConditionalSubRow,
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSegmentedControl,
  type SettingsSegmentOption,
} from '../components/SettingRow';
import { SettingsSelect, type SettingsSelectOption } from '../components/SettingsSelect';
import {
  BoardPlacementPickerGrid,
  ColorPalettePickerGrid,
  ThemePickerGrid,
} from '../components/VisualPickerCards';

// ==============================
// 导出属性契约与外观布局设置分区
// ==============================

/** {@link AppearanceSection} 组件属性。 */
export interface AppearanceSectionProps {
  /** 从跨分组搜索或深链跳转过来时需要脉冲高亮的目标行标识。 */
  readonly focusRowId?: string | null;
}

/**
 * `[Renderer]` 设置大卡片「外观与布局」独立分区。
 */
export const AppearanceSection: React.FC<AppearanceSectionProps> = ({ focusRowId }) => {
  const { t } = useAppTranslation('settings');
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const colorPalette = useUiStore((s) => s.colorPalette);
  const setColorPalette = useUiStore((s) => s.setColorPalette);
  const uiLanguage = useUiStore((s) => s.uiLanguage);
  const setUiLanguage = useUiStore((s) => s.setUiLanguage);
  const motionMode = useUiStore((s) => s.motionMode);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const setMotionMode = useUiStore((s) => s.setMotionMode);
  const ambientBackgroundMode = useUiStore((s) => s.ambientBackgroundMode);
  const setAmbientBackgroundMode = useUiStore((s) => s.setAmbientBackgroundMode);
  const renderFrameRateMode = useUiStore((s) => s.renderFrameRateMode);
  const setRenderFrameRateMode = useUiStore((s) => s.setRenderFrameRateMode);
  const boardStatusLimit = useUiStore((s) => s.boardStatusLimit);
  const setBoardStatusLimit = useUiStore((s) => s.setBoardStatusLimit);
  const boardPlacement = useUiStore((s) => s.boardPlacement);
  const setBoardPlacement = useUiStore((s) => s.setBoardPlacement);
  const floatingOverlayHeightPct = useUiStore((s) => s.floatingOverlayHeightPct);
  const setFloatingOverlayHeightPct = useUiStore((s) => s.setFloatingOverlayHeightPct);
  const floatingBoardWidthPx = useUiStore((s) => s.floatingBoardWidthPx);
  const setFloatingBoardWidthPx = useUiStore((s) => s.setFloatingBoardWidthPx);

  const [boardPreviewOpen, setBoardPreviewOpen] = React.useState(false);

  const motionOptions = React.useMemo<readonly SettingsSegmentOption<MotionMode>[]>(
    () => [
      { value: 'full', label: t('appearance.motionOptions.full'), dataSlot: 'settings-motion-full' },
      { value: 'reduced', label: t('appearance.motionOptions.reduced'), dataSlot: 'settings-motion-reduced' },
      { value: 'off', label: t('appearance.motionOptions.off'), dataSlot: 'settings-motion-off' },
      { value: 'system', label: t('appearance.motionOptions.system'), dataSlot: 'settings-motion-system' },
    ],
    [t],
  );

  const ambientBackgroundOptions = React.useMemo<
    readonly SettingsSegmentOption<AmbientBackgroundMode>[]
  >(
    () => [
      {
        value: 'dynamic',
        label: t('appearance.ambientBackgroundOptions.dynamic'),
        dataSlot: 'settings-ambient-background-dynamic',
      },
      {
        value: 'static',
        label: t('appearance.ambientBackgroundOptions.static'),
        dataSlot: 'settings-ambient-background-static',
      },
      {
        value: 'off',
        label: t('appearance.ambientBackgroundOptions.off'),
        dataSlot: 'settings-ambient-background-off',
      },
    ],
    [t],
  );

  const renderFrameRateOptions = React.useMemo<
    readonly SettingsSegmentOption<'native' | 'balanced'>[]
  >(
    () => [
      {
        value: 'native',
        label: t('appearance.renderFrameRateOptions.native'),
        dataSlot: 'settings-render-framerate-native',
      },
      {
        value: 'balanced',
        label: t('appearance.renderFrameRateOptions.balanced'),
        dataSlot: 'settings-render-framerate-balanced',
      },
    ],
    [t],
  );

  const languageOptions = React.useMemo<readonly SettingsSelectOption[]>(
    () => [
      { value: 'system', label: t('appearance.languageOptions.system') },
      { value: 'zh-CN', label: t('appearance.languageOptions.zh-CN') },
      { value: 'en-US', label: t('appearance.languageOptions.en-US') },
    ],
    [t],
  );

  const handleLanguageChange = React.useCallback(
    (nextValue: string) => {
      if (isUiLanguagePreference(nextValue)) {
        void setUiLanguage(nextValue as UiLanguagePreference);
      }
    },
    [setUiLanguage],
  );

  const boardStatusSliderPct = Math.round(
    ((boardStatusLimit - BOARD_STATUS_MIN) / (BOARD_STATUS_MAX - BOARD_STATUS_MIN)) * 100,
  );
  const heightSliderPct = Math.round(((floatingOverlayHeightPct - 20) / 65) * 100);
  const widthSliderPct = Math.round(((floatingBoardWidthPx - 300) / 220) * 100);
  const ambientBackgroundPausedByPolicy =
    ambientBackgroundMode === 'dynamic' &&
    (resolvedMotionMode !== 'full' || renderFrameRateMode === 'balanced');
  const ambientBackgroundDescription = ambientBackgroundPausedByPolicy
    ? t('appearance.ambientBackgroundPausedDescription')
    : t('appearance.ambientBackgroundDescription');

  return (
    <div
      data-slot="settings-appearance-section"
      aria-label={t('appearance.sectionAriaLabel')}
      className="flex flex-col gap-6"
    >
      {/* Section 1：界面主题（开放式章节，零套娃外框） */}
      <section
        data-slot="settings-theme"
        data-settings-row-id="settings-row-theme"
        className={cn(
          'space-y-3 rounded-lg',
          focusRowId === 'settings-row-theme' && 'settings-row-focus-pulse',
        )}
      >
        <h2 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
          {t('appearance.themeSectionTitle')}
        </h2>
        <ThemePickerGrid value={theme} onChange={setTheme} colorPalette={colorPalette} />
        <div
          data-slot="settings-color-palette"
          data-settings-row-id="settings-row-color-palette"
          className={cn(
            'space-y-3 rounded-lg pt-3',
            focusRowId === 'settings-row-color-palette' && 'settings-row-focus-pulse',
          )}
        >
          <h3 className="text-[13.5px] font-medium leading-5 tracking-[-0.01em] text-foreground">
            {t('appearance.colorPaletteTitle')}
          </h3>
          <ColorPalettePickerGrid
            value={colorPalette}
            onChange={setColorPalette}
            tone={resolvedTheme}
          />
        </div>
      </section>

      <SettingsSectionDivider />

      {/* Section 1.5：语言与区域 */}
      <section
        data-slot="settings-language-section"
        className="space-y-1 rounded-lg"
      >
        <h2 className="mb-2.5 text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
          {t('appearance.languageSectionTitle')}
        </h2>
        <SettingsGroupCard dataSlot="settings-language-card">
          <SettingsRow
            rowId="settings-row-ui-language"
            focused={focusRowId === 'settings-row-ui-language'}
            dataSlot="settings-ui-language"
            title={t('appearance.languageTitle')}
            description={t('appearance.languageDescription')}
          >
            <SettingsSelect
              dataSlot="settings-ui-language-select"
              ariaLabel={t('appearance.languageTitle')}
              value={uiLanguage}
              options={languageOptions}
              onValueChange={handleLanguageChange}
              className="min-w-[148px]"
            />
          </SettingsRow>
        </SettingsGroupCard>
      </section>

      <SettingsSectionDivider />

      {/* Section 2：对话与布局 */}
      <section
        data-slot="settings-chat-layout"
        className="space-y-1 rounded-lg"
      >
        <h2 className="mb-2.5 text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
          {t('appearance.chatLayoutSectionTitle')}
        </h2>

        <SettingsGroupCard dataSlot="settings-chat-layout-card">
          <TimelinePreferencesRow focused={focusRowId === 'settings-row-chat-timeline'} />
          <SidebarGroupLimitRow focused={focusRowId === 'settings-row-sidebar-group-limit'} />
        </SettingsGroupCard>
      </section>

      <SettingsSectionDivider />

      {/* Section 3：实况看板形态与尺寸 */}
      <section
        data-slot="settings-board-placement"
        data-settings-row-id="settings-row-board-placement"
        className={cn(
          'space-y-1 rounded-lg',
          focusRowId === 'settings-row-board-placement' && 'settings-row-focus-pulse',
        )}
      >
        <h2 className="mb-2.5 text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
          {t('appearance.boardSectionTitle')}
        </h2>
        <SettingsGroupCard dataSlot="settings-appearance-layout-card">
          <SettingsRow
            title={t('appearance.boardPlacementTitle')}
            description={t('appearance.boardPlacementDescription')}
          >
            <SettingsSegmentedControl
              ariaLabel={t('appearance.boardPlacementAriaLabel')}
              value={boardPlacement}
              options={[
                {
                  value: 'embedded',
                  label: t('appearance.boardPlacementEmbedded'),
                  dataSlot: 'settings-board-embedded',
                },
                {
                  value: 'floating',
                  label: t('appearance.boardPlacementFloating'),
                  dataSlot: 'settings-board-floating',
                },
              ]}
              onChange={setBoardPlacement}
            />
          </SettingsRow>

          {/* 渐进披露单行精工滑块子行（仅悬浮看板模式展开，开放式平铺无外框） */}
          <SettingsConditionalSubRow
            open={boardPlacement === 'floating'}
            rowId="settings-row-board-floating-sizing"
            focused={focusRowId === 'settings-row-board-floating-sizing'}
            dataSlot="settings-board-floating-sizing"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 sm:flex-nowrap">
              <div className="flex min-w-[180px] flex-1 items-center gap-3">
                <span className="shrink-0 text-[12.5px] text-muted-foreground">
                  {t('appearance.boardOverlayHeightLabel')}
                </span>
                <input
                  type="range"
                  min={20}
                  max={85}
                  step={5}
                  value={floatingOverlayHeightPct}
                  aria-label={t('appearance.boardOverlayHeightAriaLabel')}
                  data-slot="settings-board-height-range"
                  onChange={(event) => setFloatingOverlayHeightPct(Number(event.target.value))}
                  style={{
                    background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${heightSliderPct}%, var(--muted) ${heightSliderPct}%, var(--muted) 100%)`,
                  }}
                  className="verdor-slider flex-1 cursor-pointer"
                />
                <span className="w-9 shrink-0 text-right font-mono text-[12px] text-foreground tabular-nums">
                  {floatingOverlayHeightPct}%
                </span>
              </div>

              <div className="hidden h-4 w-px shrink-0 bg-border sm:block" />

              <div className="flex min-w-[180px] flex-1 items-center gap-3">
                <span className="shrink-0 text-[12.5px] text-muted-foreground">
                  {t('appearance.boardFloatingWidthLabel')}
                </span>
                <input
                  type="range"
                  min={300}
                  max={520}
                  step={4}
                  value={floatingBoardWidthPx}
                  aria-label={t('appearance.boardFloatingWidthAriaLabel')}
                  data-slot="settings-board-width-range"
                  onChange={(event) => setFloatingBoardWidthPx(Number(event.target.value))}
                  style={{
                    background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${widthSliderPct}%, var(--muted) ${widthSliderPct}%, var(--muted) 100%)`,
                  }}
                  className="verdor-slider flex-1 cursor-pointer"
                />
                <span
                  data-slot="settings-board-width-value"
                  className="w-12 shrink-0 text-right font-mono text-[12px] text-foreground tabular-nums"
                >
                  {floatingBoardWidthPx}px
                </span>
              </div>

              {floatingBoardWidthPx !== 356 || floatingOverlayHeightPct !== 30 ? (
                <button
                  type="button"
                  data-slot="settings-board-width-reset"
                  onClick={() => {
                    setFloatingBoardWidthPx(356);
                    setFloatingOverlayHeightPct(30);
                  }}
                  className="shrink-0 rounded-md px-2 py-1 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
                >
                  {t('appearance.boardSizingReset')}
                </button>
              ) : null}
            </div>
          </SettingsConditionalSubRow>

          <div className="py-1">
            <button
              type="button"
              aria-expanded={boardPreviewOpen}
              data-slot="settings-board-preview-toggle"
              onClick={() => setBoardPreviewOpen((prev) => !prev)}
              className="-ml-1.5 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent/55 hover:text-foreground"
            >
              <span>
                {boardPreviewOpen
                  ? t('appearance.boardPreviewCollapse')
                  : t('appearance.boardPreviewExpand')}
              </span>
              <ChevronDown
                className={cn(
                  'size-3.5 transition-transform duration-150',
                  boardPreviewOpen && 'rotate-180',
                )}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
            <VelvetCollapse open={boardPreviewOpen} innerClassName="pt-2 pb-1">
              <BoardPlacementPickerGrid
                value={boardPlacement}
                onChange={setBoardPlacement}
                floatingOverlayHeightPct={floatingOverlayHeightPct}
                floatingBoardWidthPx={floatingBoardWidthPx}
              />
            </VelvetCollapse>
          </div>

          <SettingsRow
            rowId="settings-row-board-status-limit"
            focused={focusRowId === 'settings-row-board-status-limit'}
            title={t('appearance.boardStatusLimitTitle')}
            description={t('appearance.boardStatusLimitDescription')}
          >
            <div className="flex min-w-0 items-center gap-3">
              <input
                type="range"
                min={BOARD_STATUS_MIN}
                max={BOARD_STATUS_MAX}
                step={1}
                value={boardStatusLimit}
                onChange={(event) => setBoardStatusLimit(event.currentTarget.valueAsNumber)}
                aria-label={t('appearance.boardStatusLimitAriaLabel')}
                aria-valuetext={t('appearance.boardStatusLimitValue', { count: boardStatusLimit })}
                data-slot="settings-board-status-limit"
                className="verdor-slider w-36 min-w-0 cursor-pointer"
                style={{
                  background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${boardStatusSliderPct}%, var(--muted) ${boardStatusSliderPct}%, var(--muted) 100%)`,
                }}
              />
              <span className="w-10 shrink-0 text-right font-mono text-[12px] text-foreground tabular-nums">
                {t('appearance.boardStatusLimitValue', { count: boardStatusLimit })}
              </span>
            </div>
          </SettingsRow>
        </SettingsGroupCard>
      </section>

      <SettingsSectionDivider />

      {/* Section 4：动效与交互节奏 */}
      <section className="space-y-1">
        <h2 className="mb-2.5 text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
          {t('appearance.motionSectionTitle')}
        </h2>

        <SettingsGroupCard dataSlot="settings-appearance-motion-card">
          <SettingsRow
            rowId="settings-row-motion"
            focused={focusRowId === 'settings-row-motion'}
            dataSlot="settings-motion"
            title={t('appearance.motionTitle')}
            description={t('appearance.motionDescription')}
          >
            <SettingsSegmentedControl
              value={motionMode}
              options={motionOptions}
              onChange={setMotionMode}
              ariaLabel={t('appearance.motionAriaLabel')}
            />
          </SettingsRow>

          {/* 水平物理示范滑轨（无外框，轻竖线衔接动效档位） */}
          <MotionMicroDemo motionMode={motionMode} className="my-1" />

          <SettingsRow
            rowId="settings-row-ambient-background"
            focused={focusRowId === 'settings-row-ambient-background'}
            dataSlot="settings-ambient-background"
            title={t('appearance.ambientBackgroundTitle')}
            description={ambientBackgroundDescription}
          >
            <SettingsSegmentedControl
              value={ambientBackgroundMode}
              options={ambientBackgroundOptions}
              onChange={setAmbientBackgroundMode}
              ariaLabel={t('appearance.ambientBackgroundAriaLabel')}
            />
          </SettingsRow>

          <SettingsRow
            rowId="settings-row-render-framerate"
            focused={focusRowId === 'settings-row-render-framerate'}
            dataSlot="settings-render-framerate"
            title={t('appearance.renderFrameRateTitle')}
            description={t('appearance.renderFrameRateDescription')}
          >
            <SettingsSegmentedControl
              value={renderFrameRateMode}
              options={renderFrameRateOptions}
              onChange={setRenderFrameRateMode}
              ariaLabel={t('appearance.renderFrameRateAriaLabel')}
            />
          </SettingsRow>
        </SettingsGroupCard>
      </section>
    </div>
  );
};
AppearanceSection.displayName = 'AppearanceSection';

/** 草稿仅在设置项内存活，子参数与示例仅在选中「只显示最近」时渐进展开。 */
export function TimelinePreferencesRow({ focused }: { focused: boolean }) {
  const { t } = useAppTranslation('settings');
  const mode = useUiStore((s) => s.timelineDisplayMode);
  const count = useUiStore((s) => s.timelineRecentCount);
  const setMode = useUiStore((s) => s.setTimelineDisplayMode);
  const setCount = useUiStore((s) => s.setTimelineRecentCount);
  const [draft, setDraft] = React.useState<string | null>(null);
  const [invalid, setInvalid] = React.useState(false);

  const timelineOptions = React.useMemo<readonly SegmentedControlOption<TimelineDisplayMode>[]>(
    () => [
      {
        value: 'all',
        label: t('appearance.timeline.options.all'),
        dataSlot: 'settings-timeline-mode-all',
      },
      {
        value: 'collapsed',
        label: t('appearance.timeline.options.collapsed'),
        dataSlot: 'settings-timeline-mode-collapsed',
      },
      {
        value: 'recent',
        label: t('appearance.timeline.options.recent'),
        dataSlot: 'settings-timeline-mode-recent',
      },
    ],
    [t],
  );

  function discard() {
    setDraft(null);
    setInvalid(false);
  }
  useSettingsInnerEscape(draft !== null, discard);

  function commit() {
    if (draft === null) return;
    const text = draft.trim();
    const value = Number(text);
    if (!/^\d+$/.test(text) || !isTimelineRecentCount(value)) {
      setInvalid(true);
      return;
    }
    setCount(value);
    discard();
  }

  function stepCount(delta: number) {
    const trimmed = draft?.trim() ?? '';
    const parsed = draft !== null && /^\d+$/.test(trimmed) ? Number(trimmed) : count;
    const base = isTimelineRecentCount(parsed) ? parsed : count;
    const next = Math.min(
      TIMELINE_RECENT_COUNT_MAX,
      Math.max(TIMELINE_RECENT_COUNT_MIN, base + delta),
    );
    if (next !== count) {
      setCount(next);
    }
    discard();
  }

  const example =
    count < 18
      ? t('appearance.timeline.examplePartial', { hidden: 18 - count, count })
      : t('appearance.timeline.exampleAll');

  return (
    <fieldset
      data-settings-row-id="settings-row-chat-timeline"
      className={cn(
        'min-w-0',
        focused && 'settings-row-focus-pulse rounded-lg',
      )}
    >
      <legend className="sr-only">{t('appearance.timeline.title')}</legend>
      <div className="-mx-3 flex min-h-[68px] flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg px-3 py-3 tx-fast hover:bg-accent/40">
        <div className="min-w-0 flex-1 basis-44">
          <div className="text-[14px] font-medium leading-5 text-foreground">
            {t('appearance.timeline.title')}
          </div>
          <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
            {t('appearance.timeline.description')}
          </p>
        </div>
        <SegmentedControl
          role="radiogroup"
          radioName="timeline-display-mode"
          ariaLabel={t('appearance.timeline.ariaLabel')}
          dataSlot="settings-timeline-display-mode"
          value={mode}
          options={timelineOptions}
          onChange={(next) => {
            discard();
            setMode(next);
          }}
        />
      </div>

      <SettingsConditionalSubRow
        open={mode === 'recent'}
        dataSlot="settings-timeline-recent-subrow"
      >
        {mode === 'recent' ? (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="min-w-0 flex-1 basis-44">
              <label
                htmlFor="timeline-recent-count-input"
                className="block text-[13.5px] font-medium leading-5 text-foreground"
              >
                {t('appearance.timeline.recentCountLabel')}
              </label>
              {invalid ? (
                <p
                  id="timeline-count-error"
                  role="alert"
                  className="mt-0.5 text-[12.5px] leading-5 text-destructive"
                >
                  {t('appearance.timeline.recentCountError', {
                    min: TIMELINE_RECENT_COUNT_MIN,
                    max: TIMELINE_RECENT_COUNT_MAX,
                  })}
                </p>
              ) : (
                <p
                  id="timeline-count-hint"
                  aria-live="polite"
                  className="mt-0.5 text-[12.5px] leading-5 text-muted-foreground"
                >
                  {t('appearance.timeline.recentCountHint', {
                    min: TIMELINE_RECENT_COUNT_MIN,
                    max: TIMELINE_RECENT_COUNT_MAX,
                    example,
                  })}
                </p>
              )}
            </div>

            <div
              data-slot="settings-timeline-count-stepper"
              className={cn(
                'inline-flex h-8 shrink-0 items-center overflow-hidden rounded-lg border bg-background/95 shadow-2xs tx-fast dark:bg-card/90',
                invalid
                  ? 'border-destructive focus-within:border-destructive focus-within:ring-2 focus-within:ring-destructive/15'
                  : 'border-border/80 focus-within:border-primary/65 focus-within:ring-2 focus-within:ring-primary/15',
              )}
            >
              <button
                type="button"
                aria-label={t('appearance.timeline.decrementAriaLabel')}
                data-slot="settings-timeline-count-decrement"
                disabled={count <= TIMELINE_RECENT_COUNT_MIN && draft === null}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => stepCount(-1)}
                className="inline-flex h-full w-7 items-center justify-center text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
              >
                <Minus className="size-3" strokeWidth={2} aria-hidden="true" />
              </button>
              <div className="flex h-full items-center border-x border-border/60 px-2">
                <input
                  id="timeline-recent-count-input"
                  type="text"
                  inputMode="numeric"
                  aria-label={t('appearance.timeline.recentCountLabel')}
                  data-slot="settings-timeline-count-input"
                  className="w-8 bg-transparent text-center font-mono text-[12.5px] font-medium text-foreground tabular-nums select-text focus:outline-none"
                  value={draft ?? String(count)}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? 'timeline-count-error' : 'timeline-count-hint'}
                  onChange={(event) => {
                    setDraft(event.currentTarget.value);
                    setInvalid(false);
                  }}
                  onBlur={commit}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commit();
                    } else if (event.key === 'Escape' && draft !== null) {
                      event.preventDefault();
                      event.stopPropagation();
                      discard();
                    }
                  }}
                />
                <span className="ml-0.5 text-[11.5px] text-muted-foreground select-none">
                  {t('appearance.timeline.unit')}
                </span>
              </div>
              <button
                type="button"
                aria-label={t('appearance.timeline.incrementAriaLabel')}
                data-slot="settings-timeline-count-increment"
                disabled={count >= TIMELINE_RECENT_COUNT_MAX && draft === null}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => stepCount(1)}
                className="inline-flex h-full w-7 items-center justify-center text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
              >
                <Plus className="size-3" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
      </SettingsConditionalSubRow>
    </fieldset>
  );
}

/** 侧边栏「分组」视图每组默认展示条数偏好行（`0` 为全部显示，`3`–`20` 为分批载入条数）。 */
export function SidebarGroupLimitRow({ focused }: { focused: boolean }) {
  const { t } = useAppTranslation('settings');
  const limit = useUiStore((s) => s.sidebarWorkspaceGroupLimit ?? SIDEBAR_GROUP_LIMIT_DEFAULT);
  const setLimit = useUiStore((s) => s.setSidebarWorkspaceGroupLimit);
  const lastFiniteRef = React.useRef(
    limit > SIDEBAR_GROUP_LIMIT_UNLIMITED ? limit : SIDEBAR_GROUP_LIMIT_DEFAULT,
  );
  if (limit > SIDEBAR_GROUP_LIMIT_UNLIMITED) {
    lastFiniteRef.current = limit;
  }

  const isLimited = limit > SIDEBAR_GROUP_LIMIT_UNLIMITED;
  const activeMode: 'limited' | 'unlimited' = isLimited ? 'limited' : 'unlimited';
  const sliderValue = isLimited ? limit : lastFiniteRef.current;
  const sliderPct = Math.round(
    ((sliderValue - SIDEBAR_GROUP_LIMIT_MIN) /
      (SIDEBAR_GROUP_LIMIT_MAX - SIDEBAR_GROUP_LIMIT_MIN)) *
      100,
  );

  const modeOptions = React.useMemo<readonly SegmentedControlOption<'limited' | 'unlimited'>[]>(
    () => [
      {
        value: 'limited',
        label: t('appearance.sidebarGroupLimit.options.limited'),
        dataSlot: 'settings-sidebar-group-mode-limited',
      },
      {
        value: 'unlimited',
        label: t('appearance.sidebarGroupLimit.options.unlimited'),
        dataSlot: 'settings-sidebar-group-mode-unlimited',
      },
    ],
    [t],
  );

  return (
    <fieldset
      data-settings-row-id="settings-row-sidebar-group-limit"
      data-slot="settings-sidebar-group-limit-row"
      className={cn(
        'min-w-0',
        focused && 'settings-row-focus-pulse rounded-lg',
      )}
    >
      <legend className="sr-only">{t('appearance.sidebarGroupLimit.title')}</legend>
      <div className="-mx-3 flex min-h-[68px] flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg px-3 py-3 tx-fast hover:bg-accent/40">
        <div className="min-w-0 flex-1 basis-44">
          <div className="text-[14px] font-medium leading-5 text-foreground">
            {t('appearance.sidebarGroupLimit.title')}
          </div>
          <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
            {t('appearance.sidebarGroupLimit.description')}
          </p>
        </div>
        <SegmentedControl
          role="radiogroup"
          radioName="sidebar-group-limit-mode"
          ariaLabel={t('appearance.sidebarGroupLimit.ariaLabel')}
          dataSlot="settings-sidebar-group-limit-mode"
          value={activeMode}
          options={modeOptions}
          onChange={(nextMode) => {
            if (nextMode === 'unlimited') {
              setLimit(SIDEBAR_GROUP_LIMIT_UNLIMITED);
            } else {
              setLimit(lastFiniteRef.current || SIDEBAR_GROUP_LIMIT_DEFAULT);
            }
          }}
        />
      </div>

      <SettingsConditionalSubRow
        open={isLimited}
        dataSlot="settings-sidebar-group-limit-subrow"
      >
        {isLimited ? (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="min-w-0 flex-1 basis-44">
              <label
                htmlFor="sidebar-group-limit-slider"
                className="block text-[13.5px] font-medium leading-5 text-foreground"
              >
                {t('appearance.sidebarGroupLimit.countLabel')}
              </label>
              <p className="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
                {t('appearance.sidebarGroupLimit.countHint', { count: sliderValue })}
              </p>
            </div>
            <div className="flex min-w-0 shrink-0 items-center gap-3">
              <input
                id="sidebar-group-limit-slider"
                type="range"
                min={SIDEBAR_GROUP_LIMIT_MIN}
                max={SIDEBAR_GROUP_LIMIT_MAX}
                step={1}
                value={sliderValue}
                onChange={(event) => setLimit(event.currentTarget.valueAsNumber)}
                aria-label={t('appearance.sidebarGroupLimit.sliderAriaLabel')}
                aria-valuetext={t('appearance.sidebarGroupLimit.value', { count: sliderValue })}
                data-slot="settings-sidebar-group-limit-slider"
                className="verdor-slider w-36 min-w-0 cursor-pointer"
                style={{
                  background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${sliderPct}%, var(--muted) ${sliderPct}%, var(--muted) 100%)`,
                }}
              />
              <span
                data-slot="settings-sidebar-group-limit-value"
                className="w-11 shrink-0 text-right font-mono text-[12px] text-foreground tabular-nums"
              >
                {t('appearance.sidebarGroupLimit.value', { count: sliderValue })}
              </span>
            </div>
          </div>
        ) : null}
      </SettingsConditionalSubRow>
    </fieldset>
  );
}
