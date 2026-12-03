import * as React from 'react';
import { AlertTriangle, Check, Minus, RefreshCw } from 'lucide-react';
import type { HarnessInfo__Output } from '@shared/types/index';
import { AsyncActionButton, EmptyState } from '@/components/common';
import { HarnessBrandIcon } from '@/components/icons';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import {
  buildHarnessComparisonMatrix,
  evaluateHarnessCapabilities,
} from '@/entities/harness/capabilities';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';

// ==============================
// 导出属性契约、矩阵视图与侧滑抽屉
// ==============================

/**
 * {@link HarnessMatrixView} 组件的输入属性。
 */
export interface HarnessMatrixViewProps {
  /**
   * 显式传入的 Harness 列表（受控覆盖）。
   * 未传入时默认订阅 `useConnectionStore` 中当前连接节点的 `connection.harnesses`。
   */
  harnesses?: readonly HarnessInfo__Output[];
  /** 附加到最外层对比视图容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 多 Harness 引擎能力对比矩阵视图。
 *
 * @remarks
 * 展示不同引擎（Bamboo、Claude Code、Codex、Pi、ACP、Antigravity 等）在检查点、Worktree、
 * Steer 纠偏与跨端审批等维度上的真实支持状态；针对外部引擎缺失或被降级的能力，在矩阵表格
 * 及底部「诚实降级说明」区直观标注原因，支持一键触发 `refreshHarnesses(true)` 重新探测。
 */
export const HarnessMatrixView: React.FC<HarnessMatrixViewProps> = ({
  harnesses: propHarnesses,
  className,
}) => {
  const storeHarnesses = useConnectionStore((s) => s.connection.harnesses);
  const harnessesProbing = useConnectionStore((s) => s.harnessesProbing);
  const refreshHarnesses = useConnectionStore((s) => s.refreshHarnesses);

  const harnesses = propHarnesses ?? storeHarnesses;
  const matrix = React.useMemo(() => buildHarnessComparisonMatrix(harnesses), [harnesses]);

  const degradationSummary = React.useMemo(
    () =>
      harnesses
        .map((h) => evaluateHarnessCapabilities(h))
        .filter((summary) => !summary.available || summary.degradedNotices.length > 0),
    [harnesses],
  );

  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-medium text-foreground">多 Harness 能力对比矩阵</h3>
          <p className="text-[12.5px] text-muted-foreground">
            由当前连接节点实时探测；外部 Harness 缺失的能力会在界面中诚实置灰提示。
          </p>
        </div>
        <AsyncActionButton
          variant="outline"
          size="sm"
          loading={harnessesProbing}
          loadingText="探测中…"
          onClick={async () => {
            await refreshHarnesses(true);
          }}
        >
          <RefreshCw className="size-3.5" strokeWidth={1.75} />
          重新探测
        </AsyncActionButton>
      </div>

      {matrix.harnesses.length === 0 ? (
        <EmptyState
          compact
          bordered
          title="尚未获取到 Harness 列表"
          description="请确认已连接到 VerdorDaemon 节点，或点击右上角「重新探测」刷新能力位图。"
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full border-collapse text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-border bg-muted/45">
                  <th className="min-w-[160px] px-3.5 py-2.5 font-medium text-muted-foreground">
                    能力项
                  </th>
                  {matrix.harnesses.map((h) => (
                    <th key={h.id} className="min-w-[120px] px-3 py-2.5 font-medium text-foreground">
                      <div className="flex items-center gap-2">
                        <HarnessBrandIcon kind={String(h.kind)} size={18} className="shrink-0" />
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] font-medium leading-tight">
                            {h.displayName}
                          </div>
                          <div className="truncate font-mono text-[11px] font-normal text-muted-foreground">
                            {h.available ? h.version || h.protocol || '就绪' : '未就绪'}
                          </div>
                        </div>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {matrix.rows.map((row) => (
                  <tr key={row.feature} className="hover:bg-muted/25">
                    <td className="px-3.5 py-2.5 align-top">
                      <div className="font-medium text-foreground">{row.label}</div>
                      <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                        {row.description}
                      </div>
                    </td>
                    {row.cells.map((cell) => (
                      <td
                        key={`${row.feature}-${cell.harnessId}`}
                        className="px-3 py-2.5 align-middle"
                        title={cell.reason ?? `${cell.displayName} 支持${row.label}`}
                      >
                        {cell.supported ? (
                          <span className="inline-flex items-center gap-1 text-primary">
                            <Check className="size-3.5" strokeWidth={1.75} />
                            <span className="text-[12px]">支持</span>
                          </span>
                        ) : cell.badge === 'unavailable' ? (
                          <span className="inline-flex items-center gap-1 text-muted-foreground/70">
                            <AlertTriangle className="size-3.5 text-amber" strokeWidth={1.75} />
                            <span className="text-[12px]">不可用</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-muted-foreground">
                            <Minus className="size-3.5" strokeWidth={1.75} />
                            <span className="text-[12px]">已降级</span>
                          </span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {degradationSummary.length > 0 ? (
            <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5">
              <div className="text-[12px] font-medium text-foreground">诚实降级说明</div>
              <div className="space-y-1.5 text-[12px] leading-relaxed text-muted-foreground">
                {degradationSummary.map((item) => (
                  <div key={item.harnessId} className="flex items-start gap-2">
                    <HarnessBrandIcon kind={String(item.harnessKind)} size={15} className="mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <span className="font-medium text-foreground">{item.displayName}：</span>
                      {!item.available
                        ? item.unavailableReason || '当前节点未检测到可执行文件或未就绪'
                        : item.degradedNotices.slice(0, 2).join('；')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};
HarnessMatrixView.displayName = 'HarnessMatrixView';

/**
 * {@link HarnessMatrixDrawer} 组件的输入属性。
 */
export interface HarnessMatrixDrawerProps {
  /** 受控抽屉打开状态。 */
  open: boolean;
  /** 抽屉打开状态变化时触发的受控更新回调。 */
  onOpenChange: (open: boolean) => void;
  /** 可选覆盖透传给内部 {@link HarnessMatrixView} 的 Harness 列表。 */
  harnesses?: readonly HarnessInfo__Output[];
}

/**
 * `[Renderer]` 侧滑抽屉容器封装，用于在任意工作台页面随时调出多 Harness 能力矩阵。
 *
 * @remarks
 * 受控使用 `open` 与 `onOpenChange`；底层基于 `@/components/ui/drawer`（仅采用合成层
 * `transform` + `opacity` 过渡动画）。
 */
export const HarnessMatrixDrawer: React.FC<HarnessMatrixDrawerProps> = ({
  open,
  onOpenChange,
  harnesses,
}) => (
  <Drawer open={open} onOpenChange={onOpenChange}>
    <DrawerContent side="right" className="w-[min(640px,calc(100vw-20px))]">
      <DrawerHeader>
        <DrawerTitle>Harness 能力矩阵</DrawerTitle>
        <DrawerDescription>
          对比各引擎支持的检查点、Worktree、Steer 纠偏与审批能力边界
        </DrawerDescription>
      </DrawerHeader>
      <div className="flex-1 overflow-y-auto p-4">
        <HarnessMatrixView harnesses={harnesses} />
      </div>
    </DrawerContent>
  </Drawer>
);
HarnessMatrixDrawer.displayName = 'HarnessMatrixDrawer';
