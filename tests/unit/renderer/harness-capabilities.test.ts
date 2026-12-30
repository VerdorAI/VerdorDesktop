import { describe, expect, it } from 'vitest';
import { normalizeHarnessInfo, type HarnessInfo__Output } from '@shared/types/index';
import {
  buildHarnessComparisonMatrix,
  evaluateHarnessCapabilities,
  evaluateHarnessFeature,
} from '@/entities/harness/capabilities';
import { buildProviderCatalog } from '@/features/composer/providerCatalog';

const BAMBOO_HARNESS: HarnessInfo__Output = normalizeHarnessInfo({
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
    supportsConversationRollback: false,
  },
});

const CLAUDE_CODE_HARNESS: HarnessInfo__Output = normalizeHarnessInfo({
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
    supportsConversationRollback: false,
  },
});

const CODEX_HARNESS: HarnessInfo__Output = normalizeHarnessInfo({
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
    supportsConversationRollback: false,
  },
});

const PI_UNAVAILABLE_HARNESS: HarnessInfo__Output = normalizeHarnessInfo({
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
    supportsConversationRollback: false,
  },
});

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
    expect(codexMultimodal.supported).toBe(true);

    // 验证直接传入原始能力位图（无外层 HarnessInfo 元信息）的评估回退行为
    const rawEval = evaluateHarnessFeature(
      {
        daemonFollowUp: false,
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
        supportsConversationRollback: false,
        supportsCrossProviderContinuation: false,
        supportsNativeModelSwitch: false,
        steerCapability: 'STEER_CAPABILITY_FOLLOW_UP_ONLY',
        promptImageCapability: 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED',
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

  it('recognizes Codex multimodal image support and aligns Claude Code / Codex catalog defaults', () => {
    const codexMultimodal = evaluateHarnessFeature(CODEX_HARNESS, 'multimodal');
    expect(codexMultimodal.supported).toBe(true);
    expect(codexMultimodal.badge).toBe('supported');

    const claudeStub = normalizeHarnessInfo({
      kind: 'HARNESS_KIND_CLAUDE_CODE',
      id: 'claude-code',
      displayName: 'Claude Code',
      available: true,
      protocol: 'stream-json',
    });
    claudeStub.capabilities = null;
    const codexStub = normalizeHarnessInfo({
      kind: 'HARNESS_KIND_CODEX',
      id: 'codex',
      displayName: 'Codex',
      available: true,
      protocol: 'app-server',
    });
    codexStub.capabilities = null;

    const catalog = buildProviderCatalog([claudeStub, codexStub]);
    const claudeEntry = catalog.find((p) => p.providerId === 'claude-code');
    const codexEntry = catalog.find((p) => p.providerId === 'codex');

    for (const entry of [claudeEntry, codexEntry]) {
      expect(entry).toBeDefined();
      expect(entry?.capabilities.supportsSessionResume).toBe(true);
      expect(entry?.capabilities.supportsSessionFork).toBe(true);
      expect(entry?.capabilities.supportsSkillIsolation).toBe(true);
      expect(entry?.capabilities.supportsMcpOverride).toBe(true);
      expect(entry?.capabilities.supportsConversationRollback).toBe(true);
    }
    expect(claudeEntry?.capabilities.supportsSteer).toBe(false);
    expect(codexEntry?.capabilities.supportsSteer).toBe(true);
  });
});
