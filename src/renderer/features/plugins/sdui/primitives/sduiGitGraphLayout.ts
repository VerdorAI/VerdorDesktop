/**
 * `[Renderer]` SDUI `git_graph` 提交归一化、拓扑/按时间排序与无重复断链泳道布局纯函数模块。
 *
 * @remarks
 * 严格承接 `design/0070`（原生 Git 提交历史泳道图规范）与 `design/0078`：
 * - **兜底防倒序**：无论后端返回从旧到新（如 GitHub REST `/pulls/{n}/commits`）还是任意顺序，
 *   `'topo'` 模式均以环安全 Kahn 拓扑排序确保「子提交严格位于父提交之前」，彻底杜绝倒序输入引发的无限新建重复竖线；
 * - **外链父提交收口（`design/0070` §四）**：仅把当前列表内存在的父提交交给 {@link appendCommitsToGraphLayout} 连线，
 *   同时完整保留真实 `isMerge`（多父合并空心环）与 `isTruncatedParent`（外链底端短虚线收口），
 *   绝不为列表外的合并父节点（如 PR 中合入的远端主干基线提交）留下贯穿全表的悬空幽灵线；
 * - **搜索线性降级**：`linearMode: true` 强制退化为单列无跨行连线模式。
 *
 * @packageDocumentation
 */

import {
  LANE_WIDTH,
  MAX_RENDERED_LANES,
  appendCommitsToGraphLayout,
  createInitialGraphCursor,
  type CommitGraphRowLayout,
} from '@/features/right-side/git/commitGraphLayout';

// ==============================
// 导出提交条目与切片元信息契约
// ==============================

/**
 * `git_graph` 原语单条提交摘要结构。
 */
export interface SduiGitCommitItem {
  /** 完整提交 SHA。 */
  readonly hash: string;
  /** 7–8 位短 SHA。 */
  readonly shortHash: string;
  /** 父提交完整哈希列表（用于计算分叉与合并曲线及悬停信息卡跳转）。 */
  readonly parentHashes: readonly string[];
  /** 提交首行标题。 */
  readonly subject: string;
  /** 可选完整提交正文（不含首行或完整原文，展示时自动剥离重复首行）。 */
  readonly body?: string;
  /** 作者显示名称。 */
  readonly authorName: string;
  /** 可选作者邮箱。 */
  readonly authorEmail?: string;
  /** 可选作者账号登录名。 */
  readonly authorLogin?: string;
  /** 可选作者头像 URL 或安全 `data:image/*`。 */
  readonly authorAvatar?: string;
  /** 提交 Unix 秒级时间戳。 */
  readonly authorTimeUnix?: number;
  /** 关联分支或标签名称列表。 */
  readonly refs?: readonly string[];
  /** 是否为当前 `HEAD`。 */
  readonly isHead?: boolean;
  /** 是否为本地尚未推送至远端的提交。 */
  readonly unpushed?: boolean;
  /** 可选新增行数。 */
  readonly additions?: number;
  /** 可选删除行数。 */
  readonly deletions?: number;
  /** 可选网页端查看链接。 */
  readonly url?: string;
}

/** `git_graph` 切片附带的分支上下文元信息。 */
export interface SduiGitGraphMeta {
  readonly headRef?: string;
  readonly baseRef?: string;
  readonly headSha?: string;
}

/** 排序模式：与原生 Git 历史一致，支持「拓扑顺序」与「按时间」。 */
export type SduiGitSortOrder = 'topo' | 'date';

// ==============================
// 导出归一化、排序与泳道布局纯函数
// ==============================

/**
 * 从切片或内联 props 归一化提交列表。
 */
export function normalizeSduiCommitItems(raw: unknown): SduiGitCommitItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { commits?: unknown }).commits)
      ? (raw as { commits: unknown[] }).commits
      : [];
  const out: SduiGitCommitItem[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const hash = String(rec.hash ?? '').trim();
    if (!hash) continue;
    const shortHash = String(rec.shortHash ?? hash.slice(0, 7)).trim();
    const parentHashes = Array.isArray(rec.parentHashes)
      ? (rec.parentHashes as unknown[]).map((p) => String(p).trim()).filter(Boolean)
      : [];
    const refs = Array.isArray(rec.refs)
      ? (rec.refs as unknown[]).map((r) => String(r).trim()).filter(Boolean)
      : [];
    const rawTime = rec.authorTimeUnix;
    const authorTimeUnix =
      typeof rawTime === 'number' && Number.isFinite(rawTime)
        ? rawTime
        : typeof rawTime === 'string' && /^\d+$/.test(rawTime.trim())
          ? Number.parseInt(rawTime.trim(), 10)
          : undefined;
    out.push({
      hash,
      shortHash,
      parentHashes,
      subject: String(rec.subject ?? ''),
      ...(typeof rec.body === 'string' && rec.body.trim() ? { body: rec.body } : {}),
      authorName: String(rec.authorName ?? ''),
      ...(typeof rec.authorEmail === 'string' && rec.authorEmail.trim()
        ? { authorEmail: rec.authorEmail.trim() }
        : {}),
      ...(typeof rec.authorLogin === 'string' && rec.authorLogin.trim()
        ? { authorLogin: rec.authorLogin.trim() }
        : {}),
      ...(typeof rec.authorAvatar === 'string' && rec.authorAvatar
        ? { authorAvatar: rec.authorAvatar }
        : {}),
      ...(authorTimeUnix !== undefined ? { authorTimeUnix } : {}),
      ...(refs.length > 0 ? { refs } : {}),
      ...(typeof rec.isHead === 'boolean' ? { isHead: rec.isHead } : {}),
      ...(typeof rec.unpushed === 'boolean' ? { unpushed: rec.unpushed } : {}),
      ...(typeof rec.additions === 'number' ? { additions: rec.additions } : {}),
      ...(typeof rec.deletions === 'number' ? { deletions: rec.deletions } : {}),
      ...(typeof rec.url === 'string' && /^https?:\/\//i.test(rec.url.trim())
        ? { url: rec.url.trim() }
        : {}),
    });
  }
  return out;
}

/**
 * 提取提交切片附带的 `headRef` / `baseRef` / `headSha` 分支元信息。
 */
export function extractSduiGitGraphMeta(raw: unknown): SduiGitGraphMeta {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const rec = raw as Record<string, unknown>;
  return {
    ...(typeof rec.headRef === 'string' && rec.headRef.trim() ? { headRef: rec.headRef.trim() } : {}),
    ...(typeof rec.baseRef === 'string' && rec.baseRef.trim() ? { baseRef: rec.baseRef.trim() } : {}),
    ...(typeof rec.headSha === 'string' && rec.headSha.trim() ? { headSha: rec.headSha.trim() } : {}),
  };
}

/**
 * 提取去除首行标题后的干净提交正文。
 */
export function extractCommitBodyText(subject: string, rawBody?: string): string {
  const body = (rawBody ?? '').replace(/\r\n/g, '\n').trim();
  if (!body) return '';
  const trimmedSubject = subject.trim();
  if (trimmedSubject && body.startsWith(trimmedSubject)) {
    return body.slice(trimmedSubject.length).trim();
  }
  const firstNl = body.indexOf('\n');
  if (firstNl < 0) return body === trimmedSubject ? '' : body;
  const firstLine = body.slice(0, firstNl).trim();
  if (firstLine === trimmedSubject) {
    return body.slice(firstNl + 1).trim();
  }
  return body;
}

/**
 * 按「拓扑顺序（子提交严格在父提交之前）」或「按时间（最新优先）」排列提交列表。
 *
 * @remarks
 * 当原始输入为从旧到新顺序时（例如 GitHub REST `/pulls/{n}/commits`），
 * 拓扑排序自动将其翻转为最新子提交在前的标准 Git 历史顺序，防止泳道算法误判孤立分支。
 */
export function orderSduiCommits(
  commits: readonly SduiGitCommitItem[],
  sortOrder: SduiGitSortOrder,
): SduiGitCommitItem[] {
  const n = commits.length;
  if (n <= 1) return [...commits];

  if (sortOrder === 'date') {
    const indexed = commits.map((item, idx) => ({ item, idx }));
    indexed.sort((a, b) => {
      const ta = a.item.authorTimeUnix ?? 0;
      const tb = b.item.authorTimeUnix ?? 0;
      if (ta !== tb) return tb - ta;
      if (Boolean(a.item.isHead) !== Boolean(b.item.isHead)) {
        return a.item.isHead ? -1 : 1;
      }
      return a.idx - b.idx;
    });
    return indexed.map((entry) => entry.item);
  }

  // 检测原始列表是否明显处于从旧到新（子提交索引大于父提交索引）以便平局时保持自然倒序。
  const idxByHash = new Map<string, number>();
  for (let i = 0; i < n; i += 1) {
    const h = commits[i]!.hash;
    if (!idxByHash.has(h)) idxByHash.set(h, i);
  }

  let childAfterParentEdges = 0;
  let childBeforeParentEdges = 0;
  const parentsOf: number[][] = Array.from({ length: n }, () => []);
  const inDegree = new Int32Array(n);

  for (let i = 0; i < n; i += 1) {
    const seen = new Set<number>();
    for (const pHash of commits[i]!.parentHashes) {
      const pIdx = idxByHash.get(pHash);
      if (pIdx === undefined || pIdx === i || seen.has(pIdx)) continue;
      seen.add(pIdx);
      parentsOf[i]!.push(pIdx);
      inDegree[pIdx] += 1;
      if (i > pIdx) childAfterParentEdges += 1;
      else childBeforeParentEdges += 1;
    }
  }

  const preferHigherOriginalIdx = childAfterParentEdges > childBeforeParentEdges;

  // 维护“首父主干亲和”：模仿 git log --topo-order，优先延续刚输出节点的首父主干，
  // 让合并后的主干稳定留在 0 号泳道，支线从旁路平滑分叉并汇回 0 号泳道。
  const firstParentBoost = new Int32Array(n);
  let stepOrder = 0;

  const isBetterReady = (a: number, b: number): boolean => {
    const ca = commits[a]!;
    const cb = commits[b]!;
    if (Boolean(ca.isHead) !== Boolean(cb.isHead)) {
      return Boolean(ca.isHead);
    }
    if (firstParentBoost[a] !== firstParentBoost[b]) {
      return firstParentBoost[a]! > firstParentBoost[b]!;
    }
    const ta = ca.authorTimeUnix ?? 0;
    const tb = cb.authorTimeUnix ?? 0;
    if (ta !== tb) return ta > tb;
    return preferHigherOriginalIdx ? a > b : a < b;
  };

  const visited = new Uint8Array(n);
  const ready: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (inDegree[i] === 0) ready.push(i);
  }

  const out: SduiGitCommitItem[] = [];
  while (out.length < n) {
    if (ready.length === 0) {
      let fallback = -1;
      for (let i = 0; i < n; i += 1) {
        if (visited[i]) continue;
        if (fallback < 0 || isBetterReady(i, fallback)) {
          fallback = i;
        }
      }
      if (fallback < 0) break;
      ready.push(fallback);
    }

    let bestPos = 0;
    for (let pos = 1; pos < ready.length; pos += 1) {
      if (isBetterReady(ready[pos]!, ready[bestPos]!)) {
        bestPos = pos;
      }
    }
    const curr = ready[bestPos]!;
    ready[bestPos] = ready[ready.length - 1]!;
    ready.pop();

    if (visited[curr]) continue;
    visited[curr] = 1;
    out.push(commits[curr]!);
    stepOrder += 1;

    const currParents = parentsOf[curr]!;
    for (let k = 0; k < currParents.length; k += 1) {
      const pIdx = currParents[k]!;
      if (visited[pIdx]) continue;
      if (k === 0) {
        firstParentBoost[pIdx] = stepOrder;
      }
      inDegree[pIdx] -= 1;
      if (inDegree[pIdx] <= 0) {
        ready.push(pIdx);
      }
    }
  }

  return out;
}

/**
 * 为已排序的提交序列计算无幽灵悬空线的泳道行布局与推荐 SVG 宽度。
 */
export function computeSduiCommitGraphRows(
  commits: readonly SduiGitCommitItem[],
  options?: { readonly linearMode?: boolean },
): { readonly layouts: readonly CommitGraphRowLayout[]; readonly svgWidth: number } {
  if (commits.length === 0) {
    return { layouts: [], svgWidth: LANE_WIDTH + 8 };
  }

  const linearMode = Boolean(options?.linearMode);
  const commitHashSet = new Set(commits.map((c) => c.hash));

  const metaPerRow = commits.map((c) => {
    const uniqueParents: string[] = [];
    const seen = new Set<string>();
    for (const p of c.parentHashes) {
      if (!p || p === c.hash || seen.has(p)) continue;
      seen.add(p);
      uniqueParents.push(p);
    }
    const inGraphParents = uniqueParents.filter((p) => commitHashSet.has(p));
    const hasExternalParent = uniqueParents.length > inGraphParents.length;
    return {
      uniqueParents,
      inGraphParents,
      hasExternalParent,
    };
  });

  // 仅向泳道布局器传入列表内可达的父提交，避免 PR 中合入外部基线分支时留下贯穿底部的永久重复悬空线；
  // 真实合并态与底部截断短虚线由下方后处理精确还原。
  const graphInputs = commits.map((c, idx) => ({
    hash: c.hash,
    parentHashes: linearMode ? metaPerRow[idx]!.uniqueParents : metaPerRow[idx]!.inGraphParents,
  }));

  const result = appendCommitsToGraphLayout(createInitialGraphCursor(), graphInputs, {
    hasMore: false,
    linearMode,
  });

  let maxLane = 0;
  const layouts: CommitGraphRowLayout[] = result.layouts.map((row, idx) => {
    const meta = metaPerRow[idx]!;
    if (row.maxLane > maxLane) maxLane = row.maxLane;
    return {
      ...row,
      isMerge: meta.uniqueParents.length > 1,
      isRoot: meta.uniqueParents.length === 0,
      isTruncatedParent:
        !linearMode && (row.isTruncatedParent || (meta.hasExternalParent && meta.inGraphParents.length === 0)),
    };
  });

  const clampedMax = Math.min(Math.max(maxLane, 0), MAX_RENDERED_LANES - 1);
  return {
    layouts,
    svgWidth: (clampedMax + 1) * LANE_WIDTH + 8,
  };
}
