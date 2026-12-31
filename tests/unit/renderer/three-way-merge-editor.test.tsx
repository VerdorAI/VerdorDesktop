/**
 * `[Test]` 三栏合并冲突解决器、CM6 槽位偏移追踪与双栖传输/乐观锁闭环单测（`design/0103` · `spec/0003`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { normalizeGetFileDiffContentsResponse } from '@shared/types/workspace';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { ThreeWayMergeEditor } from '@/components/code-editor/diff';
import {
  buildInitialTrackedSlots,
  buildSlotReplacementChange,
  conflictSlotsField,
  countRemainingConflicts,
  createResultConflictSlotsExtension,
  initConflictSlotsEffect,
  markConflictSlotResolvedEffect,
  trackedSlotToLineRange,
} from '@/components/code-editor/diff/cm6/conflictSlots';
import { computeThreeWayMerge } from '@/components/code-editor/diff/engine/threeWayMerge';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';

describe('ThreeWayMergeEditor, ConflictSlots & Wave 3B/4 Store Contracts', () => {
  beforeEach(() => {
    useWorkspaceStore.getState().reset();
    resetVerdorClientForTests();
  });

  afterEach(() => {
    useWorkspaceStore.getState().reset();
    resetVerdorClientForTests();
  });

  it('tracks conflict slot offsets across manual edits above the slot and decrements conflicts on resolve', () => {
    const base = ['header', 'shared', 'conflict_base', 'footer'].join('\n');
    const ours = ['header', 'shared', 'conflict_ours', 'footer'].join('\n');
    const theirs = ['header', 'shared', 'conflict_theirs', 'footer'].join('\n');
    const model = computeThreeWayMerge(base, ours, theirs);
    expect(model.conflictCount).toBe(1);

    let state = EditorState.create({
      doc: model.resultLines.join('\n'),
      extensions: [createResultConflictSlotsExtension()],
    });
    const initialSlots = buildInitialTrackedSlots(state.doc, model);
    state = state.update({ effects: initConflictSlotsEffect.of(initialSlots) }).state;
    expect(countRemainingConflicts(state)).toBe(1);

    // 用户在冲突槽上方手工插入两行新代码，槽位位置应自动通过 tr.changes.mapPos 下移 2 行
    state = state.update({
      changes: { from: 0, to: 0, insert: '// injected-1\n// injected-2\n' },
    }).state;

    const tracked = state.field(conflictSlotsField);
    const conflictSlot = tracked.find((s) => s.kind === 'conflict')!;
    const shiftedLines = trackedSlotToLineRange(state.doc, conflictSlot);
    expect(shiftedLines.start).toBe(4); // 原第 2 行下移 2 行至第 4 行（0-based）

    // 选择保留双方变更（both）解决冲突
    const bothLines = [
      ...model.oursLines.slice(conflictSlot.ours.start, conflictSlot.ours.end),
      ...model.theirsLines.slice(conflictSlot.theirs.start, conflictSlot.theirs.end),
    ];
    const patch = buildSlotReplacementChange(state.doc, conflictSlot, bothLines);
    state = state.update({
      changes: { from: patch.from, to: patch.to, insert: patch.insert },
      effects: markConflictSlotResolvedEffect.of({
        id: conflictSlot.id,
        resolution: 'both',
        nextEmpty: patch.nextEmpty,
      }),
    }).state;

    expect(countRemainingConflicts(state)).toBe(0);
    expect(state.doc.toString()).toContain('conflict_ours\nconflict_theirs');
    expect(state.doc.toString()).toContain('// injected-1\n// injected-2\n');
  });

  it('renders ThreeWayMergeEditor with Ours(--diff-ours-*), Result, Theirs(--diff-add-*) and missing badges', () => {
    const htmlWithConflict = renderToStaticMarkup(
      <ThreeWayMergeEditor
        filePath="src/conflict.ts"
        baseContent={'a\nbase\nc'}
        oursContent={'a\nours\nc'}
        theirsContent={'a\ntheirs\nc'}
        onApplyResolved={() => {}}
      />,
    );
    expect(htmlWithConflict).toContain('data-slot="three-way-merge-editor"');
    expect(htmlWithConflict).toContain('data-remaining-conflicts="1"');
    expect(htmlWithConflict).toContain('var(--diff-ours-fg)');
    expect(htmlWithConflict).toContain('var(--diff-add-fg)');
    expect(htmlWithConflict).toContain('data-slot="merge-apply-and-stage-btn"');
    // 有未解决冲突时「保存并标记已解决」按钮禁用
    expect(htmlWithConflict).toMatch(/data-slot="merge-apply-and-stage-btn"[^>]*disabled/);

    // 无冲突 + UD 场景（theirsMissing = true）应展示缺失徽标且启用保存并标记已解决
    const htmlNoConflict = renderToStaticMarkup(
      <ThreeWayMergeEditor
        filePath="src/deleted-by-them.ts"
        baseContent={'only\n'}
        oursContent={'only\n'}
        theirsContent=""
        theirsMissing
        onApplyResolved={() => {}}
      />,
    );
    expect(htmlNoConflict).toContain('data-remaining-conflicts="0"');
    expect(htmlNoConflict).toContain('verdor-ribbon-diff-missing-badge');
  });

  it('normalizes Web ProtoJSON omitted zero fields and caches UNIMPLEMENTED per node without second RTT', async () => {
    const normalized = normalizeGetFileDiffContentsResponse({
      old_content: 'a\n',
      is_conflict: true,
      base_missing: true,
    });
    expect(normalized.oldContent).toBe('a\n');
    expect(normalized.newContent).toBe('');
    expect(normalized.isConflict).toBe(true);
    expect(normalized.baseMissing).toBe(true);
    expect(normalized.oursMissing).toBe(false);
    expect(normalized.truncated).toBe(false);
    expect(normalized.newSha256).toBe('');

    const getFileDiffContents = vi
      .fn()
      .mockRejectedValue(new Error('UNIMPLEMENTED: WorkspaceService.GetFileDiffContents'));
    setVerdorClientForTests({ getFileDiffContents } as unknown as VerdorClient);

    const first = await useWorkspaceStore.getState().loadFileDiffContents({
      workspaceRoot: '/repo/demo',
      relativePath: 'src/a.ts',
    });
    const second = await useWorkspaceStore.getState().loadFileDiffContents({
      workspaceRoot: '/repo/demo',
      relativePath: 'src/b.ts',
    });

    expect(first).toBeNull();
    expect(second).toBeNull();
    // 第二次命中节点级能力缓存，0 额外 RTT
    expect(getFileDiffContents).toHaveBeenCalledTimes(1);
  });

  it('guards writeWorkspaceFile against silent cache overwrite when Daemon returns res.conflict=true', async () => {
    const root = '/repo/conflict-guard';
    const rel = 'src/app.ts';
    const key = workspaceCacheKey(root, rel);

    useWorkspaceStore.setState({
      filePreviewCache: {
        [key]: {
          path: rel,
          textContent: 'disk v1',
          truncated: false,
          isBinary: false,
          detectedMime: 'text/plain; charset=utf-8',
          totalBytes: 7,
          sha256: 'sha-v1',
          fetchedUnixMs: Date.now(),
        },
      },
    });
    useWorkspaceStore.getState().updateFileDraft(root, rel, 'stale local edit', 'sha-v1', 'disk v1');

    const writeWorkspaceFile = vi.fn().mockResolvedValue({
      totalBytes: 0,
      sha256: '',
      modTimeUnixMs: '0',
      conflict: true,
      latestTextContent: 'disk v2 from external',
      latestSha256: 'sha-v2',
    });
    setVerdorClientForTests({ writeWorkspaceFile } as unknown as VerdorClient);

    await expect(
      useWorkspaceStore.getState().writeWorkspaceFile(root, rel, 'stale local edit', 'sha-v1'),
    ).rejects.toMatchObject({
      conflict: true,
      latestTextContent: 'disk v2 from external',
      latestSha256: 'sha-v2',
    });

    // filePreviewCache 绝未被陈旧本地修改覆盖，且草稿状态已标记为 conflict
    expect(useWorkspaceStore.getState().filePreviewCache[key]?.textContent).toBe('disk v1');
    expect(useWorkspaceStore.getState().fileDrafts[key]?.saveState).toBe('conflict');
    expect(useWorkspaceStore.getState().fileDrafts[key]?.latestRemoteSha256).toBe('sha-v2');
  });
});
