/**
 * `[Renderer]` 设置中心可视化图卡选择器集合（1:1 复刻 `design/0045` Stitch 定稿视觉工艺）。
 *
 * @remarks
 * - {@link ThemePickerGrid}：日和浅色 / 墨竹暗色 / 跟随系统（对角斜切）三卡缩略图，
 *   通过 `.theme-preview-light` 与 `.theme-preview-dark` 100% 消费语义 Token（零硬编码 Hex）；
 * - {@link ChatStageStylePickerGrid}：静谧裱框（顶部脉搏线输入舱）/ 书斋宣纸（`§ 01` 报头 + 4×3 心跳点阵）
 *   / 精密手账（顶部遥测胶囊 + `14:02` 时间码列）三卡；
 * - {@link BoardPlacementPickerGrid}：三栏微缩桌面双卡，悬浮卡片带实时虚线标尺 `356px · 30%` 并动态缩放。
 */

import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { BoardPlacement, ChatStageStyle, ThemeMode } from '@/stores/ui.store';

// ==============================
// 导出界面主题可视化三图卡
// ==============================

/** {@link ThemePickerGrid} 组件属性。 */
export interface ThemePickerGridProps {
  /** 当前选中的主题模式。 */
  readonly value: ThemeMode;
  /** 切换主题模式回调。 */
  readonly onChange: (next: ThemeMode) => void;
}

const THEME_CARDS: ReadonlyArray<{
  readonly value: ThemeMode;
  readonly label: string;
  readonly dataSlot: string;
}> = Object.freeze([
  { value: 'light', label: '日和浅色', dataSlot: 'settings-theme-light' },
  { value: 'dark', label: '墨竹暗色', dataSlot: 'settings-theme-dark' },
  { value: 'system', label: '跟随系统', dataSlot: 'settings-theme-system' },
]);

/**
 * `[Renderer]` 三张微缩界面主题可视化选择卡（无外层套娃框，直接铺于页面底面）。
 */
export const ThemePickerGrid: React.FC<ThemePickerGridProps> = ({ value, onChange }) => (
  <div
    role="group"
    aria-label="界面主题"
    data-slot="settings-theme-picker-grid"
    className="grid grid-cols-1 gap-3 sm:grid-cols-3"
  >
    {THEME_CARDS.map((card) => {
      const active = value === card.value;
      return (
        <button
          key={card.value}
          type="button"
          data-slot={card.dataSlot}
          aria-pressed={active}
          onClick={() => onChange(card.value)}
          className={cn(
            'group flex flex-col rounded-lg bg-card p-2.5 text-left tx-fast cursor-pointer',
            'dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]',
            active
              ? 'border-[1.5px] border-primary'
              : 'border border-border/80 hover:border-foreground/30',
          )}
        >
          {/* 96px 微缩桌面画布 */}
          <div className="relative mb-2.5 h-24 w-full overflow-hidden rounded-sm border border-border/65">
            {card.value === 'light' ? (
              <MiniDesktopThemeCanvas tone="light" />
            ) : card.value === 'dark' ? (
              <MiniDesktopThemeCanvas tone="dark" />
            ) : (
              <div className="relative h-full w-full">
                {/* 左上半日和浅色 */}
                <div className="absolute inset-0">
                  <MiniDesktopThemeCanvas tone="light" />
                </div>
                {/* 右下半斜切墨竹暗色（1:1 复刻设计稿对角分割） */}
                <div
                  className="absolute inset-0"
                  style={{ clipPath: 'polygon(100% 0, 100% 100%, 28% 100%, 62% 0)' }}
                >
                  <MiniDesktopThemeCanvas tone="dark" />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between px-0.5">
            <span className="text-[13.5px] font-medium tracking-[-0.01em] text-foreground">
              {card.label}
            </span>
            {active ? (
              <span
                aria-hidden="true"
                className="inline-flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
              >
                <Check className="size-2.5" strokeWidth={2.75} />
              </span>
            ) : (
              <span
                aria-hidden="true"
                className="size-4 rounded-full border border-border/80 opacity-0 tx-fast group-hover:opacity-60"
              />
            )}
          </div>
        </button>
      );
    })}
  </div>
);
ThemePickerGrid.displayName = 'ThemePickerGrid';

// ==============================
// 导出对话主区样式可视化三图卡
// ==============================

/** {@link ChatStageStylePickerGrid} 组件属性。 */
export interface ChatStageStylePickerGridProps {
  /** 当前选中的对话主区样式。 */
  readonly value: ChatStageStyle;
  /** 切换样式回调。 */
  readonly onChange: (next: ChatStageStyle) => void;
}

const CHAT_STAGE_CARDS: ReadonlyArray<{
  readonly value: ChatStageStyle;
  readonly label: string;
  readonly caption: string;
  readonly dataSlot: string;
}> = Object.freeze([
  {
    value: 'quiet-tactile',
    label: '静谧裱框',
    caption: '极简留白 · 输入舱脉搏条',
    dataSlot: 'settings-chat-stage-style-quiet-tactile',
  },
  {
    value: 'editorial-study',
    label: '书斋宣纸',
    caption: '衬线报头 · 12 格心跳卡',
    dataSlot: 'settings-chat-stage-style-editorial-study',
  },
  {
    value: 'precision-workbench',
    label: '精密手账',
    caption: '顶部遥测仪 · 左侧时间码列',
    dataSlot: 'settings-chat-stage-style-precision-workbench',
  },
]);

const HEARTBEAT_CELL_TONES = [
  'bg-primary',
  'bg-primary/45',
  'bg-primary',
  'bg-border',
  'bg-primary/45',
  'bg-primary',
  'bg-border',
  'bg-primary/45',
  'bg-primary',
  'bg-primary',
  'bg-primary/45',
  'bg-border',
] as const;

/**
 * `[Renderer]` 对话主区三大视觉流派签名预览选择卡（112px 高保真结构画布）。
 */
export const ChatStageStylePickerGrid: React.FC<ChatStageStylePickerGridProps> = ({
  value,
  onChange,
}) => (
  <div
    role="group"
    aria-label="对话主区样式"
    data-slot="settings-chat-stage-picker-grid"
    className="grid grid-cols-1 gap-3 sm:grid-cols-3"
  >
    {CHAT_STAGE_CARDS.map((card) => {
      const active = value === card.value;
      return (
        <button
          key={card.value}
          type="button"
          data-slot={card.dataSlot}
          aria-pressed={active}
          onClick={() => onChange(card.value)}
          className={cn(
            'group flex flex-col justify-between rounded-lg bg-card p-2.5 text-left tx-fast cursor-pointer',
            'dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]',
            active
              ? 'border-[1.5px] border-primary'
              : 'border border-border/80 hover:border-foreground/30',
          )}
        >
          {/* 112px 标志性微缩流派画布 */}
          <div className="mb-2.5 flex h-28 w-full flex-col justify-between overflow-hidden rounded-sm border border-border/65 bg-background p-2.5">
            {card.value === 'quiet-tactile' ? (
              <>
                <div className="space-y-1.5 pt-1">
                  <div className="h-1.5 w-2/3 rounded-full bg-foreground/70" />
                  <div className="h-1 w-full rounded-full bg-muted-foreground/30" />
                  <div className="h-1 w-4/5 rounded-full bg-muted-foreground/30" />
                </div>
                {/* 悬浮底部输入舱卡 + 顶部 1.5px 墨绿发光脉搏线 */}
                <div className="relative overflow-hidden rounded-sm border border-border/80 bg-card p-2 shadow-2xs">
                  <div className="absolute top-0 right-2 left-2 h-[1.5px] rounded-full bg-primary" />
                  <div className="mt-0.5 h-1.5 w-1/2 rounded-full bg-muted-foreground/35" />
                </div>
              </>
            ) : card.value === 'editorial-study' ? (
              <>
                <div className="space-y-1.5">
                  {/* 衬线章节报头 */}
                  <div className="flex items-center gap-1.5 border-b border-border/60 pb-1">
                    <span className="font-serif text-[10.5px] leading-none font-medium text-primary">
                      § 01
                    </span>
                    <div className="h-1 w-12 rounded-full bg-foreground/55" />
                  </div>
                  <div className="h-1 w-full rounded-full bg-muted-foreground/30" />
                  <div className="h-1 w-5/6 rounded-full bg-muted-foreground/30" />
                  <div className="h-1 w-2/3 rounded-full bg-muted-foreground/25" />
                </div>
                {/* 右下角 4×3 = 12 格节奏心跳方块矩阵 */}
                <div className="grid grid-cols-4 gap-0.5 self-end rounded-sm border border-border/70 bg-secondary/70 p-1">
                  {HEARTBEAT_CELL_TONES.map((toneClass, idx) => (
                    <span
                      key={idx}
                      aria-hidden="true"
                      className={cn('size-1.5 rounded-[1px]', toneClass)}
                    />
                  ))}
                </div>
              </>
            ) : (
              <>
                {/* 顶部居中悬浮遥测仪胶囊 */}
                <div className="mx-auto flex items-center gap-1 rounded-full border border-border/75 bg-secondary px-2 py-0.5">
                  <span className="size-1 rounded-full bg-primary" />
                  <span className="h-1 w-8 rounded-full bg-foreground/45" />
                </div>
                {/* 左侧等宽时间码列 + 右侧对齐工作卡片 */}
                <div className="mt-1 flex flex-1 gap-1.5 pt-0.5">
                  <div className="w-7 shrink-0 space-y-2.5 font-mono text-[8px] leading-none text-muted-foreground tabular-nums">
                    <div>14:02</div>
                    <div>14:03</div>
                  </div>
                  <div className="flex-1 space-y-1.5">
                    <div className="h-5 rounded-sm border border-border/70 bg-secondary/55 p-1">
                      <div className="h-1 w-3/4 rounded-full bg-foreground/60" />
                    </div>
                    <div className="h-5 rounded-sm border border-border/70 bg-secondary/55 p-1">
                      <div className="h-1 w-2/3 rounded-full bg-muted-foreground/45" />
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="px-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-medium tracking-[-0.01em] text-foreground">
                {card.label}
              </span>
              {active ? (
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
              ) : null}
            </div>
            <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
              {card.caption}
            </div>
          </div>
        </button>
      );
    })}
  </div>
);
ChatStageStylePickerGrid.displayName = 'ChatStageStylePickerGrid';

// ==============================
// 导出实况看板形态可视化双图卡
// ==============================

/** {@link BoardPlacementPickerGrid} 组件属性。 */
export interface BoardPlacementPickerGridProps {
  /** 当前选中的实况看板形态。 */
  readonly value: BoardPlacement;
  /** 切换形态回调。 */
  readonly onChange: (next: BoardPlacement) => void;
  /** 当前悬浮看板覆盖高度百分比（20–85），实时映射至悬浮图卡比例与数值标尺。 */
  readonly floatingOverlayHeightPct: number;
  /** 当前悬浮看板列宽像素值（300–520），实时映射至悬浮图卡比例与数值标尺。 */
  readonly floatingBoardWidthPx: number;
}

/**
 * `[Renderer]` 实况看板形态（内部停靠 / 悬浮叠层）三栏微缩空间双卡选择器。
 */
export const BoardPlacementPickerGrid: React.FC<BoardPlacementPickerGridProps> = ({
  value,
  onChange,
  floatingOverlayHeightPct,
  floatingBoardWidthPx,
}) => {
  const previewHeightPct = Math.round(
    Math.min(84, Math.max(48, 42 + ((floatingOverlayHeightPct - 20) / 65) * 40)),
  );
  const previewWidthPct = Math.round(
    Math.min(54, Math.max(36, 36 + ((floatingBoardWidthPx - 300) / 220) * 18)),
  );

  return (
    <div
      role="group"
      aria-label="实况看板形态"
      data-slot="settings-board-picker-grid"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
    >
      {/* 1. 内部看板（停靠右侧） */}
      <button
        type="button"
        data-slot="settings-board-embedded-option"
        aria-pressed={value === 'embedded'}
        onClick={() => onChange('embedded')}
        className={cn(
          'flex flex-col rounded-lg bg-background p-2.5 text-left tx-fast cursor-pointer',
          value === 'embedded'
            ? 'border-[1.5px] border-primary'
            : 'border border-border/80 hover:border-foreground/30',
        )}
      >
        <div className="mb-2 flex h-24 w-full gap-1.5 overflow-hidden rounded-sm border border-border/65 bg-[var(--sidebar)] p-1.5">
          {/* 左窄侧栏 */}
          <div className="w-7 shrink-0 rounded-sm bg-muted/90" />
          {/* 中对话主区 */}
          <div className="flex-1 space-y-1.5 rounded-sm bg-card p-1.5">
            <div className="h-1.5 w-2/3 rounded-full bg-foreground/55" />
            <div className="h-1 w-full rounded-full bg-muted-foreground/30" />
          </div>
          {/* 右停靠分栏 */}
          <div className="w-14 shrink-0 space-y-1 rounded-sm border border-border/70 bg-card p-1.5">
            <div className="h-1.5 w-full rounded-full bg-primary/70" />
            <div className="h-1 w-4/5 rounded-full bg-muted-foreground/30" />
            <div className="h-1 w-full rounded-full bg-muted-foreground/25" />
          </div>
        </div>

        <div className="flex items-center justify-between px-0.5">
          <span className="text-[13.5px] font-medium tracking-[-0.01em] text-foreground">
            内部看板（停靠右侧）
          </span>
          {value === 'embedded' ? (
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
          ) : null}
        </div>
      </button>

      {/* 2. 悬浮看板（对话区悬浮） */}
      <button
        type="button"
        data-slot="settings-board-floating-option"
        aria-pressed={value === 'floating'}
        onClick={() => onChange('floating')}
        className={cn(
          'flex flex-col rounded-lg bg-background p-2.5 text-left tx-fast cursor-pointer',
          value === 'floating'
            ? 'border-[1.5px] border-primary'
            : 'border border-border/80 hover:border-foreground/30',
        )}
      >
        <div className="relative mb-2 flex h-24 w-full gap-1.5 overflow-hidden rounded-sm border border-border/65 bg-[var(--sidebar)] p-1.5">
          {/* 左窄侧栏 */}
          <div className="w-7 shrink-0 rounded-sm bg-muted/90" />
          {/* 宽阔对话主区 + 右侧悬浮半透明卡片 */}
          <div className="relative flex-1 space-y-1.5 rounded-sm bg-card p-1.5">
            <div className="h-1.5 w-1/2 rounded-full bg-foreground/55" />
            <div className="h-1 w-2/3 rounded-full bg-muted-foreground/30" />

            <div
              data-slot="settings-board-floating-mini-card"
              style={{
                width: `${previewWidthPct}%`,
                height: `${previewHeightPct}%`,
              }}
              className="absolute right-1.5 bottom-1.5 flex flex-col justify-between rounded-sm border border-primary/55 bg-card/95 p-1.5 shadow-sm"
            >
              <div className="space-y-1">
                <div className="h-1 w-8 rounded-full bg-primary" />
                <div className="h-1 w-full rounded-full bg-muted-foreground/30" />
              </div>
              <div className="truncate rounded-xs border border-dashed border-primary/50 px-1 py-0.5 text-center font-mono text-[8.5px] leading-none text-primary tabular-nums">
                {floatingBoardWidthPx}px · {floatingOverlayHeightPct}%
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between px-0.5">
          <span className="text-[13.5px] font-medium tracking-[-0.01em] text-foreground">
            悬浮看板（对话区悬浮）
          </span>
          {value === 'floating' ? (
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
          ) : null}
        </div>
      </button>
    </div>
  );
};
BoardPlacementPickerGrid.displayName = 'BoardPlacementPickerGrid';

// ==============================
// 私有微缩桌面主题画布
// ==============================

const MiniDesktopThemeCanvas: React.FC<{ readonly tone: 'light' | 'dark' }> = ({ tone }) => (
  <div
    className={cn(
      'flex h-full w-full gap-1.5 bg-background p-2 text-foreground',
      tone === 'light' ? 'theme-preview-light' : 'theme-preview-dark',
    )}
  >
    {/* 微缩左侧栏 */}
    <div className="w-10 shrink-0 space-y-1 rounded-sm bg-[var(--sidebar)] p-1">
      <div className="h-1.5 w-6 rounded-full bg-primary" />
      <div className="h-1 w-full rounded-full bg-muted-foreground/35" />
      <div className="h-1 w-4/5 rounded-full bg-muted-foreground/30" />
    </div>
    {/* 微缩右侧内容卡 + 底部墨绿按钮 */}
    <div className="flex flex-1 flex-col justify-between rounded-sm border border-border/50 bg-card p-1.5">
      <div className="space-y-1.5">
        <div className="h-1.5 w-3/4 rounded-full bg-foreground/75" />
        <div className="h-1 w-full rounded-full bg-muted-foreground/35" />
        <div className="h-1 w-2/3 rounded-full bg-muted-foreground/30" />
      </div>
      <div className="flex justify-end pt-1">
        <div className="h-2.5 w-8 rounded-full bg-primary" />
      </div>
    </div>
  </div>
);
