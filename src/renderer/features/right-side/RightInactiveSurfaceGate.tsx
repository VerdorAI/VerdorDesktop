/**
 * `[Renderer]` 右侧栏已打开页签进入不可激活态时的原位温和引导门禁组件（`design/0102`）。
 *
 * @remarks
 * 当用户取消勾选项目或切换至不满足前置条件的上下文时，宿主绝不暴力关闭已打开页签或销毁
 * Keep-Alive 内存状态，而是自动收起悬浮 Sheet、暂停轮询，并在紧凑区原地展示本引导卡片与
 * 快捷恢复行动（`select_project` / `start_session` / `open_settings`）；条件重新满足后自动无损恢复。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import { FolderPlus, MessageSquarePlus, Settings2 } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  requestFocusWelcomeComposer,
  requestFocusWelcomeProjectPicker,
} from '@/app/layout/welcomeFocusBridge';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import type { RightSideActivationDecision } from '@/stores/right-side-activation';
import { useSessionStore } from '@/stores/session.store';
import {
  isBuiltInRightSideModule,
  useUiStore,
  type RightSidePluginSlot,
  type RightSideTabId,
} from '@/stores/ui.store';
import { RightModuleIcon, RightPluginIcon } from './RightModuleIcon';

// ==============================
// 导出组件 Props 接口
// ==============================

/** {@link RightInactiveSurfaceGate} 组件属性。 */
export interface RightInactiveSurfaceGateProps {
  /** 当前失活的右侧栏页签 ID（内置模块或插件页签）。 */
  readonly tabId: RightSideTabId;
  /** 若当前失活页签为插件，传入其槽位元信息用于展示标题与图标。 */
  readonly pluginSlot?: RightSidePluginSlot | null;
  /** 激活求值引擎给出的不可激活裁决与引导动作。 */
  readonly decision: RightSideActivationDecision;
  /** 可选附加容器类名。 */
  readonly className?: string;
}

// ==============================
// 导出原位失活引导组件
// ==============================

/**
 * `[Renderer]` 展示已打开但当前上下文暂不可激活的模块或插件的原位引导门禁。
 */
export const RightInactiveSurfaceGate: React.FC<RightInactiveSurfaceGateProps> = ({
  tabId,
  pluginSlot,
  decision,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  let router: ReturnType<typeof useRouter> | null = null;
  try {
    router = useRouter({ warn: false });
  } catch {
    router = null;
  }
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const targetNodeId = useConnectionStore((s) => s.focusedNodeId || s.activeNodeId);
  const requestOpenMountPopover = useProjectStore((s) => s.requestOpenMountPopover);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);

  const moduleTitle = pluginSlot
    ? pluginSlot.title
    : isBuiltInRightSideModule(tabId)
      ? t(`modules.${tabId}`)
      : tabId;

  const handleAction = React.useCallback(() => {
    switch (decision.inactiveAction) {
      case 'select_project': {
        if (!activeSessionId) {
          if (requestFocusWelcomeProjectPicker()) return;
        }
        requestOpenMountPopover();
        break;
      }
      case 'start_session': {
        requestFocusWelcomeComposer();
        break;
      }
      case 'open_settings': {
        if (pluginSlot && router && targetNodeId) {
          void router.navigate({
            to: '/nodes/$nodeId/market' as never,
            params: { nodeId: targetNodeId } as never,
            search: {
              view: 'installed',
              tab: 'plugins',
              plugin: pluginSlot.pluginId,
            } as never,
          });
          return;
        }
        openSettingsModal('marketplace');
        break;
      }
      default:
        break;
    }
  }, [
    activeSessionId,
    decision.inactiveAction,
    openSettingsModal,
    pluginSlot,
    requestOpenMountPopover,
    router,
    targetNodeId,
  ]);

  const actionMeta = React.useMemo(() => {
    switch (decision.inactiveAction) {
      case 'select_project':
        return {
          label: t('activation.actionSelectProject'),
          Icon: FolderPlus,
        };
      case 'start_session':
        return {
          label: t('activation.actionStartSession'),
          Icon: MessageSquarePlus,
        };
      case 'open_settings':
        return {
          label: t('activation.actionOpenSettings'),
          Icon: Settings2,
        };
      default:
        return null;
    }
  }, [decision.inactiveAction, t]);

  return (
    <div
      data-slot="right-inactive-surface-gate"
      data-inactive-tab={tabId}
      data-reason-code={decision.reasonCode || 'unknown'}
      className={cn(
        'flex min-h-0 flex-1 flex-col items-center justify-center gap-3.5 px-5 py-8 text-center select-none',
        className,
      )}
    >
      <div className="flex size-11 items-center justify-center rounded-xl border border-border/80 bg-muted/60 text-muted-foreground">
        {pluginSlot ? (
          <RightPluginIcon icon={pluginSlot.icon} className="size-5" />
        ) : isBuiltInRightSideModule(tabId) ? (
          <RightModuleIcon moduleId={tabId} className="size-5" />
        ) : null}
      </div>

      <div className="max-w-[260px] space-y-1.5">
        <div className="text-[13.5px] font-semibold text-foreground">
          {t('activation.gateTitle', { module: moduleTitle })}
        </div>
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          {decision.reasonMessage || t('activation.reasonGeneric')}
        </p>
        <p className="text-[11px] leading-relaxed text-muted-foreground/80">
          {t('activation.gateKeepAliveHint')}
        </p>
      </div>

      {actionMeta ? (
        <button
          type="button"
          data-slot="right-inactive-gate-action"
          data-inactive-action={decision.inactiveAction}
          onClick={handleAction}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
        >
          <actionMeta.Icon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>{actionMeta.label}</span>
        </button>
      ) : null}
    </div>
  );
};
RightInactiveSurfaceGate.displayName = 'RightInactiveSurfaceGate';
