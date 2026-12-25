/**
 * `[Renderer]` 对话时间线产物创建/更新/导入卡片组件与安全提取器（`design/0071` / `plan/0083` Stage 4A）。
 *
 * @remarks
 * 在 {@link TimelineStep} 中识别 `verdor_artifact_create`、`verdor_artifact_update` 与
 * `verdor_artifact_import`（兼容任意 MCP 命名空间前缀），从入参/出参 JSON 中安全提取产物元数据
 * 并渲染简洁克制的卡片（无机械框线、默认 `select-none`）；点击直达右侧栏 `'artifacts'` 标签并
 * 选中目标产物展开详情 Sheet。若元数据提取失败或工具报错，由调用方安全回退原工具行不崩。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { ArrowUpRight, FileText, Globe, Layers, Puzzle } from 'lucide-react';
import { normalizeProtoUint64 } from '@shared/types/artifact';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveEffectiveMotionMode, TRANSITION_INSTANT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useArtifactStore } from '@/stores/artifact.store';
import { useUiStore } from '@/stores/ui.store';
import { resolveArtifactTargetNodeId } from './artifactDeviceHelpers';
import { resolveArtifactTypeDisplayName } from './ArtifactList';

// ==============================
// 导出产物工具调用识别与安全提取纯函数
// ==============================

/** 时间线产物卡片对应的写操作类别。 */
export type ArtifactSessionCardAction = 'create' | 'update' | 'import';

/** 从时间线工具调用安全提取出的产物卡片渲染数据。 */
export interface ArtifactSessionCardData {
  readonly action: ArtifactSessionCardAction;
  readonly artifactId: string;
  readonly title: string;
  readonly typeName: string;
  readonly version: number;
}

const ARTIFACT_SESSION_TOOL_RE =
  /(?:^|__|[:./-])verdor_artifact_(create|update|import)$/i;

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

/**
 * 识别 `verdor_artifact_create` / `verdor_artifact_update` / `verdor_artifact_import`
 * （含可选 MCP 前缀）并从输入/输出 JSON 中安全提取产物标识、标题、类型与版本号。
 *
 * @remarks
 * 若工具名不匹配、执行报错，或无法提取到有效 `artifact_id`（例如流式创建尚无返回 ID），
 * 均安全返回 `null`，调用方回退渲染原有工具调用行而不崩溃。
 */
export function extractArtifactSessionCardData(
  tool: Pick<ToolCallTimelineItem, 'toolName' | 'inputJson' | 'output' | 'isError'>,
): ArtifactSessionCardData | null {
  if (tool.isError) return null;
  const match = ARTIFACT_SESSION_TOOL_RE.exec((tool.toolName || '').trim());
  if (!match) return null;

  const action = match[1]!.toLowerCase() as ArtifactSessionCardAction;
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
  /** 可选自定义打开回调（缺省时自动切换 Right Side `'artifacts'` 并展开对应产物 Sheet）。 */
  readonly onOpenArtifact?: (artifactId: string, version?: number) => void;
  /** 可选附加样式类名。 */
  readonly className?: string;
}

function renderCardTypeIcon(typeName: string): React.ReactNode {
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
 * `[Renderer]` 对话时间线内嵌产物创建/更新/导入精简交互卡片。
 */
export const ArtifactSessionCard: React.FC<ArtifactSessionCardProps> = ({
  data,
  isRunning = false,
  onOpenArtifact,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const storedArtifact = useArtifactStore((s) => s.artifactsById[data.artifactId] ?? null);
  const typesCatalog = useArtifactStore((s) => s.typesCatalog);
  const writingLive = useArtifactStore((s) => Boolean(s.writingByArtifactId[data.artifactId]?.live));
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const resolvedTypeName = data.typeName || storedArtifact?.typeName || '';
  const typeLabel = resolveArtifactTypeDisplayName(resolvedTypeName, typesCatalog, t);
  const resolvedTitle = data.title || storedArtifact?.title || typeLabel;
  const resolvedVersion = data.version || storedArtifact?.headVersion || 0;
  const liveActive = isRunning || writingLive;

  const actionLabel =
    data.action === 'create'
      ? t('artifacts.sessionCard.createdLabel')
      : data.action === 'import'
        ? t('artifacts.sessionCard.importedLabel')
        : t('artifacts.sessionCard.updatedLabel');

  const handleOpen = React.useCallback(() => {
    if (onOpenArtifact) {
      onOpenArtifact(data.artifactId, resolvedVersion || undefined);
      return;
    }
    const artifactStore = useArtifactStore.getState();
    const existing = artifactStore.artifactsById[data.artifactId];
    const targetNodeId = resolveArtifactTargetNodeId({
      artifact: existing,
      artifactId: data.artifactId,
    });
    const targetVersion =
      resolvedVersion > 0 && existing && resolvedVersion < existing.headVersion
        ? resolvedVersion
        : null;
    artifactStore.selectArtifact(data.artifactId, targetVersion, targetNodeId);
    const seenTarget = Math.max(resolvedVersion, existing?.headVersion ?? 0);
    if (seenTarget > 0) {
      void artifactStore.markArtifactSeen(data.artifactId, seenTarget, targetNodeId);
    }
    const ui = useUiStore.getState();
    ui.openModuleInPane(0, 'artifacts');
    ui.selectItemForSheet(0, data.artifactId);
  }, [data.artifactId, onOpenArtifact, resolvedVersion]);

  const microTransition =
    effectiveMotionMode === 'full'
      ? { duration: 0.08, ease: 'easeOut' as const }
      : TRANSITION_INSTANT;

  return (
    <button
      type="button"
      data-slot="artifact-session-card"
      data-artifact-id={data.artifactId}
      data-artifact-action={data.action}
      data-open-artifact={data.artifactId}
      aria-label={t('artifacts.sessionCard.openAria', { title: resolvedTitle })}
      onClick={handleOpen}
      className={cn(
        'group/card flex w-full max-w-[440px] cursor-pointer items-center gap-2.5 rounded-lg bg-muted/45 px-3 py-2 text-left text-foreground tx-fast select-none hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
        className,
      )}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-emphasis/10">
        {renderCardTypeIcon(resolvedTypeName)}
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[13px] font-medium text-foreground">
            {resolvedTitle}
          </span>
          {resolvedVersion > 0 ? (
            <span
              data-slot="artifact-session-card-version"
              className="shrink-0 rounded-sm bg-background/80 px-1.5 py-px font-mono text-[10.5px] text-muted-foreground tabular"
            >
              {t('artifacts.sessionCard.versionBadge', { version: resolvedVersion })}
            </span>
          ) : null}
          {liveActive ? (
            <m.span
              data-slot="artifact-session-card-live"
              initial={effectiveMotionMode === 'full' ? { opacity: 0.4 } : false}
              animate={{ opacity: 1 }}
              transition={microTransition}
              className="inline-flex size-1.5 shrink-0 rounded-full bg-primary"
              aria-hidden="true"
            />
          ) : null}
        </span>

        <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span>{actionLabel}</span>
          <span>·</span>
          <span>{typeLabel}</span>
        </span>
      </span>

      <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-emphasis/90 tx-fast group-hover/card:text-emphasis">
        <span>{t('artifacts.sessionCard.openArtifact')}</span>
        <ArrowUpRight
          className="size-3.5 transition-transform duration-150 ease-out group-hover/card:translate-x-0.5 group-hover/card:-translate-y-0.5"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </span>
    </button>
  );
};
ArtifactSessionCard.displayName = 'ArtifactSessionCard';
