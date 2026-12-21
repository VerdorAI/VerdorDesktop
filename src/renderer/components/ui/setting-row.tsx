/**
 * `[Renderer]` 跨模块共享的无框通透分组容器、设置行与渐隐发丝分隔线原语（`design/0045`、`design/0076`、`spec/0018`）。
 *
 * @remarks
 * 供「设置中心」与「项目详情」等宽轴配置型页面共同复用，零业务 Store 耦合：
 * - 无厚重卡片套娃，章节间仅以两端渐隐 1px 发丝线区隔；
 * - 单行默认透底、悬停浮出轻柔高亮底色，以 `-mx-3 px-3` 保持文字对齐主轴；
 * - 纵向行使用块流 `space-y-3`，杜绝 `flex-direction: column` 与 `flex-basis` 冲突产生意外垂直空白。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

// ==============================
// 导出分组卡片、单行与章节分隔线原语
// ==============================

/** {@link SettingsSectionDivider} 组件属性。 */
export interface SettingsSectionDividerProps {
  /** 可选额外样式类名。 */
  readonly className?: string;
  /** 可选稳定测试/定位标记（默认 `'settings-section-divider'`）。 */
  readonly dataSlot?: string;
}

/**
 * `[Renderer]` 章节间纸墨发丝分隔线（语义 `<hr />`）。
 *
 * @remarks
 * 仅用于章节与章节之间的语义断层，绝不用于同类设置行之间（遵循 `spec/0008` 零逐行横线规范）。
 */
export const SettingsSectionDivider: React.FC<SettingsSectionDividerProps> = ({
  className,
  dataSlot = 'settings-section-divider',
}) => (
  <hr
    data-slot={dataSlot}
    className={cn(
      'my-0 h-px w-full shrink-0 border-0 bg-gradient-to-r from-border/60 via-input/95 to-border/60 dark:from-input/50 dark:via-input dark:to-input/50',
      className,
    )}
  />
);
SettingsSectionDivider.displayName = 'SettingsSectionDivider';

/** {@link SettingsGroupCard} 组件属性。 */
export interface SettingsGroupCardProps {
  /** 可选章节标题。 */
  readonly title?: React.ReactNode;
  /** 可选章节副标题或说明。 */
  readonly description?: React.ReactNode;
  /** 可选标题栏右侧动作插槽。 */
  readonly headerRight?: React.ReactNode;
  /** 可选定位行标识，用于搜索跳转滚动与脉冲高亮。 */
  readonly rowId?: string;
  /** 是否处于搜索命中定位高亮态。 */
  readonly focused?: boolean;
  /** 章节主体内容。 */
  readonly children: React.ReactNode;
  /** 可选额外样式类名。 */
  readonly className?: string;
  /** 可选稳定测试/定位标记。 */
  readonly dataSlot?: string;
}

/**
 * `[Renderer]` 通透无框分组容器（遵循 `design/0045` 与 `bugs/archive/0083` 克制表面层次）。
 */
export const SettingsGroupCard: React.FC<SettingsGroupCardProps> = ({
  title,
  description,
  headerRight,
  rowId,
  focused = false,
  children,
  className,
  dataSlot,
}) => {
  const hasHeader = Boolean(title || description || headerRight);
  return (
    <section
      data-slot={dataSlot}
      data-settings-row-id={rowId}
      className={cn(
        'min-w-0',
        focused && 'settings-row-focus-pulse',
        className,
      )}
    >
      {hasHeader ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            {title ? (
              <div className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
                {title}
              </div>
            ) : null}
            {description ? (
              <div className="mt-1 text-[12.5px] leading-5 text-muted-foreground">
                {description}
              </div>
            ) : null}
          </div>
          {headerRight ? <div className="shrink-0">{headerRight}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
};
SettingsGroupCard.displayName = 'SettingsGroupCard';

/** {@link SettingsRow} 组件属性。 */
export interface SettingsRowProps {
  /** 用于跨分组搜索定位与脉冲高亮的稳定行标识。 */
  readonly rowId?: string;
  /** 是否处于搜索命中聚焦态。 */
  readonly focused?: boolean;
  /** 主标题。 */
  readonly title: React.ReactNode;
  /** 副标题或说明文案。 */
  readonly description?: React.ReactNode;
  /** 可选标题行右侧辅助动作（仅在 `vertical` 模式下置于标题右侧）。 */
  readonly headerAction?: React.ReactNode;
  /** 右侧（或垂直模式下方）交互控件。 */
  readonly children?: React.ReactNode;
  /** 是否使用纵向堆叠布局（适合宽控件、内联标签区或列表）。 */
  readonly vertical?: boolean;
  /** 可选额外样式类名。 */
  readonly className?: string;
  /** 可选稳定测试/定位标记。 */
  readonly dataSlot?: string;
}

/**
 * `[Renderer]` 单条标准配置行，自动携带 `data-settings-row-id` 锚点与聚焦脉冲高亮。
 */
export const SettingsRow: React.FC<SettingsRowProps> = ({
  rowId,
  focused = false,
  title,
  description,
  headerAction,
  children,
  vertical = false,
  className,
  dataSlot,
}) => (
  <div
    data-slot={dataSlot}
    data-settings-row-id={rowId}
    className={cn(
      '-mx-3 rounded-lg px-3 py-3 tx-fast hover:bg-accent/40',
      vertical
        ? 'space-y-2.5'
        : 'flex min-h-[64px] flex-wrap items-center justify-between gap-x-6 gap-y-3',
      focused && 'settings-row-focus-pulse',
      className,
    )}
  >
    {vertical && headerAction ? (
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-44">
          <div className="text-[14px] font-medium leading-5 text-foreground">{title}</div>
          {description ? (
            <div className="mt-1 text-[13px] leading-5 text-muted-foreground">{description}</div>
          ) : null}
        </div>
        <div className="shrink-0">{headerAction}</div>
      </div>
    ) : (
      <div className="min-w-0 flex-1 basis-44">
        <div className="text-[14px] font-medium leading-5 text-foreground">{title}</div>
        {description ? (
          <div className="mt-1 text-[13px] leading-5 text-muted-foreground">{description}</div>
        ) : null}
      </div>
    )}
    {children ? (
      <div className={cn('max-w-full', vertical ? 'w-full' : 'shrink-0')}>{children}</div>
    ) : null}
  </div>
);
SettingsRow.displayName = 'SettingsRow';
