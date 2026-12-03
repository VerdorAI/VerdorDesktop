/**
 * `[Renderer]` 会话项目树分组纯选择器与 20ms 流式帧合流批处理器辅助模块。
 */

import type {
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  createRendererStreamBatcher,
  type RendererStreamBatcher,
} from '@/entities/timeline/index';
import { extractProjectName } from '@/lib/format';
import type { ProjectSessionGroup } from './types';

// ==============================
// 导出纯选择器与测试复位工具
// ==============================

/**
 * 将平铺的会话列表按 `workspaceRoot` 聚合为左侧边栏「项目 → 对话」树形分组（`design/0006 §3.1`）。
 *
 * @remarks
 * - `workspaceRoot` 为空串或仅含空白字符的会话统一归入 `'未绑定工作区'` 分组；
 * - 每个分组内部先按 `updatedUnixMs || createdUnixMs` 降序排列，各项目分组之间再按组内最新活跃时间降序排列；
 * - 汇总每组内的 `pendingApprovalCount` 供项目行徽标展示。
 *
 * @param sessions - 守护进程返回的原始会话摘要列表
 * @param pendingApprovalBySession - 各会话 ID 对应的待审批计数映射表
 * @returns 按项目最近活跃时间降序排列的分组列表
 */
export function groupSessionsByProject(
  sessions: readonly SessionSummary__Output[],
  pendingApprovalBySession: Readonly<Record<string, number>> = {},
): ProjectSessionGroup[] {
  const byRoot = new Map<string, SessionSummary__Output[]>();

  for (const session of sessions) {
    const key = (session.workspaceRoot || '').trim() || '__unassigned__';
    let list = byRoot.get(key);
    if (!list) {
      list = [];
      byRoot.set(key, list);
    }
    list.push(session);
  }

  const groups: ProjectSessionGroup[] = [];
  for (const [workspaceRoot, groupSessions] of byRoot.entries()) {
    const sorted = [...groupSessions].sort((a, b) => {
      const ta = Number.parseInt(a.updatedUnixMs || a.createdUnixMs || '0', 10) || 0;
      const tb = Number.parseInt(b.updatedUnixMs || b.createdUnixMs || '0', 10) || 0;
      return tb - ta;
    });

    let pendingApprovalCount = 0;
    let latestUpdatedUnixMs = 0;
    for (const s of sorted) {
      pendingApprovalCount += pendingApprovalBySession[s.sessionId] ?? 0;
      const ts = Number.parseInt(s.updatedUnixMs || s.createdUnixMs || '0', 10) || 0;
      if (ts > latestUpdatedUnixMs) latestUpdatedUnixMs = ts;
    }

    groups.push({
      workspaceRoot: workspaceRoot === '__unassigned__' ? '' : workspaceRoot,
      projectName:
        workspaceRoot === '__unassigned__'
          ? '未绑定工作区'
          : extractProjectName(workspaceRoot),
      sessions: sorted,
      sessionCount: sorted.length,
      pendingApprovalCount,
      latestUpdatedUnixMs,
    });
  }

  return groups.sort((a, b) => b.latestUpdatedUnixMs - a.latestUpdatedUnixMs);
}

/**
 * 销毁并清空当前会话流式帧批处理器实例及挂起定时器，供单元测试清理或 Store 重置时调用。
 */
export function resetSessionBatcherForTests(): void {
  if (sessionFrameBatcher) {
    sessionFrameBatcher.dispose();
    sessionFrameBatcher = null;
  }
}

// ==============================
// 内部帧批处理队列管理
// ==============================

// 全局单例流式批处理器（20ms 窗口合流），避免高频渲染帧抖动。
let sessionFrameBatcher: RendererStreamBatcher | null = null;

/**
 * 获取或懒初始化 20ms 窗口的会话流式帧合流批处理器。
 *
 * @internal
 */
export function getOrCreateSessionBatcher(
  applyFn: (frames: readonly SessionServerFrame__Output[]) => void,
): RendererStreamBatcher {
  if (!sessionFrameBatcher) {
    sessionFrameBatcher = createRendererStreamBatcher({
      windowMs: 20,
      onFlush: (frames) => {
        applyFn(frames);
      },
    });
  }
  return sessionFrameBatcher;
}

/**
 * 立即冲刷当前挂起的流式帧队列（若尚未初始化则安全空操作）。
 *
 * @internal
 */
export function flushSessionBatcher(): void {
  sessionFrameBatcher?.flush();
}
