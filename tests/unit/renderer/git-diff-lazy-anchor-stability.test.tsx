/**
 * `[Test]` Git Diff 连续流「可见必加载」「右侧点击直达」与「上方加载向上挤压 / 下方加载向下延伸」防漂移测试。
 */

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { GitDiffSheet } from '@/features/right-side/git/GitDiffSheet';
import { gitFileId } from '@/features/right-side/git/gitChanges';
import {
  DIFF_WINDOW_MAX_MOUNTED,
  ensureVisibleRangeInDiffWindow,
  fitDiffWindowToViewport,
  isFastDiffScrollVelocity,
  pruneDiffWindowToVisible,
  shouldCompensateScrollForItemResize,
} from '@/features/right-side/git/gitDiffWindow';
import type { EnrichedGitFile } from '@/features/right-side/rightPaneUtils';
import { setVerdorClientForTests } from '@/platform/runtime';
import { selectProgressiveDiffTargets } from '@/stores/workspace/diffSync';
import { fileDiffKey } from '@/stores/workspace.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { installMiniDomWithRaf, type MiniEl } from './helpers/mini-dom-harness';

const FIXTURE_ROOT = '/fixture/diff-anchor-repo';

function makeFiles(count: number): EnrichedGitFile[] {
  return Array.from({ length: count }, (_, idx) => ({
    path: `src/module/file-${String(idx).padStart(2, '0')}.ts`,
    status: 'M',
    staged: false,
    added: 10 + idx,
    removed: 2,
  }));
}

function findEls(node: MiniEl | HTMLElement, predicate: (el: MiniEl) => boolean, out: MiniEl[] = []): MiniEl[] {
  const el = node as MiniEl;
  if (el.nodeType === 1 && predicate(el)) out.push(el);
  for (const child of el.childNodes) findEls(child, predicate, out);
  return out;
}

let restoreDom: (() => void) | null = null;
let activeRoot: ReturnType<typeof createRoot> | null = null;

afterEach(async () => {
  if (activeRoot) {
    const r = activeRoot;
    activeRoot = null;
    await React.act(async () => {
      r.unmount();
    });
  }
  restoreDom?.();
  restoreDom = null;
  setVerdorClientForTests(null);
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Git Diff 懒加载可见性与锚点防漂移（上方挤压、下方延伸）', () => {
  it('复现截图脱节场景：renderWindow 与当前视口完全脱节时立即自愈覆盖全部可见文件，绝不死锁空白占位盒', () => {
    const total = 37;
    const staleWindow = { start: 11, end: 13 };
    const viewport = { top: 0, bottom: 720 };

    // 场景 A：通过外部虚拟列表可见区间提示 [30..34] 自愈
    const recoveredByHint = fitDiffWindowToViewport(
      staleWindow,
      total,
      viewport,
      () => undefined,
      { start: 30, end: 34 },
    );
    expect(recoveredByHint.start).toBeLessThanOrEqual(30);
    expect(recoveredByHint.end).toBeGreaterThanOrEqual(34);

    // 场景 B：非虚拟化 DOM 扫描视口相交区间 [30..34] 自愈（旧窗口 [11..13] 已滚出视口上方）
    const recoveredByScan = fitDiffWindowToViewport(
      staleWindow,
      total,
      viewport,
      (idx) => ({ top: (idx - 30) * 160, bottom: (idx - 29) * 160 }),
    );
    expect(recoveredByScan.start).toBeLessThanOrEqual(30);
    expect(recoveredByScan.end).toBeGreaterThanOrEqual(34);
  });

  it('ensureVisibleRangeInDiffWindow 保证同屏可见项（即便超过默认窗口上限）全部纳入挂载，且渐进扩展时只裁离屏端', () => {
    // 10 个极短文件同时在视口内 [10..19]，突破默认 8 上限也要保证全部加载
    const hugeVisible = ensureVisibleRangeInDiffWindow({ start: 0, end: 2 }, 40, { start: 10, end: 19 });
    expect(hugeVisible.start).toBeLessThanOrEqual(10);
    expect(hugeVisible.end).toBeGreaterThanOrEqual(19);

    // 相邻下扩：已挂载 [4..11]（8 个），可见区下移到 [8..13] -> 裁剪上方离屏 4..5，保留全部可见 [8..13]
    const slid = ensureVisibleRangeInDiffWindow({ start: 4, end: 11 }, 40, { start: 8, end: 13 });
    expect(slid.start).toBeLessThanOrEqual(8);
    expect(slid.end).toBeGreaterThanOrEqual(13);
    expect(slid.end - slid.start + 1).toBeLessThanOrEqual(DIFF_WINDOW_MAX_MOUNTED);
  });

  it('shouldCompensateScrollForItemResize 严格遵循「上方增高向上挤压、当前及下方增高向下延伸」分界', () => {
    // 选中第 12 个文件（index = 11）
    expect(shouldCompensateScrollForItemResize({ itemIndex: 0, anchorIndex: 11 })).toBe(true);
    expect(shouldCompensateScrollForItemResize({ itemIndex: 10, anchorIndex: 11 })).toBe(true);
    expect(shouldCompensateScrollForItemResize({ itemIndex: 11, anchorIndex: 11 })).toBe(false);
    expect(shouldCompensateScrollForItemResize({ itemIndex: 12, anchorIndex: 11 })).toBe(false);
    expect(shouldCompensateScrollForItemResize({ itemIndex: 36, anchorIndex: 11 })).toBe(false);
  });

  it('pruneDiffWindowToVisible 与高速滚动速率判定：滚过长列表时及时卸载远端文件，绝不越滚越重', () => {
    // 连续滚动 30 个文件：每次只保留 [visible - 1, visible + 1]，绝不把历史滚过的文件留在内存中
    let win = { start: 0, end: 2 };
    for (let top = 0; top <= 30; top += 2) {
      win = pruneDiffWindowToVisible(win, 50, { start: top, end: top + 1 }, 1);
      expect(win.start).toBe(Math.max(0, top - 1));
      expect(win.end).toBe(Math.min(49, top + 2));
      expect(win.end - win.start + 1).toBeLessThanOrEqual(4);
    }
    // 滚到尾部后再大幅回滚到开头：尾部 29..32 立即卸载
    win = pruneDiffWindowToVisible(win, 50, { start: 1, end: 2 }, 1);
    expect(win).toEqual({ start: 0, end: 3 });

    // 高速甩滚速率门控：正常慢读滚动不拦截，猛滑滚轮/快拖滚动条触发暂缓新建重型编辑器
    expect(isFastDiffScrollVelocity(24, 16)).toBe(false); // 1.5 px/ms 慢滚
    expect(isFastDiffScrollVelocity(60, 16)).toBe(true); // 3.75 px/ms 高速甩滚
    expect(isFastDiffScrollVelocity(-80, 16)).toBe(true); // 反向高速甩滚
    expect(isFastDiffScrollVelocity(0, 16)).toBe(false);

    // maxTargets 独立于已缓存命中数：周围已有 8 个缓存命中时仍能选出 6 个未缓存目标，不再停摆
    const files20 = makeFiles(20);
    const cache: Record<string, never> = {};
    for (let i = 0; i < 8; i += 1) {
      cache[fileDiffKey(FIXTURE_ROOT, files20[i]!.path, false)] = {
        source: 'daemon_rpc',
        filePath: files20[i]!.path,
        staged: false,
        unifiedDiff: '',
        additions: 1,
        deletions: 0,
        hunkCount: 1,
        isBinary: false,
        truncated: false,
      } as never;
    }
    const picked = selectProgressiveDiffTargets({
      root: FIXTURE_ROOT,
      files: files20,
      anchorIndex: 4,
      fileDiffCache: cache,
      excludeWindow: { start: 3, end: 5 },
      maxTargets: 6,
    });
    expect(picked).toHaveLength(6);
    expect(picked.every((f) => !(fileDiffKey(FIXTURE_ROOT, f.path, false) in cache))).toBe(true);
  });

  it('GitDiffSheet 禁用浏览器原生 overflow-anchor 且未挂载段落不写入干扰测量的 content-visibility:auto', () => {
    const files = makeFiles(12);
    const html = renderToStaticMarkup(
      React.createElement(GitDiffSheet, {
        root: FIXTURE_ROOT,
        files,
        active: gitFileId(files[5]!),
        activeViewing: true,
        comments: [],
        moveTo: null,
        onActive: () => {},
        onNavigate: () => {},
        onComment: () => {},
        onStage: () => {},
        writable: true,
        pendingReview: null,
      }),
    );
    expect(html).toContain('[overflow-anchor:none]');
    expect(html).not.toContain('content-visibility:auto');
  });

  it('右侧点击选定第 6 个文件后，上方文件懒加载撑高 +500px 时自动补偿 scrollTop 向上挤压，钉住目标文件不被刷走', async () => {
    const files = makeFiles(10);
    const targetFile = files[5]!;
    const targetId = gitFileId(targetFile);
    const aboveId = gitFileId(files[4]!);

    const getFileDiff = vi.fn(async ({ relativePath }: { relativePath: string }) => ({
      unifiedDiff: `--- a/${relativePath}\n+++ b/${relativePath}\n@@ -1 +1 @@\n-a\n+b`,
      additions: 1,
      deletions: 1,
      hunkCount: 1,
      isBinary: false,
      truncated: false,
    }));
    setVerdorClientForTests({ getFileDiff } as unknown as VerdorClient);

    const dom = installMiniDomWithRaf();
    restoreDom = dom.restore;

    // 捕获 GitDiffSectionBody 的 ResizeObserver，模拟上方文件异步撑开高度
    type ObserverRecord = { el: MiniEl; cb: ResizeObserverCallback };
    const observed: ObserverRecord[] = [];
    const savedRO = globalThis.ResizeObserver;
    class ControllableResizeObserver {
      private readonly cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        observed.push({ el: el as unknown as MiniEl, cb: this.cb });
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = ControllableResizeObserver as unknown as typeof ResizeObserver;

    try {
      activeRoot = createRoot(dom.container as unknown as HTMLElement);
      const onActive = vi.fn();

      await React.act(async () => {
        activeRoot!.render(
          React.createElement(GitDiffSheet, {
            root: FIXTURE_ROOT,
            files,
            active: targetId,
            activeViewing: true,
            comments: [],
            moveTo: { id: targetId, sequence: 1 },
            onActive,
            onNavigate: () => {},
            onComment: () => {},
            onStage: () => {},
            writable: true,
            pendingReview: null,
          }),
        );
      });
      // 推进首帧 useDeferredMount -> 下一帧扩窗 [4..6] -> 异步 loadFileDiff 完成挂载 ResizeObserver
      for (let step = 0; step < 3; step += 1) {
        await React.act(async () => {
          dom.flushRafFrames(3);
          for (let m = 0; m < 6; m += 1) await Promise.resolve();
        });
      }

      const sections = findEls(dom.container, (el) => el.getAttribute('data-slot') === 'git-diff-section');
      const scroller = sections[0]!.parentNode!;
      scroller.scrollTop = 900;
      scroller.rectTopOverride = 40;

      const targetSection = sections[5]!;
      const aboveSection = sections[4]!;
      expect(targetSection.getAttribute('data-mounted')).toBe('true');

      // 模拟真实浏览器滚动几何：上方第 5 个文件撑开 +500px 后，目标文件文档坐标从 900 移至 1400；
      // 随 scroller.scrollTop 变化实时反映其在视口中的 top（40 + 1400 - scroller.scrollTop）
      let targetDocTop = 1400;
      targetSection.getBoundingClientRect = () => {
        const top = 40 + (targetDocTop - scroller.scrollTop);
        return { top, bottom: top + 160, left: 0, right: 600, width: 600, height: 160 } as DOMRect;
      };
      const aboveObserver = observed.find(
        (rec) => rec.el === aboveSection || rec.el.parentNode === aboveSection,
      );
      expect(aboveObserver).toBeDefined();

      await React.act(async () => {
        aboveObserver!.cb(
          [{ contentRect: { height: 660, width: 600 } } as ResizeObserverEntry],
          {} as ResizeObserver,
        );
        dom.flushRafFrames(3);
      });

      // scrollTop 必须精确向上挤压 +500px（900 -> 1400），且多帧校准收敛零过冲
      expect(scroller.scrollTop).toBe(1400);
      expect(onActive).not.toHaveBeenCalledWith(aboveId);

      // 模拟下方第 7 个文件高度增加：目标文件文档坐标不变（仍在 1400），scrollTop 纹丝不动
      targetDocTop = 1400;
      const belowSection = sections[6]!;
      const belowObserver = observed.find(
        (rec) => rec.el === belowSection || rec.el.parentNode === belowSection,
      );
      if (belowObserver) {
        await React.act(async () => {
          belowObserver.cb(
            [{ contentRect: { height: 800, width: 600 } } as ResizeObserverEntry],
            {} as ResizeObserver,
          );
          dom.flushRafFrames(3);
        });
      }
      expect(scroller.scrollTop).toBe(1400);
    } finally {
      globalThis.ResizeObserver = savedRO;
    }
  });
});
