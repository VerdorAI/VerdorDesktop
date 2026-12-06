import { describe, expect, it } from 'vitest';
import type { HarnessInfo__Output } from '@shared/types/index';
import {
  buildHarnessComparisonMatrix,
  evaluateHarnessCapabilities,
  evaluateHarnessFeature,
} from '@/entities/harness/capabilities';
import { derivePetMoodFromAppState } from '@/stores/pet.store';

const BAMBOO_HARNESS: HarnessInfo__Output = {
  kind: 'HARNESS_KIND_BAMBOO',
  id: 'bamboo',
  displayName: 'Bamboo (幽篁原生)',
  available: true,
  version: '0.1.0',
  unavailableReason: '',
  protocol: 'native',
  capabilities: {
    supportsSteer: true,
    supportsFollowUp: true,
    supportsApprovalRewrite: true,
    supportsCheckpointUndo: true,
    usesCoreModelCatalog: true,
    supportsSessionResume: true,
    supportsStreaming: true,
    supportsToolApproval: true,
    supportsSkillIsolation: false,
    supportsMcpOverride: false,
    supportsSessionFork: true,
    supportsQueueControl: true,
    supportsStructuredUiPrompt: true,
  },
};

const CLAUDE_CODE_HARNESS: HarnessInfo__Output = {
  kind: 'HARNESS_KIND_CLAUDE_CODE',
  id: 'claude-code',
  displayName: 'Claude Code',
  available: true,
  version: '1.0.50',
  unavailableReason: '',
  protocol: 'cli-json',
  capabilities: {
    supportsSteer: false,
    supportsFollowUp: true,
    supportsApprovalRewrite: false,
    supportsCheckpointUndo: false,
    usesCoreModelCatalog: false,
    supportsSessionResume: true,
    supportsStreaming: true,
    supportsToolApproval: true,
    supportsSkillIsolation: false,
    supportsMcpOverride: false,
    supportsSessionFork: false,
    supportsQueueControl: false,
    supportsStructuredUiPrompt: false,
  },
};

const CODEX_HARNESS: HarnessInfo__Output = {
  kind: 'HARNESS_KIND_CODEX',
  id: 'codex',
  displayName: 'Codex',
  available: true,
  version: '0.24.0',
  unavailableReason: '',
  protocol: 'cli-json',
  capabilities: {
    supportsSteer: true,
    supportsFollowUp: true,
    supportsApprovalRewrite: false,
    supportsCheckpointUndo: false,
    usesCoreModelCatalog: false,
    supportsSessionResume: true,
    supportsStreaming: true,
    supportsToolApproval: true,
    supportsSkillIsolation: false,
    supportsMcpOverride: false,
    supportsSessionFork: false,
    supportsQueueControl: false,
    supportsStructuredUiPrompt: false,
  },
};

const PI_UNAVAILABLE_HARNESS: HarnessInfo__Output = {
  kind: 'HARNESS_KIND_PI',
  id: 'pi',
  displayName: 'Pi',
  available: false,
  version: '',
  unavailableReason: '未在 PATH 中找到 pi 可执行文件',
  protocol: 'acp',
  capabilities: {
    supportsSteer: true,
    supportsFollowUp: true,
    supportsApprovalRewrite: false,
    supportsCheckpointUndo: false,
    usesCoreModelCatalog: false,
    supportsSessionResume: false,
    supportsStreaming: true,
    supportsToolApproval: false,
    supportsSkillIsolation: false,
    supportsMcpOverride: false,
    supportsSessionFork: false,
    supportsQueueControl: false,
    supportsStructuredUiPrompt: false,
  },
};

describe('entities/harness/capabilities honest degradation & matrix', () => {
  it('marks Bamboo native harness as fully supported with zero degraded notices', () => {
    const summary = evaluateHarnessCapabilities(BAMBOO_HARNESS);
    expect(summary.available).toBe(true);
    expect(summary.degradedNotices).toHaveLength(0);
    expect(summary.features.checkpointUndo.supported).toBe(true);
    expect(summary.features.worktreeIsolation.supported).toBe(true);
    expect(summary.features.steer.supported).toBe(true);
    expect(summary.features.followUp.supported).toBe(true);
    expect(summary.features.slashCommands.supported).toBe(true);
    expect(summary.features.multimodal.supported).toBe(true);
  });

  it('produces honest degradation reasons for Claude Code unsupported features', () => {
    const summary = evaluateHarnessCapabilities(CLAUDE_CODE_HARNESS);
    expect(summary.features.checkpointUndo.supported).toBe(false);
    expect(summary.features.checkpointUndo.badge).toBe('degraded');
    expect(summary.features.checkpointUndo.reason).toContain('Claude Code');
    expect(summary.features.checkpointUndo.reason).toContain('/undo');

    expect(summary.features.steer.supported).toBe(false);
    expect(summary.features.steer.reason).toContain('Steer');

    expect(summary.features.followUp.supported).toBe(true);
    expect(summary.features.worktreeIsolation.supported).toBe(true);
    expect(summary.features.multimodal.supported).toBe(true);
    expect(summary.features.slashCommands.supported).toBe(true);
  });

  it('evaluates Codex and raw HarnessCapabilities__Output accurately', () => {
    const codexUndo = evaluateHarnessFeature(CODEX_HARNESS, 'checkpointUndo');
    expect(codexUndo.supported).toBe(false);
    expect(codexUndo.badge).toBe('degraded');

    const codexSteer = evaluateHarnessFeature(CODEX_HARNESS, 'steer');
    expect(codexSteer.supported).toBe(true);

    const codexMultimodal = evaluateHarnessFeature(CODEX_HARNESS, 'multimodal');
    expect(codexMultimodal.supported).toBe(false);

    // 验证直接传入原始能力位图（无外层 HarnessInfo 元信息）的评估回退行为
    const rawEval = evaluateHarnessFeature(
      {
        supportsSteer: false,
        supportsFollowUp: false,
        supportsApprovalRewrite: false,
        supportsCheckpointUndo: false,
        usesCoreModelCatalog: false,
        supportsSessionResume: false,
        supportsStreaming: true,
        supportsToolApproval: true,
        supportsSkillIsolation: false,
        supportsMcpOverride: false,
        supportsSessionFork: false,
        supportsQueueControl: false,
        supportsStructuredUiPrompt: false,
      },
      'followUp',
    );
    expect(rawEval.supported).toBe(false);
    expect(rawEval.reason).toContain('FollowUp');
  });

  it('marks unavailable Pi harness features as unavailable with install reason', () => {
    const summary = evaluateHarnessCapabilities(PI_UNAVAILABLE_HARNESS);
    expect(summary.available).toBe(false);
    expect(summary.unavailableReason).toContain('PATH');
    expect(summary.features.checkpointUndo.badge).toBe('unavailable');
    expect(summary.features.checkpointUndo.reason).toContain('未在 PATH 中找到 pi 可执行文件');
  });

  it('builds a complete comparison matrix across Bamboo, Claude Code, Codex, and Pi', () => {
    const matrix = buildHarnessComparisonMatrix([
      BAMBOO_HARNESS,
      CLAUDE_CODE_HARNESS,
      CODEX_HARNESS,
      PI_UNAVAILABLE_HARNESS,
    ]);

    expect(matrix.harnesses).toHaveLength(4);
    expect(matrix.rows.length).toBe(12);

    const undoRow = matrix.rows.find((r) => r.feature === 'checkpointUndo');
    expect(undoRow?.cells.map((c) => c.supported)).toEqual([true, false, false, false]);

    const steerRow = matrix.rows.find((r) => r.feature === 'steer');
    expect(steerRow?.cells.map((c) => c.supported)).toEqual([true, false, true, false]);
  });
});

describe('stores/pet 6-state event-driven mood machine', () => {
  it('derives all 6 moods with strict priority: approval_needed > error > thinking/running > listening > idle', () => {
    expect(
      derivePetMoodFromAppState({
        connectionStatus: 'connected',
        connectionError: null,
        hasActiveSession: true,
        pendingApprovalCount: 1,
        turnStatus: 'TURN_STATUS_FAILED',
        hasRunningTool: true,
        sessionError: 'boom',
      }),
    ).toBe('approval_needed');

    expect(
      derivePetMoodFromAppState({
        connectionStatus: 'error',
        connectionError: 'network down',
        hasActiveSession: false,
        pendingApprovalCount: 0,
        turnStatus: 'TURN_STATUS_UNSPECIFIED',
        hasRunningTool: false,
        sessionError: null,
      }),
    ).toBe('error');

    expect(
      derivePetMoodFromAppState({
        connectionStatus: 'connected',
        connectionError: null,
        hasActiveSession: true,
        pendingApprovalCount: 0,
        turnStatus: 'TURN_STATUS_RUNNING',
        lastItemKind: 'thinking',
        hasRunningTool: false,
        sessionError: null,
      }),
    ).toBe('thinking');

    expect(
      derivePetMoodFromAppState({
        connectionStatus: 'connected',
        connectionError: null,
        hasActiveSession: true,
        pendingApprovalCount: 0,
        turnStatus: 'TURN_STATUS_RUNNING',
        lastItemKind: 'assistant',
        hasRunningTool: true,
        sessionError: null,
      }),
    ).toBe('running');

    expect(
      derivePetMoodFromAppState({
        connectionStatus: 'connected',
        connectionError: null,
        hasActiveSession: true,
        pendingApprovalCount: 0,
        turnStatus: 'TURN_STATUS_COMPLETED',
        hasRunningTool: false,
        sessionError: null,
        composerFocused: true,
      }),
    ).toBe('listening');

    expect(
      derivePetMoodFromAppState({
        connectionStatus: 'connected',
        connectionError: null,
        hasActiveSession: false,
        pendingApprovalCount: 0,
        turnStatus: 'TURN_STATUS_COMPLETED',
        hasRunningTool: false,
        sessionError: null,
        composerFocused: false,
      }),
    ).toBe('idle');
  });
});
