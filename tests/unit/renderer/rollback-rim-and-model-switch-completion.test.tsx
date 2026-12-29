/**
 * @vitest-environment node
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { describe, expect, it } from 'vitest';
import type { SessionServerFrame__Output } from '@shared/types/index';
import { applySessionFrame } from '@/entities/timeline/reducer';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import {
  DOCKED_RIM_PRIORITY,
  isFloatingRimGlassSurfaceActive,
  resolveDockedRimLayers,
  type ComposerDockedRimConfig,
} from '@/features/composer/ComposerDockedRim';
import {
  classifyModelSwitchAck,
  doesAuthoritativeConfigOptionMatch,
  evaluateModelSwitchProgress,
  type ActiveModelSwitchTracker,
} from '@/features/composer/ModelSwitchRimContent';
import type { SessionConfigOption } from '@/features/composer/providerCatalog';

function makeRuntimeFrame(
  revision: string,
  harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE' | 'HARNESS_RUNTIME_STATE_REOPENING' | 'HARNESS_RUNTIME_STATE_DORMANT',
  modeSwitchPending = false,
): SessionServerFrame__Output {
  return {
    sessionId: 'sess-switch',
    seq: '0',
    timestampUnixMs: String(Date.now()),
    turnId: '',
    event: 'runtimeStateChanged',
    runtimeStateChanged: {
      runtimeState: {
        revision,
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_IDLE',
        waitingForDecision: false,
        waitingDecisionTurnId: '',
        harnessState,
        modeSwitchPending,
        workspaceSyncPending: false,
        interruptPending: false,
        approvalExecutions: [],
        turnEndArchivePending: false,
        turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
        promptSuggestion: '',
        promptSuggestionTurnId: '',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE',
        lastMainActivityUnixMs: '0',
      },
    },
  } as unknown as SessionServerFrame__Output;
}

const SAMPLE_OPTIONS: SessionConfigOption[] = [
  {
    id: 'model',
    name: '模型',
    category: 'model',
    kind: 'select',
    currentValue: 'google::gemini-neon',
    choices: [
      { value: 'google::gemini-neon', label: 'Gemini Neon' },
      { value: 'google::gemini-carbon', label: 'Gemini Carbon' },
    ],
  },
  {
    id: 'thought_level',
    name: '思考深度',
    category: 'thought_level',
    kind: 'select',
    currentValue: 'medium',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
  },
];

describe('撤回恢复条统一收编 Rim + 模型/Effort 切换实际生效后才允许消失 Rim', () => {
  it('ROLLBACK_REDO 收归唯一 ComposerDockedRim 壳体，单显实底、并发按优先级堆叠，且不再挂在 topDockSlot', () => {
    const redoRim: ComposerDockedRimConfig = {
      key: 'rollback-redo:s1',
      priority: DOCKED_RIM_PRIORITY.ROLLBACK_REDO,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      compact: true,
      dataSlot: 'rollback-redo-bar',
      content: <span>redo</span>,
    };
    const modelRim: ComposerDockedRimConfig = {
      key: 'model-switch:s1',
      priority: DOCKED_RIM_PRIORITY.MODEL_SWITCH,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      compact: true,
      content: <span>model</span>,
    };

    const solo = resolveDockedRimLayers([redoRim]);
    expect(solo.dockedItems).toHaveLength(0);
    expect(solo.floatingItems).toHaveLength(1);
    expect(solo.floatingItems[0]?.dataSlot).toBe('rollback-redo-bar');
    expect(isFloatingRimGlassSurfaceActive(solo.floatingItems)).toBe(false);

    const stacked = resolveDockedRimLayers([modelRim, redoRim]);
    expect(stacked.floatingItems.map((i) => i.key)).toEqual([
      'rollback-redo:s1',
      'model-switch:s1',
    ]);
    expect(isFloatingRimGlassSurfaceActive(stacked.floatingItems)).toBe(true);

    const pageSource = readFileSync(
      resolve(process.cwd(), 'src/renderer/features/chat-timeline/SessionChatPage.tsx'),
      'utf8',
    );
    const topDockStart = pageSource.indexOf('const combinedTopDockSlot =');
    const rimsStart = pageSource.indexOf('const composerDockedRims =');
    expect(topDockStart).toBeGreaterThan(-1);
    expect(rimsStart).toBeGreaterThan(topDockStart);
    expect(pageSource.slice(topDockStart, rimsStart)).not.toContain('rollback-redo-bar');
    expect(pageSource.slice(rimsStart)).toContain('DOCKED_RIM_PRIORITY.ROLLBACK_REDO');
    expect(pageSource.slice(rimsStart)).toContain("dataSlot: 'rollback-redo-bar'");
  });

  it('applySessionFrame 仅在真正离开 REOPENING 时递增 reopenCompletedSeq（支持 16ms 批折叠且免疫 pending 抖动）', () => {
    let view = createEmptySessionViewState();
    view = applySessionFrame(view, makeRuntimeFrame('1', 'HARNESS_RUNTIME_STATE_ACTIVE', false));
    expect(view.reopenCompletedSeq ?? 0).toBe(0);

    // 仅 modeSwitchPending 抖动而未进 REOPENING，绝不误判为重启完成
    view = applySessionFrame(view, makeRuntimeFrame('2', 'HARNESS_RUNTIME_STATE_ACTIVE', true));
    view = applySessionFrame(view, makeRuntimeFrame('3', 'HARNESS_RUNTIME_STATE_ACTIVE', false));
    expect(view.reopenCompletedSeq ?? 0).toBe(0);

    // 同批连到 REOPENING -> ACTIVE：单调递增 +1
    view = applySessionFrame(view, makeRuntimeFrame('4', 'HARNESS_RUNTIME_STATE_REOPENING', false));
    expect(view.reopenCompletedSeq ?? 0).toBe(0);
    view = applySessionFrame(view, makeRuntimeFrame('5', 'HARNESS_RUNTIME_STATE_ACTIVE', false));
    expect(view.reopenCompletedSeq).toBe(1);
  });

  it('异步重启与工具安全边界挂起必须等到真实离开 REOPENING 且权威配置匹配后才允许进入 applied', () => {
    expect(classifyModelSwitchAck('model switch scheduled at tool boundary')).toBe('boundary_pending');
    expect(classifyModelSwitchAck('effort switch scheduled')).toBe('async_reopen');
    expect(classifyModelSwitchAck('effort switch rescheduled')).toBe('async_reopen');
    expect(classifyModelSwitchAck('model switched and turn resumed')).toBe('async_reopen');
    expect(classifyModelSwitchAck('config option updated')).toBe('immediate');

    const optimisticOptions: SessionConfigOption[] = [
      { ...SAMPLE_OPTIONS[0]!, currentValue: 'google::gemini-carbon' },
      SAMPLE_OPTIONS[1]!,
    ];
    const tracker: ActiveModelSwitchTracker = {
      sessionId: 'sess-switch',
      kind: 'model',
      optionId: 'model',
      category: 'model',
      targetValue: 'google::gemini-carbon',
      targetLabel: 'Gemini Carbon',
      stage: 'await_reopen',
      ackKind: 'boundary_pending',
      reopenSeqAtStart: 1,
      appliesNext: false,
    };

    // 1. Daemon 重启前乐观落库已让 configOptions 变为新值，但重启尚未完成 -> 严禁提前进入 applied
    expect(
      evaluateModelSwitchProgress({
        tracker,
        runtimeHarnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
        isRuntimeSwitchPending: true,
        serverReopenCompletedSeq: 1,
        sessionConfigOptions: optimisticOptions,
      }),
    ).toBe('keep_pending');

    // 2. 到达工具边界进入 REOPENING -> 保持 switching，不消失
    expect(
      evaluateModelSwitchProgress({
        tracker,
        runtimeHarnessState: 'HARNESS_RUNTIME_STATE_REOPENING',
        isRuntimeSwitchPending: false,
        serverReopenCompletedSeq: 1,
        sessionConfigOptions: optimisticOptions,
      }),
    ).toBe('keep_switching');

    // 3. 重启完成（reopenCompletedSeq 递增至 2）但落回 DORMANT -> 判 error，绝不假装切完
    expect(
      evaluateModelSwitchProgress({
        tracker,
        runtimeHarnessState: 'HARNESS_RUNTIME_STATE_DORMANT',
        isRuntimeSwitchPending: false,
        serverReopenCompletedSeq: 2,
        sessionConfigOptions: SAMPLE_OPTIONS,
      }),
    ).toBe('error');

    // 4. 重启完成且回到 ACTIVE，但权威配置被引擎回滚为旧值 -> 判 error
    expect(
      evaluateModelSwitchProgress({
        tracker,
        runtimeHarnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
        isRuntimeSwitchPending: false,
        serverReopenCompletedSeq: 2,
        sessionConfigOptions: SAMPLE_OPTIONS,
      }),
    ).toBe('error');

    // 5. 重启完成回到 ACTIVE 且权威配置匹配目标值 -> 允许进入 applied 并倒计时消失
    expect(
      evaluateModelSwitchProgress({
        tracker,
        runtimeHarnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
        isRuntimeSwitchPending: false,
        serverReopenCompletedSeq: 2,
        sessionConfigOptions: optimisticOptions,
      }),
    ).toBe('applied');
  });

  it('同步热切 Effort / Model 须等到服务端权威 configOptions / sessionSummary 实际同步后才翻为 applied', () => {
    const effortTracker: ActiveModelSwitchTracker = {
      sessionId: 'sess-switch',
      kind: 'effort',
      optionId: 'thought_level',
      category: 'thought_level',
      targetValue: 'high',
      targetLabel: 'High',
      stage: 'await_authoritative',
      ackKind: 'immediate',
      reopenSeqAtStart: 0,
      appliesNext: false,
    };

    // ACK 已回，但流帧尚未更新（仍是 medium）-> 继续保持 switching，不提前消失
    expect(
      evaluateModelSwitchProgress({
        tracker: effortTracker,
        runtimeHarnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
        isRuntimeSwitchPending: false,
        serverReopenCompletedSeq: 0,
        sessionConfigOptions: SAMPLE_OPTIONS,
      }),
    ).toBe('keep_switching');

    // 权威配置已实际更新为 high -> 允许进入 applied
    const updatedEffortOptions: SessionConfigOption[] = [
      SAMPLE_OPTIONS[0]!,
      { ...SAMPLE_OPTIONS[1]!, currentValue: 'high' },
    ];
    expect(
      evaluateModelSwitchProgress({
        tracker: effortTracker,
        runtimeHarnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
        isRuntimeSwitchPending: false,
        serverReopenCompletedSeq: 0,
        sessionConfigOptions: updatedEffortOptions,
      }),
    ).toBe('applied');

    // 复合模型 provider::modelId 与无前缀 modelId / sessionSummary 绑定准确对齐
    expect(
      doesAuthoritativeConfigOptionMatch(
        [],
        'model',
        'model',
        'google::gemini-carbon',
        { modelProvider: 'google', modelId: 'gemini-carbon' },
      ),
    ).toBe('matched');
    expect(
      doesAuthoritativeConfigOptionMatch(
        [],
        'model',
        'model',
        'google::gemini-carbon',
        { modelProvider: 'google', modelId: 'gemini-neon' },
      ),
    ).toBe('mismatched');

    // 源码守卫：杜绝 1200ms 臆测早退与发起瞬间清空 reopenCategoriesBySession
    const composerSource = readFileSync(
      resolve(process.cwd(), 'src/renderer/features/composer/ComposerBar.tsx'),
      'utf8',
    );
    expect(composerSource).not.toContain('scheduleSafetyResolve(1200)');
    expect(composerSource).toContain('if (wasReopening && !isHarnessModeReopening)');
  });
});
