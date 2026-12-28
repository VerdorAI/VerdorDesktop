/**
 * `[Renderer]` 悬浮扩展附属无头弹出卡次级窗宿主壳（`?role=popover`，`design/0057` & `design/0091`）。
 *
 * @remarks
 * - 复享无头浮层工艺（`.popover-glass` + `data-overlay-portal="true"` 确保跨窗清晰对比度）与
 *   {@link PluginWindowSduiRenderer}；
 * - 严格过滤交互动作类别，绝不允许弹出卡伪造或执行宿主 `PendingApproval` 敏感审批；
 * - 按 `Escape` 即时关闭弹出卡。
 */

import * as React from 'react';
import type {
  PluginWindowPopoverBootstrapPayload,
  PluginWindowPreloadApi,
} from '@shared/types/plugin';
import type { SduiActionContext } from '@/features/plugins/sdui/sduiStyles';
import { PluginWindowSduiRenderer } from './PluginWindowSduiRenderer';
import { resolvePluginWindowStrings } from './strings';

// ==============================
// 导出无头弹出卡壳属性与组件
// ==============================

/** `[Renderer]` {@link PopoverWindowShell} 独立无头弹出卡壳组件属性（`design/0091 §4.3`）。 */
export interface PopoverWindowShellProps {
  readonly payload: PluginWindowPopoverBootstrapPayload | null;
  readonly api: PluginWindowPreloadApi;
}

const BLOCKED_APPROVAL_ACTION_KINDS = new Set([
  'resolve_approval',
  'approve_action',
  'approve_tool',
  'host_approval',
]);

function parseStateJson(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * `[Renderer]` 悬浮挂件附属独立无头弹出卡（`popoverWin`）宿主壳组件（`design/0057`、`design/0091 §4.3`）。
 *
 * @remarks
 * 渲染轻量声明式 SDUI 弹出卡内容，支持 `Escape` 关闭并硬阻断任意审批类动作越权触发。
 */
export const PopoverWindowShell: React.FC<PopoverWindowShellProps> = ({ payload, api }) => {
  const [activeDoc, setActiveDoc] = React.useState(payload?.document ?? null);
  const [state, setState] = React.useState<Record<string, unknown>>({});

  React.useEffect(() => {
    setActiveDoc(payload?.document ?? null);
    setState(parseStateJson(payload?.document?.stateJson));
  }, [payload?.document]);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void api.closePopover().catch(() => {});
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [api]);

  const handleAction = React.useCallback(
    (action: SduiActionContext) => {
      if (!payload) return;
      const kind = (action.actionKind || '').trim().toLowerCase();
      // 严禁弹出卡伪造或执行宿主审批决策动作
      if (BLOCKED_APPROVAL_ACTION_KINDS.has(kind)) {
        return;
      }

      let parsed: Record<string, unknown> = {};
      try {
        const raw = JSON.parse(action.payloadJson || '{}');
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          parsed = raw as Record<string, unknown>;
        }
      } catch {
        // 忽略非法 JSON
      }

      if (kind === 'compose_quote') {
        if (typeof parsed.text === 'string' && parsed.text) {
          void api.requestComposeQuote(parsed.text).catch(() => {});
        }
        return;
      }
      if (kind === 'open_link') {
        if (typeof parsed.url === 'string' && /^https?:\/\//i.test(parsed.url)) {
          window.open(parsed.url, '_blank', 'noopener,noreferrer');
        }
        return;
      }
      if (kind === 'open_window') {
        const windowKey = String(parsed.windowKey ?? parsed.window_key ?? 'main').trim() || 'main';
        void api
          .openWindow({
            windowKey,
            ...(typeof parsed.blueprintKey === 'string' ? { blueprintKey: parsed.blueprintKey } : {}),
            ...(parsed.preset === 'overlay' || parsed.preset === 'panel'
              ? { preset: parsed.preset }
              : {}),
            ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
            ...(typeof parsed.viewId === 'string' ? { viewId: parsed.viewId } : {}),
            ...(typeof parsed.entry === 'string' ? { entry: parsed.entry } : {}),
            ...(typeof parsed.width === 'number' ? { width: parsed.width } : {}),
            ...(typeof parsed.height === 'number' ? { height: parsed.height } : {}),
            ...(parsed.initialState && typeof parsed.initialState === 'object' && !Array.isArray(parsed.initialState)
              ? { initialState: parsed.initialState as Record<string, unknown> }
              : {}),
          })
          .catch(() => {});
        void api.closePopover().catch(() => {});
        return;
      }
      if (kind === 'close_window') {
        const windowKey = String(parsed.windowKey ?? parsed.window_key ?? '').trim();
        void api.closeWindow(windowKey ? { windowKey } : undefined).catch(() => {});
        return;
      }
      if (kind === 'ui_navigate' || kind === 'ui:navigate') {
        const mod = parsed.module === 'git' ? 'git' : parsed.module === 'files' ? 'files' : null;
        const relativePath = String(parsed.relativePath ?? parsed.path ?? '').trim();
        if (mod && relativePath) {
          void api
            .requestUiNavigate({
              module: mod,
              mountId: typeof parsed.mountId === 'string' ? parsed.mountId : '',
              relativePath,
              line: typeof parsed.line === 'number' ? parsed.line : 0,
              staged: Boolean(parsed.staged),
            })
            .catch(() => {});
          void api.closePopover().catch(() => {});
        }
        return;
      }

      void api
        .invokePluginAction({
          workspaceRoot: payload.workspaceRoot,
          sessionId: payload.sessionId,
          viewId: (activeDoc ?? payload.document).viewId || 'popover',
          actionId: action.actionId,
          payloadJson: action.payloadJson || '{}',
          stateJson: JSON.stringify(state),
        })
        .then((res) => {
          if (res?.updatedDocument) {
            setActiveDoc(res.updatedDocument);
            setState((prev) => ({
              ...prev,
              ...parseStateJson(res.updatedDocument?.stateJson),
            }));
          }
        })
        .catch(() => {});
    },
    [activeDoc, api, payload, state],
  );

  if (!payload || !activeDoc) {
    return null;
  }

  const strings = resolvePluginWindowStrings(payload.locale);

  return (
    <div
      data-slot="plugin-popover-window-shell"
      data-overlay-portal="true"
      data-placement={payload.placement}
      className="flex h-screen w-screen items-stretch justify-stretch bg-transparent p-1 select-none"
    >
      <div className="popover-glass flex min-h-0 flex-1 flex-col overflow-y-auto rounded-xl border p-2.5 text-popover-foreground">
        <PluginWindowSduiRenderer
          document={activeDoc}
          state={state}
          hostActivity={{
            activityState: 'idle',
            pendingApprovalCount: 0,
            runningSessionCount: 0,
            reducedMotion: payload.reducedMotion,
          }}
          strings={strings}
          onStateChange={(key, val) => setState((prev) => ({ ...prev, [key]: val }))}
          onAction={handleAction}
        />
      </div>
    </div>
  );
};
PopoverWindowShell.displayName = 'PopoverWindowShell';
