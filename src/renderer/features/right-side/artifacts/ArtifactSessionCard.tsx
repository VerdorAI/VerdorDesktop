/**
 * `[Renderer]` 对话时间线产物活态卡片组件与强类型安全提取器（`design/0071` / `design/0093` §6.2）。
 *
 * @remarks
 * 优先消费服务端下发的强类型 `toolMeta.artifact`（`create` / `update` / `import` / `restore` / `delete`），
 * 仅在 `toolMeta == null` 时对历史存量会话保留只读 JSON 降级提取：
 * - `PREPARING` / `RUNNING` 且 `artifactId === ''` 时按钮置 `disabled` 呼吸态不报错；
 * - 落定后点击显式透传所属会话 `nodeId`（多机混用精准路由），缓存缺失时按需触发 `fetchArtifactDetail`；
 * - 支持 `restore`（展示 `restoredFromVersion`）、`delete`（回收站徽标禁点预览）与 `conflict`（展示 `latestVersion`）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  FileText,
  Globe,
  History,
  Layers,
  Puzzle,
  Trash2,
} from 'lucide-react';
import { normalizeProtoUint64 } from '@shared/types/artifact';
import type { NativeToolPhase } from '@shared/types/index';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveEffectiveMotionMode, TRANSITION_INSTANT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useArtifactStore } from '@/stores/artifact.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { resolveArtifactTargetNodeId } from './artifactDeviceHelpers';
import { resolveArtifactTypeDisplayName } from './ArtifactList';

// ==============================
// 导出产物工具调用识别与安全提取纯函数
// ==============================

/** 时间线产物卡片对应的写/恢复/删除操作类别。 */
export type ArtifactSessionCardAction = 'create' | 'update' | 'import' | 'restore' | 'delete';

/** 从时间线工具调用安全提取出的产物卡片渲染数据。 */
export interface ArtifactSessionCardData {
  readonly action: ArtifactSessionCardAction;
  readonly artifactId: string;
  readonly title: string;
  readonly typeName: string;
  readonly version: number;
  /** 强类型原生执行阶段（仅携带 `toolMeta` 时填充）。 */
  readonly phase?: NativeToolPhase;
  /** `restore` 操作的源版本号。 */
  readonly restoredFromVersion?: number;
  /** 是否已完成删除（回收站状态，禁点预览）。 */
  readonly deleted?: boolean;
  /** 是否触发乐观锁版本冲突。 */
  readonly conflict?: boolean;
  /** 发生版本冲突时服务端最新版本号。 */
  readonly latestVersion?: number;
  /** 关联的工作区相对路径（已脱敏）。 */
  readonly linkedRelativePath?: string;
  /** 是否执行出错。 */
  readonly isError?: boolean;
}

const ARTIFACT_SESSION_TOOL_RE = /(?:^|__|[:./-])verdor_artifact_(create|update|import)$/i;

function parseJsonObjectSafe(raw: string | undefined): Record<string, unknown> | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    // 兼容部分 MCP 桥接将文本结果包在 `{ content: [{ type: 'text', text: '{...}' }] }` 中
    if (Array.isArray(obj.content)) {
      for (const block of obj.content) {
        if (
          block &&
          typeof block === 'object' &&
          (block as { type?: unknown }).type === 'text' &&
          typeof (block as { text?: unknown }).text === 'string'
        ) {
          const inner = parseJsonObjectSafe((block as { text: string }).text);
          if (inner) return inner;
        }
      }
    }
    return obj;
  } catch {
    return null;
  }
}

function readStringField(
  obj: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string {
  if (!obj) return '';
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function readNestedObject(
  obj: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): Record<string, unknown> | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return val as Record<string, unknown>;
    }
  }
  return null;
}

function readUintField(
  obj: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): number {
  if (!obj) return 0;
  for (const key of keys) {
    if (key in obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
      const parsed = normalizeProtoUint64(obj[key], 0);
      if (parsed > 0) return parsed;
    }
  }
  return 0;
}

function mapProtoArtifactAction(
  action: string | undefined,
): ArtifactSessionCardAction | null {
  switch (action) {
    case 'ARTIFACT_TOOL_ACTION_CREATE':
      return 'create';
    case 'ARTIFACT_TOOL_ACTION_UPDATE':
      return 'update';
    case 'ARTIFACT_TOOL_ACTION_IMPORT':
      return 'import';
    case 'ARTIFACT_TOOL_ACTION_RESTORE':
      return 'restore';
    case 'ARTIFACT_TOOL_ACTION_DELETE':
      return 'delete';
    default:
      return null;
  }
}

/**
 * 提取产物会话卡片渲染数据：
 * 1. 优先消费服务端强类型 `tool.toolMeta.artifact`（支持运行中 `artifactId === ''` 即刻出卡，
 *    并覆盖 `create`/`update`/`import`/`restore`/`delete`/`conflict`）；
 * 2. 仅在 `tool.toolMeta == null` 时回退历史只读正则与 JSON 解析。
 */
export function extractArtifactSessionCardData(
  tool: Pick<ToolCallTimelineItem, 'toolName' | 'inputJson' | 'output' | 'isError' | 'toolMeta'>,
): ArtifactSessionCardData | null {
  if (tool.toolMeta != null) {
    if (tool.toolMeta.detail !== 'artifact' || !tool.toolMeta.artifact) {
      return null;
    }
    const detail = tool.toolMeta.artifact;
    const action = mapProtoArtifactAction(detail.action);
    if (!action) {
      return null;
    }
    const version = normalizeProtoUint64(detail.version, 0);
    const restoredFromVersion = normalizeProtoUint64(detail.restoredFromVersion, 0);
    const latestVersion = normalizeProtoUint64(detail.latestVersion, 0);
    const linkedRelativePath = detail.linkedRelativePath.trim();
    const isDeleted = detail.deleted || action === 'delete';

    return {
      action,
      artifactId: detail.artifactId.trim(),
      title: detail.title.trim(),
      typeName: detail.typeName.trim(),
      version,
      phase: tool.toolMeta.phase,
      ...(restoredFromVersion > 0 ? { restoredFromVersion } : {}),
      ...(isDeleted ? { deleted: true } : {}),
      ...(detail.conflict ? { conflict: true } : {}),
      ...(latestVersion > 0 ? { latestVersion } : {}),
      ...(linkedRelativePath ? { linkedRelativePath } : {}),
      ...(tool.isError ||
      tool.toolMeta.phase === 'NATIVE_TOOL_PHASE_FAILED' ||
      tool.toolMeta.phase === 'NATIVE_TOOL_PHASE_DENIED'
        ? { isError: true }
        : {}),
    };
  }

  // 历史存量会话降级路径（仅 toolMeta == null）
  if (tool.isError) return null;
  const match = ARTIFACT_SESSION_TOOL_RE.exec((tool.toolName || '').trim());
  if (!match) return null;

  const action = match[1]!.toLowerCase() as 'create' | 'update' | 'import';
  const outObj = parseJsonObjectSafe(tool.output);
  const inpObj = parseJsonObjectSafe(tool.inputJson);

  const outArtifact = readNestedObject(outObj, ['artifact']);
  const outVersionMeta = readNestedObject(outObj, ['versionMeta', 'version_meta']);

  const artifactId =
    readStringField(outArtifact, ['artifactId', 'artifact_id']) ||
    readStringField(outObj, ['artifact_id', 'artifactId']) ||
    readStringField(inpObj, ['artifact_id', 'artifactId']);

  if (!artifactId) {
    return null;
  }

  const title =
    readStringField(outArtifact, ['title']) ||
    readStringField(outObj, ['title']) ||
    readStringField(inpObj, ['title']) ||
    readStringField(inpObj, ['source_path', 'sourcePath']).split(/[\\/]/).pop() ||
    '';

  const typeName =
    readStringField(outArtifact, ['typeName', 'type_name']) ||
    readStringField(outObj, ['type_name', 'typeName']) ||
    readStringField(inpObj, ['type_name', 'typeName']);

  const directVersion =
    readUintField(outVersionMeta, ['version']) ||
    readUintField(outArtifact, ['headVersion', 'head_version']) ||
    readUintField(outObj, ['version', 'headVersion', 'head_version']);

  const baseVersion = readUintField(inpObj, ['base_version', 'baseVersion']);
  const version =
    directVersion ||
    (action === 'update' && baseVersion > 0 ? baseVersion + 1 : action === 'create' ? 1 : 0);

  return {
    action,
    artifactId,
    title,
    typeName,
    version,
  };
}

// ==============================
// 导出会话时间线产物卡片组件
// ==============================

/**
 * {@link ArtifactSessionCard} 组件属性契约。
 */
export interface ArtifactSessionCardProps {
  /** 从工具调用安全提取的产物卡片数据。 */
  readonly data: ArtifactSessionCardData;
  /** 对应工具调用是否仍处于运行中。 */
  readonly isRunning?: boolean;
  /** 可选显式所属设备节点 ID（多机混用精准定位；缺省时回落当前会话 `nodeId`）。 */
  readonly explicitNodeId?: string | null;
  /** 可选自定义打开回调（缺省时自动切换 Right Side `'artifacts'` 并展开对应产物 Sheet）。 */
  readonly onOpenArtifact?: (artifactId: string, version?: number) => void;
  /** 可选附加样式类名。 */
  readonly className?: string;
}

function renderCardTypeIcon(
  typeName: string,
  options: { readonly isDeleted: boolean; readonly isConflict: boolean; readonly isRestore: boolean },
): React.ReactNode {
  if (options.isDeleted) {
    return <Trash2 className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (options.isConflict) {
    return <AlertTriangle className="size-3.5 text-amber" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (options.isRestore) {
    return <History className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (typeName === 'document') {
    return <FileText className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (typeName === 'web') {
    return <Globe className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (typeName) {
    return <Puzzle className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
  }
  return <Layers className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
}

/**
 * `[Renderer]` 对话时间线内嵌产物活态/已落定/恢复/删除/冲突交互卡片。
 */
export const ArtifactSessionCard: React.FC<ArtifactSessionCardProps> = ({
  data,
  isRunning = false,
  explicitNodeId,
  onOpenArtifact,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const cleanArtifactId = data.artifactId.trim();
  const storedArtifact = useArtifactStore((s) =>
    cleanArtifactId ? (s.artifactsById[cleanArtifactId] ?? null) : null,
  );
  const typesCatalog = useArtifactStore((s) => s.typesCatalog);
  const writingLive = useArtifactStore((s) =>
    cleanArtifactId ? Boolean(s.writingByArtifactId[cleanArtifactId]?.live) : false,
  );
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const resolvedTypeName = data.typeName || storedArtifact?.typeName || '';
  const typeLabel = resolveArtifactTypeDisplayName(resolvedTypeName, typesCatalog, t);
  const resolvedTitle = data.title || storedArtifact?.title || typeLabel;
  const resolvedVersion = data.version || storedArtifact?.headVersion || 0;

  const isPhaseActive =
    data.phase === 'NATIVE_TOOL_PHASE_PREPARING' || data.phase === 'NATIVE_TOOL_PHASE_RUNNING';
  const liveActive = isRunning || isPhaseActive || writingLive;
  const isDeleted = Boolean(data.deleted || data.action === 'delete');
  const isConflict = Boolean(data.conflict);
  const isFailed = Boolean(
    data.isError ||
      data.phase === 'NATIVE_TOOL_PHASE_FAILED' ||
      data.phase === 'NATIVE_TOOL_PHASE_DENIED',
  );
  const isPreparingWithoutId = !cleanArtifactId && liveActive && !isDeleted && !isFailed;
  const isDisabled = !cleanArtifactId || isDeleted;

  let actionLabel: string;
  if (isDeleted) {
    actionLabel = t('artifacts.sessionCard.deletedLabel');
  } else if (isConflict) {
    actionLabel = t('artifacts.sessionCard.conflictLabel');
  } else if (isFailed) {
    actionLabel = t('artifacts.sessionCard.failedLabel');
  } else if (isPreparingWithoutId) {
    actionLabel =
      data.action === 'import'
        ? t('artifacts.sessionCard.importingLabel')
        : data.action === 'update'
          ? t('artifacts.sessionCard.updatingLabel')
          : t('artifacts.sessionCard.preparingLabel');
  } else if (data.action === 'restore') {
    actionLabel = t('artifacts.sessionCard.restoredLabel');
  } else if (data.action === 'import') {
    actionLabel = t('artifacts.sessionCard.importedLabel');
  } else if (data.action === 'update') {
    actionLabel = t('artifacts.sessionCard.updatedLabel');
  } else {
    actionLabel = t('artifacts.sessionCard.createdLabel');
  }

  const handleOpen = React.useCallback(() => {
    if (isDisabled) return;
    if (onOpenArtifact) {
      onOpenArtifact(cleanArtifactId, resolvedVersion || undefined);
      return;
    }
    const sessionNodeId =
      explicitNodeId?.trim() ||
      useSessionStore.getState().activeSessionKey?.nodeId?.trim() ||
      undefined;
    const artifactStore = useArtifactStore.getState();
    const existing = artifactStore.artifactsById[cleanArtifactId];
    const targetNodeId = resolveArtifactTargetNodeId({
      explicitNodeId: sessionNodeId,
      artifact: existing,
      artifactId: cleanArtifactId,
    });
    const targetVersion =
      resolvedVersion > 0 && existing && resolvedVersion < existing.headVersion
        ? resolvedVersion
        : null;
    artifactStore.selectArtifact(cleanArtifactId, targetVersion, targetNodeId);
    if (!existing) {
      if (typeof artifactStore.fetchArtifactDetail === 'function') {
        void artifactStore.fetchArtifactDetail(cleanArtifactId, targetNodeId);
      } else {
        void artifactStore.refreshArtifact(cleanArtifactId, false, targetNodeId);
      }
    }
    const seenTarget = Math.max(resolvedVersion, existing?.headVersion ?? 0);
    if (seenTarget > 0) {
      void artifactStore.markArtifactSeen(cleanArtifactId, seenTarget, targetNodeId);
    }
    const ui = useUiStore.getState();
    ui.openModuleInPane(0, 'artifacts');
    ui.selectItemForSheet(0, cleanArtifactId);
  }, [cleanArtifactId, explicitNodeId, isDisabled, onOpenArtifact, resolvedVersion]);

  const microTransition =
    effectiveMotionMode === 'full'
      ? { duration: 0.08, ease: 'easeOut' as const }
      : TRANSITION_INSTANT;

  return (
    <button
      type="button"
      disabled={isDisabled}
      data-slot="artifact-session-card"
      data-artifact-id={cleanArtifactId}
      data-artifact-action={data.action}
      data-artifact-phase={data.phase ?? undefined}
      data-artifact-preparing={isPreparingWithoutId ? 'true' : undefined}
      data-artifact-deleted={isDeleted ? 'true' : undefined}
      data-artifact-conflict={isConflict ? 'true' : undefined}
      data-open-artifact={cleanArtifactId || undefined}
      aria-label={t('artifacts.sessionCard.openAria', { title: resolvedTitle })}
      onClick={handleOpen}
      className={cn(
        'group/card flex w-full max-w-[440px] items-center gap-2.5 rounded-lg bg-muted/45 px-3 py-2 text-left text-foreground tx-fast select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
        isDisabled
          ? 'cursor-default opacity-85'
          : 'cursor-pointer hover:bg-accent/70',
        isConflict && 'border border-amber/35 bg-amber/10',
        className,
      )}
    >
      <span
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-md',
          isDeleted
            ? 'bg-muted'
            : isConflict
              ? 'bg-amber/15'
              : 'bg-emphasis/10',
        )}
      >
        {renderCardTypeIcon(resolvedTypeName, {
          isDeleted,
          isConflict,
          isRestore: data.action === 'restore',
        })}
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span
            className={cn(
              'truncate text-[13px] font-medium',
              isDeleted
                ? 'text-muted-foreground line-through'
                : isPreparingWithoutId
                  ? 'verdor-step-text-shimmer text-foreground'
                  : 'text-foreground',
            )}
          >
            {resolvedTitle}
          </span>
          {resolvedVersion > 0 && !isDeleted ? (
            <span
              data-slot="artifact-session-card-version"
              className="shrink-0 rounded-sm bg-background/80 px-1.5 py-px font-mono text-[10.5px] text-muted-foreground tabular"
            >
              {t('artifacts.sessionCard.versionBadge', { version: resolvedVersion })}
            </span>
          ) : null}
          {data.action === 'restore' && data.restoredFromVersion && data.restoredFromVersion > 0 ? (
            <span
              data-slot="artifact-session-card-restored-from"
              className="shrink-0 rounded-sm bg-emphasis/10 px-1.5 py-px font-mono text-[10.5px] text-emphasis tabular"
            >
              {t('artifacts.sessionCard.restoredFromBadge', { version: data.restoredFromVersion })}
            </span>
          ) : null}
          {isConflict && data.latestVersion && data.latestVersion > 0 ? (
            <span
              data-slot="artifact-session-card-conflict"
              className="shrink-0 rounded-sm bg-amber/15 px-1.5 py-px font-mono text-[10.5px] font-medium text-amber tabular"
            >
              {t('artifacts.sessionCard.conflictLatestBadge', { version: data.latestVersion })}
            </span>
          ) : null}
          {isDeleted ? (
            <span
              data-slot="artifact-session-card-deleted"
              className="shrink-0 rounded-sm bg-muted px-1.5 py-px text-[10.5px] text-muted-foreground"
            >
              {t('artifacts.badges.deleted')}
            </span>
          ) : null}
          {liveActive ? (
            <m.span
              data-slot="artifact-session-card-live"
              initial={effectiveMotionMode === 'full' ? { opacity: 0.4 } : false}
              animate={{ opacity: 1 }}
              transition={microTransition}
              className="inline-flex size-1.5 shrink-0 rounded-full bg-primary dot-running"
              aria-hidden="true"
            />
          ) : null}
        </span>

        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span className={cn(isFailed && 'text-destructive', isConflict && 'text-amber')}>
            {actionLabel}
          </span>
          <span>·</span>
          <span>{typeLabel}</span>
          {data.linkedRelativePath ? (
            <>
              <span>·</span>
              <span
                data-slot="artifact-session-card-linked"
                className="truncate font-mono text-[11px]"
                title={data.linkedRelativePath}
              >
                {t('artifacts.sessionCard.linkedFileBadge', { path: data.linkedRelativePath })}
              </span>
            </>
          ) : null}
        </span>
      </span>

      {!isDisabled ? (
        <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-emphasis/90 tx-fast group-hover/card:text-emphasis">
          <span>{t('artifacts.sessionCard.openArtifact')}</span>
          <ArrowUpRight
            className="size-3.5 transition-transform duration-150 ease-out group-hover/card:translate-x-0.5 group-hover/card:-translate-y-0.5"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </span>
      ) : null}
    </button>
  );
};
ArtifactSessionCard.displayName = 'ArtifactSessionCard';
