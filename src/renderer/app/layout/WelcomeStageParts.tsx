/**
 * `[Renderer]` 欢迎舞台内部子视图与文案辅助模块（仅供 `WelcomeStage` 组合使用）。
 */

import * as React from 'react';
import type { HarnessInfo__Output, HarnessKind } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  buildProviderCatalog,
  ProviderSelectorPopover,
} from '@/features/composer/index';

// ==============================
// 内部文案与具名 Provider 名称推导辅助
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
 * 根据 Harness 探测清单与枚举兜底解析人类可读具名 Provider 名称（严禁回退暴露裸 `ACP`）。
 *
 * @internal
 */
export function resolveHarnessDisplayName(
  kind: HarnessKind | string,
  list: readonly HarnessInfo__Output[],
  providerId?: string | null,
): string {
  const catalog = buildProviderCatalog(list);
  const pid = (providerId || '').trim().toLowerCase();
  if (pid) {
    const byId = catalog.find((item) => item.providerId.toLowerCase() === pid);
    if (byId?.displayName) return byId.displayName;
  }
  const matched = catalog.find((item) => item.harnessKind === kind);
  if (matched?.displayName) return matched.displayName;
  switch (kind) {
    case 'HARNESS_KIND_BAMBOO':
      return 'Bamboo';
    case 'HARNESS_KIND_CLAUDE_CODE':
      return 'Claude Code';
    case 'HARNESS_KIND_CODEX':
      return 'Codex';
    case 'HARNESS_KIND_PI':
      return 'Pi';
    case 'HARNESS_KIND_ANTIGRAVITY':
      return 'Antigravity';
    default:
      return pid || 'Bamboo';
  }
}

// ==============================
// 内部子组件：兼容壳与路径输入弹窗
// ==============================

interface HarnessSelectorPopoverProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  selectedHarness: HarnessKind;
  onSelectHarness: (kind: HarnessKind) => void;
  selectableHarnesses: readonly HarnessInfo__Output[];
  activeHarnessName?: string;
}

/**
 * 兼容旧引用的具名 Provider 弹出选择器薄封装（内部直连 {@link ProviderSelectorPopover} 并过滤裸 ACP）。
 *
 * @internal
 */
export const HarnessSelectorPopover: React.FC<HarnessSelectorPopoverProps> = ({
  selectedHarness,
  onSelectHarness,
  selectableHarnesses,
}) => {
  const catalog = React.useMemo(
    () => buildProviderCatalog(selectableHarnesses),
    [selectableHarnesses],
  );
  const activeProvider = React.useMemo(
    () => catalog.find((p) => p.harnessKind === selectedHarness) ?? catalog[0]!,
    [catalog, selectedHarness],
  );

  return (
    <ProviderSelectorPopover
      mode="welcome"
      activeProvider={activeProvider}
      providers={catalog}
      readOnly={false}
      onSelectProvider={(provider) => onSelectHarness(provider.harnessKind)}
    />
  );
};

interface ManualWorkspacePathDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  manualPath: string;
  onManualPathChange: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

/**
 * 纯 Web 运行时或原生目录选择器不可用时的工作区绝对路径输入弹窗（仅旧版守护进程降级使用）。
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
          placeholder="/Users/name/Projects/VerdorDesktop"
          autoFocus
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none"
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
