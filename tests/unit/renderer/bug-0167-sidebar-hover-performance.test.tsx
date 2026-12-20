/**
 * `BUG 0167` 回归测试：Sidebar 会话列表 Hover 性能优化（流式零整树重渲染、单行 `React.memo` 标量隔离、
 * `useHoverPlate` 宽高缓存与 `will-change` 回收、CSS 零模糊/零 `min-width` 重排/零 `:has(:focus-visible)`）。
 */

import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context)$/.test(key)) {
        return [name, original];
      }
      return [
        name,
        (...args: unknown[]) =>
          Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args),
      ];
    }),
  );
  return { ...hooks, default: hooks };
});

import { useHoverPlate, type HoverPlateHandle } from '@/components/ui/useHoverPlate';
import { hasPendingTimelineDecision } from '@/features/sidebar/projectTreeHelpers';
import { useSessionStore } from '@/stores/session.store';
import type { TimelineTurn } from '@/entities/timeline';
import { makeSessionSummary } from './helpers/timeline-fixtures';

afterEach(() => {
  vi.useRealTimers();
  useSessionStore.getState().reset();
  vi.restoreAllMocks();
});

describe('BUG 0167 · Sidebar 会话列表 Hover 顺畅度与流式零重渲染守护', () => {
  it('ProjectTree 订阅的流式状态选择器在高频 activeTurn 增量输出期间返回值零变化（仅边沿变化 1 次）', () => {
    const sess = makeSessionSummary({ sessionId: 'sess-stream', title: '流式测试会话' });
    const baseTurn: TimelineTurn = {
      turnId: 'turn-1',
      status: 'running',
      startedUnixMs: 1_000,
      items: [{ id: 'm-1', kind: 'assistant', turnId: 'turn-1', text: '初始', timestampUnixMs: 1_001 }],
    };

    useSessionStore.setState({
      sessions: [sess],
      activeSessionId: 'sess-stream',
      loadingSnapshot: false,
      activeTurn: baseTurn,
      view: {
        ...useSessionStore.getState().view,
        session: sess,
        committedTurns: [],
        pendingApprovals: [],
      },
    });

    // 复刻 ProjectTree 对 session.store 的三条低频精准选择器
    const selectRunning = (s: ReturnType<typeof useSessionStore.getState>) =>
      Boolean(
        s.activeSessionId &&
          !s.loadingSnapshot &&
          s.view.session?.sessionId === s.activeSessionId &&
          s.activeTurn?.status === 'running',
      );
    const selectPendingDecision = (s: ReturnType<typeof useSessionStore.getState>) =>
      Boolean(
        s.activeSessionId &&
          !s.loadingSnapshot &&
          s.view.session?.sessionId === s.activeSessionId &&
          hasPendingTimelineDecision(s.view.committedTurns, s.activeTurn, s.view.pendingApprovals),
      );
    const selectApprovals = (s: ReturnType<typeof useSessionStore.getState>) =>
      s.activeSessionId && !s.loadingSnapshot && s.view.session?.sessionId === s.activeSessionId
        ? s.view.pendingApprovals
        : null;

    let rerenderCount = 0;
    let prevRunning = selectRunning(useSessionStore.getState());
    let prevDecision = selectPendingDecision(useSessionStore.getState());
    let prevApprovals = selectApprovals(useSessionStore.getState());

    const unsubscribe = useSessionStore.subscribe((next) => {
      const nextRunning = selectRunning(next);
      const nextDecision = selectPendingDecision(next);
      const nextApprovals = selectApprovals(next);
      if (
        !Object.is(prevRunning, nextRunning) ||
        !Object.is(prevDecision, nextDecision) ||
        !Object.is(prevApprovals, nextApprovals)
      ) {
        rerenderCount += 1;
        prevRunning = nextRunning;
        prevDecision = nextDecision;
        prevApprovals = nextApprovals;
      }
    });

    // 模拟 50 次高频流式文本/思考/工具增量，每次都替换全新的 activeTurn 对象引用
    for (let i = 1; i <= 50; i += 1) {
      useSessionStore.setState({
        activeTurn: {
          turnId: 'turn-1',
          status: 'running',
          startedUnixMs: 1_000,
          items: [
            { id: 'th-1', kind: 'thinking', turnId: 'turn-1', text: `思考分片 ${i}`, timestampUnixMs: 1_000 + i },
            { id: 'm-1', kind: 'assistant', turnId: 'turn-1', text: `流式输出 ${'字'.repeat(i)}`, timestampUnixMs: 1_100 + i },
          ],
        },
      });
    }
    expect(rerenderCount).toBe(0);

    // 仅当回合真正结束（状态边沿）才触发 1 次通知
    useSessionStore.setState({
      activeTurn: { ...baseTurn, status: 'completed' },
    });
    expect(rerenderCount).toBe(1);
    expect(prevRunning).toBe(false);

    unsubscribe();
  });

  it('useHoverPlate 缓存宽高：恒高 54px 列表连续扫过 20 行仅写 1 次 width/height，纯走 translate3d，离开后回收 will-change', () => {
    vi.useFakeTimers();
    let handle!: HoverPlateHandle;
    const Probe = () => {
      handle = useHoverPlate();
      return null;
    };
    const mounted = mountHookHarness(bridge, Probe, {});

    let widthWrites = 0;
    let heightWrites = 0;
    let transformWrites = 0;
    const backingStyle: Record<string, string> = {};
    const styleProxy = new Proxy(backingStyle, {
      set(target, prop, value) {
        if (prop === 'width') widthWrites += 1;
        if (prop === 'height') heightWrites += 1;
        if (prop === 'transform') transformWrites += 1;
        target[String(prop)] = String(value);
        return true;
      },
    });

    const container = {
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 240, height: 800 }),
    };
    const plate = {
      style: styleProxy,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 54 }),
    };
    (handle.containerRef as { current: unknown }).current = container;
    (handle.plateRef as { current: unknown }).current = plate;

    // 连续划过 20 条恒高 54px、等宽 240px 的会话行
    for (let i = 0; i < 20; i += 1) {
      const row = {
        getBoundingClientRect: () => ({
          left: 10,
          top: 20 + i * 56,
          width: 240,
          height: 54,
        }),
      } as unknown as HTMLElement;
      handle.moveTo(row);
    }

    expect(widthWrites).toBe(1);
    expect(heightWrites).toBe(1);
    expect(transformWrites).toBe(20);
    expect(backingStyle.transform).toBe(`translate3d(0px, ${19 * 56}px, 0)`);
    expect(backingStyle.willChange).toBe('transform, opacity');

    // 离开列表后淡出并延迟回收 will-change 释放合成层显存
    handle.hide();
    expect(backingStyle.opacity).toBe('0');
    vi.advanceTimersByTime(180);
    expect(backingStyle.willChange).toBe('');
    mounted.unmount();
  });

  it('globals.css 与 ProjectTree 源码防回归守护：零 blur 动画、零 min-width 过渡、零 :has(:focus-visible) 与零 activeTurn 整对象订阅', () => {
    const rootDir = path.resolve(import.meta.dirname, '../../..');
    const globalsCss = fs.readFileSync(path.join(rootDir, 'src/renderer/styles/globals.css'), 'utf8');
    const projectTreeTsx = fs.readFileSync(
      path.join(rootDir, 'src/renderer/features/sidebar/ProjectTree.tsx'),
      'utf8',
    );

    const rowCssStart = globalsCss.indexOf('.session-row {');
    const rowCssEnd = globalsCss.indexOf('/* 统一文件内悬浮查找高亮', rowCssStart);
    expect(rowCssStart).toBeGreaterThan(-1);
    expect(rowCssEnd).toBeGreaterThan(rowCssStart);
    const sessionRowSection = globalsCss.slice(rowCssStart, rowCssEnd);

    expect(sessionRowSection).toContain('contain: layout style;');
    expect(sessionRowSection).toContain('content-visibility: auto;');
    expect(sessionRowSection).not.toContain('filter: blur');
    expect(sessionRowSection).not.toContain('transition: min-width');
    expect(sessionRowSection).not.toContain(':has(:focus-visible)');

    // ProjectTree 不再直接订阅整颗 activeTurn 对象，也不再启用 coalesce: true 制造滑板滞后
    expect(projectTreeTsx).not.toMatch(/useSessionStore\(\s*\(s\)\s*=>\s*s\.activeTurn\s*\)/);
    expect(projectTreeTsx).not.toContain('useHoverPlate({ coalesce: true })');
    expect(projectTreeTsx).toContain('useHoverPlate()');
    expect(projectTreeTsx).toContain('transition-[transform,opacity]');
    expect(projectTreeTsx).not.toContain('transition-[transform,height,width,opacity]');
  });
});
