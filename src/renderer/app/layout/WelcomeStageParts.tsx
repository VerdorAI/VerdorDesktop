/**
 * `[Renderer]` 欢迎舞台内部子视图与文案辅助模块（仅供 `WelcomeStage` 组合使用）。
 */

import * as React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { HarnessInfo__Output, HarnessKind } from '@shared/types/index';
import { HarnessBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

// ==============================
// 内部文案与执行引擎名称推导辅助
// ==============================

/**
 * 按本地时钟时段生成中文问候语标题。
 *
 * @internal
 */
export function resolveTimeGreeting(name?: string): string {
  const hour = new Date().getHours();
  const prefix =
    hour >= 5 && hour < 12
      ? '早安'
      : hour >= 12 && hour < 18
        ? '午安'
        : hour >= 18 && hour < 22
          ? '傍晚好'
          : '夜深了';
  return name ? `${prefix}，${name}` : `${prefix}，欢迎回到幽篁`;
}

/**
 * 根据 Harness 探测清单与枚举兜底解析人类可读执行引擎名称。
 *
 * @internal
 */
export function resolveHarnessDisplayName(
  kind: HarnessKind | string,
  list: readonly HarnessInfo__Output[],
): string {
  const matched = list.find((h) => h.kind === kind);
  if (matched?.displayName) return matched.displayName;
  switch (kind) {
    case 'HARNESS_KIND_BAMBOO':
      return 'BambooHarness';
    case 'HARNESS_KIND_CLAUDE_CODE':
      return 'Claude Code';
    case 'HARNESS_KIND_CODEX':
      return 'Codex';
    case 'HARNESS_KIND_PI':
      return 'Pi';
    case 'HARNESS_KIND_ACP':
      return 'ACP';
    default:
      return 'BambooHarness';
  }
}

// ==============================
// 内部子组件：执行引擎菜单与路径输入弹窗
// ==============================

interface HarnessSelectorPopoverProps {
  open: boolean;                                      // 受控菜单打开状态
  onOpenChange: (open: boolean) => void;              // 菜单开关变更回调
  selectedHarness: HarnessKind;                       // 当前已选中的执行引擎枚举
  onSelectHarness: (kind: HarnessKind) => void;       // 选中可用引擎后的回调
  selectableHarnesses: readonly HarnessInfo__Output[]; // 可供选择的引擎能力列表
  activeHarnessName: string;                          // 当前选中引擎的显示名称
}

/**
 * 欢迎舞台输入区右下角的执行引擎（Harness）下拉选择弹出面板。
 *
 * @internal
 */
export const HarnessSelectorPopover: React.FC<HarnessSelectorPopoverProps> = ({
  open,
  onOpenChange,
  selectedHarness,
  onSelectHarness,
  selectableHarnesses,
  activeHarnessName,
}) => (
  <Popover open={open} onOpenChange={onOpenChange}>
    <PopoverTrigger asChild>
      <button
        type="button"
        className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        title="选择执行引擎 Harness"
      >
        <HarnessBrandIcon kind={String(selectedHarness)} size={15} />
        <span className="max-w-[140px] truncate">{activeHarnessName}</span>
        <ChevronDown className="size-3.5 opacity-70" strokeWidth={1.75} />
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" className="w-64 p-1.5">
      <div className="px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground">
        选择执行引擎 Harness
      </div>
      <div className="space-y-0.5">
        {selectableHarnesses.map((item) => {
          const isSelected = item.kind === selectedHarness;
          return (
            <button
              key={item.id || item.kind}
              type="button"
              disabled={!item.available}
              title={
                item.available
                  ? item.displayName
                  : item.unavailableReason || '当前节点不可用'
              }
              onClick={() => {
                onSelectHarness(item.kind as HarnessKind);
                onOpenChange(false);
              }}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
                isSelected ? 'bg-accent text-foreground' : 'hover:bg-accent/70',
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <HarnessBrandIcon kind={item.kind} size={16} className="shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">
                    {item.displayName || item.id}
                  </span>
                  {!item.available ? (
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {item.unavailableReason || '未就绪'}
                    </span>
                  ) : null}
                </span>
              </span>
              {isSelected ? (
                <Check className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
              ) : null}
            </button>
          );
        })}
      </div>
    </PopoverContent>
  </Popover>
);

interface ManualWorkspacePathDialogProps {
  open: boolean;                         // 弹窗打开状态
  onOpenChange: (open: boolean) => void; // 弹窗开关变更回调
  manualPath: string;                    // 受控的手动路径输入值
  onManualPathChange: (val: string) => void; // 输入框文本变化回调
  onSubmit: (e: React.FormEvent) => void;    // 表单确认提交处理函数
}

/**
 * 纯 Web 运行时或原生目录选择器不可用时的工作区绝对路径输入弹窗。
 *
 * @internal
 */
export const ManualWorkspacePathDialog: React.FC<ManualWorkspacePathDialogProps> = ({
  open,
  onOpenChange,
  manualPath,
  onManualPathChange,
  onSubmit,
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle>指定项目工作区目录</DialogTitle>
        <DialogDescription>
          输入目标节点上仓库的绝对路径，用于绑定本次新对话的上下文。
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={onSubmit} className="space-y-4">
        <input
          type="text"
          value={manualPath}
          onChange={(e) => onManualPathChange(e.target.value)}
          placeholder="/Users/name/Projects/ZephyrDesktop"
          autoFocus
          className="flex h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none"
        />
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="submit" size="sm" disabled={!manualPath.trim()}>
            确认目录
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
);
