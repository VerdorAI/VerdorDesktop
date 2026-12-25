/**
 * `[Renderer]` 同屏双栏「标签管理」与项目板块共享单层弹窗集合（`design/0082`）。
 *
 * @remarks
 * 包含 6 个基于 `@/components/ui/dialog`（`@base-ui/react/dialog`）实现的单层受控模态框，
 * 嵌套深度严格 `<= 1`，严禁弹窗套弹窗，100% 绑定语义 CSS Token 与中文界面表达（`spec/0007`、`spec/0008`）：
 * - {@link TagEditorModal}：新建 / 编辑全局标签（实时大胶囊预览、字段级校验、6 档纸墨色与全套 Lucide 图标选择器）；
 * - {@link MergeTagsModal}：将 1 个或多个源标签合并至保留目标标签（多选时支持源标签内择一为目标）；
 * - {@link DeleteTagsConfirmModal}：单个 / 批量删除全局标签二次确认（明示绝不删除对话或本地文件）；
 * - {@link BatchRetagModal}：对话与项目共用的批量改标 / 分流弹窗（追加 / 从当前标签移至 / 批量移除）；
 * - {@link AttachReposToTagModal}：从已授权项目库多选尚未关联此标签的项目批量加入；
 * - {@link BatchDeleteSessionsModal}：批量删除对话前的运行态与独立工作目录风险预检二次确认。
 */

import * as React from 'react';
import { AlertTriangle, Check, GitMerge, Loader2, Search, Trash2, X } from 'lucide-react';
import type {
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
  SessionTagDefinition__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { LucideIconPicker } from '@/components/ui/lucide-icon-picker';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { TagPill } from '@/components/ui/tag-pill';
import {
  DEFAULT_TAG_ICON,
  TAG_COLOR_OPTIONS,
  normalizeTagIconName,
  resolveTagColorOption,
  type TagColorToken,
} from '@/components/ui/tag-registry';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { RepoAvatar } from './RepoAvatar';
import {
  classifyBatchDeleteSessions,
  estimateTagsImpact,
  repoMatchesTag,
  resolveTagCounts,
} from './tagViewHelpers';

// ==============================
// 导出全部弹窗属性契约
// ==============================

/** 新建 / 编辑全局标签弹窗提交载荷。 */
export interface TagEditorSubmitPayload {
  readonly tagId?: string;
  readonly name: string;
  readonly icon: string;
  readonly colorToken: TagColorToken;
}

/** {@link TagEditorModal} 组件输入属性。 */
export interface TagEditorModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly mode: 'create' | 'edit';
  readonly initialTag?: SessionTagDefinition__Output | null;
  readonly existingTags: readonly SessionTagDefinition__Output[];
  readonly affectedSessionCount?: number;
  readonly affectedRepoCount?: number;
  readonly onSubmit: (payload: TagEditorSubmitPayload) => Promise<void>;
}

/** {@link MergeTagsModal} 组件输入属性。 */
export interface MergeTagsModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly sourceTags: readonly SessionTagDefinition__Output[];
  readonly allTags: readonly SessionTagDefinition__Output[];
  readonly sessions: readonly SessionSummary__Output[];
  readonly repos: readonly RegisteredRepo__Output[];
  readonly onConfirm: (sourceTagIds: string[], targetTagId: string) => Promise<void>;
}

/** {@link DeleteTagsConfirmModal} 组件输入属性。 */
export interface DeleteTagsConfirmModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly tags: readonly SessionTagDefinition__Output[];
  readonly affectedSessionCount: number;
  readonly affectedRepoCount: number;
  readonly onConfirm: (tagIds: string[]) => Promise<void>;
}

/** 批量改标 / 分流操作模式。 */
export type BatchRetagMode = 'add' | 'move' | 'remove';

/** {@link BatchRetagModal} 组件输入属性。 */
export interface BatchRetagModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly targetKind: 'sessions' | 'repos';
  readonly targetCount: number;
  readonly currentTag?: SessionTagDefinition__Output | null;
  readonly allTags: readonly SessionTagDefinition__Output[];
  readonly onConfirm: (payload: {
    readonly mode: BatchRetagMode;
    readonly tagIds: string[];
  }) => Promise<void>;
}

/** {@link AttachReposToTagModal} 组件输入属性。 */
export interface AttachReposToTagModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly tag: SessionTagDefinition__Output | null;
  readonly allRepos: readonly RegisteredRepo__Output[];
  readonly allTags: readonly SessionTagDefinition__Output[];
  readonly onConfirm: (repoIdsToAdd: string[]) => Promise<void>;
}

/** {@link BatchDeleteSessionsModal} 组件输入属性。 */
export interface BatchDeleteSessionsModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly sessions: readonly SessionSummary__Output[];
  readonly projectsById: Readonly<Record<string, ProjectSummary__Output>>;
  readonly onConfirm: (options: {
    readonly cleanupWorktree: boolean;
    readonly forceDirtyWorktree: boolean;
  }) => Promise<void>;
}

// ==============================
// 私有校验与错误展示辅助
// ==============================

const MAX_TAG_NAME_RUNES = 16;

function runeLength(value: string): number {
  return Array.from(value).length;
}

function isUnimplementedRpcError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /UNIMPLEMENTED/i.test(message) || /\bHTTP\s+(404|501)\b/i.test(message);
}

function formatTagModalError(error: unknown, fallbackUnimplemented: string): string {
  if (isUnimplementedRpcError(error)) {
    return fallbackUnimplemented;
  }
  const presented = presentError(error);
  return presented.message || '操作失败，请稍后重试。';
}

// ==============================
// 1. 新建 / 编辑全局标签弹窗
// ==============================

/**
 * `[Renderer]` 新建 / 编辑全局标签单层弹窗（含实时大胶囊预览、名称校验、6 色点与全套 Lucide 搜索挑选器）。
 */
export const TagEditorModal: React.FC<TagEditorModalProps> = ({
  open,
  onOpenChange,
  mode,
  initialTag,
  existingTags,
  affectedSessionCount = 0,
  affectedRepoCount = 0,
  onSubmit,
}) => {
  const [name, setName] = React.useState('');
  const [icon, setIcon] = React.useState<string>(DEFAULT_TAG_ICON);
  const [colorToken, setColorToken] = React.useState<TagColorToken>('bamboo');
  const [touched, setTouched] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && initialTag) {
      setName(initialTag.name);
      setIcon(normalizeTagIconName(initialTag.icon));
      setColorToken(resolveTagColorOption(initialTag.colorToken).id);
    } else {
      setName('');
      setIcon(DEFAULT_TAG_ICON);
      setColorToken('bamboo');
    }
    setTouched(false);
    setSubmitting(false);
    setSubmitError(null);
  }, [initialTag, mode, open]);

  const trimmedName = name.trim();
  const nameRuneCount = runeLength(trimmedName);

  const validationError = React.useMemo<string | null>(() => {
    if (!trimmedName) {
      return touched ? '请输入标签名称' : null;
    }
    if (nameRuneCount > MAX_TAG_NAME_RUNES) {
      return `标签名称不超过 ${MAX_TAG_NAME_RUNES} 个字符`;
    }
    const lower = trimmedName.toLowerCase();
    const editingId = mode === 'edit' ? initialTag?.tagId : undefined;
    const duplicate = existingTags.some(
      (tag) => tag.tagId !== editingId && tag.name.trim().toLowerCase() === lower,
    );
    if (duplicate) {
      return '已有同名标签，请换一个名称或使用合并功能';
    }
    return null;
  }, [existingTags, initialTag?.tagId, mode, nameRuneCount, touched, trimmedName]);

  const displayedFieldError = validationError ?? submitError;
  const canSubmit = Boolean(trimmedName) && !validationError && !submitting;

  const handleFormSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!trimmedName || validationError || submitting) return;

    setSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmit({
        ...(mode === 'edit' && initialTag?.tagId ? { tagId: initialTag.tagId } : {}),
        name: trimmedName,
        icon: normalizeTagIconName(icon),
        colorToken,
      });
      onOpenChange(false);
    } catch (error) {
      const msg = presentError(error).message;
      if (/already exists|duplicate|重名|已存在/i.test(msg)) {
        setSubmitError('已有同名标签，请换一个名称或使用合并功能');
      } else {
        setSubmitError(msg || '保存标签失败，请稍后重试。');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!submitting) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        data-slot="tag-editor-modal"
        className="max-h-[calc(100vh-2rem)] max-w-[520px] overflow-y-auto select-none"
      >
        <form onSubmit={(event) => void handleFormSubmit(event)} className="min-w-0 space-y-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{mode === 'edit' ? '编辑全局标签' : '新建全局标签'}</DialogTitle>
            <DialogDescription>
              {mode === 'edit'
                ? '修改后将实时同步到所有关联此标签的对话与项目。'
                : '创建后可同时用于对话分组与项目标记，支持挑选全套 Lucide 线性图标。'}
            </DialogDescription>
          </DialogHeader>

          {/* 顶部实时大号标签胶囊预览 */}
          <div
            data-slot="tag-editor-preview"
            className="flex items-center justify-between gap-3 rounded-lg border border-border/75 bg-muted/45 px-3.5 py-2.5"
          >
            <span className="text-[12px] text-muted-foreground">实时效果预览</span>
            <TagPill
              name={trimmedName || '标签预览'}
              icon={icon}
              colorToken={colorToken}
              size="lg"
            />
          </div>

          {/* 标签名称输入与实时校验 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="verdor-tag-editor-name"
                className="text-[12px] font-medium text-foreground"
              >
                标签名称
              </label>
              <span
                className={cn(
                  'font-mono text-[11px] tabular-nums',
                  nameRuneCount > MAX_TAG_NAME_RUNES
                    ? 'text-destructive'
                    : 'text-muted-foreground',
                )}
              >
                {nameRuneCount} / {MAX_TAG_NAME_RUNES}
              </span>
            </div>
            <input
              id="verdor-tag-editor-name"
              type="text"
              autoFocus
              maxLength={MAX_TAG_NAME_RUNES * 2}
              value={name}
              disabled={submitting}
              aria-invalid={Boolean(displayedFieldError) || undefined}
              aria-describedby={displayedFieldError ? 'verdor-tag-editor-name-error' : undefined}
              data-slot="tag-editor-name-input"
              onChange={(event) => {
                setName(event.target.value);
                if (!touched) setTouched(true);
                if (submitError) setSubmitError(null);
              }}
              onBlur={() => setTouched(true)}
              placeholder="例如：排障、架构设计、版本发布"
              className={cn(
                'h-9 w-full select-text rounded-lg border bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus-visible:outline-none',
                displayedFieldError
                  ? 'border-destructive focus:border-destructive'
                  : 'border-input focus:border-primary',
              )}
            />
            {displayedFieldError ? (
              <p
                id="verdor-tag-editor-name-error"
                role="alert"
                data-slot="tag-editor-name-error"
                className="text-[11.5px] text-destructive"
              >
                {displayedFieldError}
              </p>
            ) : null}
          </div>

          {/* 6 档幽篁纸墨语义色点 */}
          <div className="space-y-1.5">
            <span className="block text-[12px] font-medium text-foreground">纸墨语义色</span>
            <div
              role="radiogroup"
              aria-label="选择标签语义色"
              className="flex flex-wrap items-center gap-2"
            >
              {TAG_COLOR_OPTIONS.map((opt) => {
                const selected = colorToken === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={opt.label}
                    disabled={submitting}
                    data-slot="tag-editor-color-opt"
                    data-color-token={opt.id}
                    onClick={() => setColorToken(opt.id)}
                    className={cn(
                      'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12px] tx-fast',
                      selected
                        ? 'border-emphasis bg-emphasis/10 font-medium text-foreground'
                        : 'border-border/75 bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    <span
                      className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full"
                      style={{ backgroundColor: opt.swatchVar }}
                    >
                      {selected ? (
                        <Check
                          className="size-2.5 text-background"
                          strokeWidth={3}
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 全套 Lucide 图标搜索挑选器 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-foreground">标签图标</span>
              <span className="font-mono text-[11px] text-muted-foreground">
                支持搜索全套 2,465 枚 Lucide 图标
              </span>
            </div>
            <LucideIconPicker
              value={icon}
              disabled={submitting}
              onChange={(nextIcon) => setIcon(nextIcon)}
            />
          </div>

          {/* 编辑态同步影响温和提示 */}
          {mode === 'edit' ? (
            <div
              data-slot="tag-editor-edit-impact"
              className="rounded-lg border border-border/75 bg-muted/45 px-3 py-2 text-[12px] text-muted-foreground"
            >
              修改名称、图标或颜色将同步更新到{' '}
              <strong className="font-medium text-foreground tabular-nums">
                {affectedSessionCount}
              </strong>{' '}
              条对话与{' '}
              <strong className="font-medium text-foreground tabular-nums">
                {affectedRepoCount}
              </strong>{' '}
              个项目。
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
              className="shrink-0"
            >
              取消
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!canSubmit}
              data-slot="tag-editor-submit-btn"
              className="shrink-0"
            >
              {submitting ? (
                <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} aria-hidden="true" />
              ) : null}
              <span>
                {submitting
                  ? mode === 'edit'
                    ? '保存中…'
                    : '创建中…'
                  : mode === 'edit'
                    ? '保存更改'
                    : '创建标签'}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
TagEditorModal.displayName = 'TagEditorModal';

// ==============================
// 2. 合并全局标签弹窗
// ==============================

/**
 * `[Renderer]` 合并标签单层弹窗（支持单个或多个源标签合并至保留目标；多选时支持直接择一为目标）。
 */
export const MergeTagsModal: React.FC<MergeTagsModalProps> = ({
  open,
  onOpenChange,
  sourceTags,
  allTags,
  sessions,
  repos,
  onConfirm,
}) => {
  const [targetTagId, setTargetTagId] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const initialSourceIdSet = React.useMemo(
    () => new Set(sourceTags.map((tag) => tag.tagId)),
    [sourceTags],
  );

  // 若选中的源标签 >= 2，允许直接从中择一作为目标保留项，也允许合并到其他已有标签；
  // 若仅选 1 个源标签，则目标候选过滤掉该源标签自身。
  const candidateTargets = React.useMemo(() => {
    const base =
      sourceTags.length >= 2
        ? [
            ...sourceTags,
            ...allTags.filter((tag) => !initialSourceIdSet.has(tag.tagId)),
          ]
        : allTags.filter((tag) => !initialSourceIdSet.has(tag.tagId));
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((tag) => tag.name.toLowerCase().includes(q));
  }, [allTags, initialSourceIdSet, query, sourceTags]);

  React.useEffect(() => {
    if (!open) return;
    setQuery('');
    setSubmitting(false);
    setError(null);
    if (sourceTags.length >= 2) {
      setTargetTagId(sourceTags[0]?.tagId ?? '');
    } else {
      const firstOther = allTags.find((tag) => !initialSourceIdSet.has(tag.tagId));
      setTargetTagId(firstOther?.tagId ?? '');
    }
  }, [allTags, initialSourceIdSet, open, sourceTags]);

  const effectiveSourceTags = React.useMemo(
    () => sourceTags.filter((tag) => tag.tagId !== targetTagId),
    [sourceTags, targetTagId],
  );

  const effectiveSourceIds = React.useMemo(
    () => effectiveSourceTags.map((tag) => tag.tagId),
    [effectiveSourceTags],
  );

  const targetTag = React.useMemo(
    () => allTags.find((tag) => tag.tagId === targetTagId) ?? null,
    [allTags, targetTagId],
  );

  const impact = React.useMemo(
    () => estimateTagsImpact(effectiveSourceIds, sessions, repos, allTags),
    [allTags, effectiveSourceIds, repos, sessions],
  );

  const canConfirm = Boolean(targetTag) && effectiveSourceIds.length > 0 && !submitting;

  const handleConfirm = async () => {
    if (!canConfirm || !targetTag) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(effectiveSourceIds, targetTag.tagId);
      onOpenChange(false);
    } catch (err) {
      setError(
        formatTagModalError(
          err,
          '当前连接的本机服务版本暂不支持合并标签，请升级后重试。',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!submitting) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        data-slot="merge-tags-modal"
        className="max-h-[calc(100vh-2rem)] max-w-[520px] overflow-y-auto select-none"
      >
        <DialogHeader className="pr-8">
          <DialogTitle>合并标签</DialogTitle>
          <DialogDescription>
            将重复或近义标签无损合并到同一目标标签，关联对话与项目自动去重保留。
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3.5">
          {/* 待合并并移除的源标签预览 */}
          <div className="space-y-1.5">
            <span className="block text-[12px] font-medium text-foreground">
              待合并并移除的源标签（{effectiveSourceTags.length}）
            </span>
            {effectiveSourceTags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {effectiveSourceTags.map((tag) => (
                  <TagPill
                    key={tag.tagId}
                    name={tag.name}
                    icon={tag.icon}
                    colorToken={tag.colorToken}
                    size="md"
                  />
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-muted-foreground">
                请至少保留 1 个源标签参与合并。
              </p>
            )}
          </div>

          {/* 选择保留目标标签 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-foreground">选择保留的目标标签</span>
              {sourceTags.length >= 2 ? (
                <span className="text-[11px] text-muted-foreground">
                  可从已选标签中直接择一保留
                </span>
              ) : null}
            </div>

            {allTags.length > 6 ? (
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={query}
                  disabled={submitting}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索目标标签…"
                  aria-label="搜索目标保留标签"
                  className="h-8 w-full select-text rounded-md border border-input bg-background pr-3 pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus-visible:outline-none"
                />
              </div>
            ) : null}

            <div
              role="radiogroup"
              aria-label="目标保留标签列表"
              className="max-h-[220px] space-y-1 overflow-y-auto pr-0.5"
            >
              {candidateTargets.length === 0 ? (
                <div className="rounded-lg border border-border/70 bg-muted/30 px-3 py-5 text-center text-[12px] text-muted-foreground">
                  没有可选的目标标签
                </div>
              ) : (
                candidateTargets.map((candidate) => {
                  const selected = candidate.tagId === targetTagId;
                  const counts = resolveTagCounts(candidate, sessions, repos, allTags);
                  const isFromSelection =
                    sourceTags.length >= 2 && initialSourceIdSet.has(candidate.tagId);
                  return (
                    <button
                      key={candidate.tagId}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={submitting}
                      data-slot="merge-target-option"
                      data-tag-id={candidate.tagId}
                      onClick={() => {
                        setTargetTagId(candidate.tagId);
                        if (error) setError(null);
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left tx-fast',
                        selected
                          ? 'border-emphasis bg-emphasis/10'
                          : 'border-border/80 bg-card hover:bg-accent/55',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={cn(
                            'flex size-4 shrink-0 items-center justify-center rounded-full border tx-fast',
                            selected
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-input bg-background',
                          )}
                        >
                          {selected ? <Check className="size-2.5" strokeWidth={3} /> : null}
                        </span>
                        <TagPill
                          name={candidate.name}
                          icon={candidate.icon}
                          colorToken={candidate.colorToken}
                          size="sm"
                          className="pointer-events-none"
                        />
                        {isFromSelection ? (
                          <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                            已选中
                          </span>
                        ) : null}
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {counts.sessionCount} 对话 · {counts.repoCount} 项目
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* 实时影响预估 */}
          {targetTag && effectiveSourceTags.length > 0 ? (
            <div
              data-slot="merge-tags-impact"
              className="rounded-lg border border-border/75 bg-muted/45 px-3.5 py-2.5 text-[12px] leading-relaxed text-muted-foreground"
            >
              合并后，这{' '}
              <strong className="font-medium text-foreground tabular-nums">
                {effectiveSourceTags.length}
              </strong>{' '}
              个标签下的{' '}
              <strong className="font-medium text-foreground tabular-nums">
                {impact.affectedSessionCount}
              </strong>{' '}
              条对话与{' '}
              <strong className="font-medium text-foreground tabular-nums">
                {impact.affectedRepoCount}
              </strong>{' '}
              个项目将全部归入「
              <strong className="font-medium text-foreground">{targetTag.name}</strong>
              」，重复项自动去重，源标签会被移除。
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              data-slot="merge-tags-error"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            className="shrink-0"
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canConfirm}
            data-slot="merge-tags-confirm-btn"
            onClick={() => void handleConfirm()}
            className="shrink-0"
          >
            {submitting ? (
              <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <GitMerge className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{submitting ? '合并中…' : '合并标签'}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
MergeTagsModal.displayName = 'MergeTagsModal';

// ==============================
// 3. 删除 / 批量删除标签确认弹窗
// ==============================

/**
 * `[Renderer]` 单个或批量删除全局标签二次确认弹窗（明确承诺绝不删除对话或本地文件）。
 */
export const DeleteTagsConfirmModal: React.FC<DeleteTagsConfirmModalProps> = ({
  open,
  onOpenChange,
  tags,
  affectedSessionCount,
  affectedRepoCount,
  onConfirm,
}) => {
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setSubmitting(false);
    setError(null);
  }, [open, tags]);

  const count = tags.length;
  const singleTag = count === 1 ? tags[0] : null;
  const confirmLabel = singleTag ? '删除标签' : `删除 ${count} 个标签`;

  const handleConfirm = async () => {
    if (count === 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(tags.map((tag) => tag.tagId));
      onOpenChange(false);
    } catch (err) {
      setError(presentError(err).message || '删除标签失败，请稍后重试。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!submitting) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        data-slot="delete-tags-modal"
        className="max-w-[460px] select-none"
      >
        <DialogHeader className="pr-8">
          <DialogTitle>
            {singleTag ? `删除标签「${singleTag.name}」？` : `删除 ${count} 个标签？`}
          </DialogTitle>
          <DialogDescription>
            仅移除标签本身与关联，绝不会删除对话记录或本地项目文件。
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3">
          {count > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <TagPill
                  key={tag.tagId}
                  name={tag.name}
                  icon={tag.icon}
                  colorToken={tag.colorToken}
                  size="md"
                />
              ))}
            </div>
          ) : null}

          <div className="space-y-1 rounded-lg border border-amber-soft bg-amber-soft px-3.5 py-2.5 text-[12px] leading-relaxed text-foreground">
            <div>
              将从{' '}
              <strong className="font-medium tabular-nums">{affectedSessionCount}</strong>{' '}
              条对话与{' '}
              <strong className="font-medium tabular-nums">{affectedRepoCount}</strong>{' '}
              个项目中移除以上标签。
            </div>
            <div className="text-muted-foreground">
              仅移除标签本身与关联，绝不会删除对话记录或本地项目文件。
            </div>
          </div>

          {error ? (
            <div
              role="alert"
              data-slot="delete-tags-error"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            className="shrink-0"
          >
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={count === 0 || submitting}
            data-slot="delete-tags-confirm-btn"
            onClick={() => void handleConfirm()}
            className="shrink-0"
          >
            {submitting ? (
              <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{submitting ? '删除中…' : confirmLabel}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
DeleteTagsConfirmModal.displayName = 'DeleteTagsConfirmModal';

// ==============================
// 4. 批量改标 / 分流弹窗（对话与项目共用）
// ==============================

/**
 * `[Renderer]` 对话与项目共用的批量改标 / 分流单层弹窗（追加 / 从当前标签移至 / 批量移除）。
 */
export const BatchRetagModal: React.FC<BatchRetagModalProps> = ({
  open,
  onOpenChange,
  targetKind,
  targetCount,
  currentTag,
  allTags,
  onConfirm,
}) => {
  const [mode, setMode] = React.useState<BatchRetagMode>('add');
  const [query, setQuery] = React.useState('');
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setMode('add');
    setQuery('');
    setSelectedIds(new Set());
    setSubmitting(false);
    setError(null);
  }, [currentTag?.tagId, open, targetKind]);

  const entityLabel = targetKind === 'sessions' ? '对话' : '项目';
  const entityUnit = targetKind === 'sessions' ? '条' : '个';

  const modeOptions = React.useMemo(() => {
    const items: Array<{ readonly value: BatchRetagMode; readonly label: string }> = [
      { value: 'add', label: '追加标签' },
    ];
    if (currentTag) {
      items.push({ value: 'move', label: `从「${currentTag.name}」移至` });
    }
    items.push({ value: 'remove', label: '批量移除' });
    return items;
  }, [currentTag]);

  const candidateTags = React.useMemo(() => {
    const base =
      mode === 'move' && currentTag
        ? allTags.filter((tag) => tag.tagId !== currentTag.tagId)
        : allTags;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((tag) => tag.name.toLowerCase().includes(q));
  }, [allTags, currentTag, mode, query]);

  const toggleTag = React.useCallback((tagId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tagId)) next.delete(tagId);
      else next.add(tagId);
      return next;
    });
    setError(null);
  }, []);

  const selectedArray = React.useMemo(() => Array.from(selectedIds), [selectedIds]);
  const canSubmit = targetCount > 0 && selectedArray.length > 0 && !submitting;

  const handleConfirm = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm({ mode, tagIds: selectedArray });
      onOpenChange(false);
    } catch (err) {
      setError(
        formatTagModalError(
          err,
          `当前连接的本机服务版本暂不支持批量更新${entityLabel}标签，请升级后重试。`,
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!submitting) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        data-slot="batch-retag-modal"
        className="max-h-[calc(100vh-2rem)] max-w-[540px] overflow-y-auto select-none"
      >
        <DialogHeader className="pr-8">
          <DialogTitle>
            为已选 {targetCount} {entityUnit}
            {entityLabel}调整标签
          </DialogTitle>
          <DialogDescription>
            {currentTag
              ? `可为所选${entityLabel}追加标签、从「${currentTag.name}」移至其他标签，或批量移除指定标签。`
              : `可为所选${entityLabel}批量追加或移除全局标签。`}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3">
          <SegmentedControl
            role="radiogroup"
            tone="default"
            size="sm"
            ariaLabel="批量改标模式"
            dataSlot="batch-retag-mode"
            value={mode}
            onChange={(nextMode) => {
              setMode(nextMode);
              setSelectedIds(new Set());
              setError(null);
            }}
            options={modeOptions}
          />

          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              disabled={submitting}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索全局标签…"
              aria-label="搜索待选标签"
              className="h-8 w-full select-text rounded-md border border-input bg-background pr-7 pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus-visible:outline-none"
            />
            {query ? (
              <button
                type="button"
                aria-label="清空标签搜索"
                onClick={() => setQuery('')}
                className="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-muted hover:text-foreground"
              >
                <X className="size-3" strokeWidth={2} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div
            data-slot="batch-retag-matrix"
            className="max-h-[220px] min-h-[84px] overflow-y-auto rounded-lg border border-border/75 bg-card/50 p-2.5"
          >
            {candidateTags.length === 0 ? (
              <div className="flex h-16 items-center justify-center text-[12px] text-muted-foreground">
                {allTags.length === 0 ? '还没有可用的全局标签' : '没有匹配的标签'}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {candidateTags.map((tag) => {
                  const picked = selectedIds.has(tag.tagId);
                  return (
                    <button
                      key={tag.tagId}
                      type="button"
                      disabled={submitting}
                      aria-pressed={picked}
                      data-slot="batch-retag-option"
                      data-tag-id={tag.tagId}
                      onClick={() => toggleTag(tag.tagId)}
                      className={cn(
                        'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[12px] tx-fast',
                        picked
                          ? 'border-emphasis bg-emphasis/10 text-foreground'
                          : 'border-border/75 bg-background text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground',
                      )}
                    >
                      <TagPill
                        name={tag.name}
                        icon={tag.icon}
                        colorToken={tag.colorToken}
                        size="sm"
                        className="pointer-events-none"
                      />
                      {picked ? (
                        <Check
                          className="size-3.5 text-emphasis"
                          strokeWidth={2.25}
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <p className="text-[12px] text-muted-foreground">
            {selectedArray.length === 0
              ? '请从上方选择至少 1 个目标标签。'
              : mode === 'add'
                ? `将为所选 ${targetCount} ${entityUnit}${entityLabel}追加 ${selectedArray.length} 个标签。`
                : mode === 'move' && currentTag
                  ? `将把所选 ${targetCount} ${entityUnit}${entityLabel}从「${currentTag.name}」移至所选 ${selectedArray.length} 个标签。`
                  : `将从所选 ${targetCount} ${entityUnit}${entityLabel}批量移除 ${selectedArray.length} 个标签。`}
          </p>

          {error ? (
            <div
              role="alert"
              data-slot="batch-retag-error"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            className="shrink-0"
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canSubmit}
            data-slot="batch-retag-confirm-btn"
            onClick={() => void handleConfirm()}
            className="shrink-0"
          >
            {submitting ? (
              <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} aria-hidden="true" />
            ) : null}
            <span>
              {submitting
                ? '应用中…'
                : `应用到 ${targetCount} ${entityUnit}${entityLabel}`}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
BatchRetagModal.displayName = 'BatchRetagModal';

// ==============================
// 5. 添加项目到此标签弹窗
// ==============================

/**
 * `[Renderer]` 从已授权项目库多选尚未关联当前标签的项目并批量添加的弹窗。
 */
export const AttachReposToTagModal: React.FC<AttachReposToTagModalProps> = ({
  open,
  onOpenChange,
  tag,
  allRepos,
  allTags,
  onConfirm,
}) => {
  const [query, setQuery] = React.useState('');
  const [pickedIds, setPickedIds] = React.useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setQuery('');
    setPickedIds(new Set());
    setSubmitting(false);
    setError(null);
  }, [open, tag?.tagId]);

  const attachedIdSet = React.useMemo(() => {
    const set = new Set<string>();
    if (!tag) return set;
    for (const repo of allRepos) {
      if (repoMatchesTag(repo, tag.tagId, allTags)) {
        set.add(repo.repoId);
      }
    }
    return set;
  }, [allRepos, allTags, tag]);

  const filteredRepos = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? allRepos.filter(
          (repo) =>
            repo.displayName.toLowerCase().includes(q) ||
            repo.originRootPath.toLowerCase().includes(q) ||
            (repo.description ?? '').toLowerCase().includes(q),
        )
      : [...allRepos];

    // 未关联项目排在前面便于勾选，已关联项目置于后方展示不可重复选状态
    list.sort((a, b) => {
      const aAttached = attachedIdSet.has(a.repoId) ? 1 : 0;
      const bAttached = attachedIdSet.has(b.repoId) ? 1 : 0;
      if (aAttached !== bAttached) return aAttached - bAttached;
      return a.displayName.localeCompare(b.displayName);
    });
    return list;
  }, [allRepos, attachedIdSet, query]);

  const selectableVisibleIds = React.useMemo(
    () =>
      filteredRepos
        .filter((repo) => !attachedIdSet.has(repo.repoId))
        .map((repo) => repo.repoId),
    [attachedIdSet, filteredRepos],
  );

  const allSelectablePicked =
    selectableVisibleIds.length > 0 &&
    selectableVisibleIds.every((id) => pickedIds.has(id));

  const toggleRepo = React.useCallback((repoId: string) => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (next.has(repoId)) next.delete(repoId);
      else next.add(repoId);
      return next;
    });
    setError(null);
  }, []);

  const handleToggleAllVisible = React.useCallback(() => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (allSelectablePicked) {
        for (const id of selectableVisibleIds) next.delete(id);
      } else {
        for (const id of selectableVisibleIds) next.add(id);
      }
      return next;
    });
  }, [allSelectablePicked, selectableVisibleIds]);

  const pickedArray = React.useMemo(() => Array.from(pickedIds), [pickedIds]);
  const canConfirm = Boolean(tag) && pickedArray.length > 0 && !submitting;

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(pickedArray);
      onOpenChange(false);
    } catch (err) {
      setError(
        formatTagModalError(
          err,
          '当前连接的本机服务版本暂不支持批量关联项目标签，请升级后重试。',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!submitting) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        data-slot="attach-repos-to-tag-modal"
        className="max-h-[calc(100vh-2rem)] max-w-[540px] overflow-y-auto select-none"
      >
        <DialogHeader className="pr-8">
          <DialogTitle>
            {tag ? `添加项目到「${tag.name}」` : '添加项目到标签'}
          </DialogTitle>
          <DialogDescription>
            从已授权项目库勾选尚未关联此标签的项目，确认后立即同步打标。
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex flex-1 items-center">
              <Search
                className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                disabled={submitting}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索项目名称、路径或简介…"
                aria-label="搜索已授权项目"
                className="h-8 w-full select-text rounded-md border border-input bg-background pr-7 pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus-visible:outline-none"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="清空项目搜索"
                  onClick={() => setQuery('')}
                  className="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3" strokeWidth={2} aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {selectableVisibleIds.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={submitting}
                onClick={handleToggleAllVisible}
                className="h-8 shrink-0 px-2.5 text-[12px]"
              >
                {allSelectablePicked ? '取消全选' : '全选可添加'}
              </Button>
            ) : null}
          </div>

          <div className="max-h-[280px] min-w-0 space-y-1.5 overflow-y-auto pr-0.5">
            {allRepos.length === 0 ? (
              <div className="rounded-lg border border-border/75 bg-muted/35 px-4 py-8 text-center text-[12.5px] text-muted-foreground">
                项目库中还没有已授权项目，请先在「全部项目」添加本地目录。
              </div>
            ) : filteredRepos.length === 0 ? (
              <div className="rounded-lg border border-border/75 bg-muted/35 px-4 py-8 text-center text-[12.5px] text-muted-foreground">
                没有匹配的已授权项目
              </div>
            ) : (
              filteredRepos.map((repo) => {
                const alreadyAttached = attachedIdSet.has(repo.repoId);
                const checked = alreadyAttached || pickedIds.has(repo.repoId);
                return (
                  <button
                    key={repo.repoId}
                    type="button"
                    disabled={alreadyAttached || submitting}
                    aria-pressed={alreadyAttached ? undefined : checked}
                    data-slot="attach-repo-option"
                    data-repo-id={repo.repoId}
                    data-attached={alreadyAttached ? 'true' : undefined}
                    onClick={() => {
                      if (!alreadyAttached) toggleRepo(repo.repoId);
                    }}
                    className={cn(
                      'flex w-full min-w-0 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left tx-fast',
                      alreadyAttached
                        ? 'cursor-not-allowed border-border/60 bg-muted/35 opacity-65'
                        : checked
                          ? 'cursor-pointer border-emphasis/55 bg-emphasis/8'
                          : 'cursor-pointer border-border bg-card hover:bg-accent/55',
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'flex size-4 shrink-0 items-center justify-center rounded-sm border tx-fast',
                          alreadyAttached
                            ? 'border-border bg-muted text-muted-foreground'
                            : checked
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-input bg-background',
                        )}
                      >
                        {checked ? <Check className="size-3" strokeWidth={2.5} /> : null}
                      </span>
                      <RepoAvatar repo={repo} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-medium text-foreground">
                            {repo.displayName}
                          </span>
                          {repo.gitMeta?.currentBranch ? (
                            <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                              {repo.gitMeta.currentBranch}
                            </span>
                          ) : null}
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {repo.originRootPath}
                        </div>
                      </div>
                    </div>

                    {alreadyAttached ? (
                      <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        已关联
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>

          {error ? (
            <div
              role="alert"
              data-slot="attach-repos-error"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            className="shrink-0"
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canConfirm}
            data-slot="attach-repos-confirm-btn"
            onClick={() => void handleConfirm()}
            className="shrink-0"
          >
            {submitting ? (
              <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} aria-hidden="true" />
            ) : null}
            <span>
              {submitting ? '添加中…' : `添加 ${pickedArray.length} 个项目`}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
AttachReposToTagModal.displayName = 'AttachReposToTagModal';

// ==============================
// 6. 批量删除对话风险预检确认弹窗
// ==============================

/**
 * `[Renderer]` 批量永久删除对话前的风险预检二次确认弹窗（运行态与独立工作目录分层提示）。
 */
export const BatchDeleteSessionsModal: React.FC<BatchDeleteSessionsModalProps> = ({
  open,
  onOpenChange,
  sessions,
  projectsById,
  onConfirm,
}) => {
  const [cleanupWorktree, setCleanupWorktree] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setCleanupWorktree(false);
    setSubmitting(false);
    setError(null);
  }, [open, sessions]);

  const classification = React.useMemo(
    () => classifyBatchDeleteSessions(sessions, projectsById),
    [projectsById, sessions],
  );

  const count = sessions.length;
  const previewTitles = React.useMemo(
    () =>
      sessions
        .slice(0, 3)
        .map((item) => `「${(item.title || '').trim() || '未命名对话'}」`)
        .join('、'),
    [sessions],
  );

  const handleConfirm = async () => {
    if (count === 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm({
        cleanupWorktree,
        forceDirtyWorktree: false,
      });
      onOpenChange(false);
    } catch (err) {
      setError(presentError(err).message || '删除对话时出现异常，请稍后重试。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!submitting) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        data-slot="batch-delete-sessions-modal"
        className="max-w-[500px] select-none"
      >
        <DialogHeader className="pr-8">
          <DialogTitle className="text-destructive">
            永久删除 {count} 条对话？
          </DialogTitle>
          <DialogDescription>
            删除后对话历史不可恢复；主项目本地源码目录绝不会被删除。
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3">
          {/* 风险预检分组卡 */}
          <div
            data-slot="batch-delete-sessions-risk-summary"
            className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/8 px-3.5 py-3 text-[12px] leading-relaxed text-foreground"
          >
            <div className="flex items-center gap-1.5 font-medium text-destructive">
              <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />
              <span>删除前请核对以下风险</span>
            </div>
            {classification.runningSessions.length > 0 ? (
              <div data-slot="batch-delete-running-warning">
                ·{' '}
                <strong className="font-medium tabular-nums">
                  {classification.runningSessions.length}
                </strong>{' '}
                条对话正在运行中，删除前将立即中断当前任务。
              </div>
            ) : null}
            {classification.worktreeSessions.length > 0 ? (
              <div data-slot="batch-delete-workdir-warning">
                ·{' '}
                <strong className="font-medium tabular-nums">
                  {classification.worktreeSessions.length}
                </strong>{' '}
                条对话绑定了独立工作目录。
              </div>
            ) : null}
            {classification.normalSessions.length > 0 ? (
              <div>
                ·{' '}
                <strong className="font-medium tabular-nums">
                  {classification.normalSessions.length}
                </strong>{' '}
                条对话处于空闲态，可直接删除。
              </div>
            ) : null}
            {previewTitles ? (
              <div className="text-muted-foreground">
                · 待删除对话：{previewTitles}
                {count > 3 ? ` 等 ${count} 项` : ''}。
              </div>
            ) : null}
          </div>

          {/* 独立工作目录清理开关（默认不勾选，且始终保留未提交改动） */}
          {classification.worktreeSessions.length > 0 ? (
            <label
              data-slot="batch-delete-cleanup-workdir-toggle"
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/80 bg-card px-3 py-2.5 text-[12.5px] tx-fast hover:bg-accent/45"
            >
              <span className="relative mt-0.5 inline-flex shrink-0 items-center justify-center">
                <input
                  type="checkbox"
                  checked={cleanupWorktree}
                  disabled={submitting}
                  onChange={(event) => setCleanupWorktree(event.target.checked)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  className="inline-flex size-4 items-center justify-center rounded-sm border border-input bg-background text-transparent tx-fast peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-hover:border-primary/60 peer-disabled:opacity-50"
                >
                  <Check className="size-3" strokeWidth={2.5} />
                </span>
              </span>
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block font-medium text-foreground">
                  同时清理关联的独立工作目录
                </span>
                <span className="block text-[11.5px] leading-relaxed text-muted-foreground">
                  默认不勾选（仅删除对话并保留目录）；勾选后仅清理无未提交改动的独立工作目录，存在未提交改动时自动保留目录以防代码丢失。
                </span>
              </span>
            </label>
          ) : null}

          {error ? (
            <div
              role="alert"
              data-slot="batch-delete-sessions-error"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            className="shrink-0"
          >
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={count === 0 || submitting}
            data-slot="batch-delete-sessions-confirm-btn"
            onClick={() => void handleConfirm()}
            className="shrink-0"
          >
            {submitting ? (
              <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{submitting ? '正在删除…' : `永久删除 ${count} 条对话`}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
BatchDeleteSessionsModal.displayName = 'BatchDeleteSessionsModal';
