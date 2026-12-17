/**
 * `[Renderer]` 设置悬浮大卡片「外观与布局」分区面板（1:1 复刻 `design/0045` Stitch 定稿）。
 *
 * @remarks
 * 本分区采用开放式章节排布（零套娃边框）：
 * 1. 「界面主题」：无外层卡片包裹，3 张高保真桌面缩略图卡直铺于暖纸/玄墨底面；
 * 2. 「对话与布局」：对话时间线展示偏好；
 * 3. 「实况看板形态与尺寸」：统一分组卡承载双栏空间示意图，悬浮态平滑展开单行横向 `.verdor-slider` 控制条；
 * 4. 「动效与交互节奏」：统一分组卡承载 4 档动效分段控制、水平物理示范滑轨 {@link MotionMicroDemo}、背景光影三档切换与渲染流畅度。
 */

import * as React from 'react';
import { BOARD_STATUS_MAX, BOARD_STATUS_MIN } from '@shared/board-preferences';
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
import {
  BoardPlacementPickerGrid,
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

const MOTION_OPTIONS: readonly SettingsSegmentOption<MotionMode>[] = Object.freeze([
  { value: 'full', label: '标准', dataSlot: 'settings-motion-full' },
  { value: 'reduced', label: '精简', dataSlot: 'settings-motion-reduced' },
  { value: 'off', label: '关闭', dataSlot: 'settings-motion-off' },
  { value: 'system', label: '跟随系统', dataSlot: 'settings-motion-system' },
]);

const AMBIENT_BACKGROUND_OPTIONS: readonly SettingsSegmentOption<AmbientBackgroundMode>[] =
  Object.freeze([
    { value: 'dynamic', label: '动态光影', dataSlot: 'settings-ambient-background-dynamic' },
    { value: 'static', label: '静态柔光', dataSlot: 'settings-ambient-background-static' },
    { value: 'off', label: '完全关闭', dataSlot: 'settings-ambient-background-off' },
  ]);

const RENDER_FRAMERATE_OPTIONS: readonly SettingsSegmentOption<'native' | 'balanced'>[] =
  Object.freeze([
    { value: 'native', label: '原生高刷', dataSlot: 'settings-render-framerate-native' },
    { value: 'balanced', label: '均衡节能', dataSlot: 'settings-render-framerate-balanced' },
  ]);

/**
 * `[Renderer]` 设置大卡片「外观与布局」独立分区。
 */
export const AppearanceSection: React.FC<AppearanceSectionProps> = ({ focusRowId }) => {
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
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

  const boardStatusSliderPct = Math.round(
    ((boardStatusLimit - BOARD_STATUS_MIN) / (BOARD_STATUS_MAX - BOARD_STATUS_MIN)) * 100,
  );
  const heightSliderPct = Math.round(((floatingOverlayHeightPct - 20) / 65) * 100);
  const widthSliderPct = Math.round(((floatingBoardWidthPx - 300) / 220) * 100);
  const ambientBackgroundPausedByPolicy =
    ambientBackgroundMode === 'dynamic' &&
    (resolvedMotionMode !== 'full' || renderFrameRateMode === 'balanced');
  const ambientBackgroundDescription = ambientBackgroundPausedByPolicy
    ? '当前受动效档位或均衡节能模式限制，背景光晕已自动收拢为静态柔光'
    : '控制工作台背景双色光晕：随对话柔和流动、保持静态柔光，或完全关闭呈现纯色底面';

  return (
    <div
      data-slot="settings-appearance-section"
      aria-label="外观与布局"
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
          界面主题
        </h2>
        <ThemePickerGrid value={theme} onChange={setTheme} />
      </section>

      <SettingsSectionDivider />

      {/* Section 2：对话与布局 */}
      <section
        data-slot="settings-chat-layout"
        className="space-y-1 rounded-lg"
      >
        <h2 className="mb-2.5 text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
          对话与布局
        </h2>

        <SettingsGroupCard dataSlot="settings-chat-layout-card">
          <TimelinePreferencesRow focused={focusRowId === 'settings-row-chat-timeline'} />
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
          实况看板
        </h2>
        <SettingsGroupCard dataSlot="settings-appearance-layout-card">
          <SettingsRow title="显示形态" description="在右侧面板内显示，或单独悬浮。">
            <SettingsSegmentedControl
              ariaLabel="实况看板"
              value={boardPlacement}
              options={[
                { value: 'embedded', label: '内部看板', dataSlot: 'settings-board-embedded' },
                { value: 'floating', label: '悬浮看板', dataSlot: 'settings-board-floating' },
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
                <span className="shrink-0 text-[12.5px] text-muted-foreground">覆盖高度</span>
                <input
                  type="range"
                  min={20}
                  max={85}
                  step={5}
                  value={floatingOverlayHeightPct}
                  aria-label="悬浮看板覆盖高度"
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
                <span className="shrink-0 text-[12.5px] text-muted-foreground">悬浮列宽</span>
                <input
                  type="range"
                  min={300}
                  max={520}
                  step={4}
                  value={floatingBoardWidthPx}
                  aria-label="悬浮看板卡片列宽"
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
                  复位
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
              <span>{boardPreviewOpen ? '收起布局预览' : '预览看板布局'}</span>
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
            title="看板活动状态上限"
            description="控制实况看板中同时显示的最新活动条数。"
          >
            <div className="flex min-w-0 items-center gap-3">
              <input
                type="range"
                min={BOARD_STATUS_MIN}
                max={BOARD_STATUS_MAX}
                step={1}
                value={boardStatusLimit}
                onChange={(event) => setBoardStatusLimit(event.currentTarget.valueAsNumber)}
                aria-label="看板活动状态上限"
                aria-valuetext={`${boardStatusLimit} 条`}
                data-slot="settings-board-status-limit"
                className="verdor-slider w-36 min-w-0 cursor-pointer"
                style={{
                  background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${boardStatusSliderPct}%, var(--muted) ${boardStatusSliderPct}%, var(--muted) 100%)`,
                }}
              />
              <span className="w-10 shrink-0 text-right font-mono text-[12px] text-foreground tabular-nums">
                {boardStatusLimit} 条
              </span>
            </div>
          </SettingsRow>
        </SettingsGroupCard>
      </section>

      <SettingsSectionDivider />

      {/* Section 4：动效与交互节奏 */}
      <section className="space-y-1">
        <h2 className="mb-2.5 text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
          动效与交互节奏
        </h2>

        <SettingsGroupCard dataSlot="settings-appearance-motion-card">
          <SettingsRow
            rowId="settings-row-motion"
            focused={focusRowId === 'settings-row-motion'}
            dataSlot="settings-motion"
            title="动效档位"
            description="调节界面转场与微交互的流畅舒适度"
          >
            <SettingsSegmentedControl
              value={motionMode}
              options={MOTION_OPTIONS}
              onChange={setMotionMode}
              ariaLabel="动效档位"
            />
          </SettingsRow>

          {/* 水平物理示范滑轨（无外框，轻竖线衔接动效档位） */}
          <MotionMicroDemo motionMode={motionMode} className="my-1" />

          <SettingsRow
            rowId="settings-row-ambient-background"
            focused={focusRowId === 'settings-row-ambient-background'}
            dataSlot="settings-ambient-background"
            title="背景光影"
            description={ambientBackgroundDescription}
          >
            <SettingsSegmentedControl
              value={ambientBackgroundMode}
              options={AMBIENT_BACKGROUND_OPTIONS}
              onChange={setAmbientBackgroundMode}
              ariaLabel="背景光影"
            />
          </SettingsRow>

          <SettingsRow
            rowId="settings-row-render-framerate"
            focused={focusRowId === 'settings-row-render-framerate'}
            dataSlot="settings-render-framerate"
            title="渲染流畅度"
            description="原生高刷跟随屏幕刷新率并开启完整流式与环境光影，均衡节能则收拢帧率与动态效果以降低功耗"
          >
            <SettingsSegmentedControl
              value={renderFrameRateMode}
              options={RENDER_FRAMERATE_OPTIONS}
              onChange={setRenderFrameRateMode}
              ariaLabel="渲染流畅度"
            />
          </SettingsRow>
        </SettingsGroupCard>
      </section>
    </div>
  );
};
AppearanceSection.displayName = 'AppearanceSection';

const TIMELINE_OPTIONS: readonly SegmentedControlOption<TimelineDisplayMode>[] = Object.freeze([
  { value: 'all', label: '全部显示', dataSlot: 'settings-timeline-mode-all' },
  { value: 'collapsed', label: '完全折叠', dataSlot: 'settings-timeline-mode-collapsed' },
  { value: 'recent', label: '只显示最近', dataSlot: 'settings-timeline-mode-recent' },
]);

/** 草稿仅在设置项内存活，子参数与示例仅在选中「只显示最近」时渐进展开。 */
export function TimelinePreferencesRow({ focused }: { focused: boolean }) {
  const mode = useUiStore((s) => s.timelineDisplayMode);
  const count = useUiStore((s) => s.timelineRecentCount);
  const setMode = useUiStore((s) => s.setTimelineDisplayMode);
  const setCount = useUiStore((s) => s.setTimelineRecentCount);
  const [draft, setDraft] = React.useState<string | null>(null);
  const [invalid, setInvalid] = React.useState(false);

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
      ? `收起前 ${18 - count} 条，显示最近 ${count} 条`
      : '全部显示';

  return (
    <fieldset
      data-settings-row-id="settings-row-chat-timeline"
      className={cn(
        'min-w-0',
        focused && 'settings-row-focus-pulse rounded-lg',
      )}
    >
      <legend className="sr-only">对话时间线</legend>
      <div className="-mx-3 flex min-h-[68px] flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg px-3 py-3 tx-fast hover:bg-accent/40">
        <div className="min-w-0 flex-1 basis-44">
          <div className="text-[14px] font-medium leading-5 text-foreground">对话时间线</div>
          <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
            选择每轮回复显示多少条过程步骤，不影响回复正文。
          </p>
        </div>
        <SegmentedControl
          role="radiogroup"
          radioName="timeline-display-mode"
          ariaLabel="对话时间线"
          dataSlot="settings-timeline-display-mode"
          value={mode}
          options={TIMELINE_OPTIONS}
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
                每轮显示条数
              </label>
              {invalid ? (
                <p
                  id="timeline-count-error"
                  role="alert"
                  className="mt-0.5 text-[12.5px] leading-5 text-destructive"
                >
                  请输入 {TIMELINE_RECENT_COUNT_MIN} 到 {TIMELINE_RECENT_COUNT_MAX} 之间的整数
                </p>
              ) : (
                <p
                  id="timeline-count-hint"
                  aria-live="polite"
                  className="mt-0.5 text-[12.5px] leading-5 text-muted-foreground"
                >
                  可输入 {TIMELINE_RECENT_COUNT_MIN}–{TIMELINE_RECENT_COUNT_MAX} 的整数 · 示例：共 18 条，{example}。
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
                aria-label="减少显示条数"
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
                  aria-label="每轮显示条数"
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
                <span className="ml-0.5 text-[11.5px] text-muted-foreground select-none">条</span>
              </div>
              <button
                type="button"
                aria-label="增加显示条数"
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
