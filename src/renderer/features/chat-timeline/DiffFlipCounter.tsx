/**
 * `[Renderer]` 绑定工作区 Diff 跳转动作的流式代码变更行数翻页计数器适配模块（对应 `design/0006`、`spec/0008`）。
 */

import * as React from 'react';
import { DiffFlipStat } from '@/components/ui/diff-flip-counter';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出属性契约与业务适配器组件
// ==============================

/**
 * {@link DiffFlipCounter} 组件的输入属性。
 */
export interface DiffFlipCounterProps {
  /** 新增行数（内部自动取整并钳制为非负整数）。 */
  added: number;
  /** 删除行数（内部自动取整并钳制为非负整数）。 */
  removed: number;
  /** 可选的目标文件路径，用于悬停提示与点击跳转到对应 Diff 视图定位。 */
  filePath?: string;
  /** 点击计数器时触发的自定义回调；未传入时默认打开右侧检查器的 `diff` 页签并定位到 `filePath`。 */
  onOpenDiff?: (filePath?: string) => void;
  /**
   * 以非交互 `<span>` 外壳渲染（当外层已被 `<a>` / `LinkHoverCard` 包裹时避免非法嵌套 `<button>`）。
   *
   * @defaultValue false
   */
  asSpan?: boolean;
  /**
   * 为 `true` 时隐藏值为 `0` 的单侧槽位（例如纯新增文件仅显示 `+N`，纯删除仅显示 `-M`；两者皆为 `0` 时返回 `null`）。
   *
   * @defaultValue false
   */
  hideZero?: boolean;
  /** 附加到按钮根元素的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 绑定工作区 Diff 跳转动作的流式代码变更行数翻页计数器。
 *
 * @remarks
 * 对应设计与规范见 `design/0006`、`spec/0008` 与 `spec/0011`。
 * 底层双向高斯模糊翻页动效与低功耗滤镜回收复用基础 UI 原语 {@link DiffFlipStat}，
 * 本组件仅补充默认点击打开右侧检查器 Diff 视图的业务联动。
 */
export const DiffFlipCounter = React.memo(function DiffFlipCounter({
  added,
  removed,
  filePath,
  onOpenDiff,
  asSpan = false,
  hideZero = false,
  className,
}: DiffFlipCounterProps) {
  const { t } = useAppTranslation('chat');
  const handleClick = React.useCallback(() => {
    if (onOpenDiff) {
      onOpenDiff(filePath);
      return;
    }
    useWorkspaceStore.getState().openRightSideForDiff(filePath ?? null, 0);
  }, [filePath, onOpenDiff]);

  const titleText = filePath
    ? t('activity.step.viewFileDiff', { path: filePath })
    : t('activity.step.openRightDiff');

  return (
    <DiffFlipStat
      added={added}
      removed={removed}
      hideZero={hideZero}
      asSpan={asSpan}
      onClick={handleClick}
      title={titleText}
      className={className}
    />
  );
});
