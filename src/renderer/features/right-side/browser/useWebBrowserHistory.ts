import * as React from 'react';

const EMPTY_HISTORY = { entries: [] as string[], index: -1 };

/** 纯 Web 预览仅追踪宿主地址栏的导航，跨域 iframe 的站内历史由浏览器自身管理。 */
export function useWebBrowserHistory(url: string, onNavigate: (target: string) => void) {
  const [history, setHistory] = React.useState(EMPTY_HISTORY);
  const [reloadCount, reload] = React.useReducer((count: number) => count + 1, 0);

  if (url !== (history.entries[history.index] ?? '')) {
    setHistory(url ? {
      entries: [...history.entries.slice(0, history.index + 1), url],
      index: history.index + 1,
    } : EMPTY_HISTORY);
  }

  function move(offset: -1 | 1) {
    const index = history.index + offset;
    const target = history.entries[index];
    if (!target) return;
    setHistory({ ...history, index });
    onNavigate(target);
  }

  return {
    canGoBack: history.index > 0,
    canGoForward: history.index < history.entries.length - 1,
    goBack: () => move(-1),
    goForward: () => move(1),
    reload,
    frameKey: `${reloadCount}:${url}`,
  };
}
