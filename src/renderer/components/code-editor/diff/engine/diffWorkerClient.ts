/**
 * `[Renderer]` Diff 计算调度客户端（热路径主线程 `< 4ms` + 大文本 `> 128 KiB` ESM Worker 异步卸载）。
 *
 * @remarks
 * - 当运行环境不支持 `Worker`（SSR / Vitest JSDOM / 受限沙箱）或 Worker 初始化失败时，
 *   自动降级至主线程并收紧步数预算至 {@link MAIN_THREAD_FALLBACK_MAX_WORK}，保障 `< 30ms` 必收敛；
 * - 内置单调递增 `requestId`，调用方按最新序号防乱序回写。
 */

import type { DiffComputedModel, DiffLayoutMode, LineRange, Merge3Model } from '../types';
import type { DiffWorkerRequest, DiffWorkerResponse } from './diffWorker';
import { buildDiffComputedModel } from './knotMap';
import { MAIN_THREAD_FALLBACK_MAX_WORK } from './myersDiff';
import { computeThreeWayMerge } from './threeWayMerge';

// ==============================
// 导出卸载阈值与客户端调度接口
// ==============================

/** 双/三侧总字符长度超过该阈值（128 KiB）时卸载至独立 ESM Worker 异步计算。 */
export const DIFF_WORKER_OFFLOAD_BYTES = 128 * 1024;

export interface AsyncDiffComputeInput {
  readonly oldText: string;
  readonly newText: string;
  readonly layoutMode: DiffLayoutMode;
  readonly collapseUnchanged: boolean;
  readonly expandedGaps: ReadonlySet<number>;
  readonly pinnedRightRanges: readonly LineRange[];
  readonly oldMissing?: boolean;
  readonly newMissing?: boolean;
}

export interface AsyncMerge3ComputeInput {
  readonly baseText: string;
  readonly oursText: string;
  readonly theirsText: string;
  readonly baseMissing?: boolean;
  readonly oursMissing?: boolean;
  readonly theirsMissing?: boolean;
}

/**
 * 智能调度双栏差异计算：小文本走主线程零延迟同步返回，大文本走 ESM Worker 异步返回。
 */
export function computeDiffSmart(input: AsyncDiffComputeInput): Promise<DiffComputedModel> {
  const totalLen = input.oldText.length + input.newText.length;
  if (totalLen <= DIFF_WORKER_OFFLOAD_BYTES) {
    return Promise.resolve(buildDiffComputedModel(input.oldText, input.newText, input));
  }

  const worker = getSharedWorker();
  if (!worker) {
    return Promise.resolve(
      buildDiffComputedModel(input.oldText, input.newText, {
        ...input,
        maxWork: MAIN_THREAD_FALLBACK_MAX_WORK,
      }),
    );
  }

  return postWorkerRequest<DiffComputedModel>(worker, (requestId) => ({
    kind: 'diff',
    requestId,
    oldText: input.oldText,
    newText: input.newText,
    layoutMode: input.layoutMode,
    collapseUnchanged: input.collapseUnchanged,
    expandedGaps: [...input.expandedGaps],
    pinnedRightRanges: input.pinnedRightRanges,
    oldMissing: input.oldMissing,
    newMissing: input.newMissing,
  })).catch(() =>
    buildDiffComputedModel(input.oldText, input.newText, {
      ...input,
      maxWork: MAIN_THREAD_FALLBACK_MAX_WORK,
    }),
  );
}

/**
 * 智能调度三向合并（`diff3`）计算：小文本同步，大文本异步走 ESM Worker。
 */
export function computeMerge3Smart(input: AsyncMerge3ComputeInput): Promise<Merge3Model> {
  const totalLen = input.baseText.length + input.oursText.length + input.theirsText.length;
  if (totalLen <= DIFF_WORKER_OFFLOAD_BYTES) {
    return Promise.resolve(
      computeThreeWayMerge(input.baseText, input.oursText, input.theirsText, input),
    );
  }

  const worker = getSharedWorker();
  if (!worker) {
    return Promise.resolve(
      computeThreeWayMerge(input.baseText, input.oursText, input.theirsText, {
        ...input,
        maxWork: MAIN_THREAD_FALLBACK_MAX_WORK,
      }),
    );
  }

  return postWorkerRequest<Merge3Model>(worker, (requestId) => ({
    kind: 'merge3',
    requestId,
    baseText: input.baseText,
    oursText: input.oursText,
    theirsText: input.theirsText,
    baseMissing: input.baseMissing,
    oursMissing: input.oursMissing,
    theirsMissing: input.theirsMissing,
  })).catch(() =>
    computeThreeWayMerge(input.baseText, input.oursText, input.theirsText, {
      ...input,
      maxWork: MAIN_THREAD_FALLBACK_MAX_WORK,
    }),
  );
}

// ==============================
// 私有 Worker 单例管理
// ==============================

interface PendingEntry {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

let sharedWorker: Worker | null = null;
let workerUnavailable = false;
let nextRequestId = 1;
const pendingMap = new Map<number, PendingEntry>();

function getSharedWorker(): Worker | null {
  if (workerUnavailable || typeof Worker === 'undefined') return null;
  if (sharedWorker) return sharedWorker;

  try {
    const worker = new Worker(new URL('./diffWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<DiffWorkerResponse>) => {
      const msg = event.data;
      const entry = pendingMap.get(msg.requestId);
      if (!entry) return;
      pendingMap.delete(msg.requestId);
      if (msg.kind === 'error') {
        entry.reject(new Error(msg.message));
      } else {
        entry.resolve(msg.model);
      }
    };
    worker.onerror = () => {
      workerUnavailable = true;
      sharedWorker = null;
      for (const [, entry] of pendingMap) {
        entry.reject(new Error('Diff worker failed'));
      }
      pendingMap.clear();
    };
    sharedWorker = worker;
    return worker;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

function postWorkerRequest<T>(
  worker: Worker,
  factory: (requestId: number) => DiffWorkerRequest,
): Promise<T> {
  const requestId = nextRequestId;
  nextRequestId += 1;
  return new Promise<T>((resolve, reject) => {
    pendingMap.set(requestId, {
      resolve: resolve as (value: unknown) => void,
      reject,
    });
    try {
      worker.postMessage(factory(requestId));
    } catch (err) {
      pendingMap.delete(requestId);
      reject(err);
    }
  });
}
