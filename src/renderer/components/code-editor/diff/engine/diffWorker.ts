/**
 * `[Renderer]` 独立 ESM Diff 计算 Web Worker 入口（`design/0103`）。
 *
 * @remarks
 * 承载总文本 `> 128 KiB` 的大文件行级 Myers、词级高亮与 `diff3` 三向合并计算，
 * 经 `vite.config.mts` `worker: { format: 'es' }` 产出同源独立模块，严格兼容 `index.html`
 * `worker-src 'self' blob:;` CSP（严禁 `?worker&inline`）。
 */

import type { DiffComputedModel, DiffLayoutMode, LineRange, Merge3Model } from '../types';
import { buildDiffComputedModel } from './knotMap';
import { computeThreeWayMerge } from './threeWayMerge';

// ==============================
// 导出 Worker 消息协议类型
// ==============================

export type DiffWorkerRequest =
  | {
      readonly kind: 'diff';
      readonly requestId: number;
      readonly oldText: string;
      readonly newText: string;
      readonly layoutMode: DiffLayoutMode;
      readonly collapseUnchanged: boolean;
      readonly expandedGaps: readonly number[];
      readonly pinnedRightRanges: readonly LineRange[];
      readonly oldMissing?: boolean;
      readonly newMissing?: boolean;
    }
  | {
      readonly kind: 'merge3';
      readonly requestId: number;
      readonly baseText: string;
      readonly oursText: string;
      readonly theirsText: string;
      readonly baseMissing?: boolean;
      readonly oursMissing?: boolean;
      readonly theirsMissing?: boolean;
    };

export type DiffWorkerResponse =
  | {
      readonly kind: 'diff';
      readonly requestId: number;
      readonly model: DiffComputedModel;
    }
  | {
      readonly kind: 'merge3';
      readonly requestId: number;
      readonly model: Merge3Model;
    }
  | {
      readonly kind: 'error';
      readonly requestId: number;
      readonly message: string;
    };

// ==============================
// Worker 监听分发循环
// ==============================

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<DiffWorkerRequest>) => void) | null;
  postMessage: (message: DiffWorkerResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<DiffWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.kind === 'diff') {
      const model = buildDiffComputedModel(req.oldText, req.newText, {
        layoutMode: req.layoutMode,
        collapseUnchanged: req.collapseUnchanged,
        expandedGaps: new Set(req.expandedGaps),
        pinnedRightRanges: req.pinnedRightRanges,
        oldMissing: req.oldMissing,
        newMissing: req.newMissing,
      });
      workerScope.postMessage({ kind: 'diff', requestId: req.requestId, model });
      return;
    }
    const model = computeThreeWayMerge(req.baseText, req.oursText, req.theirsText, {
      baseMissing: req.baseMissing,
      oursMissing: req.oursMissing,
      theirsMissing: req.theirsMissing,
    });
    workerScope.postMessage({ kind: 'merge3', requestId: req.requestId, model });
  } catch (err) {
    workerScope.postMessage({
      kind: 'error',
      requestId: req.requestId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
