/**
 * `[Renderer]` 独立插件窗口宿主轻壳（`plugin-window.html`）根调度应用组件。
 *
 * @remarks
 * 承接 `design/0091 §工作方式.4`：
 * - 与主进程极简 Preload（`window.verdorPluginWindow`）完成 `notifyReady()` 握手并订阅全部增量推送；
 * - 实时同步双配色四态根属性（`data-theme`、`data-palette`、`data-motion`、`.dark`、`data-window-transparent`）；
 * - 根据角色与预设分流至 {@link PanelWindowShell}、{@link OverlayWindowShell} 或 {@link PopoverWindowShell}。
 */

import * as React from 'react';
import { I18nextProvider } from 'react-i18next';
import { LazyMotion, MotionConfig, domAnimation } from 'motion/react';
import type { QuitGuardState } from '@shared/contracts/apis/quit-guard';
import type {
  PluginWindowBootstrapPayload,
  PluginWindowDragStatePayload,
  PluginWindowPointerVectorPayload,
  PluginWindowPopoverBootstrapPayload,
  PluginWindowPreloadApi,
} from '@shared/types/plugin';
import { changeRendererLanguage, initRendererI18n, rendererI18n } from '@/i18n';
import { OverlayWindowShell } from './OverlayWindowShell';
import { PanelWindowShell } from './PanelWindowShell';
import { PopoverWindowShell } from './PopoverWindowShell';

// ==============================
// 私有根文档视觉属性同步辅助
// ==============================

function readUrlRoleAndPreset(): {
  readonly role: 'window' | 'popover';
  readonly preset: 'panel' | 'overlay';
  readonly kind: 'plugin' | 'native';
} {
  if (typeof window === 'undefined') {
    return { role: 'window', preset: 'panel', kind: 'plugin' };
  }
  const params = new URLSearchParams(window.location.search);
  const role = params.get('role') === 'popover' ? 'popover' : 'window';
  const preset = params.get('preset') === 'overlay' ? 'overlay' : 'panel';
  const kind = params.get('kind') === 'native' ? 'native' : 'plugin';
  return { role, preset, kind };
}

function syncDocumentAppearance(params: {
  readonly theme: 'light' | 'dark';
  readonly palette: 'qinqi' | 'moon';
  readonly motionMode: 'full' | 'reduced' | 'off';
  readonly locale: string;
  readonly transparent: boolean;
  readonly title?: string;
}): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', params.theme);
  root.setAttribute('data-palette', params.palette);
  root.setAttribute('data-motion', params.motionMode);
  root.lang = params.locale || 'zh-CN';
  root.classList.toggle('dark', params.theme === 'dark');
  if (params.transparent) {
    root.setAttribute('data-window-transparent', 'true');
  } else {
    root.removeAttribute('data-window-transparent');
  }
  if (params.title) {
    document.title = params.title;
  }
}

// ==============================
// 导出独立窗口根宿主组件
// ==============================

/** `[Renderer]` {@link PluginWindowHostApp} 根宿主组件属性（`design/0091`）。 */
export interface PluginWindowHostAppProps {
  /** 可选注入 Preload API（供单元测试直接传入替身）。 */
  readonly apiOverride?: PluginWindowPreloadApi;
}

/**
 * `[Renderer]` `plugin-window.html` 独立轻量窗口宿主根组件。
 */
export const PluginWindowHostApp: React.FC<PluginWindowHostAppProps> = ({ apiOverride }) => {
  const api = apiOverride ?? (typeof window !== 'undefined' ? window.verdorPluginWindow : undefined);
  const initialQuery = React.useMemo(readUrlRoleAndPreset, []);

  const [bootstrap, setBootstrap] = React.useState<PluginWindowBootstrapPayload | null>(null);
  const [popoverPayload, setPopoverPayload] =
    React.useState<PluginWindowPopoverBootstrapPayload | null>(null);
  const [dragState, setDragState] = React.useState<PluginWindowDragStatePayload | null>(null);
  const [pointerVector, setPointerVector] =
    React.useState<PluginWindowPointerVectorPayload | null>(null);
  const [lastMenuAction, setLastMenuAction] = React.useState<{
    readonly actionId: string;
    readonly seq: number;
  } | null>(null);
  const [quitGuardState, setQuitGuardState] = React.useState<QuitGuardState | null>(null);
  const [nativeI18nReady, setNativeI18nReady] = React.useState<boolean>(() =>
    rendererI18n.isInitialized,
  );

  const isNativeWindow =
    bootstrap?.windowKind === 'native' || initialQuery.kind === 'native';

  // 原生内置独立窗口（如任务管理器）按需初始化并热同步 rendererI18n（禁用主窗 title 覆盖，Carbon P1-1）
  React.useEffect(() => {
    if (!isNativeWindow) return undefined;
    let cancelled = false;
    const targetLocale = bootstrap?.locale ?? 'zh-CN';
    const task = rendererI18n.isInitialized
      ? changeRendererLanguage(targetLocale, undefined, { syncDocumentTitle: false })
      : initRendererI18n({ preference: targetLocale, syncDocumentTitle: false });
    void task
      .then(() => {
        if (cancelled) return;
        setNativeI18nReady(true);
        if (typeof document !== 'undefined') {
          const nativeTitle =
            bootstrap?.title ||
            rendererI18n.t('diagnostics:taskManager.title', { defaultValue: 'Verdor' });
          if (nativeTitle) {
            document.title = nativeTitle;
          }
        }
      })
      .catch(() => {
        if (!cancelled) setNativeI18nReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [bootstrap?.locale, bootstrap?.title, isNativeWindow]);

  // 首帧按 URL 查询参数预先设置透明标记，避免 overlay / popover 首帧白闪
  React.useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    if (initialQuery.role === 'popover' || initialQuery.preset === 'overlay') {
      document.documentElement.setAttribute('data-window-transparent', 'true');
    }
  }, [initialQuery.preset, initialQuery.role]);

  // 订阅 Preload 推送流并执行 notifyReady() 握手
  React.useEffect(() => {
    if (!api) return undefined;
    let cancelled = false;
    const unsubContext = api.onContext((next) => {
      if (!cancelled) setBootstrap(next);
    });
    const unsubDrag = api.onDragState((next) => {
      if (!cancelled) setDragState(next);
    });
    const unsubPointer = api.onPointerVector((next) => {
      if (!cancelled) setPointerVector(next);
    });
    const unsubMenu = api.onMenuAction((next) => {
      if (!cancelled) {
        setLastMenuAction((prev) => ({ actionId: next.actionId, seq: (prev?.seq ?? 0) + 1 }));
      }
    });
    const unsubQuit = api.onQuitGuardState((next) => {
      if (!cancelled) setQuitGuardState(next);
    });
    const unsubPopover = api.onPopoverDocument((next) => {
      if (!cancelled) setPopoverPayload(next);
    });

    void api
      .notifyReady()
      .then((initial) => {
        if (!cancelled && initial) {
          setBootstrap(initial);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unsubContext();
      unsubDrag();
      unsubPointer();
      unsubMenu();
      unsubQuit();
      unsubPopover();
    };
  }, [api]);

  // 实时将最新双配色四态视觉属性同步至文档根
  React.useEffect(() => {
    if (initialQuery.role === 'popover') {
      if (!popoverPayload) return;
      syncDocumentAppearance({
        theme: popoverPayload.theme,
        palette: popoverPayload.palette,
        motionMode: popoverPayload.motionMode,
        locale: popoverPayload.locale,
        transparent: true,
      });
      return;
    }
    if (!bootstrap) return;
    syncDocumentAppearance({
      theme: bootstrap.theme,
      palette: bootstrap.palette,
      motionMode: bootstrap.motionMode,
      locale: bootstrap.locale,
      transparent: bootstrap.preset === 'overlay',
      title: bootstrap.title || bootstrap.pluginDisplayName,
    });
  }, [bootstrap, initialQuery.role, popoverPayload]);

  if (!api) {
    return null;
  }

  const reducedMotion =
    initialQuery.role === 'popover'
      ? Boolean(popoverPayload?.reducedMotion)
      : Boolean(bootstrap?.reducedMotion);

  const content =
    initialQuery.role === 'popover' ? (
      <PopoverWindowShell payload={popoverPayload} api={api} />
    ) : !bootstrap || (isNativeWindow && !nativeI18nReady) ? null : bootstrap.preset === 'overlay' ? (
      <OverlayWindowShell
        bootstrap={bootstrap}
        api={api}
        dragState={dragState}
        pointerVector={pointerVector}
        lastMenuAction={lastMenuAction}
      />
    ) : (
      <PanelWindowShell
        bootstrap={bootstrap}
        api={api}
        dragState={dragState}
        pointerVector={pointerVector}
        lastMenuAction={lastMenuAction}
        quitGuardState={quitGuardState}
      />
    );

  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion={reducedMotion ? 'always' : 'never'}>
        {isNativeWindow ? (
          <I18nextProvider i18n={rendererI18n}>{content}</I18nextProvider>
        ) : (
          content
        )}
      </MotionConfig>
    </LazyMotion>
  );
};
PluginWindowHostApp.displayName = 'PluginWindowHostApp';
