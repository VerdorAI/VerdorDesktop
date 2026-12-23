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
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';

// ==============================
// 内部文案与具名 Provider 名称推导辅助
// ==============================

/**
 * 按本地时钟时段生成问候语标题。
 *
 * @internal
 */
export function resolveTimeGreeting(
  name?: string,
  t?: (key: string, options?: Record<string, unknown>) => string,
): string {
  const translate =
    t ??
    ((key: string, options?: Record<string, unknown>) =>
      String(
        rendererI18n.t(key, {
          ns: 'nav',
          lng: getActiveRendererLocale(),
          ...(options ?? {}),
        }),
      ));
  const hour = new Date().getHours();
  const prefix =
    hour >= 5 && hour < 12
      ? translate('app.welcome.greeting.morning')
      : hour >= 12 && hour < 18
        ? translate('app.welcome.greeting.afternoon')
        : hour >= 18 && hour < 22
          ? translate('app.welcome.greeting.evening')
          : translate('app.welcome.greeting.night');
  return name
    ? translate('app.welcome.greeting.withName', { prefix, name })
    : translate('app.welcome.greeting.default', { prefix });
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
}) => {
  const { t } = useAppTranslation('nav');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('app.welcome.manualPath.title')}</DialogTitle>
          <DialogDescription>
            {t('app.welcome.manualPath.description')}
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
              {t('app.welcome.manualPath.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!manualPath.trim()}>
              {t('app.welcome.manualPath.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
