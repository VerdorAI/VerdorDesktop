/**
 * `[Renderer]` 设置悬浮大卡片「外观与布局」分区面板（1:1 复刻 `design/0045` Stitch 定稿）。
 *
 * @remarks
 * 本分区采用开放式章节排布（零套娃边框）：
 * 1. 「界面主题」：无外层卡片包裹，3 张高保真桌面缩略图卡直铺于暖纸/玄墨底面；
 * 2. 「对话主区样式」：无外层卡片包裹，3 张流派签名画布卡直铺于底面；
 * 3. 「实况看板形态与尺寸」：统一分组卡承载双栏空间示意图，悬浮态平滑展开单行横向 `.verdor-slider` 控制条；
 * 4. 「动效与交互节奏」：统一分组卡承载 4 档分段控制与水平物理示范滑轨 {@link MotionMicroDemo}。
 */

import * as React from 'react';
import { BOARD_STATUS_MAX, BOARD_STATUS_MIN } from '@shared/board-preferences';
import { ChevronDown } from 'lucide-react';
import {
  isTimelineRecentCount,
  TIMELINE_RECENT_COUNT_MAX,
  TIMELINE_RECENT_COUNT_MIN,
} from '@shared/types/preferences';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { useSettingsInnerEscape } from '../SettingsModal';
import { cn } from '@/lib/utils';
import {
  CHAT_CONTENT_WIDTH_MAX,
  CHAT_CONTENT_WIDTH_MIN,
  getDefaultChatContentWidth,
  useUiStore,
  type MotionMode,
} from '@/stores/ui.store';
import { MotionMicroDemo } from '../components/MotionMicroDemo';
import {
  SettingsConditionalSubRow,
  SettingsGroupCard,
  SettingsRow,
  SettingsSegmentedControl,
  type SettingsSegmentOption,
} from '../components/SettingRow';
import {
  BoardPlacementPickerGrid,
  ChatStageStylePickerGrid,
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
  const setMotionMode = useUiStore((s) => s.setMotionMode);
  const renderFrameRateMode = useUiStore((s) => s.renderFrameRateMode);
  const setRenderFrameRateMode = useUiStore((s) => s.setRenderFrameRateMode);
  const chatStageStyle = useUiStore((s) => s.chatStageStyle);
  const setChatStageStyle = useUiStore((s) => s.setChatStageStyle);
  const chatContentMaxWidthPx = useUiStore((s) => s.chatContentMaxWidthPx);
  const setChatContentMaxWidthPx = useUiStore((s) => s.setChatContentMaxWidthPx);
  const resetChatContentMaxWidthPx = useUiStore((s) => s.resetChatContentMaxWidthPx);
  const boardStatusLimit = useUiStore((s) => s.boardStatusLimit);
  const setBoardStatusLimit = useUiStore((s) => s.setBoardStatusLimit);
  const boardPlacement = useUiStore((s) => s.boardPlacement);
  const setBoardPlacement = useUiStore((s) => s.setBoardPlacement);
  const floatingOverlayHeightPct = useUiStore((s) => s.floatingOverlayHeightPct);
  const setFloatingOverlayHeightPct = useUiStore((s) => s.setFloatingOverlayHeightPct);
  const floatingBoardWidthPx = useUiStore((s) => s.floatingBoardWidthPx);
  const setFloatingBoardWidthPx = useUiStore((s) => s.setFloatingBoardWidthPx);

  const [stagePickerOpen, setStagePickerOpen] = React.useState(false);
  const [boardPreviewOpen, setBoardPreviewOpen] = React.useState(false);

  const defaultChatWidthPx = getDefaultChatContentWidth(chatStageStyle);
  const activeChatWidthPx = chatContentMaxWidthPx ?? defaultChatWidthPx;
  const chatWidthSliderPct = Math.round(
    ((activeChatWidthPx - CHAT_CONTENT_WIDTH_MIN) /
      (CHAT_CONTENT_WIDTH_MAX - CHAT_CONTENT_WIDTH_MIN)) *
      100,
  );
  const boardStatusSliderPct = Math.round(
    ((boardStatusLimit - BOARD_STATUS_MIN) / (BOARD_STATUS_MAX - BOARD_STATUS_MIN)) * 100,
  );
  const heightSliderPct = Math.round(((floatingOverlayHeightPct - 20) / 65) * 100);
  const widthSliderPct = Math.round(((floatingBoardWidthPx - 300) / 220) * 100);

  const chatStageLabel = {
    'quiet-tactile': '静谧裱框',
    'editorial-study': '书斋宣纸',
    'precision-workbench': '精密手账',
  }[chatStageStyle];

  return (
    <div
      data-slot="settings-appearance-section"
      aria-label="外观与布局"
      className="flex flex-col gap-8"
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
        <h2 className="text-[15px] font-medium leading-6 text-foreground">界面主题</h2>
        <ThemePickerGrid value={theme} onChange={setTheme} />
      </section>

      {/* Section 2：对话与布局 */}
      <section
        data-slot="settings-chat-stage-style"
        data-settings-row-id="settings-row-chat-stage-style"
        className={cn(
          'space-y-1 rounded-lg',
          focusRowId === 'settings-row-chat-stage-style' && 'settings-row-focus-pulse',
        )}
      >
        <h2 className="mb-2 text-[15px] font-medium leading-6 text-foreground">对话与布局</h2>

        <div>
          <SettingsRow
            title="对话主区样式"
            description="选择消息流与输入区的排布风格。"
          >
            <button
              type="button"
              aria-expanded={stagePickerOpen}
              data-slot="settings-chat-stage-style-toggle"
              onClick={() => setStagePickerOpen((prev) => !prev)}
              className={cn(
                'inline-flex h-8 shrink-0 items-center gap-2 rounded-md border border-input bg-background/80 px-2.5 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent/55',
                stagePickerOpen && 'border-primary/60 bg-accent/40',
              )}
            >
              <span>{chatStageLabel}</span>
              <ChevronDown
                className={cn(
                  'size-3.5 text-muted-foreground transition-transform duration-150',
                  stagePickerOpen && 'rotate-180 text-foreground',
                )}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          </SettingsRow>
          <VelvetCollapse open={stagePickerOpen} innerClassName="pt-1 pb-2.5">
            <ChatStageStylePickerGrid value={chatStageStyle} onChange={setChatStageStyle} />
          </VelvetCollapse>
        </div>

        <SettingsGroupCard dataSlot="settings-chat-content-width-card">
          <SettingsRow
            rowId="settings-row-chat-content-width"
            focused={focusRowId === 'settings-row-chat-content-width'}
            dataSlot="settings-chat-content-width"
            title="对话内容宽度"
            description="限制对话和输入区的最大宽度。"
          >
            <div className="flex max-w-full flex-wrap items-center justify-end gap-3">
              <div className="order-last flex shrink-0 items-center gap-2">
                <span
                  data-slot="settings-chat-width-value"
                  className="font-mono text-[12px] text-foreground tabular-nums"
                >
                  {chatContentMaxWidthPx === null
                    ? `默认 ${defaultChatWidthPx}px`
                    : `${activeChatWidthPx}px`}
                </span>
                {chatContentMaxWidthPx !== null ? (
                  <button
                    type="button"
                    data-slot="settings-chat-width-reset"
                    onClick={resetChatContentMaxWidthPx}
                    className="rounded-md px-2 py-1 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-secondary hover:text-foreground"
                  >
                    复位
                  </button>
                ) : null}
              </div>
              <input
                type="range"
                min={CHAT_CONTENT_WIDTH_MIN}
                max={CHAT_CONTENT_WIDTH_MAX}
                step={20}
                value={activeChatWidthPx}
                aria-label="主对话内容最大宽度"
                data-slot="settings-chat-width-range"
                onChange={(event) => setChatContentMaxWidthPx(Number(event.target.value))}
                style={{
                  background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${chatWidthSliderPct}%, var(--muted) ${chatWidthSliderPct}%, var(--muted) 100%)`,
                }}
                className="verdor-slider w-36 cursor-pointer"
              />
            </div>
          </SettingsRow>
          <TimelinePreferencesRow focused={focusRowId === 'settings-row-chat-timeline'} />
        </SettingsGroupCard>
      </section>

      {/* Section 3：实况看板形态与尺寸 */}
      <section
        data-slot="settings-board-placement"
        data-settings-row-id="settings-row-board-placement"
        className={cn(
          'space-y-1 rounded-lg',
          focusRowId === 'settings-row-board-placement' && 'settings-row-focus-pulse',
        )}
      >
        <h2 className="mb-2 text-[15px] font-medium leading-6 text-foreground">实况看板</h2>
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

          {/* 渐进披露单行精工滑块底条（仅悬浮看板模式展开） */}
          <SettingsConditionalSubRow
            open={boardPlacement === 'floating'}
            rowId="settings-row-board-floating-sizing"
            focused={focusRowId === 'settings-row-board-floating-sizing'}
            dataSlot="settings-board-floating-sizing"
            indented={false}
            className="mx-0 my-1.5 rounded-lg border border-border/60 bg-secondary/35 px-4 py-3 hover:bg-secondary/45"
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
                  className="shrink-0 rounded-md px-2 py-1 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-secondary hover:text-foreground"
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
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent/55 hover:text-foreground"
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

      {/* Section 4：动效与交互节奏 */}
      <section className="space-y-1">
        <h2 className="mb-2 text-[15px] font-medium leading-6 text-foreground">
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

          {/* 水平物理示范滑轨 */}
          <MotionMicroDemo motionMode={motionMode} className="my-1.5" />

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

const TIMELINE_OPTIONS = [
  ['all', '全部显示'],
  ['collapsed', '完全折叠'],
  ['recent', '只显示最近'],
] as const;

/** 草稿仅在设置项内存活，示例始终反映已生效的值。 */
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

  const example = mode === 'collapsed'
    ? '全部折叠'
    : mode === 'recent' && count < 18
      ? `收起前 ${18 - count} 条，显示最近 ${count} 条`
      : '全部显示';

  return (
    <fieldset
      data-settings-row-id="settings-row-chat-timeline"
      className={cn(
        '-mx-3 min-w-0 space-y-2.5 rounded-lg px-3 py-3 tx-fast hover:bg-accent/40',
        focused && 'settings-row-focus-pulse',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-44">
          <legend className="text-[14px] font-medium leading-5 text-foreground">对话时间线</legend>
          <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
            选择每轮回复显示多少条过程步骤，不影响回复正文。
          </p>
        </div>
        <div className="inline-flex shrink-0 flex-wrap rounded-lg bg-muted/75 p-0.5">
          {TIMELINE_OPTIONS.map(([value, label]) => (
            <label key={value} className="relative cursor-pointer">
              <input
                type="radio"
                name="timeline-display-mode"
                value={value}
                checked={mode === value}
                className="peer sr-only"
                onChange={() => {
                  discard();
                  setMode(value);
                }}
              />
              <span className="block rounded-md px-2.5 py-1 text-[12px] text-muted-foreground tx-fast hover:text-foreground peer-checked:bg-background peer-checked:font-medium peer-checked:text-foreground peer-checked:shadow-2xs peer-checked:ring-1 peer-checked:ring-border/55 peer-focus-visible:ring-2 peer-focus-visible:ring-ring/50">
                {label}
              </span>
            </label>
          ))}
        </div>
      </div>
      {mode === 'recent' && (
        <div className="space-y-1.5 border-l border-border/75 pl-4 text-[12.5px]">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-foreground">
              每轮显示
              <input
                type="text"
                inputMode="numeric"
                className="h-7 w-14 rounded-md border border-input bg-background px-2 text-center font-mono text-[12.5px] tabular-nums select-text tx-fast focus:border-primary/65 focus:outline-none aria-invalid:border-destructive"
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
              条
            </label>
            <span id="timeline-count-hint" className="text-[12px] text-muted-foreground">
              可输入 {TIMELINE_RECENT_COUNT_MIN}–{TIMELINE_RECENT_COUNT_MAX} 的整数
            </span>
          </div>
          {invalid && (
            <p id="timeline-count-error" role="alert" className="text-[12px] text-destructive">
              请输入 {TIMELINE_RECENT_COUNT_MIN} 到 {TIMELINE_RECENT_COUNT_MAX} 之间的整数
            </p>
          )}
        </div>
      )}
      <p aria-live="polite" className="text-[12px] text-muted-foreground">示例：共 18 条，{example}。</p>
    </fieldset>
  );
}
