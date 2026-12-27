// @vitest-environment node
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

import {
  SduiSpriteSheetNode,
  computePolarSectorIndex,
  deriveHostActivitySnapshot,
  encodeAlphaHitBitmap,
  evaluateSafeBool,
  evaluateSafeExpr,
  interpolateSafeText,
  mergeSduiHostState,
} from '@/features/plugins/sdui';
import {
  decodeHitBitmap,
  hitTestDecodedBitmap,
} from '@/plugin-window-host/windowBridge';

function makeSpriteNode(props: Record<string, unknown>): PluginViewNodeDto {
  return {
    id: 'sprite-1',
    kind: 'sprite_sheet',
    label: 'Status Sprite',
    propsJson: JSON.stringify(props),
    children: [],
  };
}

describe('SduiSpriteSheetNode & read-only $host activity context', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as unknown as { window?: unknown }).window = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('derives $host.activityState with strict priority waiting > failed > review > running > idle', () => {
    const baseSession = {
      sessionId: 's1',
      title: 'Private Secret Title',
      workspaceRoot: '/secret/path',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '10',
      lastReadSeq: '10',
      waitingForDecision: false,
      archivedUnixMs: '0',
    } as unknown as Parameters<typeof deriveHostActivitySnapshot>[0]['sessions'][number];

    expect(
      deriveHostActivitySnapshot({ nodeId: 'n1', sessions: [baseSession], reducedMotion: false })
        .activityState,
    ).toBe('idle');

    expect(
      deriveHostActivitySnapshot({
        nodeId: 'n1',
        sessions: [{ ...baseSession, turnStatus: 'TURN_STATUS_RUNNING' }],
        reducedMotion: false,
      }),
    ).toMatchObject({ activityState: 'running', runningSessionCount: 1 });

    expect(
      deriveHostActivitySnapshot({
        nodeId: 'n1',
        sessions: [
          { ...baseSession, sessionId: 's-run', turnStatus: 'TURN_STATUS_RUNNING' },
          { ...baseSession, sessionId: 's-rev', latestSeq: '12', lastReadSeq: '5' },
        ],
        reducedMotion: false,
      }).activityState,
    ).toBe('review');

    expect(
      deriveHostActivitySnapshot({
        nodeId: 'n1',
        sessions: [
          { ...baseSession, sessionId: 's-rev', latestSeq: '12', lastReadSeq: '5' },
          { ...baseSession, sessionId: 's-fail', turnStatus: 'TURN_STATUS_FAILED' },
        ],
        reducedMotion: false,
      }).activityState,
    ).toBe('failed');

    const waitingSnap = deriveHostActivitySnapshot({
      nodeId: 'n1',
      sessions: [
        { ...baseSession, sessionId: 's-fail', turnStatus: 'TURN_STATUS_FAILED' },
        { ...baseSession, sessionId: 's-wait', waitingForDecision: true },
      ],
      pendingApprovalBySession: { 's-wait': 2 },
      reducedMotion: true,
    });
    expect(waitingSnap).toEqual({
      activityState: 'waiting',
      pendingApprovalCount: 2,
      runningSessionCount: 0,
      reducedMotion: true,
    });
    expect(Object.keys(waitingSnap).sort()).toEqual([
      'activityState',
      'pendingApprovalCount',
      'reducedMotion',
      'runningSessionCount',
    ]);
  });

  it('evaluates $host.* expressions safely and blocks prototype access', () => {
    const hostSnap = {
      activityState: 'waiting' as const,
      pendingApprovalCount: 3,
      runningSessionCount: 1,
      reducedMotion: false,
    };
    // 宿主权威 $host 必须覆盖插件伪造的 $host 字段
    const merged = mergeSduiHostState({ $host: { activityState: 'idle' } }, hostSnap);
    expect(
      evaluateSafeBool(
        "$host.activityState == 'waiting' && $host.pendingApprovalCount >= 2",
        merged,
        false,
      ),
    ).toBe(true);
    expect(
      interpolateSafeText('状态={{$host.activityState}} ({{$host.pendingApprovalCount}})', merged),
    ).toBe('状态=waiting (3)');
    expect(evaluateSafeExpr('$host.__proto__', merged)).toBeUndefined();
    expect(evaluateSafeExpr('$host.constructor', merged)).toBeUndefined();
  });

  it('steps frames, switches tracks declaratively via $host.activityState, and settles after 3 cycles with 6x scale', () => {
    const node = makeSpriteNode({
      src: 'verdor-plugin://0123456789abcdef0123456789/spritesheet.webp',
      columns: 4,
      rows: 4,
      cellWidth: 64,
      cellHeight: 64,
      displayWidth: 64,
      displayHeight: 64,
      tracks: {
        idle: { row: 0, frames: 2, durationsMs: [100, 100] },
        working: {
          row: 1,
          frames: 2,
          durationsMs: [50, 50],
          maxCycles: 3,
          fallbackTrack: 'idle',
          durationScale: 6,
        },
        curious: { row: 2, frames: 2, durationsMs: [80, 80] },
      },
      trackBinding: {
        stateKey: '$host.activityState',
        trackMap: { running: 'working', waiting: 'curious', idle: 'idle' },
        defaultTrack: 'idle',
      },
    });

    const runningState = {
      $host: { activityState: 'running', pendingApprovalCount: 0, runningSessionCount: 1, reducedMotion: false },
    };
    const harness = mountHookHarness(hookBridge, SduiSpriteSheetNode, {
      node,
      state: runningState,
    });
    const getSpriteProps = () =>
      findElement(harness.getTree(), (el) => el.props['data-sdui-kind'] === 'sprite_sheet')!.props;

    expect(getSpriteProps()['data-sprite-track']).toBe('working');
    expect(getSpriteProps()['data-sprite-row']).toBe(1);
    expect(getSpriteProps()['data-sprite-col']).toBe(0);
    expect(getSpriteProps()['data-sprite-settled']).toBe('false');

    // 推进 1 帧（50ms）
    vi.advanceTimersByTime(50);
    harness.rerender();
    expect(getSpriteProps()['data-sprite-col']).toBe(1);

    // 完成 3 轮共 6 帧（还剩 5 帧 × 50ms）后沉降至 idle ×6
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(50);
      harness.rerender();
    }
    expect(getSpriteProps()['data-sprite-track']).toBe('idle');
    expect(getSpriteProps()['data-sprite-row']).toBe(0);
    expect(getSpriteProps()['data-sprite-settled']).toBe('true');

    // 沉降后单帧 100ms × 6 = 600ms
    vi.advanceTimersByTime(300);
    harness.rerender();
    expect(getSpriteProps()['data-sprite-col']).toBe(0);
    vi.advanceTimersByTime(300);
    harness.rerender();
    expect(getSpriteProps()['data-sprite-col']).toBe(1);

    // $host.activityState 切至 waiting 立即重置沉降态并切入 curious
    harness.rerender({
      node,
      state: {
        $host: { activityState: 'waiting', pendingApprovalCount: 1, runningSessionCount: 0, reducedMotion: false },
      },
    });
    expect(getSpriteProps()['data-sprite-track']).toBe('curious');
    expect(getSpriteProps()['data-sprite-row']).toBe(2);
    expect(getSpriteProps()['data-sprite-settled']).toBe('false');
    harness.unmount();
  });

  it('switches to dragOverrideTracks on horizontal drag and maps 16-direction polar sectors', () => {
    expect(computePolarSectorIndex(0, 16)).toBe(0);
    expect(computePolarSectorIndex(22.5, 16)).toBe(1);
    expect(computePolarSectorIndex(90, 16)).toBe(4);
    expect(computePolarSectorIndex(180, 16)).toBe(8);
    expect(computePolarSectorIndex(355, 16)).toBe(0);

    const node = makeSpriteNode({
      src: 'verdor-plugin://0123456789abcdef0123456789/sheet.webp',
      columns: 8,
      rows: 11,
      cellWidth: 192,
      cellHeight: 208,
      displayWidth: 96,
      displayHeight: 104,
      tracks: {
        idle: { row: 0, frames: 8, durationsMs: 120 },
        'running-left': { row: 5, frames: 4, durationsMs: 90 },
        'running-right': { row: 6, frames: 4, durationsMs: 90 },
      },
      dragOverrideTracks: { left: 'running-left', right: 'running-right', thresholdPx: 4 },
      pointerAngleTrack: { sectorCount: 16, row: 9, deadzoneTrack: 'idle' },
      defaultTrack: 'idle',
    });

    const harness = mountHookHarness(hookBridge, SduiSpriteSheetNode, {
      node,
      state: {},
      runtimeOverride: {
        dragState: { phase: 'move', dx: -8, dy: 0, vx: -120, vy: 0, dockedEdge: null },
      },
    });
    const getProps = () =>
      findElement(harness.getTree(), (el) => el.props['data-sdui-kind'] === 'sprite_sheet')!.props;

    expect(getProps()['data-sprite-track']).toBe('running-left');
    expect(getProps()['data-sprite-row']).toBe(5);

    harness.rerender({
      node,
      state: {},
      runtimeOverride: {
        dragState: { phase: 'move', dx: 10, dy: 0, vx: 150, vy: 0, dockedEdge: null },
      },
    });
    expect(getProps()['data-sprite-track']).toBe('running-right');
    expect(getProps()['data-sprite-row']).toBe(6);

    // 180° -> 扇区 8 -> row 9 + 1 = 10, col 0
    harness.rerender({
      node,
      state: {},
      runtimeOverride: {
        pointerVector: { angleDeg: 180, normalizedDistance: 0.8, inDeadzone: false },
      },
    });
    expect(getProps()['data-sprite-track']).toBe('pointer-sector-8');
    expect(getProps()['data-sprite-row']).toBe(10);
    expect(getProps()['data-sprite-col']).toBe(0);

    // 中心死区自动回退 deadzoneTrack
    harness.rerender({
      node,
      state: {},
      runtimeOverride: {
        pointerVector: { angleDeg: 180, normalizedDistance: 0, inDeadzone: true },
      },
    });
    expect(getProps()['data-sprite-track']).toBe('idle');
    expect(getProps()['data-sprite-row']).toBe(0);
    harness.unmount();
  });

  it('freezes at frame 0 with zero active timers when reducedMotion is true', () => {
    const win = (globalThis as unknown as { window: { setTimeout: typeof setTimeout } }).window;
    const setTimeoutSpy = vi.spyOn(win, 'setTimeout');
    const node = makeSpriteNode({
      src: 'verdor-plugin://0123456789abcdef0123456789/sheet.webp',
      columns: 4,
      rows: 2,
      tracks: { idle: { row: 0, frames: 4, durationsMs: 60 } },
      defaultTrack: 'idle',
    });

    const harness = mountHookHarness(hookBridge, SduiSpriteSheetNode, {
      node,
      state: {
        $host: { activityState: 'idle', pendingApprovalCount: 0, runningSessionCount: 0, reducedMotion: true },
      },
    });
    const props = findElement(harness.getTree(), (el) => el.props['data-sdui-kind'] === 'sprite_sheet')!.props;
    expect(props['data-sprite-reduced-motion']).toBe('true');
    expect(props['data-sprite-col']).toBe(0);
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    harness.rerender();
    expect(
      findElement(harness.getTree(), (el) => el.props['data-sdui-kind'] === 'sprite_sheet')!.props['data-sprite-col'],
    ).toBe(0);
    harness.unmount();
  });

  it('encodes RGBA alpha channel into compact HitBitmap and round-trips hitTestDecodedBitmap', () => {
    const rgba = new Uint8ClampedArray([
      255, 0, 0, 255,
      0, 0, 0, 0,
      0, 0, 0, 0,
      0, 255, 0, 200,
    ]);
    const payload = encodeAlphaHitBitmap(rgba, 2, 2);
    expect(payload.cols).toBe(2);
    expect(payload.rows).toBe(2);
    const decoded = decodeHitBitmap(payload);
    expect(decoded).not.toBeNull();
    expect(hitTestDecodedBitmap(decoded, 0.1, 0.1)).toBe(true);
    expect(hitTestDecodedBitmap(decoded, 0.9, 0.1)).toBe(false);
    expect(hitTestDecodedBitmap(decoded, 0.1, 0.9)).toBe(false);
    expect(hitTestDecodedBitmap(decoded, 0.9, 0.9)).toBe(true);
  });
});
