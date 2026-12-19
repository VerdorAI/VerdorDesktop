import { describe, expect, it } from 'vitest';
import {
  PLATFORM_CAPABILITY_FEATURES,
  formatPlatformCapabilityLabel,
  resolveSupportedPlatformCapabilityFeatures,
} from '@/features/settings/components/modelProviderUtils';
import { normalizeConnectSessionSnapshot } from '@/platform/web/service-rpc';

describe('平台内置高阶能力 8 格配置与面向用户 SOP 文案（design/0067 · spec/0007）', () => {
  it('权威清单包含 8 项对称能力（新增下一步推荐），且所有文案绝不暴露底层合并/请求机制', () => {
    expect(PLATFORM_CAPABILITY_FEATURES).toHaveLength(8);
    expect(PLATFORM_CAPABILITY_FEATURES.map((f) => f.key)).toEqual([
      'auto_title',
      'session_recap',
      'next_action_suggestions',
      'auto_tag',
      'context_summary',
      'commit_assist',
      'project_rename',
      'project_description',
    ]);

    const forbiddenTerms = ['合并请求', '单次合并', '节省调用', 'Prompt', 'JSON', 'Token 开销'];
    for (const item of PLATFORM_CAPABILITY_FEATURES) {
      const combined = `${item.label} ${item.description}`;
      for (const bad of forbiddenTerms) {
        expect(combined).not.toContain(bad);
      }
    }

    expect(formatPlatformCapabilityLabel('next_action_suggestions')).toBe('下一步推荐');
    expect(formatPlatformCapabilityLabel('post_turn_bundle')).toBe('对话整理');
    expect(formatPlatformCapabilityLabel('post_turn_bundle')).not.toContain('合并');
  });

  it('按服务端自省清单精确裁剪展示项，兼容旧版 7 项与更早期守护进程', () => {
    const all8 = resolveSupportedPlatformCapabilityFeatures({
      supportedPlatformCapabilities: [
        'auto_title',
        'session_recap',
        'next_action_suggestions',
        'auto_tag',
        'context_summary',
        'commit_assist',
        'project_rename',
        'project_description',
      ],
      bambooAssistanceSupported: true,
    });
    expect(all8).toHaveLength(8);

    const legacy7 = resolveSupportedPlatformCapabilityFeatures({
      supportedPlatformCapabilities: [
        'auto_title',
        'session_recap',
        'auto_tag',
        'context_summary',
        'commit_assist',
        'project_rename',
        'project_description',
      ],
      bambooAssistanceSupported: true,
    });
    expect(legacy7).toHaveLength(7);
    expect(legacy7.some((item) => item.key === 'next_action_suggestions')).toBe(false);
  });

  it('Connect-Web 快照归一化兼容 camelCase 与 snake_case 的 next_actions 与 applied_tag_changes', () => {
    const snap = normalizeConnectSessionSnapshot({
      recap: {
        throughTurnId: 'turn-8',
        throughSeq: '88',
        generatedUnixMs: '1734500000000',
        partial: false,
        done: ['已完成优化'],
        next: [],
        blockers: [],
        next_actions: ['继续补充测试'],
        applied_tag_changes: [
          {
            tag_id: 'tag-1',
            name: '进阶优化',
            icon: 'sparkles',
            color_token: 'bamboo',
            action: 'add',
            reason: '命中优化主题',
          },
        ],
      } as never,
    });
    expect(snap.recap?.nextActions).toEqual(['继续补充测试']);
    expect(snap.recap?.appliedTagChanges).toEqual([
      {
        tagId: 'tag-1',
        name: '进阶优化',
        icon: 'sparkles',
        colorToken: 'bamboo',
        action: 'add',
        reason: '命中优化主题',
      },
    ]);
  });
});
