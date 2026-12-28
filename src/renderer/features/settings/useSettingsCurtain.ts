/**
 * `[Renderer]` 全页设置切换 View Transitions 过渡幕编排 Hook（`design/0007`、`spec/0020`）。
 */

import { useLayoutEffect, useRef, useState } from 'react';
import type { ResolvedMotionMode } from '@/stores/ui.store';
import { flushSync } from 'react-dom';

/**
 * 只推迟全页设置的 DOM 切换，不延迟 store、路由或按键的响应。浏览器捕获旧页面后再
 * 一次性提交 Dialog Portal；工作台保持挂载，不需要复制会话、编辑器或 RightSide。
 */
export function useSettingsCurtain(requested: boolean, mode: ResolvedMotionMode): boolean {
  const [visible, setVisible] = useState(requested);
  const committed = useRef(requested);

  useLayoutEffect(() => {
    if (committed.current === requested) return;
    const commit = () => {
      committed.current = requested;
      setVisible(requested);
    };
    if (
      mode === 'off' || typeof document === 'undefined' || !document.startViewTransition ||
      document.hidden || !document.querySelector('[data-slot="workbench-navigation"]')
    ) {
      commit();
      return;
    }

    return startSettingsCurtain(document, requested, commit, mode);
  }, [requested, mode]);

  return visible;
}

/** 每次切换独占一次快照。快速反向、组件卸载或视口缩小时只保留最后一次意图。 */
export function startSettingsCurtain(
  doc: Document,
  opening: boolean,
  commit: () => void,
  mode: Exclude<ResolvedMotionMode, 'off'> = 'full',
): () => void {
  const root = doc.documentElement;
  let disposed = false;
  const release = () => {
    if (disposed) return;
    disposed = true;
    delete root.dataset.settingsCurtain;
  };

  // 精简档只合成整页的透明度，不抽出独立的侧栏快照。
  const capture = (settings: boolean) => {
    root.dataset.settingsCurtain = mode === 'reduced' ? 'fade' : settings ? 'settings' : 'workbench';
  };
  capture(!opening);
  const transition = doc.startViewTransition(() => {
    if (disposed) return;
    capture(opening);
    flushSync(commit);
  });
  // skipTransition 仍会执行 DOM 更新回调，但 ready 会以 AbortError 拒绝。
  void transition.ready.catch(() => undefined);
  void transition.finished.then(release, release);
  return () => {
    if (disposed) return;
    release();
    transition.skipTransition();
  };
}
