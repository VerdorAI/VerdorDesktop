/**
 * `[Renderer]` SDUI 检查流水线拓扑、DAG 布局、Mermaid 生成与 Actions 日志/ANSI 语义解析纯函数模块。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - 完整向后兼容扁平 `checks[]` 数组与富流水线 `{ checks[], workflows[] }` 切片；
 * - 零新增第三方依赖：内建环安全的拓扑分层 DAG 坐标计算、等效 `flowchart LR` Mermaid 源码生成，
 *   以及 GitHub Actions `##[group]`/`##[error]`/`##[warning]` + ANSI SGR 到语义 Token 映射解析。
 *
 * @packageDocumentation
 */

// ==============================
// 导出检查工作台与日志数据契约
// ==============================

/** 统一检查状态桶（按视觉紧急度排序：`fail → pending → pass → skipped`）。 */
export type CheckBucket = 'fail' | 'pending' | 'pass' | 'skipped';

/** 单个任务内步骤的执行快照。 */
export interface NormalizedCheckStep {
  readonly number: number;
  readonly name: string;
  readonly bucket: CheckBucket;
  readonly status: string;
  readonly conclusion?: string;
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly duration?: string;
  readonly durationMs?: number;
}

/** 单个检查任务（Workflow Job 或外部 Check Run）的归一化模型。 */
export interface NormalizedCheckItem {
  readonly id: string;
  readonly jobId?: number;
  readonly checkRunId?: number;
  readonly runId?: number;
  readonly workflowName?: string;
  readonly workflowPath?: string;
  readonly jobKey?: string;
  readonly name: string;
  readonly bucket: CheckBucket;
  readonly status: string;
  readonly conclusion?: string;
  readonly duration?: string;
  readonly durationMs?: number;
  readonly summary?: string;
  readonly url?: string;
  readonly runnerName?: string;
  readonly labels: readonly string[];
  readonly appName?: string;
  readonly isActionsJob: boolean;
  readonly dependsOn: readonly string[];
  readonly steps: readonly NormalizedCheckStep[];
  readonly stepsCompleted: number;
  readonly stepsTotal: number;
  readonly currentStepName?: string;
}

/** 单个 Workflow Run 或外部检查组的流水线泳道模型。 */
export interface NormalizedWorkflowPipeline {
  readonly id: string;
  readonly runId?: number;
  readonly name: string;
  readonly path?: string;
  readonly event?: string;
  readonly runNumber?: number;
  readonly runAttempt?: number;
  readonly bucket: CheckBucket;
  readonly status: string;
  readonly conclusion?: string;
  readonly htmlUrl?: string;
  readonly duration?: string;
  readonly isExternal: boolean;
  readonly jobs: readonly NormalizedCheckItem[];
}

/** `pr:<slug>#<n>:checks` 切片归一化结果。 */
export interface NormalizedCheckWorkbenchData {
  readonly repo?: string;
  readonly number?: number;
  readonly ref?: string;
  readonly summary?: string;
  readonly tone?: string;
  readonly hasActiveChecks: boolean;
  readonly checks: readonly NormalizedCheckItem[];
  readonly workflows: readonly NormalizedWorkflowPipeline[];
}

/** 检查运行上报的文件行级标注（错误 / 警告 / 说明）。 */
export interface NormalizedCheckAnnotation {
  readonly path?: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly level: 'failure' | 'warning' | 'notice';
  readonly title?: string;
  readonly message: string;
  readonly rawDetails?: string;
}

/** 检查运行结构化 Markdown 输出摘要。 */
export interface NormalizedCheckOutput {
  readonly title?: string;
  readonly summary?: string;
  readonly text?: string;
}

/** 原始日志获取状态枚举。 */
export type CheckLogStatus =
  | 'available'
  | 'pending_live'
  | 'check_output'
  | 'permission_required'
  | 'expired'
  | 'unavailable';

/** `pr:<slug>#<n>:check_log:<id>` 切片归一化结果。 */
export interface NormalizedCheckLogData {
  readonly id: string;
  readonly jobId?: number;
  readonly checkRunId?: number;
  readonly runId?: number;
  readonly name: string;
  readonly workflowName?: string;
  readonly bucket: CheckBucket;
  readonly status: string;
  readonly conclusion?: string;
  readonly duration?: string;
  readonly runnerName?: string;
  readonly labels: readonly string[];
  readonly htmlUrl?: string;
  readonly isActionsJob: boolean;
  readonly steps: readonly NormalizedCheckStep[];
  readonly annotations: readonly NormalizedCheckAnnotation[];
  readonly output?: NormalizedCheckOutput;
  readonly logStatus: CheckLogStatus;
  readonly rawLog: string;
  readonly truncated: boolean;
  readonly totalBytes: number;
}

/** 拓扑 DAG 布局中的节点几何描述。 */
export interface DagPositionedNode {
  readonly id: string;
  readonly kind: 'trigger' | 'job';
  readonly label: string;
  readonly subLabel?: string;
  readonly bucket: CheckBucket;
  readonly layer: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly job?: NormalizedCheckItem;
}

/** 拓扑 DAG 布局中的有向贝塞尔连线描述。 */
export interface DagPositionedEdge {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly path: string;
  readonly bucket: CheckBucket;
}

/** 单个流水线泳道的完整 SVG 几何布局。 */
export interface PipelineDagLayout {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly DagPositionedNode[];
  readonly edges: readonly DagPositionedEdge[];
}

/** ANSI 语义色盘（100% 映射至幽篁双主题 CSS 变量，严禁硬编码 Hex）。 */
export type AnsiSemanticTone =
  | 'default'
  | 'muted'
  | 'destructive'
  | 'amber'
  | 'success'
  | 'lapis'
  | 'review';

/** 解析后的单段带样式日志文本。 */
export interface AnsiSegment {
  readonly text: string;
  readonly tone: AnsiSemanticTone;
  readonly bold: boolean;
  readonly dim: boolean;
}

/** 单行解析后日志记录。 */
export interface ParsedLogLine {
  readonly lineNo: number;
  readonly timestamp?: string;
  readonly timestampIso?: string;
  readonly rawText: string;
  readonly cleanText: string;
  readonly level: 'normal' | 'error' | 'warning' | 'notice' | 'debug' | 'command' | 'omitted';
  readonly segments: readonly AnsiSegment[];
}

/** 可折叠日志分组（`##[group]...##[endgroup]`）或顶层独立日志行。 */
export type ParsedLogBlock =
  | {
      readonly kind: 'line';
      readonly id: string;
      readonly line: ParsedLogLine;
    }
  | {
      readonly kind: 'group';
      readonly id: string;
      readonly title: string;
      readonly timestamp?: string;
      readonly timestampIso?: string;
      readonly lines: readonly ParsedLogLine[];
      readonly errorCount: number;
      readonly warningCount: number;
    };

/** 单个执行步骤归属后的日志块汇总模型。 */
export interface StepAssignedLogs {
  readonly stepNumber: number;
  /** 归属到该步骤的日志块（与步骤同名的首层分组已展开为直属行，其余子分组保持可折叠）。 */
  readonly blocks: readonly ParsedLogBlock[];
  readonly lineCount: number;
  readonly errorCount: number;
  readonly warningCount: number;
}

/** 步骤与日志块归属映射结果（保证零丢行）。 */
export interface StepLogAssignmentResult {
  readonly byStepNumber: ReadonlyMap<number, StepAssignedLogs>;
  /** 未能归属到具体步骤的残留日志块（如初始化前缀或无步骤列表时的全量日志）。 */
  readonly unassignedBlocks: readonly ParsedLogBlock[];
  readonly hasAssignedLogs: boolean;
}

/** 完整解析后的日志文档模型。 */
export interface ParsedActionLogDocument {
  readonly blocks: readonly ParsedLogBlock[];
  readonly totalLines: number;
  readonly errorCount: number;
  readonly warningCount: number;
}

// ==============================
// 导出状态归类与切片归一化函数
// ==============================

const CHECK_BUCKET_ORDER: Readonly<Record<CheckBucket, number>> = {
  fail: 0,
  pending: 1,
  pass: 2,
  skipped: 3,
};

/**
 * 将原始 `status` / `conclusion` 字符串归类为统一四态桶。
 */
export function classifyCheckBucket(rawStatus: string, rawConclusion: string): CheckBucket {
  const probe = `${rawConclusion} ${rawStatus}`.trim().toLowerCase();
  if (/fail|error|timed_out|action_required|startup_failure/.test(probe)) return 'fail';
  if (/pending|in_progress|queued|running|waiting|requested/.test(probe)) return 'pending';
  if (/skip|neutral|cancel|stale/.test(probe)) return 'skipped';
  return 'pass';
}

/**
 * 校验跳转链接为安全的 `http:` / `https:` URL。
 */
export function isSafeCheckHttpUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * 将 `pr:<slug>#<n>:checks` 或旧版扁平数组载荷归一化为完整工作台数据模型。
 */
export function normalizeCheckWorkbenchData(
  raw: unknown,
  fallbackGroupLabel = 'External Checks',
): NormalizedCheckWorkbenchData {
  const rec = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const rawChecks = Array.isArray(raw)
    ? raw
    : rec && Array.isArray(rec.checks)
      ? rec.checks
      : [];
  const rawWorkflows = rec && Array.isArray(rec.workflows) ? rec.workflows : [];

  const checks: NormalizedCheckItem[] = [];
  for (let i = 0; i < rawChecks.length; i += 1) {
    const item = normalizeSingleCheckItem(rawChecks[i], i);
    if (item) checks.push(item);
  }
  checks.sort((a, b) => CHECK_BUCKET_ORDER[a.bucket] - CHECK_BUCKET_ORDER[b.bucket]);

  const workflows: NormalizedWorkflowPipeline[] = [];
  for (let i = 0; i < rawWorkflows.length; i += 1) {
    const wf = normalizeWorkflowPipeline(rawWorkflows[i], i);
    if (wf && wf.jobs.length > 0) workflows.push(wf);
  }

  // 向后兼容：若旧版切片仅返回扁平 `checks[]` 而无 `workflows[]`，自动包装为单一展示组。
  if (workflows.length === 0 && checks.length > 0) {
    const aggBucket = aggregateBucket(checks);
    workflows.push({
      id: 'default-checks',
      name: fallbackGroupLabel,
      bucket: aggBucket,
      status: aggBucket === 'pending' ? 'in_progress' : 'completed',
      conclusion: aggBucket === 'fail' ? 'failure' : aggBucket === 'pass' ? 'success' : undefined,
      isExternal: true,
      jobs: checks,
    });
  }

  // 若 workflows 中包含节点但扁平 checks 为空，同步补齐 checks 以确保紧凑栏与自动选中可用。
  const finalChecks =
    checks.length > 0
      ? checks
      : workflows
          .flatMap((wf) => wf.jobs)
          .sort((a, b) => CHECK_BUCKET_ORDER[a.bucket] - CHECK_BUCKET_ORDER[b.bucket]);

  const hasActiveChecks =
    rec?.hasActiveChecks === true || finalChecks.some((chk) => chk.bucket === 'pending');

  return {
    repo: asOptionalString(rec?.repo),
    number: asOptionalPositiveInt(rec?.number),
    ref: asOptionalString(rec?.ref),
    summary: asOptionalString(rec?.summary),
    tone: asOptionalString(rec?.tone),
    hasActiveChecks,
    checks: finalChecks,
    workflows,
  };
}

/**
 * 将 `pr:<slug>#<n>:check_log:<id>` 切片载荷归一化为结构化任务日志模型。
 */
export function normalizeCheckLogData(raw: unknown): NormalizedCheckLogData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = String(rec.id ?? rec.jobId ?? rec.checkRunId ?? '').trim();
  const name = String(rec.name ?? '').trim();
  if (!id && !name) return null;

  const status = String(rec.status ?? '').trim().toLowerCase();
  const conclusion = asOptionalString(rec.conclusion)?.toLowerCase();
  const bucket = classifyCheckBucket(status, conclusion ?? '');

  const rawSteps = Array.isArray(rec.steps) ? rec.steps : [];
  const steps: NormalizedCheckStep[] = [];
  for (let i = 0; i < rawSteps.length; i += 1) {
    const st = normalizeCheckStep(rawSteps[i], i + 1);
    if (st) steps.push(st);
  }

  const rawAnns = Array.isArray(rec.annotations) ? rec.annotations : [];
  const annotations: NormalizedCheckAnnotation[] = [];
  for (const entry of rawAnns) {
    if (!entry || typeof entry !== 'object') continue;
    const a = entry as Record<string, unknown>;
    const message = String(a.message ?? '').trim();
    if (!message) continue;
    const rawLevel = String(a.level ?? a.annotation_level ?? 'notice').trim().toLowerCase();
    const level: NormalizedCheckAnnotation['level'] =
      rawLevel === 'failure' || rawLevel === 'error'
        ? 'failure'
        : rawLevel === 'warning'
          ? 'warning'
          : 'notice';
    annotations.push({
      path: asOptionalString(a.path),
      startLine: asOptionalPositiveInt(a.startLine ?? a.start_line),
      endLine: asOptionalPositiveInt(a.endLine ?? a.end_line),
      level,
      title: asOptionalString(a.title),
      message,
      rawDetails: asOptionalString(a.rawDetails ?? a.raw_details),
    });
  }

  let output: NormalizedCheckOutput | undefined;
  if (rec.output && typeof rec.output === 'object' && !Array.isArray(rec.output)) {
    const outRec = rec.output as Record<string, unknown>;
    const title = asOptionalString(outRec.title);
    const summary = asOptionalString(outRec.summary);
    const text = asOptionalString(outRec.text);
    if (title || summary || text) {
      output = { title, summary, text };
    }
  }

  const rawLogStatus = String(rec.logStatus ?? '').trim().toLowerCase();
  const logStatus: CheckLogStatus = isCheckLogStatus(rawLogStatus)
    ? rawLogStatus
    : typeof rec.rawLog === 'string' && rec.rawLog.length > 0
      ? 'available'
      : 'unavailable';

  return {
    id: id || name,
    jobId: asOptionalPositiveInt(rec.jobId),
    checkRunId: asOptionalPositiveInt(rec.checkRunId),
    runId: asOptionalPositiveInt(rec.runId),
    name: name || id,
    workflowName: asOptionalString(rec.workflowName),
    bucket,
    status,
    conclusion,
    duration: asOptionalString(rec.duration),
    runnerName: asOptionalString(rec.runnerName),
    labels: asStringArray(rec.labels),
    htmlUrl: asOptionalString(rec.htmlUrl ?? rec.html_url),
    isActionsJob: rec.isActionsJob === true,
    steps,
    annotations,
    output,
    logStatus,
    rawLog: typeof rec.rawLog === 'string' ? rec.rawLog : '',
    truncated: rec.truncated === true,
    totalBytes: typeof rec.totalBytes === 'number' && Number.isFinite(rec.totalBytes) ? rec.totalBytes : 0,
  };
}

/**
 * 为检查工作台挑选默认高亮项（优先级：`fail → pending → pass → skipped`）。
 */
export function pickDefaultCheckId(data: NormalizedCheckWorkbenchData): string {
  for (const bucket of ['fail', 'pending', 'pass', 'skipped'] as const) {
    const found = data.checks.find((item) => item.bucket === bucket);
    if (found) return found.id;
  }
  return '';
}

/**
 * 提取适合请求 `check_log` 切片的纯数字任务 ID（Actions Job ID 或 Check Run ID）。
 */
export function resolveCheckLogTargetId(item: NormalizedCheckItem | null | undefined): string {
  if (!item) return '';
  if (item.jobId && item.jobId > 0) return String(item.jobId);
  if (item.checkRunId && item.checkRunId > 0) return String(item.checkRunId);
  if (/^\d+$/.test(item.id)) return item.id;
  return '';
}

// ==============================
// 导出环安全拓扑 DAG 布局与 Mermaid 生成
// ==============================

const TRIGGER_NODE_WIDTH = 104;
const TRIGGER_NODE_HEIGHT = 44;
const JOB_NODE_WIDTH = 188;
const JOB_NODE_HEIGHT = 56;
const DAG_COL_GAP = 54;
const DAG_ROW_GAP = 14;
const DAG_PADDING_X = 20;
const DAG_PADDING_Y = 16;

/**
 * 为单个工作流泳道计算环安全的左到右分层拓扑 DAG 坐标与平滑贝塞尔连线。
 */
export function computePipelineDagLayout(
  pipeline: NormalizedWorkflowPipeline,
  triggerFallbackLabel = 'Trigger',
): PipelineDagLayout {
  const jobs = pipeline.jobs;
  if (jobs.length === 0) {
    return { width: 0, height: 0, nodes: [], edges: [] };
  }

  const jobById = new Map<string, NormalizedCheckItem>();
  for (const job of jobs) {
    jobById.set(job.id, job);
  }

  // 清洗 dependsOn：仅保留同一泳道内存在的上游节点，排除自环。
  const cleanDeps = new Map<string, string[]>();
  const childrenMap = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const job of jobs) {
    const validDeps = job.dependsOn.filter((dep) => dep !== job.id && jobById.has(dep));
    cleanDeps.set(job.id, validDeps);
    inDegree.set(job.id, validDeps.length);
    if (!childrenMap.has(job.id)) childrenMap.set(job.id, []);
  }
  for (const job of jobs) {
    for (const dep of cleanDeps.get(job.id) ?? []) {
      childrenMap.get(dep)?.push(job.id);
    }
  }

  // Kahn 拓扑排序（带确定性破环兜底，绝不死循环）。
  const topoOrder: string[] = [];
  const queue: string[] = [];
  for (const job of jobs) {
    if ((inDegree.get(job.id) ?? 0) === 0) {
      queue.push(job.id);
    }
  }
  const visited = new Set<string>();

  while (topoOrder.length < jobs.length) {
    if (queue.length === 0) {
      // 存在异常环引用时按原序选取首个未访问节点破环。
      const fallback = jobs.find((j) => !visited.has(j.id));
      if (!fallback) break;
      queue.push(fallback.id);
    }
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    topoOrder.push(curr);
    for (const next of childrenMap.get(curr) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg <= 0 && !visited.has(next)) {
        queue.push(next);
      }
    }
  }

  // 计算每个 Job 的拓扑层号（0 起算），只沿无环前向边递增。
  const topoIndex = new Map<string, number>();
  topoOrder.forEach((id, idx) => topoIndex.set(id, idx));
  const jobLayer = new Map<string, number>();

  for (const id of topoOrder) {
    let maxParentLayer = -1;
    const currIdx = topoIndex.get(id) ?? 0;
    for (const dep of cleanDeps.get(id) ?? []) {
      const depIdx = topoIndex.get(dep) ?? 0;
      if (depIdx < currIdx) {
        maxParentLayer = Math.max(maxParentLayer, jobLayer.get(dep) ?? 0);
      }
    }
    jobLayer.set(id, maxParentLayer + 1);
  }

  const includeTrigger = !pipeline.isExternal;
  const layerOffset = includeTrigger ? 1 : 0;

  // 按层聚合节点并确定最大行数。
  const layers = new Map<number, DagPositionedNode[]>();
  if (includeTrigger) {
    const triggerLabel = formatTriggerEventLabel(pipeline.event) || triggerFallbackLabel;
    const subLabel = pipeline.runNumber ? `#${pipeline.runNumber}` : undefined;
    layers.set(0, [
      {
        id: `__trigger_${pipeline.id}`,
        kind: 'trigger',
        label: triggerLabel,
        subLabel,
        bucket: pipeline.bucket,
        layer: 0,
        x: 0,
        y: 0,
        width: TRIGGER_NODE_WIDTH,
        height: TRIGGER_NODE_HEIGHT,
      },
    ]);
  }

  for (const job of jobs) {
    const layer = (jobLayer.get(job.id) ?? 0) + layerOffset;
    const list = layers.get(layer) ?? [];
    list.push({
      id: job.id,
      kind: 'job',
      label: job.name,
      subLabel:
        job.stepsTotal > 0
          ? `${job.stepsCompleted}/${job.stepsTotal}`
          : job.duration || undefined,
      bucket: job.bucket,
      layer,
      x: 0,
      y: 0,
      width: JOB_NODE_WIDTH,
      height: JOB_NODE_HEIGHT,
      job,
    });
    layers.set(layer, list);
  }

  const sortedLayerKeys = [...layers.keys()].sort((a, b) => a - b);
  let maxColumnHeight = 0;
  for (const key of sortedLayerKeys) {
    const col = layers.get(key) ?? [];
    const colHeight =
      col.reduce((sum, n) => sum + n.height, 0) + Math.max(0, col.length - 1) * DAG_ROW_GAP;
    if (colHeight > maxColumnHeight) maxColumnHeight = colHeight;
  }

  const positionedNodes: DagPositionedNode[] = [];
  const nodeById = new Map<string, DagPositionedNode>();
  let cursorX = DAG_PADDING_X;

  for (const key of sortedLayerKeys) {
    const col = layers.get(key) ?? [];
    const colWidth = col.reduce((w, n) => Math.max(w, n.width), 0);
    const colHeight =
      col.reduce((sum, n) => sum + n.height, 0) + Math.max(0, col.length - 1) * DAG_ROW_GAP;
    let cursorY = DAG_PADDING_Y + Math.max(0, Math.floor((maxColumnHeight - colHeight) / 2));

    for (const rawNode of col) {
      const placed: DagPositionedNode = {
        ...rawNode,
        x: cursorX,
        y: cursorY,
      };
      positionedNodes.push(placed);
      nodeById.set(placed.id, placed);
      cursorY += placed.height + DAG_ROW_GAP;
    }
    cursorX += colWidth + DAG_COL_GAP;
  }

  const totalWidth = Math.max(240, cursorX - DAG_COL_GAP + DAG_PADDING_X);
  const totalHeight = Math.max(92, maxColumnHeight + DAG_PADDING_Y * 2);

  const edges: DagPositionedEdge[] = [];
  const triggerNode = includeTrigger ? nodeById.get(`__trigger_${pipeline.id}`) : undefined;

  for (const job of jobs) {
    const target = nodeById.get(job.id);
    if (!target) continue;
    const deps = cleanDeps.get(job.id) ?? [];
    if (deps.length === 0) {
      if (triggerNode) {
        edges.push(buildCubicEdge(triggerNode, target, target.bucket));
      }
      continue;
    }
    for (const depId of deps) {
      const source = nodeById.get(depId);
      if (!source) continue;
      // 回边（异常环）不绘制穿插连线，保持 DAG 整洁。
      if (source.layer >= target.layer) continue;
      const edgeBucket: CheckBucket =
        source.bucket === 'fail'
          ? 'fail'
          : target.bucket === 'pending' || source.bucket === 'pending'
            ? 'pending'
            : source.bucket === 'skipped'
              ? 'skipped'
              : 'pass';
      edges.push(buildCubicEdge(source, target, edgeBucket));
    }
  }

  return {
    width: totalWidth,
    height: totalHeight,
    nodes: positionedNodes,
    edges,
  };
}

/**
 * 为单个工作流泳道生成标准 Mermaid `flowchart LR` 源码（支持 `MermaidDiagram` 离线渲染与一键复制）。
 */
export function buildWorkflowMermaidSource(
  pipeline: NormalizedWorkflowPipeline,
  selectedJobId?: string,
): string {
  const lines: string[] = ['flowchart LR'];
  const idMap = new Map<string, string>();
  pipeline.jobs.forEach((job, idx) => {
    idMap.set(job.id, `J${idx + 1}`);
  });

  const hasTrigger = !pipeline.isExternal;
  if (hasTrigger) {
    const trigLabel = escapeMermaidLabel(formatTriggerEventLabel(pipeline.event) || pipeline.name);
    lines.push(`  T(["${trigLabel}"])`);
  }

  for (const job of pipeline.jobs) {
    const mId = idMap.get(job.id)!;
    const mark = bucketMermaidSymbol(job.bucket);
    const durSuffix = job.duration ? ` (${job.duration})` : '';
    const text = escapeMermaidLabel(`${mark} ${job.name}${durSuffix}`);
    if (selectedJobId && job.id === selectedJobId) {
      lines.push(`  ${mId}[["${text}"]]`);
    } else {
      lines.push(`  ${mId}["${text}"]`);
    }
  }

  for (const job of pipeline.jobs) {
    const targetId = idMap.get(job.id)!;
    const validDeps = job.dependsOn.filter((dep) => dep !== job.id && idMap.has(dep));
    if (validDeps.length === 0) {
      if (hasTrigger) {
        lines.push(`  T --> ${targetId}`);
      }
      continue;
    }
    for (const dep of validDeps) {
      const sourceId = idMap.get(dep);
      if (sourceId) {
        lines.push(`  ${sourceId} --> ${targetId}`);
      }
    }
  }

  return lines.join('\n');
}

// ==============================
// 导出 GitHub Actions 日志与 ANSI SGR 解析器
// ==============================

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b\[([0-9;]*)m/g;
const ISO_TS_PREFIX_RE = /^(\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}:\d{2})(?:\.\d+)?Z)\s(.*)$/;
const OMITTED_MARKER_RE = /^\.\.\.\s*\[(\d+)\s*KiB omitted\]\s*\.\.\.$/;

/**
 * 将含 ANSI SGR 转义序列的单行文本拆分为语义着色片段（剥离非 SGR 控制序列，绝不输出硬编码颜色值）。
 */
export function parseAnsiSegments(input: string): AnsiSegment[] {
  if (!input) return [];
  // 清理除 SGR 之外的 OSC / CSI 光标控制序列。
  // eslint-disable-next-line no-control-regex
  const sanitized = input.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-LN-Za-ln-z]/g, '');

  const segments: AnsiSegment[] = [];
  let tone: AnsiSemanticTone = 'default';
  let bold = false;
  let dim = false;
  let lastIdx = 0;

  ANSI_ESCAPE_RE.lastIndex = 0;
  let match: RegExpExecArray | null = ANSI_ESCAPE_RE.exec(sanitized);
  while (match !== null) {
    if (match.index > lastIdx) {
      segments.push({
        text: sanitized.slice(lastIdx, match.index),
        tone,
        bold,
        dim,
      });
    }
    const codes = (match[1] || '0').split(';').map((c) => Number.parseInt(c || '0', 10));
    for (let i = 0; i < codes.length; i += 1) {
      const code = codes[i];
      if (Number.isNaN(code)) continue;
      if (code === 0) {
        tone = 'default';
        bold = false;
        dim = false;
      } else if (code === 1) {
        bold = true;
      } else if (code === 2) {
        dim = true;
      } else if (code === 22) {
        bold = false;
        dim = false;
      } else if (code === 39) {
        tone = 'default';
      } else if (code === 30 || code === 90) {
        tone = 'muted';
      } else if (code === 31 || code === 91) {
        tone = 'destructive';
      } else if (code === 32 || code === 92) {
        tone = 'success';
      } else if (code === 33 || code === 93) {
        tone = 'amber';
      } else if (code === 34 || code === 36 || code === 94 || code === 96) {
        tone = 'lapis';
      } else if (code === 35 || code === 95) {
        tone = 'review';
      } else if (code === 37 || code === 97) {
        tone = 'default';
      } else if (code === 38 || code === 48) {
        // 跳过 256 色 (`38;5;n`) 或真彩色 (`38;2;r;g;b`) 扩展参数，保持主题安全。
        if (codes[i + 1] === 5) i += 2;
        else if (codes[i + 1] === 2) i += 4;
      }
    }
    lastIdx = ANSI_ESCAPE_RE.lastIndex;
    match = ANSI_ESCAPE_RE.exec(sanitized);
  }

  if (lastIdx < sanitized.length) {
    segments.push({
      text: sanitized.slice(lastIdx),
      tone,
      bold,
      dim,
    });
  }
  return segments;
}

/**
 * 解析 GitHub Actions 原始文本日志：提取时间戳、折叠 `##[group]` 分组、识别错误/警告/命令行并统计告警数。
 */
export function parseActionLogDocument(rawLog: string): ParsedActionLogDocument {
  if (!rawLog) {
    return { blocks: [], totalLines: 0, errorCount: 0, warningCount: 0 };
  }
  const rawLines = rawLog.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  // 去掉末尾空行噪声。
  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }

  const blocks: ParsedLogBlock[] = [];
  let activeGroup: {
    id: string;
    title: string;
    timestamp?: string;
    timestampIso?: string;
    lines: ParsedLogLine[];
    errorCount: number;
    warningCount: number;
  } | null = null;

  let errorCount = 0;
  let warningCount = 0;

  const flushGroup = () => {
    if (!activeGroup) return;
    blocks.push({
      kind: 'group',
      id: activeGroup.id,
      title: activeGroup.title,
      timestamp: activeGroup.timestamp,
      ...(activeGroup.timestampIso ? { timestampIso: activeGroup.timestampIso } : {}),
      lines: activeGroup.lines,
      errorCount: activeGroup.errorCount,
      warningCount: activeGroup.warningCount,
    });
    activeGroup = null;
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = i + 1;
    const rawLine = rawLines[i];
    let timestamp: string | undefined;
    let timestampIso: string | undefined;
    let body = rawLine;

    const tsMatch = ISO_TS_PREFIX_RE.exec(rawLine);
    if (tsMatch) {
      timestampIso = tsMatch[1];
      timestamp = tsMatch[2];
      body = tsMatch[3];
    }

    const strippedForCmd = stripAnsiCodes(body).trimStart();
    if (strippedForCmd.startsWith('##[group]')) {
      flushGroup();
      const title = strippedForCmd.slice('##[group]'.length).trim() || `Group #${lineNo}`;
      activeGroup = {
        id: `grp-${lineNo}`,
        title,
        timestamp,
        ...(timestampIso ? { timestampIso } : {}),
        lines: [],
        errorCount: 0,
        warningCount: 0,
      };
      continue;
    }
    if (strippedForCmd.startsWith('##[endgroup]')) {
      flushGroup();
      continue;
    }

    const parsedLine = classifyAndParseLogLine(lineNo, timestamp, timestampIso, body);
    if (parsedLine.level === 'error') errorCount += 1;
    if (parsedLine.level === 'warning') warningCount += 1;

    if (activeGroup) {
      activeGroup.lines.push(parsedLine);
      if (parsedLine.level === 'error') activeGroup.errorCount += 1;
      if (parsedLine.level === 'warning') activeGroup.warningCount += 1;
    } else {
      blocks.push({
        kind: 'line',
        id: `ln-${lineNo}`,
        line: parsedLine,
      });
    }
  }
  flushGroup();

  return {
    blocks,
    totalLines: rawLines.length,
    errorCount,
    warningCount,
  };
}

/**
 * 将解析后的 GitHub Actions 日志块按步骤名与时间窗口准确归属到各个执行步骤下，
 * 让展开单个步骤即可直接阅读其具体日志细节，同时保留未能归属的残留日志行避免丢信息。
 */
export function assignLogBlocksToSteps(
  steps: readonly NormalizedCheckStep[],
  blocks: readonly ParsedLogBlock[],
): StepLogAssignmentResult {
  if (steps.length === 0 || blocks.length === 0) {
    return {
      byStepNumber: new Map(),
      unassignedBlocks: blocks,
      hasAssignedLogs: false,
    };
  }

  const normalizedSteps = steps.map((step) => {
    const norm = normalizeStepMatchText(step.name);
    const isPost = norm.startsWith('post ');
    const core = stripStepActionPrefix(norm);
    const startMs = parseIsoTimestampMs(step.startedAt);
    const endMs = parseIsoTimestampMs(step.completedAt);
    return { step, norm, core, isPost, startMs, endMs };
  });

  // Pass 1：通过 ##[group] 标题将主锚点块关联到对应步骤（保持单调递增偏好，避免 Post 阶段误抢前序步骤）。
  const anchorStepByBlock = new Map<number, number>();
  const matchedStepFlags = new Array<boolean>(steps.length).fill(false);
  let cursorStepIdx = 0;

  for (let bi = 0; bi < blocks.length; bi += 1) {
    const block = blocks[bi];
    if (block.kind !== 'group') continue;
    const gNorm = normalizeStepMatchText(block.title);
    if (!gNorm) continue;
    const gIsPost = gNorm.startsWith('post ');
    const gCore = stripStepActionPrefix(gNorm);

    const findBestMatch = (startIdx: number, endIdx: number): number => {
      let fuzzyIdx = -1;
      for (let si = startIdx; si < endIdx; si += 1) {
        if (matchedStepFlags[si]) continue;
        const meta = normalizedSteps[si];
        if (meta.isPost !== gIsPost) continue;
        if (meta.norm === gNorm || (meta.core && meta.core === gCore)) {
          return si;
        }
        if (
          fuzzyIdx < 0 &&
          meta.core.length >= 3 &&
          gCore.length >= 3 &&
          (gCore.includes(meta.core) || meta.core.includes(gCore))
        ) {
          fuzzyIdx = si;
        }
      }
      return fuzzyIdx;
    };

    let matchedIdx = findBestMatch(cursorStepIdx, steps.length);
    if (matchedIdx < 0 && cursorStepIdx > 0) {
      matchedIdx = findBestMatch(0, cursorStepIdx);
    }
    if (matchedIdx >= 0) {
      anchorStepByBlock.set(bi, matchedIdx);
      matchedStepFlags[matchedIdx] = true;
      cursorStepIdx = Math.max(cursorStepIdx, matchedIdx + 1);
    }
  }

  // Pass 2：若部分步骤带有 RFC3339 起止时间，为尚未命中锚点的日志块按时间窗兜底归属。
  const hasAnyStepTime = normalizedSteps.some((s) => s.startMs !== null);
  const findStepByTimestamp = (blockMs: number | null): number => {
    if (!hasAnyStepTime || blockMs === null) return -1;
    for (let si = 0; si < normalizedSteps.length; si += 1) {
      const meta = normalizedSteps[si];
      if (meta.startMs === null) continue;
      const nextStart =
        si + 1 < normalizedSteps.length && normalizedSteps[si + 1].startMs !== null
          ? normalizedSteps[si + 1].startMs!
          : null;
      const upperBound =
        meta.endMs !== null
          ? meta.endMs + 1500
          : nextStart !== null
            ? nextStart - 1
            : Number.POSITIVE_INFINITY;
      if (blockMs >= meta.startMs - 1500 && blockMs <= upperBound) {
        return si;
      }
    }
    return -1;
  };

  // Pass 3：顺序归集每个步骤的直属日志与后续紧随输出（含 ##[endgroup] 之后属于该步骤的 stdout/stderr 行）。
  const buckets = new Map<number, ParsedLogBlock[]>();
  const unassignedBlocks: ParsedLogBlock[] = [];
  let activeStepIdx: number | null = null;
  let assignedBlockCount = 0;

  const pushToStep = (stepIdx: number, block: ParsedLogBlock, flattenAnchorGroup: boolean) => {
    const stepNo = steps[stepIdx].number;
    let list = buckets.get(stepNo);
    if (!list) {
      list = [];
      buckets.set(stepNo, list);
    }
    if (flattenAnchorGroup && block.kind === 'group') {
      for (const ln of block.lines) {
        list.push({
          kind: 'line',
          id: `${block.id}-ln-${ln.lineNo}`,
          line: ln,
        });
      }
    } else {
      list.push(block);
    }
    assignedBlockCount += 1;
  };

  for (let bi = 0; bi < blocks.length; bi += 1) {
    const block = blocks[bi];
    const anchorStep = anchorStepByBlock.get(bi);
    if (anchorStep !== undefined) {
      activeStepIdx = anchorStep;
      pushToStep(anchorStep, block, true);
      continue;
    }

    const blockMs = resolveLogBlockTimestampMs(block);
    const tsMatchedStep = findStepByTimestamp(blockMs);
    if (tsMatchedStep >= 0) {
      activeStepIdx = tsMatchedStep;
      pushToStep(tsMatchedStep, block, false);
      continue;
    }

    if (activeStepIdx !== null) {
      const currentMeta = normalizedSteps[activeStepIdx];
      // 若当前步骤已明确结束且该行时间戳晚于结束时间 2s 以上，则停止继续归属该步骤。
      if (
        blockMs !== null &&
        currentMeta.endMs !== null &&
        blockMs > currentMeta.endMs + 2000
      ) {
        activeStepIdx = null;
        unassignedBlocks.push(block);
      } else {
        pushToStep(activeStepIdx, block, false);
      }
      continue;
    }

    unassignedBlocks.push(block);
  }

  const byStepNumber = new Map<number, StepAssignedLogs>();
  for (const [stepNumber, stepBlocks] of buckets.entries()) {
    let lineCount = 0;
    let stepErrors = 0;
    let stepWarnings = 0;
    for (const blk of stepBlocks) {
      if (blk.kind === 'line') {
        lineCount += 1;
        if (blk.line.level === 'error') stepErrors += 1;
        if (blk.line.level === 'warning') stepWarnings += 1;
      } else {
        lineCount += blk.lines.length;
        stepErrors += blk.errorCount;
        stepWarnings += blk.warningCount;
      }
    }
    byStepNumber.set(stepNumber, {
      stepNumber,
      blocks: stepBlocks,
      lineCount,
      errorCount: stepErrors,
      warningCount: stepWarnings,
    });
  }

  return {
    byStepNumber,
    unassignedBlocks,
    hasAssignedLogs: assignedBlockCount > 0,
  };
}

/**
 * 格式化字节体积为人类可读文本（如 `312 KiB` / `1.4 MiB`）。
 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${Math.round(kib)} KiB`;
  return `${(kib / 1024).toFixed(1)} MiB`;
}

// ==============================
// 私有辅助函数
// ==============================

function normalizeSingleCheckItem(entry: unknown, idx: number): NormalizedCheckItem | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const rec = entry as Record<string, unknown>;
  const name = String(rec.name ?? rec.title ?? '').trim();
  if (!name) return null;

  const status = String(rec.status ?? '').trim().toLowerCase();
  const conclusion = asOptionalString(rec.conclusion ?? rec.state)?.toLowerCase();
  const bucket = classifyCheckBucket(status, conclusion ?? '');
  const rawSteps = Array.isArray(rec.steps) ? rec.steps : [];
  const steps: NormalizedCheckStep[] = [];
  for (let i = 0; i < rawSteps.length; i += 1) {
    const st = normalizeCheckStep(rawSteps[i], i + 1);
    if (st) steps.push(st);
  }
  const stepsTotal =
    typeof rec.stepsTotal === 'number' && rec.stepsTotal >= 0 ? Math.trunc(rec.stepsTotal) : steps.length;
  const stepsCompleted =
    typeof rec.stepsCompleted === 'number' && rec.stepsCompleted >= 0
      ? Math.trunc(rec.stepsCompleted)
      : steps.filter((s) => s.status === 'completed').length;

  return {
    id: String(rec.id ?? `chk-${idx}`),
    jobId: asOptionalPositiveInt(rec.jobId),
    checkRunId: asOptionalPositiveInt(rec.checkRunId),
    runId: asOptionalPositiveInt(rec.runId),
    workflowName: asOptionalString(rec.workflowName),
    workflowPath: asOptionalString(rec.workflowPath),
    jobKey: asOptionalString(rec.jobKey),
    name,
    bucket,
    status,
    conclusion,
    duration: asOptionalString(rec.duration ?? rec.durationText),
    durationMs: asOptionalPositiveInt(rec.durationMs),
    summary: asOptionalString(rec.summary ?? rec.detail),
    url: asOptionalString(rec.detailsUrl ?? rec.html_url ?? rec.url),
    runnerName: asOptionalString(rec.runnerName),
    labels: asStringArray(rec.labels),
    appName: asOptionalString(rec.appName),
    isActionsJob: rec.isActionsJob === true,
    dependsOn: asStringArray(rec.dependsOn),
    steps,
    stepsCompleted,
    stepsTotal,
    currentStepName: asOptionalString(rec.currentStepName),
  };
}

function normalizeWorkflowPipeline(entry: unknown, idx: number): NormalizedWorkflowPipeline | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const rec = entry as Record<string, unknown>;
  const rawJobs = Array.isArray(rec.jobs) ? rec.jobs : [];
  const jobs: NormalizedCheckItem[] = [];
  for (let i = 0; i < rawJobs.length; i += 1) {
    const job = normalizeSingleCheckItem(rawJobs[i], i);
    if (job) jobs.push(job);
  }
  const name = String(rec.name ?? '').trim() || `Workflow ${idx + 1}`;
  const status = String(rec.status ?? '').trim().toLowerCase();
  const conclusion = asOptionalString(rec.conclusion)?.toLowerCase();
  const bucket =
    jobs.length > 0 ? aggregateBucket(jobs) : classifyCheckBucket(status, conclusion ?? '');

  return {
    id: String(rec.id ?? `wf-${idx}`),
    runId: asOptionalPositiveInt(rec.runId),
    name,
    path: asOptionalString(rec.path),
    event: asOptionalString(rec.event),
    runNumber: asOptionalPositiveInt(rec.runNumber),
    runAttempt: asOptionalPositiveInt(rec.runAttempt),
    bucket,
    status,
    conclusion,
    htmlUrl: asOptionalString(rec.htmlUrl ?? rec.html_url),
    duration: asOptionalString(rec.duration),
    isExternal: rec.isExternal === true,
    jobs,
  };
}

function normalizeCheckStep(entry: unknown, fallbackNo: number): NormalizedCheckStep | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const rec = entry as Record<string, unknown>;
  const name = String(rec.name ?? '').trim();
  if (!name) return null;
  const status = String(rec.status ?? '').trim().toLowerCase();
  const conclusion = asOptionalString(rec.conclusion)?.toLowerCase();
  return {
    number: asOptionalPositiveInt(rec.number) ?? fallbackNo,
    name,
    bucket: classifyCheckBucket(status, conclusion ?? ''),
    status,
    conclusion,
    startedAt: asOptionalString(rec.startedAt),
    completedAt: asOptionalString(rec.completedAt),
    duration: asOptionalString(rec.duration),
    durationMs: asOptionalPositiveInt(rec.durationMs),
  };
}

function aggregateBucket(items: readonly { bucket: CheckBucket }[]): CheckBucket {
  if (items.some((i) => i.bucket === 'fail')) return 'fail';
  if (items.some((i) => i.bucket === 'pending')) return 'pending';
  if (items.every((i) => i.bucket === 'skipped')) return 'skipped';
  return 'pass';
}

function buildCubicEdge(
  source: DagPositionedNode,
  target: DagPositionedNode,
  bucket: CheckBucket,
): DagPositionedEdge {
  const x1 = source.x + source.width;
  const y1 = source.y + source.height / 2;
  const x2 = target.x;
  const y2 = target.y + target.height / 2;
  const dx = Math.max(20, (x2 - x1) * 0.5);
  return {
    id: `${source.id}->${target.id}`,
    fromId: source.id,
    toId: target.id,
    path: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
    bucket,
  };
}

function formatTriggerEventLabel(event: string | undefined): string {
  const clean = (event ?? '').trim();
  if (!clean) return '';
  return clean.replace(/_/g, ' ');
}

function bucketMermaidSymbol(bucket: CheckBucket): string {
  switch (bucket) {
    case 'fail':
      return '✕';
    case 'pending':
      return '◌';
    case 'skipped':
      return '–';
    case 'pass':
    default:
      return '✓';
  }
}

function escapeMermaidLabel(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/"/g, "'")
    .replace(/[\r\n]+/g, ' ')
    .replace(/[<>]/g, ' ')
    .trim();
}

function stripAnsiCodes(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/\x1b\[[0-9;]*m/g, '');
}

function classifyAndParseLogLine(
  lineNo: number,
  timestamp: string | undefined,
  timestampIso: string | undefined,
  body: string,
): ParsedLogLine {
  const clean = stripAnsiCodes(body);
  const trimmed = clean.trim();
  if (OMITTED_MARKER_RE.test(trimmed)) {
    return {
      lineNo,
      timestamp,
      ...(timestampIso ? { timestampIso } : {}),
      rawText: body,
      cleanText: trimmed,
      level: 'omitted',
      segments: [{ text: trimmed, tone: 'muted', bold: false, dim: true }],
    };
  }

  let level: ParsedLogLine['level'] = 'normal';
  let displayBody = body;

  const trimmedStart = clean.trimStart();
  if (trimmedStart.startsWith('##[error]')) {
    level = 'error';
    displayBody = stripLeadingWorkflowCommand(body, '##[error]');
  } else if (trimmedStart.startsWith('##[warning]')) {
    level = 'warning';
    displayBody = stripLeadingWorkflowCommand(body, '##[warning]');
  } else if (trimmedStart.startsWith('##[notice]')) {
    level = 'notice';
    displayBody = stripLeadingWorkflowCommand(body, '##[notice]');
  } else if (trimmedStart.startsWith('##[debug]')) {
    level = 'debug';
    displayBody = stripLeadingWorkflowCommand(body, '##[debug]');
  } else if (trimmedStart.startsWith('[command]')) {
    level = 'command';
    displayBody = stripLeadingWorkflowCommand(body, '[command]');
  } else if (/^\s*(?:Error:|FAIL\b|FAILED\b|panic:)/i.test(clean)) {
    level = 'error';
  }

  const segments = parseAnsiSegments(displayBody);
  return {
    lineNo,
    timestamp,
    ...(timestampIso ? { timestampIso } : {}),
    rawText: body,
    cleanText: stripAnsiCodes(displayBody),
    level,
    segments,
  };
}

function stripLeadingWorkflowCommand(body: string, prefix: string): string {
  const idx = body.indexOf(prefix);
  if (idx < 0) return body;
  return body.slice(0, idx) + body.slice(idx + prefix.length).trimStart();
}

function asOptionalString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed || undefined;
}

function asOptionalPositiveInt(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.trunc(val);
  }
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    const parsed = Number.parseInt(val.trim(), 10);
    return parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.trim());
    }
  }
  return out;
}

function normalizeStepMatchText(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function stripStepActionPrefix(norm: string): string {
  if (norm.startsWith('post run ')) return norm.slice('post run '.length).trim();
  if (norm.startsWith('post ')) return norm.slice('post '.length).trim();
  if (norm.startsWith('run ')) return norm.slice('run '.length).trim();
  return norm;
}

function parseIsoTimestampMs(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/(\.\d{3})\d+(?=(?:Z|[+-]\d{2}:?\d{2})$)/i, '$1');
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function resolveLogBlockTimestampMs(block: ParsedLogBlock): number | null {
  if (block.kind === 'line') {
    return parseIsoTimestampMs(block.line.timestampIso);
  }
  const direct = parseIsoTimestampMs(block.timestampIso);
  if (direct !== null) return direct;
  for (const ln of block.lines) {
    const ms = parseIsoTimestampMs(ln.timestampIso);
    if (ms !== null) return ms;
  }
  return null;
}

function isCheckLogStatus(val: string): val is CheckLogStatus {
  return (
    val === 'available' ||
    val === 'pending_live' ||
    val === 'check_output' ||
    val === 'permission_required' ||
    val === 'expired' ||
    val === 'unavailable'
  );
}
