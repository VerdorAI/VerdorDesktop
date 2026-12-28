/**
 * `[Renderer]` 全页设置：桌面活动栏、分类导航与 15 域详情；移动端双步抽屉（`design/0007`、`design/0045`、`design/0076`、`design/0087`、`design/0089`）。
 *
 * @remarks
 * - 基于 `@base-ui/react/dialog`，打开时自动挂载 {@link ModalLayerContext} 与
 *   {@link ModalOcclusionTracker}，协同主进程冻结右侧原生 `WebContentsView`；
 * - 桌面端采用 `240px` 左侧导览（内嵌「设置对象」作用域分水岭）+ 右侧无底线通透极简页头与宽画布主区；
 * - 实现严格单层 `Escape` 拦截：依次优先放行更高层诊断/确认弹窗、收起内嵌 Popover、
 *   关闭内联注册层、清空搜索关键词，最后才关闭设置大卡片并阻止冒泡穿透；
 * - 内置跨分类即时搜索面板、按运行时能力动态裁剪的检索索引，以及跳转后的
 *   `requestAnimationFrame` 滚动定位与 `900ms` 温和主色脉冲高亮。
 */

import * as React from 'react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { useRouter } from '@tanstack/react-router';
import { useSettingsCurtain } from './useSettingsCurtain';
import './settings-curtain.css';
import { AnimatePresence, m, type Variants } from 'motion/react';
import { ArrowLeft, ChevronRight, Search, X } from 'lucide-react';
import { ModalLayerContext, ModalOcclusionTracker } from '@/components/ui/modal-layer-context';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import {
  EASE_MICRO,
  EASE_PANEL,
  resolveEffectiveMotionMode,
  SPRING_VELVET_CARD,
  TRANSITION_INSTANT,
  TRANSITION_REDUCED_FADE,
} from '@/lib/motion';
import {
  WindowControls,
  shouldRenderCustomWindowControls,
} from '@/components/layout/WindowControls';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { OFFLINE_LOCAL_NODE_SENTINEL } from '@shared/types/index';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useMarketStore } from '@/stores/market.store';
import { useUiStore, type SettingsSectionId } from '@/stores/ui.store';
import { getSettingsNavSections, searchSettingsItems } from './searchIndex';
import {
  useSettingsTargetNodeId,
  useSettingsTargetNodeStore,
} from './settingsTargetNode';
import { SettingsNav } from './SettingsNav';
import { ContextualDeviceScopePill } from './components/ContextualDeviceScopePill';
import { AdvancedCapabilitiesSection } from './sections/AdvancedCapabilitiesSection';
import { AgentsEnginesSection } from './sections/AgentsEnginesSection';
import { AppearanceSection } from './sections/AppearanceSection';
import { BrowserSection } from './sections/BrowserSection';
import { ComputerSection } from './sections/ComputerSection';
import { ConversationsPrivacySection } from './sections/ConversationsPrivacySection';
import { DevicesConnectionSection } from './sections/DevicesConnectionSection';
import { GlobalInstructionsSection } from './sections/GlobalInstructionsSection';
import { MarketplaceSection } from './sections/MarketplaceSection';
import { ModelsProvidersSection } from './sections/ModelsProvidersSection';
import { NetworkProxySection } from './sections/NetworkProxySection';
import { NotificationsSection } from './sections/NotificationsSection';
import { ShortcutsAboutSection } from './sections/ShortcutsAboutSection';
import { ShortcutsSection } from './sections/ShortcutsSection';
import { TypographySection } from './sections/TypographySection';
import type { SettingsNavSectionMeta, SettingsSearchItem } from './types';

// ==============================
// 导出内层 Escape 协调上下文与 Hook
// ==============================

interface InnerEscapeEntry {
  readonly id: number;
  readonly dismiss: () => void;
}

interface SettingsModalEscapeContextValue {
  readonly register: (dismiss: () => void) => () => void;
}

/**
 * 供设置大卡片内嵌表单或子面板注册单层 `Escape` 收起动作的轻量上下文。
 */
export const SettingsModalEscapeContext =
  React.createContext<SettingsModalEscapeContextValue | null>(null);

/**
 * `[Renderer]` 在设置大卡片内注册一条高优先级内层 `Escape` 拦截器。
 *
 * @remarks
 * 当 `active` 为 `true` 时，按下 `Escape` 将优先触发 `onDismiss` 并取消关闭整个设置大卡片；
 * 在非 `SettingsModal` 树内调用时安全空转。
 *
 * @param active - 当前内层表单或浮层是否处于打开状态
 * @param onDismiss - 按下 `Escape` 时执行的收起回调
 */
export function useSettingsInnerEscape(active: boolean, onDismiss: () => void): void {
  const ctx = React.useContext(SettingsModalEscapeContext);
  const dismissRef = React.useRef(onDismiss);
  dismissRef.current = onDismiss;

  React.useEffect(() => {
    if (!ctx || !active) return;
    return ctx.register(() => dismissRef.current());
  }, [active, ctx]);
}

// ==============================
// 导出居中悬浮大卡片设置模态窗组件
// ==============================

/** {@link SettingsModal} 组件属性。 */
export interface SettingsModalProps {
  /** 桌面端由工作台提供共用活动栏，移动端不挂载。 */
  readonly activityBar?: React.ReactNode;
  readonly className?: string;
}

/** 与左侧导航栏自上而下的视觉排布严格对齐，用于推导切换页面的上下位移方向。 */
const SETTINGS_VISUAL_ORDER = new Map<SettingsSectionId, number>(
  (
    [
      'appearance',
      'typography',
      'shortcuts',
      'notifications',
      'devices',
      'models',
      'agents',
      'advanced',
      'marketplace',
      'instructions',
      'conversations',
      'browser',
      'computer',
      'proxy',
      'about',
    ] as const satisfies readonly SettingsSectionId[]
  ).map((id, index) => [id, index]),
);

const RECOMMENDED_SEARCH_CHIP_KEYS = ['theme', 'model', 'privacy', 'shortcuts'] as const;
const FOCUS_PULSE_DURATION_MS = 900;
const MOBILE_QUERY = '(max-width: 767px)';

/**
 * `[Renderer]` 全页设置，保留底层工作台挂载及对话框焦点管理。
 */
export const SettingsModal: React.FC<SettingsModalProps> = ({ activityBar, className }) => {
  const { t } = useAppTranslation('settings');
  const router = useRouter({ warn: false });
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const settingsTargetNodeId = useSettingsTargetNodeId();
  const requestedOpen = useUiStore((s) => s.settingsModalOpen);
  const activeSection = useUiStore((s) => s.settingsActiveSection);
  const focusRowId = useUiStore((s) => s.settingsFocusRowId);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const popoverOpenCount = useUiStore((s) => s.popoverOpenCount);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const setSettingsSection = useUiStore((s) => s.setSettingsSection);
  const closeSettingsModal = useUiStore((s) => s.closeSettingsModal);

  const isMobile = useIsNarrowViewport();
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const open = useSettingsCurtain(
    requestedOpen,
    activityBar && !isMobile && isWindowVisible ? resolvedMotionMode : 'off',
  );
  const [mobileStep, setMobileStep] = React.useState<'nav' | 'detail'>('nav');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [activeSearchIndex, setActiveSearchIndex] = React.useState(0);
  const [highlightedRowId, setHighlightedRowId] = React.useState<string | null>(null);
  const searchHoverPlate = useHoverPlate();

  const popupRef = React.useRef<HTMLDivElement | null>(null);
  const contentScrollRef = React.useRef<HTMLDivElement | null>(null);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const focusRowIdRef = React.useRef<string | null>(focusRowId);
  focusRowIdRef.current = focusRowId;

  // 在渲染期同步推导分类切换的视觉上下方向（+1 向下 / -1 向上），确保 AnimatePresence 退场快照与入场新页方向同源
  const prevSectionRef = React.useRef<SettingsSectionId>(activeSection);
  const sectionDirectionRef = React.useRef<number>(1);
  if (prevSectionRef.current !== activeSection) {
    const prevIdx = SETTINGS_VISUAL_ORDER.get(prevSectionRef.current) ?? 0;
    const nextIdx = SETTINGS_VISUAL_ORDER.get(activeSection) ?? 0;
    sectionDirectionRef.current = nextIdx >= prevIdx ? 1 : -1;
    prevSectionRef.current = activeSection;
  }
  const sectionDirection = sectionDirectionRef.current;

  // 内层 Escape 拦截栈与同 tick Popover 竞态保护
  const escapeStackRef = React.useRef<InnerEscapeEntry[]>([]);
  const escapeIdSeedRef = React.useRef(0);
  const prevPopoverCountRef = React.useRef(popoverOpenCount);
  const lastPopoverCloseTsRef = React.useRef(0);
  const captureEscapeGuardRef = React.useRef<{
    readonly ts: number;
    readonly hadPopover: boolean;
    readonly hadHigherDialog: boolean;
    readonly hadDomInnerEscape: boolean;
  } | null>(null);

  React.useEffect(() => {
    if (prevPopoverCountRef.current > 0 && popoverOpenCount === 0) {
      lastPopoverCloseTsRef.current = nowMs();
    }
    prevPopoverCountRef.current = popoverOpenCount;
  }, [popoverOpenCount]);

  const escapeContextValue = React.useMemo<SettingsModalEscapeContextValue>(
    () => ({
      register: (dismiss) => {
        const id = ++escapeIdSeedRef.current;
        escapeStackRef.current = [...escapeStackRef.current, { id, dismiss }];
        return () => {
          escapeStackRef.current = escapeStackRef.current.filter((entry) => entry.id !== id);
        };
      },
    }),
    [],
  );

  const prevOpenForStepRef = React.useRef(false);
  const prevMobileForStepRef = React.useRef(isMobile);

  // 仅在打开瞬间或跨越窄屏断点时初始化移动端步骤，避免窄屏切回 appearance 时弹回目录（M8）
  React.useEffect(() => {
    const justOpened = open && !prevOpenForStepRef.current;
    const justEnteredMobile = open && isMobile && !prevMobileForStepRef.current;
    prevOpenForStepRef.current = open;
    prevMobileForStepRef.current = isMobile;

    if (!open) {
      setSearchQuery('');
      setHighlightedRowId(null);
      setMobileStep('nav');
      return;
    }

    if (justOpened || justEnteredMobile) {
      if (justOpened) {
        const preferred = useConnectionStore.getState().getPreferredTargetNodeId();
        const currentSelected = useSettingsTargetNodeStore.getState().selectedNodeId;
        const connState = useConnectionStore.getState();
        const hasLiveLocalDevice = connState.devices.some(
          (device) => device.isLocal && (device.status === 'connected' || device.reconnecting),
        );
        const stillLive =
          Boolean(currentSelected) &&
          ((currentSelected === OFFLINE_LOCAL_NODE_SENTINEL && !hasLiveLocalDevice) ||
            connState.devices.length === 0 ||
            Boolean(
              currentSelected &&
                connState.devicesById[currentSelected] &&
                (connState.devicesById[currentSelected].status === 'connected' ||
                  connState.devicesById[currentSelected].reconnecting),
            ));
        if (!stillLive && preferred) {
          useSettingsTargetNodeStore.getState().setSelectedNodeId(preferred);
        } else if (!stillLive && !preferred && getPlatformCapabilities().runtime === 'electron') {
          useSettingsTargetNodeStore.getState().setSelectedNodeId(OFFLINE_LOCAL_NODE_SENTINEL);
        }
      }
      if (isMobile) {
        setMobileStep(focusRowId || activeSection !== 'appearance' ? 'detail' : 'nav');
      } else {
        setMobileStep('nav');
      }
    }
  }, [activeSection, focusRowId, isMobile, open]);

  // 捕获阶段记录当前按键瞬间是否存在内嵌 Popover、更高层 Dialog 或声明式内联表单，并支持 ⌘F / Ctrl+F 快捷聚焦搜索
  React.useEffect(() => {
    if (!open || typeof window === 'undefined') return;

    const onKeyDownCapture = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        event.stopPropagation();
        if (isMobile && mobileStep !== 'nav') {
          setMobileStep('nav');
          window.requestAnimationFrame(() => {
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
          });
        } else {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }
        return;
      }

      if (event.key !== 'Escape') return;
      const ui = useUiStore.getState();
      const hadPopover = ui.popoverOpenCount > 0;
      const hadHigherDialog =
        ui.diagnosticsModalOpen ||
        ui.exportLogsModalOpen ||
        hasExternalDialogOpen(popupRef.current);
      const hadDomInnerEscape = Boolean(
        popupRef.current?.querySelector('[data-settings-inner-escape="true"]'),
      );
      captureEscapeGuardRef.current = {
        ts: nowMs(),
        hadPopover,
        hadHigherDialog,
        hadDomInnerEscape,
      };
    };

    window.addEventListener('keydown', onKeyDownCapture, true);
    return () => {
      window.removeEventListener('keydown', onKeyDownCapture, true);
    };
  }, [isMobile, mobileStep, open]);

  const scrollToFocusedRow = React.useCallback(
    (targetRowId: string | null) => {
      if (typeof window === 'undefined') return () => {};
      const container = contentScrollRef.current;
      if (!targetRowId) {
        if (container) container.scrollTop = 0;
        return () => {};
      }
      let innerRafId: number | null = null;
      const outerRafId = window.requestAnimationFrame(() => {
        innerRafId = window.requestAnimationFrame(() => {
          const currentContainer = contentScrollRef.current;
          if (!currentContainer) return;
          const selector = `[data-settings-row-id="${escapeAttrValue(targetRowId)}"]`;
          const target = currentContainer.querySelector<HTMLElement>(selector);
          if (target && typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({
              block: 'center',
              behavior: effectiveMotionMode === 'off' ? 'instant' : 'smooth',
            });
          }
        });
      });
      return () => {
        window.cancelAnimationFrame(outerRafId);
        if (innerRafId !== null) {
          window.cancelAnimationFrame(innerRafId);
        }
      };
    },
    [effectiveMotionMode],
  );

  // 旧分类退场完毕、新分类挂载前统一归零或触发搜索目标定位，避免退场瞬间跳回顶部
  const handleSectionExitComplete = React.useCallback(() => {
    scrollToFocusedRow(focusRowIdRef.current);
  }, [scrollToFocusedRow]);

  // 监听 settingsActiveSection 与 settingsFocusRowId：定位滚动 + 900ms 温和脉冲高亮
  React.useEffect(() => {
    if (!open) return;
    if (searchQuery.trim().length > 0) return;
    if (isMobile && mobileStep !== 'detail') return;

    if (!focusRowId) {
      setHighlightedRowId(null);
      if (effectiveMotionMode === 'off' && contentScrollRef.current) {
        contentScrollRef.current.scrollTop = 0;
      }
      return;
    }

    setHighlightedRowId(focusRowId);
    const cancelScroll = scrollToFocusedRow(focusRowId);

    const pulseTimer = window.setTimeout(() => {
      setHighlightedRowId((current) => (current === focusRowId ? null : current));
    }, FOCUS_PULSE_DURATION_MS);

    return () => {
      cancelScroll();
      window.clearTimeout(pulseTimer);
    };
  }, [
    activeSection,
    effectiveMotionMode,
    focusRowId,
    isMobile,
    mobileStep,
    open,
    scrollToFocusedRow,
    searchQuery,
  ]);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const trimmedSearch = searchQuery.trim();
  const isSearching = trimmedSearch.length > 0;

  const navSections = React.useMemo(() => getSettingsNavSections(t), [t]);
  const sectionMetaById = React.useMemo(
    () => new Map<SettingsSectionId, SettingsNavSectionMeta>(navSections.map((s) => [s.id, s])),
    [navSections],
  );

  const searchResults = React.useMemo(
    () => (isSearching ? searchSettingsItems(trimmedSearch, capabilities, t) : []),
    [capabilities, isSearching, t, trimmedSearch],
  );

  React.useEffect(() => {
    setActiveSearchIndex(0);
    searchHoverPlate.hide();
  }, [searchHoverPlate.hide, trimmedSearch]);

  const groupedSearchResults = React.useMemo(() => {
    if (searchResults.length === 0) return [];
    const bySection = new Map<SettingsSectionId, SettingsSearchItem[]>();
    for (const item of searchResults) {
      const list = bySection.get(item.sectionId) ?? [];
      list.push(item);
      bySection.set(item.sectionId, list);
    }
    return navSections
      .filter((sec) => bySection.has(sec.id))
      .map((section) => ({
        section,
        items: bySection.get(section.id) ?? [],
      }));
  }, [navSections, searchResults]);

  const activeSectionMeta = sectionMetaById.get(activeSection) ?? navSections[0];

  const handleSelectSection = React.useCallback(
    (section: SettingsSectionId) => {
      setSearchQuery('');
      setSettingsSection(section);
      if (isMobile) {
        setMobileStep('detail');
      }
    },
    [isMobile, setSettingsSection],
  );

  const handleSelectSearchHit = React.useCallback(
    (item: SettingsSearchItem) => {
      setSearchQuery('');
      const effectiveNavNodeId = settingsTargetNodeId || activeNodeId;
      if (item.marketTarget) {
        if (effectiveNavNodeId && effectiveNavNodeId !== 'all') {
          void useMarketStore.getState().setTargetNodeId(effectiveNavNodeId, { reload: false });
        }
        closeSettingsModal();
        if (effectiveNavNodeId && router) {
          void router.navigate({
            to: '/nodes/$nodeId/market' as never,
            params: { nodeId: effectiveNavNodeId } as never,
            search: {
              view: item.marketTarget.view,
              ...(item.marketTarget.tab ? { tab: item.marketTarget.tab } : {}),
            } as never,
          });
        }
        return;
      }
      if (item.projectsTarget) {
        closeSettingsModal();
        if (router) {
          if (effectiveNavNodeId) {
            void router.navigate({
              to: '/nodes/$nodeId/projects' as never,
              params: { nodeId: effectiveNavNodeId } as never,
              search: {
                view: item.projectsTarget.view,
                ...(item.projectsTarget.add ? { add: true } : {}),
              } as never,
            });
          } else {
            void router.navigate({ to: '/connect' as never });
          }
        }
        return;
      }
      openSettingsModal(item.sectionId, item.rowId);
      if (isMobile) {
        setMobileStep('detail');
      }
    },
    [activeNodeId, closeSettingsModal, isMobile, openSettingsModal, router, settingsTargetNodeId],
  );

  const handleSearchKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing || !isSearching || searchResults.length === 0) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveSearchIndex((prev) => (prev + 1) % searchResults.length);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveSearchIndex((prev) => (prev - 1 + searchResults.length) % searchResults.length);
      } else if (event.key === 'Enter') {
        const hit = searchResults[activeSearchIndex] ?? searchResults[0];
        if (hit) {
          event.preventDefault();
          handleSelectSearchHit(hit);
        }
      }
    },
    [activeSearchIndex, handleSelectSearchHit, isSearching, searchResults],
  );

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean, eventDetails: DialogPrimitive.Root.ChangeEventDetails) => {
      if (nextOpen) return;

      if (eventDetails.reason === 'escape-key') {
        const nativeEvent = eventDetails.event;
        const now = nowMs();
        const guard =
          captureEscapeGuardRef.current && now - captureEscapeGuardRef.current.ts < 120
            ? captureEscapeGuardRef.current
            : null;
        captureEscapeGuardRef.current = null;

        const ui = useUiStore.getState();

        // 1. 更高层诊断弹窗、日志导出弹窗或嵌套确认弹窗打开时，彻底放行给更高层处理
        if (
          ui.diagnosticsModalOpen ||
          ui.exportLogsModalOpen ||
          guard?.hadHigherDialog ||
          hasExternalDialogOpen(popupRef.current)
        ) {
          eventDetails.cancel();
          return;
        }

        // 2. 内嵌 Popover（如字体下拉选择器）刚处理过或仍打开时，仅收起 Popover 不误关设置大卡片
        if (
          ui.popoverOpenCount > 0 ||
          guard?.hadPopover ||
          now - lastPopoverCloseTsRef.current < 80
        ) {
          nativeEvent.stopPropagation();
          nativeEvent.preventDefault();
          eventDetails.cancel();
          return;
        }

        // 3. 已注册的内层 Escape 拦截器（如内联展开表单/确认区）优先逐层收起
        if (escapeStackRef.current.length > 0) {
          const top = escapeStackRef.current[escapeStackRef.current.length - 1];
          top.dismiss();
          nativeEvent.stopPropagation();
          nativeEvent.preventDefault();
          eventDetails.cancel();
          return;
        }

        // 4. 零耦合 DOM 声明式内联防误关区域
        if (
          guard?.hadDomInnerEscape ||
          popupRef.current?.querySelector('[data-settings-inner-escape="true"]')
        ) {
          const innerEl = popupRef.current?.querySelector<HTMLElement>(
            '[data-settings-inner-escape="true"]',
          );
          innerEl?.dispatchEvent(
            new CustomEvent('verdor:settings-inner-escape', { bubbles: false }),
          );
          nativeEvent.stopPropagation();
          nativeEvent.preventDefault();
          eventDetails.cancel();
          return;
        }

        // 5. 存在搜索词时，优先清空搜索关键词回归当前分区
        if (searchQuery.trim().length > 0) {
          setSearchQuery('');
          nativeEvent.stopPropagation();
          nativeEvent.preventDefault();
          eventDetails.cancel();
          return;
        }

        // 6. 否则关闭设置大卡片并阻止冒泡至底层工作台
        nativeEvent.stopPropagation();
        nativeEvent.preventDefault();
        closeSettingsModal();
        return;
      }

      // 遮罩点击等非按键关闭：若当前有更高层弹窗或内嵌 Popover 处于开启状态，避免连带误关大卡片
      const ui = useUiStore.getState();
      if (
        eventDetails.reason === 'outside-press' &&
        (ui.popoverOpenCount > 0 ||
          ui.diagnosticsModalOpen ||
          ui.exportLogsModalOpen ||
          hasExternalDialogOpen(popupRef.current))
      ) {
        eventDetails.cancel();
        return;
      }

      closeSettingsModal();
    },
    [closeSettingsModal, searchQuery],
  );

  // 设置分页切换动画（遵循 spec/0020 唯一真源：full 方向丝绒弹簧 / reduced <=120ms 纯淡入淡出 / off 瞬时）
  const sectionVariants = React.useMemo<Variants>(() => {
    if (effectiveMotionMode === 'off') {
      return {
        enter: { opacity: 1, y: 0 },
        center: { opacity: 1, y: 0, transition: TRANSITION_INSTANT },
        exit: { opacity: 1, y: 0, transition: TRANSITION_INSTANT },
      };
    }
    if (effectiveMotionMode === 'reduced') {
      return {
        enter: { opacity: 0 },
        center: { opacity: 1, transition: TRANSITION_REDUCED_FADE },
        exit: { opacity: 0, transition: { duration: 0.08, ease: 'easeOut' } },
      };
    }
    return {
      enter: (dir: number) => ({ opacity: 0, y: dir * 12 }),
      center: {
        opacity: 1,
        y: 0,
        transition: {
          y: SPRING_VELVET_CARD,
          opacity: { duration: 0.22, ease: EASE_PANEL },
        },
      },
      exit: (dir: number) => ({
        opacity: 0,
        y: -dir * 8,
        transition: { duration: 0.11, ease: EASE_MICRO },
      }),
    };
  }, [effectiveMotionMode]);

  const mobileStepVariants = React.useMemo<Variants>(() => {
    if (effectiveMotionMode === 'off') {
      return {
        enter: { opacity: 1, x: 0 },
        center: { opacity: 1, x: 0, transition: TRANSITION_INSTANT },
        exit: { opacity: 1, x: 0, transition: TRANSITION_INSTANT },
      };
    }
    if (effectiveMotionMode === 'reduced') {
      return {
        enter: { opacity: 0 },
        center: { opacity: 1, transition: TRANSITION_REDUCED_FADE },
        exit: { opacity: 0, transition: { duration: 0.08, ease: 'easeOut' } },
      };
    }
    return {
      enter: (dir: number) => ({ opacity: 0, x: dir * 14 }),
      center: {
        opacity: 1,
        x: 0,
        transition: {
          x: SPRING_VELVET_CARD,
          opacity: { duration: 0.2, ease: EASE_PANEL },
        },
      },
      exit: (dir: number) => ({
        opacity: 0,
        x: -dir * 10,
        transition: { duration: 0.11, ease: EASE_MICRO },
      }),
    };
  }, [effectiveMotionMode]);

  const [subViewActive, setSubViewActive] = React.useState(false);

  React.useEffect(() => {
    setSubViewActive(false);
  }, [activeSection]);

  const renderActiveSection = () => {
    switch (activeSection) {
      case 'appearance':
        return <AppearanceSection focusRowId={highlightedRowId} />;
      case 'typography':
        return <TypographySection focusRowId={highlightedRowId} />;
      case 'shortcuts':
        return <ShortcutsSection focusRowId={highlightedRowId} />;
      case 'notifications':
        return <NotificationsSection focusRowId={highlightedRowId} />;
      case 'models':
        return <ModelsProvidersSection focusRowId={highlightedRowId} />;
      case 'agents':
        return (
          <AgentsEnginesSection
            focusRowId={highlightedRowId}
            onDetailActiveChange={setSubViewActive}
          />
        );
      case 'advanced':
        return <AdvancedCapabilitiesSection focusRowId={highlightedRowId} />;
      case 'marketplace':
        return <MarketplaceSection focusRowId={highlightedRowId} />;
      case 'instructions':
        return <GlobalInstructionsSection focusRowId={highlightedRowId} />;
      case 'conversations':
        return <ConversationsPrivacySection focusRowId={highlightedRowId} />;
      case 'browser':
        return <BrowserSection focusRowId={highlightedRowId} />;
      case 'computer':
        return <ComputerSection focusRowId={highlightedRowId} />;
      case 'proxy':
        return <NetworkProxySection focusRowId={highlightedRowId} />;
      case 'devices':
        return <DevicesConnectionSection focusRowId={highlightedRowId} />;
      case 'about':
        return <ShortcutsAboutSection focusRowId={highlightedRowId} />;
      default:
        return <AppearanceSection focusRowId={highlightedRowId} />;
    }
  };

  const renderSearchPanel = () => (
    <div data-slot="settings-search-results" className={isMobile ? 'flex flex-col gap-5' : 'space-y-1 pt-2.5'}>
      {!isMobile && searchResults.length > 0 ? (
        <>
          <div className="flex items-center justify-between px-2 pb-1 text-[11px] font-medium text-muted-foreground/85">
            <span>{t('modal.search.resultsHeading')}</span>
            <span className="tabular-nums">
              {t('modal.search.resultsCount', { count: searchResults.length })}
            </span>
          </div>
          <div
            ref={searchHoverPlate.containerRef}
            onMouseLeave={searchHoverPlate.hide}
            className="relative space-y-0.5"
          >
            <div
              ref={searchHoverPlate.plateRef}
              data-slot="settings-search-hover-plate"
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0',
                effectiveMotionMode === 'off'
                  ? 'transition-none'
                  : 'transition-[transform,height,width,opacity] duration-150 ease-out',
              )}
            />
            {searchResults.map((item, idx) => {
              const isActiveHit = idx === activeSearchIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-slot={`settings-search-hit-${item.id}`}
                  data-active={isActiveHit ? 'true' : undefined}
                  title={item.description}
                  onMouseEnter={(event) => {
                    setActiveSearchIndex(idx);
                    searchHoverPlate.moveTo(event.currentTarget);
                  }}
                  onFocus={(event) => {
                    setActiveSearchIndex(idx);
                    searchHoverPlate.moveTo(event.currentTarget);
                  }}
                  onClick={() => handleSelectSearchHit(item)}
                  className={cn(
                    'relative z-[1] block w-full cursor-pointer rounded-lg px-2.5 py-2 text-left tx-fast',
                    isActiveHit ? 'bg-sidebar-accent text-foreground' : 'text-foreground/90 hover:text-foreground',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
                      {item.title}
                    </span>
                    <span className="shrink-0 rounded-sm bg-background/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                      {item.marketTarget
                        ? t('modal.search.marketBadge')
                        : item.projectsTarget
                          ? t('modal.search.projectsBadge')
                          : sectionMetaById.get(item.sectionId)?.title}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11.5px] leading-4 text-muted-foreground">
                    {item.description}
                  </p>
                </button>
              );
            })}
          </div>
        </>
      ) : groupedSearchResults.length > 0 ? (
        groupedSearchResults.map(({ section, items }) => (
          <section key={section.id} className="flex flex-col gap-2">
            <div className="flex items-center justify-between px-0.5 text-[12px] font-medium text-muted-foreground">
              <span>{section.title}</span>
              <span className="tabular text-[11px]">
                {t('modal.search.resultsCount', { count: items.length })}
              </span>
            </div>
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-slot={`settings-search-hit-${item.id}`}
                  onClick={() => handleSelectSearchHit(item)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left tx-fast cursor-pointer hover:bg-accent/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium text-foreground">
                      {item.title}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-muted-foreground">
                      {item.description}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="rounded-sm border border-border bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {item.marketTarget
                        ? t('modal.search.marketBadge')
                        : item.projectsTarget
                          ? t('modal.search.projectsBadge')
                          : section.title}
                    </span>
                    <ChevronRight
                      className="size-3.5 text-muted-foreground"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  </div>
                </button>
              ))}
            </div>
          </section>
        ))
      ) : (
        <div
          data-slot="settings-search-empty"
          className={cn(
            'flex flex-col items-center justify-center text-center',
            isMobile
              ? 'rounded-lg border border-border bg-card px-6 py-12'
              : 'rounded-lg px-2 py-8',
          )}
        >
          <span
            aria-hidden="true"
            className="inline-flex size-9 items-center justify-center rounded-full border border-border/75 bg-background/70 text-muted-foreground"
          >
            <Search className="size-4" strokeWidth={1.75} />
          </span>
          <div className="mt-2.5 text-[13px] font-medium text-foreground">
            {t('modal.search.emptyTitle', { query: trimmedSearch })}
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground">
            {t('modal.search.emptyHint')}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
            {RECOMMENDED_SEARCH_CHIP_KEYS.map((chipKey) => {
              const keyword = t(`modal.search.chips.${chipKey}`);
              return (
                <button
                  key={chipKey}
                  type="button"
                  data-slot={`settings-search-chip-${keyword}`}
                  onClick={() => setSearchQuery(keyword)}
                  className="rounded-md border border-border/80 bg-background/80 px-2 py-1 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:bg-emphasis/10 hover:text-emphasis"
                >
                  {keyword}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <DialogPrimitive.Portal>
        {open ? <ModalOcclusionTracker /> : null}
        <DialogPrimitive.Backdrop
          data-slot="settings-modal-backdrop"
          className={cn('fixed inset-0 z-[var(--z-modal)] bg-background', isMobile && 'verdor-modal-backdrop')}
        />
        <DialogPrimitive.Viewport className="pointer-events-none fixed inset-0 z-[var(--z-modal)] flex">
          <DialogPrimitive.Popup
            ref={popupRef}
            data-slot="settings-modal"
            aria-label={t('modal.ariaLabel')}
            className={cn(
              'pointer-events-auto relative flex overflow-hidden text-foreground select-none focus:outline-none',
              isMobile
                ? 'verdor-modal-popup fixed inset-0 h-[100dvh] w-screen flex-col rounded-none border-0 bg-background'
                : 'size-full bg-[var(--sidebar)]',
              className,
            )}
          >
            <ModalLayerContext.Provider value={true}>
              <SettingsModalEscapeContext.Provider value={escapeContextValue}>
                {/* 屏幕阅读器无障碍标题与描述 */}
                <DialogPrimitive.Title className="sr-only">
                  {t('modal.srTitle')}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="sr-only">
                  {t('modal.srDescription')}
                </DialogPrimitive.Description>

                {isMobile ? (
                  <AnimatePresence mode="wait" initial={false} custom={mobileStep === 'detail' ? 1 : -1}>
                    {mobileStep === 'nav' ? (
                      <m.div
                        key="mobile-nav"
                        data-slot="settings-mobile-nav-step"
                        custom={-1}
                        variants={mobileStepVariants}
                        initial={effectiveMotionMode === 'off' ? false : 'enter'}
                        animate="center"
                        exit="exit"
                        className="flex min-h-0 flex-1 flex-col bg-[var(--sidebar)]"
                      >
                        <header className="flex h-13 shrink-0 items-center justify-between border-b border-border px-4">
                          <span className="truncate text-[15px] font-semibold text-foreground">
                            {t('modal.mobileTitle')}
                          </span>
                          <DialogPrimitive.Close
                            aria-label={t('modal.closeAriaLabel')}
                            data-slot="settings-modal-close"
                            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                          >
                            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
                          </DialogPrimitive.Close>
                        </header>

                        <SettingsNav
                          activeSection={activeSection}
                          onSelectSection={handleSelectSection}
                          searchQuery={searchQuery}
                          onSearchQueryChange={setSearchQuery}
                          onSearchKeyDown={handleSearchKeyDown}
                          searchInputRef={searchInputRef}
                          isMobile
                          searchResultsNode={isSearching ? renderSearchPanel() : undefined}
                        />
                      </m.div>
                    ) : (
                      <m.div
                        key="mobile-detail"
                        data-slot="settings-mobile-detail-step"
                        custom={1}
                        variants={mobileStepVariants}
                        initial={effectiveMotionMode === 'off' ? false : 'enter'}
                        animate="center"
                        exit="exit"
                        className="flex min-h-0 flex-1 flex-col bg-background"
                      >
                        <header className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
                          <button
                            type="button"
                            data-slot="settings-mobile-back"
                            onClick={() => setMobileStep('nav')}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                          >
                            <ArrowLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
                            <span>{t('modal.mobileBack')}</span>
                          </button>
                          <div className="min-w-0 flex-1 truncate text-center text-[14.5px] font-semibold text-foreground">
                            {activeSectionMeta.title}
                          </div>
                          <DialogPrimitive.Close
                            aria-label={t('modal.closeAriaLabel')}
                            data-slot="settings-modal-close"
                            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                          >
                            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
                          </DialogPrimitive.Close>
                        </header>
                        <div
                          ref={contentScrollRef}
                          data-slot="settings-modal-body"
                          className="contain-panel min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-8"
                        >
                          <AnimatePresence
                            mode="wait"
                            initial={false}
                            custom={sectionDirection}
                            onExitComplete={handleSectionExitComplete}
                          >
                            <m.div
                              key={activeSection}
                              data-slot="settings-section-stage"
                              custom={sectionDirection}
                              variants={sectionVariants}
                              initial={effectiveMotionMode === 'off' ? false : 'enter'}
                              animate="center"
                              exit="exit"
                            >
                              {activeSectionMeta.scope === 'device' ? (
                                <div className="mb-3 flex justify-end">
                                  <ContextualDeviceScopePill compact />
                                </div>
                              ) : null}
                              {renderActiveSection()}
                            </m.div>
                          </AnimatePresence>
                        </div>
                      </m.div>
                    )}
                  </AnimatePresence>
                ) : (
                  <>
                    {activityBar}
                    <div
                      className={cn(
                        'verdor-drag-region absolute top-0 right-0 flex items-center justify-end pr-3 z-[var(--z-local-float)]',
                        isElectron ? 'h-[52px]' : 'h-12',
                        activityBar ? 'left-[52px]' : 'left-0',
                      )}
                      style={
                        shouldRenderCustomWindowControls()
                          ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
                          : undefined
                      }
                    >
                      <WindowControls size="topbar" withDivider={false} />
                    </div>
                    <SettingsNav
                      activeSection={activeSection}
                      onSelectSection={handleSelectSection}
                      searchQuery={searchQuery}
                      onSearchQueryChange={setSearchQuery}
                      onSearchKeyDown={handleSearchKeyDown}
                      searchInputRef={searchInputRef}
                      searchResultsNode={isSearching ? renderSearchPanel() : undefined}
                    />
                    <div
                      ref={contentScrollRef}
                      data-slot="settings-modal-body"
                      className="contain-panel min-h-0 min-w-0 flex-1 overflow-y-auto rounded-l-xl bg-background px-[clamp(28px,5vw,96px)] pt-[72px] pb-[60px] max-[1040px]:px-7 max-[1040px]:pt-[52px]"
                    >
                      <div className="relative mx-auto w-full max-w-[728px]">
                        {!activityBar && (
                          <DialogPrimitive.Close
                            aria-label={t('modal.closeAriaLabel')}
                            data-slot="settings-modal-close"
                            className="verdor-no-drag absolute top-0 right-0 z-[calc(var(--z-local-float)+1)] inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                          >
                            <X className="size-4" strokeWidth={1.75} aria-hidden />
                          </DialogPrimitive.Close>
                        )}
                        {/* 首次显示由整页过渡接管，避免叠加分区的纵向入场；后续切页标题与正文整页丝绒切换。 */}
                        <AnimatePresence
                          mode="wait"
                          initial={false}
                          custom={sectionDirection}
                          onExitComplete={handleSectionExitComplete}
                        >
                          <m.div
                            key={activeSection}
                            data-slot="settings-section-stage"
                            custom={sectionDirection}
                            variants={sectionVariants}
                            initial={effectiveMotionMode === 'off' ? false : 'enter'}
                            animate="center"
                            exit="exit"
                          >
                            {!(activeSection === 'agents' && subViewActive) ? (
                              <header className={cn('mb-7 flex items-start justify-between gap-4 border-b border-border/80 pb-6 dark:border-input/80', !activityBar && 'pr-12')}>
                                <div className="min-w-0">
                                  <h1 className="text-[26px] leading-9 font-medium tracking-[-0.02em]">
                                    {activeSectionMeta.title}
                                  </h1>
                                  <p className="mt-1.5 text-sm leading-[22px] text-muted-foreground">
                                    {activeSectionMeta.subtitle}
                                  </p>
                                </div>
                              </header>
                            ) : null}
                            {renderActiveSection()}
                          </m.div>
                        </AnimatePresence>
                      </div>
                    </div>
                  </>
                )}
              </SettingsModalEscapeContext.Provider>
            </ModalLayerContext.Provider>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
SettingsModal.displayName = 'SettingsModal';

// ==============================
// 私有响应式检测与 DOM 安全工具
// ==============================

function useIsNarrowViewport(): boolean {
  const [narrow, setNarrow] = React.useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia(MOBILE_QUERY).matches;
    }
    return window.innerWidth < 768;
  });

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setNarrow(mq.matches);
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return narrow;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function hasExternalDialogOpen(selfPopup: HTMLElement | null): boolean {
  if (typeof document === 'undefined') return false;
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  for (const el of dialogs) {
    if (el === selfPopup) continue;
    if (selfPopup && selfPopup.contains(el)) continue;
    if (el.getAttribute('aria-hidden') === 'true') continue;
    return true;
  }
  return false;
}

function escapeAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}
