/**
 * `[Renderer]` 设置中心可视化图卡选择器集合（1:1 复刻 `design/0045` Stitch 定稿视觉工艺）。
 *
 * @remarks
 * - {@link ThemePickerGrid}：浅色 / 深色 / 跟随系统（对角斜切）三卡缩略图，
 *   通过 `.theme-preview-light` 与 `.theme-preview-dark` 100% 消费语义 Token（零硬编码 Hex），
 *   并以 `data-palette-preview` 跟随当前配色方案渲染；
 * - {@link ColorPalettePickerGrid}：「琴漆朱批」（默认）/「月下竹影」双卡缩略图，按当前生效的浅色或深色
 *   基调分别预览两套配色（同样经 `data-palette-preview` 切换语义 Token 作用域）；
 * - {@link BoardPlacementPickerGrid}：三栏微缩桌面双卡，悬浮卡片带实时虚线标尺 `356px · 30%` 并动态缩放。
 */

import * as React from 'react';
import { Check } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { DEFAULT_COLOR_PALETTE } from '@shared/types/preferences';
import type {
  BoardPlacement,
  ColorPalette,
  ResolvedTheme,
  ThemeMode,
} from '@/stores/ui.store';

// ==============================
// 导出界面主题可视化三图卡
// ==============================

/** {@link ThemePickerGrid} 组件属性。 */
export interface ThemePickerGridProps {
  /** 当前选中的主题模式。 */
  readonly value: ThemeMode;
  /** 切换主题模式回调。 */
  readonly onChange: (next: ThemeMode) => void;
  /** 当前配色方案，用于让三张缩略图按所选配色预览（缺省为「月下竹影」）。 */
  readonly colorPalette?: ColorPalette;
}

const THEME_CARD_META: ReadonlyArray<{
  readonly value: ThemeMode;
  readonly labelKey: string;
  readonly dataSlot: string;
}> = Object.freeze([
  { value: 'light', labelKey: 'components.visualPickers.theme.light', dataSlot: 'settings-theme-light' },
  { value: 'dark', labelKey: 'components.visualPickers.theme.dark', dataSlot: 'settings-theme-dark' },
  { value: 'system', labelKey: 'components.visualPickers.theme.system', dataSlot: 'settings-theme-system' },
]);

/**
 * `[Renderer]` 三张微缩界面主题可视化选择卡（无外层套娃框，直接铺于页面底面）。
 */
export const ThemePickerGrid: React.FC<ThemePickerGridProps> = ({
  value,
  onChange,
  colorPalette = DEFAULT_COLOR_PALETTE,
}) => {
  const { t } = useAppTranslation('settings');
  return (
    <div
      role="group"
      aria-label={t('components.visualPickers.themeAria')}
      data-slot="settings-theme-picker-grid"
      className="grid grid-cols-3 gap-3 sm:gap-4"
    >
      {THEME_CARD_META.map((card) => {
        const active = value === card.value;
        return (
          <button
            key={card.value}
            type="button"
            data-slot={card.dataSlot}
            aria-pressed={active}
            onClick={() => onChange(card.value)}
            className="group relative flex min-w-0 cursor-pointer flex-col items-center rounded-lg"
          >
            <div className={cn(
              'relative mb-2 h-16 w-full overflow-hidden rounded-lg ring-1 ring-border sm:h-24',
              active ? 'ring-2 ring-emphasis ring-offset-2 ring-offset-background' : 'group-hover:ring-foreground/30',
            )}>
              {card.value === 'light' ? (
                <MiniDesktopThemeCanvas tone="light" palette={colorPalette} />
              ) : card.value === 'dark' ? (
                <MiniDesktopThemeCanvas tone="dark" palette={colorPalette} />
              ) : (
                <div className="relative h-full w-full">
                  {/* 左上半浅色 */}
                  <div className="absolute inset-0">
                    <MiniDesktopThemeCanvas tone="light" palette={colorPalette} />
                  </div>
                  {/* 右下半斜切深色（1:1 复刻设计稿对角分割） */}
                  <div
                    className="absolute inset-0"
                    style={{ clipPath: 'polygon(100% 0, 100% 100%, 28% 100%, 62% 0)' }}
                  >
                    <MiniDesktopThemeCanvas tone="dark" palette={colorPalette} />
                  </div>
                </div>
              )}
            </div>

            <span className="max-w-full truncate text-center text-[13px] text-foreground">
              {t(card.labelKey)}
            </span>
            {active && (
              <span aria-hidden="true" className="absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Check className="size-2.5" strokeWidth={2.75} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
ThemePickerGrid.displayName = 'ThemePickerGrid';

// ==============================
// 导出界面配色方案可视化双图卡
// ==============================

/** {@link ColorPalettePickerGrid} 组件属性。 */
export interface ColorPalettePickerGridProps {
  /** 当前选中的配色方案。 */
  readonly value: ColorPalette;
  /** 切换配色方案回调。 */
  readonly onChange: (next: ColorPalette) => void;
  /** 当前实际生效的浅色 / 深色基调，两张缩略图均以此基调预览各自配色。 */
  readonly tone: ResolvedTheme;
}

const COLOR_PALETTE_CARD_META: ReadonlyArray<{
  readonly value: ColorPalette;
  readonly labelKey: string;
  readonly descriptionKey: string;
  readonly dataSlot: string;
}> = Object.freeze([
  {
    value: 'qinqi',
    labelKey: 'components.visualPickers.colorPalette.qinqi',
    descriptionKey: 'components.visualPickers.colorPaletteDescription.qinqi',
    dataSlot: 'settings-color-palette-qinqi',
  },
  {
    value: 'moon',
    labelKey: 'components.visualPickers.colorPalette.moon',
    descriptionKey: 'components.visualPickers.colorPaletteDescription.moon',
    dataSlot: 'settings-color-palette-moon',
  },
]);

/**
 * `[Renderer]` 两张微缩配色方案可视化选择卡，视觉工艺与 {@link ThemePickerGrid} 保持一致。
 */
export const ColorPalettePickerGrid: React.FC<ColorPalettePickerGridProps> = ({
  value,
  onChange,
  tone,
}) => {
  const { t } = useAppTranslation('settings');
  return (
    <div
      role="group"
      aria-label={t('components.visualPickers.colorPaletteAria')}
      data-slot="settings-color-palette-picker-grid"
      className="grid grid-cols-2 gap-3 sm:gap-4"
    >
      {COLOR_PALETTE_CARD_META.map((card) => {
        const active = value === card.value;
        return (
          <button
            key={card.value}
            type="button"
            data-slot={card.dataSlot}
            aria-pressed={active}
            onClick={() => onChange(card.value)}
            className="group relative flex min-w-0 cursor-pointer flex-col items-center rounded-lg"
          >
            <div className={cn(
              'relative mb-2 h-16 w-full overflow-hidden rounded-lg ring-1 ring-border sm:h-24',
              active ? 'ring-2 ring-emphasis ring-offset-2 ring-offset-background' : 'group-hover:ring-foreground/30',
            )}>
              <MiniDesktopThemeCanvas tone={tone} palette={card.value} />
            </div>

            <span className="max-w-full truncate text-center text-[13px] text-foreground">
              {t(card.labelKey)}
            </span>
            <span className="mt-0.5 max-w-full truncate text-center text-[11.5px] text-muted-foreground">
              {t(card.descriptionKey)}
            </span>
            {active && (
              <span aria-hidden="true" className="absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Check className="size-2.5" strokeWidth={2.75} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
ColorPalettePickerGrid.displayName = 'ColorPalettePickerGrid';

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
  const { t } = useAppTranslation('settings');
  const previewHeightPct = Math.round(
    Math.min(84, Math.max(48, 42 + ((floatingOverlayHeightPct - 20) / 65) * 40)),
  );
  const previewWidthPct = Math.round(
    Math.min(54, Math.max(36, 36 + ((floatingBoardWidthPx - 300) / 220) * 18)),
  );

  return (
    <div
      role="group"
      aria-label={t('components.visualPickers.boardAria')}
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
          'flex flex-col rounded-lg bg-card/70 p-2.5 text-left tx-fast cursor-pointer',
          value === 'embedded'
            ? 'border-[1.5px] border-emphasis'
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
          {/* 右停靠分栏：v2 独立模块分卡示意（通栏工作区卡 + 下方双列 Bento 分卡） */}
          <div className="flex w-16 shrink-0 flex-col gap-1 rounded-sm border border-border/70 bg-muted/45 p-1">
            <div className="space-y-0.5 rounded-xs border border-border/70 bg-card p-1">
              <div className="h-1 w-3/4 rounded-full bg-foreground/65" />
              <div className="h-[2px] w-full rounded-full bg-emphasis/75" />
            </div>
            <div className="grid flex-1 grid-cols-2 gap-1">
              <div className="space-y-0.5 rounded-xs border border-border/70 bg-card p-1">
                <div className="h-1 w-4/5 rounded-full bg-emphasis/70" />
                <div className="h-0.5 w-full rounded-full bg-muted-foreground/30" />
              </div>
              <div className="space-y-0.5 rounded-xs border border-border/70 bg-card p-1">
                <div className="h-1 w-3/4 rounded-full bg-muted-foreground/55" />
                <div className="h-0.5 w-full rounded-full bg-muted-foreground/25" />
              </div>
            </div>
          </div>
        </div>

        <div className="flex min-w-0 items-center justify-between gap-2 px-0.5">
          <span className="truncate text-[13.5px] font-medium tracking-[-0.01em] text-foreground">
            {t('components.visualPickers.board.embedded')}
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
          'flex flex-col rounded-lg bg-card/70 p-2.5 text-left tx-fast cursor-pointer',
          value === 'floating'
            ? 'border-[1.5px] border-emphasis'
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
              className="absolute right-1.5 bottom-1.5 flex flex-col justify-between gap-1"
            >
              <div className="space-y-0.5 rounded-sm border border-emphasis/55 bg-card/95 p-1 shadow-sm">
                <div className="h-1 w-8 rounded-full bg-primary" />
                <div className="h-[2px] w-full rounded-full bg-emphasis/75" />
              </div>
              <div className="flex flex-1 flex-col justify-between rounded-sm border border-emphasis/45 bg-card/95 p-1 shadow-sm">
                <div className="h-0.5 w-4/5 rounded-full bg-muted-foreground/35" />
                <div className="truncate rounded-xs border border-dashed border-emphasis/50 px-1 py-0.5 text-center font-mono text-[8.5px] leading-none text-emphasis tabular-nums">
                  {floatingBoardWidthPx}px · {floatingOverlayHeightPct}%
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex min-w-0 items-center justify-between gap-2 px-0.5">
          <span className="truncate text-[13.5px] font-medium tracking-[-0.01em] text-foreground">
            {t('components.visualPickers.board.floating')}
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

/**
 * 微缩桌面缩略图：`tone` 选择浅色 / 深色语义 Token 作用域，`palette` 经
 * `data-palette-preview` 选择配色方案（两者须落在同一元素上，供样式表组合匹配）。
 */
const MiniDesktopThemeCanvas: React.FC<{
  readonly tone: ResolvedTheme;
  readonly palette: ColorPalette;
}> = ({ tone, palette }) => (
  <div
    data-palette-preview={palette}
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
    {/* 微缩右侧内容卡 + 底部主色按钮 */}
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
