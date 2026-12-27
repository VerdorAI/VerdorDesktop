/**
 * `[Renderer]` 独立插件窗口宿主轻壳（`plugin-window.html`）双语壳体文案字典（`spec/0007`）。
 *
 * @remarks
 * 采用零 `i18next` 全量词典依赖的轻量化双语表，确保 `plugin-window.html` 产物精炼轻量，
 * 同时与 `src/shared/i18n/locales/{zh-CN,en-US}/market.json` 保持 100% 文案语义一致。
 */

import type { SupportedLocale } from '@shared/i18n/index';

// ==============================
// 导出双语壳体文案契约与解析函数
// ==============================

/** 独立窗口轻壳 UI 展示文案集合。 */
export interface PluginWindowShellStrings {
  readonly pinWindow: string;
  readonly unpinWindow: string;
  readonly dockToRightSide: string;
  readonly closeWindow: string;
  readonly focusMainWindow: string;
  readonly autoOpenedBanner: string;
  readonly autoOpenedSuppressAction: string;
  readonly autoOpenedSuppressedDone: string;
  readonly loadingView: string;
  readonly emptyView: string;
  readonly reloadView: string;
  readonly dragHandleAria: string;
  readonly quitGuardTitle: string;
  readonly quitGuardSubtitle: string;
  readonly quitGuardQuittingTitle: string;
  readonly quitGuardQuittingSubtitle: string;
  readonly quoteAction: string;
  readonly selectPlaceholder: string;
  readonly executeAction: string;
  readonly loadMore: string;
  readonly openMenuAria: string;
}

const ZH_CN_STRINGS: PluginWindowShellStrings = Object.freeze({
  pinWindow: '固定置顶',
  unpinWindow: '取消置顶',
  dockToRightSide: '收拢回右侧栏',
  closeWindow: '关闭窗口',
  focusMainWindow: '返回主窗口',
  autoOpenedBanner: '此窗口由扩展自动打开',
  autoOpenedSuppressAction: '不再自动弹出',
  autoOpenedSuppressedDone: '已禁止此扩展自动弹出窗口',
  loadingView: '正在准备窗口内容…',
  emptyView: '当前暂无可展示内容',
  reloadView: '重新加载',
  dragHandleAria: '拖拽移动窗口',
  quitGuardTitle: '再次按下或按住以退出幽篁',
  quitGuardSubtitle: '防止误触快捷键中断正在进行的任务',
  quitGuardQuittingTitle: '正在安全退出幽篁…',
  quitGuardQuittingSubtitle: '已保存窗口布局与状态',
  quoteAction: '引用',
  selectPlaceholder: '请选择…',
  executeAction: '执行',
  loadMore: '加载更多',
  openMenuAria: '打开窗口安全菜单',
});

const EN_US_STRINGS: PluginWindowShellStrings = Object.freeze({
  pinWindow: 'Keep on top',
  unpinWindow: 'Unpin from top',
  dockToRightSide: 'Dock back to right panel',
  closeWindow: 'Close window',
  focusMainWindow: 'Focus main window',
  autoOpenedBanner: 'Opened automatically by extension',
  autoOpenedSuppressAction: 'Stop auto-opening',
  autoOpenedSuppressedDone: 'Auto-opening disabled for this extension',
  loadingView: 'Preparing window view…',
  emptyView: 'Nothing to display yet',
  reloadView: 'Reload',
  dragHandleAria: 'Drag to move window',
  quitGuardTitle: 'Press again or hold to quit Verdor',
  quitGuardSubtitle: 'Prevents accidentally closing active tasks',
  quitGuardQuittingTitle: 'Closing Verdor safely…',
  quitGuardQuittingSubtitle: 'Window layouts and state saved',
  quoteAction: 'Quote',
  selectPlaceholder: 'Select…',
  executeAction: 'Run',
  loadMore: 'Load more',
  openMenuAria: 'Open window safety menu',
});

/** 根据窗口上下文语言返回对应壳体文案对象。 */
export function resolvePluginWindowStrings(locale?: SupportedLocale | string): PluginWindowShellStrings {
  return locale === 'en-US' ? EN_US_STRINGS : ZH_CN_STRINGS;
}
