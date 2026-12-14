/**
 * `[Renderer]` 「编辑对话」一站式居中模态弹窗（`Z-40`，对应 `design/0027`）。
 *
 * @remarks
 * 承接侧边栏右键菜单「编辑对话… / 管理与新建标签…」及悬浮卡编辑入口，一站式支持：
 * 1. **重命名对话标题**（优先写入服务端元数据；旧版服务端不支持时优雅回退至本机别名）；
 * 2. **多选关联项目**（从项目库已登记仓库多选挂载，全部取消勾选时实时提示转为自由对话）；
 * 3. **会话标签勾选与内联「+ 新建标签」**（12 枚 Lucide 白名单图标 + 6 档纸墨语义色，不套二级弹窗；
 *    已绑定且 `origin === 'TAG_ORIGIN_AI'` 的标签温和展示低对比度 `AI 标注` 小标）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import {
  Check,
  FolderGit2,
  MessageSquare,
  Plus,
  Tag as TagIcon,
  X,
} from 'lucide-react';
import type { SessionSummary__Output, SessionTagBinding__Output } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { ModalLayerContext, ModalOcclusionTracker } from '@/components/ui/modal-layer-context';
import { truncatePath } from '@/lib/format';
import { cn } from '@/lib/utils';
import { resolveSessionMounts, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  TAG_COLOR_OPTIONS,
  TAG_ICON_OPTIONS,
  resolveTagColorOption,
  resolveTagIcon,
  type TagColorToken,
  type TagIconId,
} from './tagRegistry';

// ==============================
// 私有辅助函数
// ==============================

const MAX_TITLE_LENGTH = 160;
const MAX_TAG_NAME_LENGTH = 16;

function isMetadataRpcUnimplemented(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /UNIMPLEMENTED/i.test(message) ||
    /\bHTTP\s+(404|501)\b/i.test(message) ||
    /not implemented/i.test(message) ||
    /unknown method/i.test(message)
  );
}

interface MergedTagOption {
  readonly tagId: string;
  readonly name: string;
  readonly icon: string;
  readonly colorToken: string;
  readonly aiBinding?: SessionTagBinding__Output;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 「编辑对话」受控居中弹窗组件（直接订阅 `useUiStore.editSessionModalId`）。
 */
export function EditSessionModal(): React.JSX.Element | null {
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const focusCreateTag = useUiStore((s) => s.editSessionModalFocusCreateTag);
  const closeEditSessionModal = useUiStore((s) => s.closeEditSessionModal);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const setLocalSessionAlias = useUiStore((s) => s.setLocalSessionAlias);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const pushToast = useUiStore((s) => s.pushToast);

  const sessions = useSessionStore((s) => s.sessions);
  const viewSession = useSessionStore((s) => s.view.session);
  const tagDefinitions = useSessionStore((s) => s.tagDefinitions);
  const loadingTagDefinitions = useSessionStore((s) => s.loadingTagDefinitions);

  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const loadingRepos = useProjectStore((s) => s.loadingRepos);

  const targetSession = React.useMemo<SessionSummary__Output | null>(() => {
    if (!editSessionModalId) return null;
    const matched = sessions.find((s) => s.sessionId === editSessionModalId);
    if (matched) return matched;
    if (viewSession?.sessionId === editSessionModalId) return viewSession;
    return null;
  }, [editSessionModalId, sessions, viewSession]);

  const open = Boolean(editSessionModalId && targetSession);

  const [titleDraft, setTitleDraft] = React.useState('');
  const [selectedRepoIds, setSelectedRepoIds] = React.useState<string[]>([]);
  const [selectedTagIds, setSelectedTagIds] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [allowDismissWhileSaving, setAllowDismissWhileSaving] = React.useState(false);
  React.useEffect(() => {
    if (!saving) {
      setAllowDismissWhileSaving(false);
      return;
    }
    const timer = setTimeout(() => setAllowDismissWhileSaving(true), 5_000);
    return () => clearTimeout(timer);
  }, [saving]);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  // 内联「+ 新建标签」表单状态
  const [createTagOpen, setCreateTagOpen] = React.useState(false);
  const [newTagName, setNewTagName] = React.useState('');
  const [newTagIcon, setNewTagIcon] = React.useState<TagIconId>('tag');
  const [newTagColor, setNewTagColor] = React.useState<TagColorToken>('neutral');
  const [creatingTag, setCreatingTag] = React.useState(false);
  const [createTagError, setCreateTagError] = React.useState<string | null>(null);

  const createTagInputRef = React.useRef<HTMLInputElement | null>(null);
  const createTagSectionRef = React.useRef<HTMLDivElement | null>(null);
  const initializedSessionIdRef = React.useRef<string | null>(null);

  // 打开弹窗或切换目标会话时水合草稿并拉取最新标签定义与项目库
  React.useEffect(() => {
    if (!editSessionModalId || !targetSession) {
      initializedSessionIdRef.current = null;
      setSaveError(null);
      setCreateTagError(null);
      return;
    }

    if (initializedSessionIdRef.current !== editSessionModalId) {
      initializedSessionIdRef.current = editSessionModalId;

      const initialTitle =
        localSessionAliases[targetSession.sessionId]?.trim() ||
        targetSession.title?.trim() ||
        '';
      setTitleDraft(initialTitle);

      const mounts = resolveSessionMounts(targetSession, projectsById);
      const initialRepoIds = Array.from(
        new Set(mounts.map((m) => m.repoId?.trim()).filter((id): id is string => Boolean(id))),
      );
      setSelectedRepoIds(initialRepoIds);

      const initialTagIds = Array.from(
        new Set(
          (targetSession.tags ?? [])
            .map((t) => t.tagId?.trim())
            .filter((id): id is string => Boolean(id)),
        ),
      );
      setSelectedTagIds(initialTagIds);

      setSaveError(null);
      setCreateTagError(null);
      setNewTagName('');
      setNewTagIcon('tag');
      setNewTagColor('neutral');
      setCreateTagOpen(Boolean(focusCreateTag));

      void useSessionStore.getState().loadTagDefinitions();
      void useProjectStore.getState().loadRegisteredRepos();
    } else if (focusCreateTag) {
      setCreateTagOpen(true);
    }
  }, [editSessionModalId, focusCreateTag, localSessionAliases, projectsById, targetSession]);

  // 展开内联新建标签表单时自动滚动可见并聚焦名称输入
  React.useEffect(() => {
    if (!open || !createTagOpen) return;
    const rafId = window.requestAnimationFrame(() => {
      createTagSectionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      createTagInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [createTagOpen, open]);

  // 合并全局标签定义与当前会话已绑定标签（携带 AI 标注来源元数据）
  const mergedTags = React.useMemo<readonly MergedTagOption[]>(() => {
    const aiBindingById = new Map<string, SessionTagBinding__Output>();
    for (const binding of targetSession?.tags ?? []) {
      if (binding.tagId && binding.origin === 'TAG_ORIGIN_AI') {
        aiBindingById.set(binding.tagId, binding);
      }
    }

    const byId = new Map<string, MergedTagOption>();
    for (const def of tagDefinitions) {
      if (!def.tagId) continue;
      byId.set(def.tagId, {
        tagId: def.tagId,
        name: def.name,
        icon: def.icon,
        colorToken: def.colorToken,
        aiBinding: aiBindingById.get(def.tagId),
      });
    }
    for (const binding of targetSession?.tags ?? []) {
      if (!binding.tagId || byId.has(binding.tagId)) continue;
      byId.set(binding.tagId, {
        tagId: binding.tagId,
        name: binding.name,
        icon: binding.icon,
        colorToken: binding.colorToken,
        aiBinding: binding.origin === 'TAG_ORIGIN_AI' ? binding : undefined,
      });
    }
    return Array.from(byId.values());
  }, [tagDefinitions, targetSession?.tags]);

  const toggleRepo = React.useCallback((repoId: string) => {
    setSelectedRepoIds((prev) =>
      prev.includes(repoId) ? prev.filter((id) => id !== repoId) : [...prev, repoId],
    );
  }, []);

  const toggleTag = React.useCallback((tagId: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
  }, []);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean, eventDetails: DialogPrimitive.Root.ChangeEventDetails) => {
      if (nextOpen) return;
      if (saving && !allowDismissWhileSaving) {
        if (eventDetails.reason === 'escape-key') {
          eventDetails.event.stopPropagation();
          eventDetails.event.preventDefault();
        }
        eventDetails.cancel();
        return;
      }
      if (eventDetails.reason === 'escape-key') {
        const nativeEvent = eventDetails.event;
        nativeEvent.stopPropagation();
        nativeEvent.preventDefault();
        // 单层 Escape：内联新建标签展开时先收起内联表单
        if (createTagOpen) {
          setCreateTagOpen(false);
          setCreateTagError(null);
          eventDetails.cancel();
          return;
        }
      }
      closeEditSessionModal();
    },
    [allowDismissWhileSaving, closeEditSessionModal, createTagOpen, saving],
  );

  const handleCreateTag = React.useCallback(async () => {
    const trimmed = newTagName.trim();
    if (!trimmed) {
      setCreateTagError('请输入标签名称');
      createTagInputRef.current?.focus();
      return;
    }
    if (trimmed.length > MAX_TAG_NAME_LENGTH) {
      setCreateTagError(`标签名称最多 ${MAX_TAG_NAME_LENGTH} 个字符`);
      return;
    }

    setCreatingTag(true);
    setCreateTagError(null);
    try {
      const created = await useSessionStore.getState().upsertTagDefinition({
        name: trimmed,
        icon: newTagIcon,
        colorToken: newTagColor,
      });
      if (created.tagId) {
        setSelectedTagIds((prev) => (prev.includes(created.tagId) ? prev : [...prev, created.tagId]));
      }
      setNewTagName('');
      setNewTagIcon('tag');
      setNewTagColor('neutral');
      setCreateTagOpen(false);
      pushToast(`已创建并应用标签「${created.name || trimmed}」`);
    } catch (err) {
      if (isMetadataRpcUnimplemented(err)) {
        const tip = '当前服务端版本暂不支持新建标签，请更新后重试';
        setCreateTagError(tip);
        pushToast(tip, 'warning');
      } else {
        const reason = err instanceof Error ? err.message : String(err);
        setCreateTagError(`创建标签失败：${reason}`);
        pushToast(`创建标签失败：${reason}`, 'error');
      }
    } finally {
      setCreatingTag(false);
    }
  }, [newTagColor, newTagIcon, newTagName, pushToast]);

  const handleSave = React.useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (!targetSession || saving) return;

      const trimmedTitle = titleDraft.trim();
      setSaving(true);
      setSaveError(null);
      try {
        await useSessionStore.getState().updateSessionMetadata({
          sessionId: targetSession.sessionId,
          title: trimmedTitle || undefined,
          updateMountedRepos: true,
          repoIds: selectedRepoIds,
          updateTags: true,
          tagIds: selectedTagIds,
        });
        // 服务端已持久化新标题时清空旧本地别名覆盖，避免遮挡服务端真实标题
        if (trimmedTitle && localSessionAliases[targetSession.sessionId]) {
          setLocalSessionAlias(targetSession.sessionId, '');
        }
        useProjectStore.getState().syncActiveSessionFocus({ refreshGit: false });
        pushToast('已保存对话更改');
        closeEditSessionModal();
      } catch (err) {
        if (isMetadataRpcUnimplemented(err)) {
          if (trimmedTitle) {
            setLocalSessionAlias(targetSession.sessionId, trimmedTitle);
          }
          pushToast('当前服务端版本暂不支持同步项目与标签，已在本机保存对话名称', 'warning');
          closeEditSessionModal();
        } else {
          const reason = err instanceof Error ? err.message : String(err);
          setSaveError(`保存失败：${reason}`);
          pushToast(`保存对话更改失败：${reason}`, 'error');
        }
      } finally {
        setSaving(false);
      }
    },
    [
      closeEditSessionModal,
      localSessionAliases,
      pushToast,
      saving,
      selectedRepoIds,
      selectedTagIds,
      setLocalSessionAlias,
      targetSession,
      titleDraft,
    ],
  );

  if (!open || !targetSession) {
    return null;
  }

  const PreviewIcon = resolveTagIcon(newTagIcon);
  const previewColorOpt = resolveTagColorOption(newTagColor);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <DialogPrimitive.Portal>
        <ModalOcclusionTracker />
        <DialogPrimitive.Backdrop
          data-slot="edit-session-modal-backdrop"
          className="verdor-modal-backdrop fixed inset-0 z-[var(--z-modal)] bg-black/40"
        />
        <DialogPrimitive.Viewport className="pointer-events-none fixed inset-0 z-[var(--z-modal)] flex items-center justify-center p-4">
          <DialogPrimitive.Popup
            data-slot="edit-session-modal"
            className="verdor-modal-popup pointer-events-auto relative flex max-h-[min(86vh,680px)] w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-lg focus:outline-none"
          >
            <ModalLayerContext.Provider value={true}>
              {/* 弹窗头部 */}
              <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
                <div className="min-w-0">
                  <DialogPrimitive.Title className="text-[15.5px] font-semibold tracking-[-0.01em] text-foreground">
                    编辑对话
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="mt-0.5 text-[12px] text-muted-foreground">
                    修改对话名称、多选关联项目或管理自定义标签，变更会在下一轮自动同步。
                  </DialogPrimitive.Description>
                </div>
                <DialogPrimitive.Close
                  aria-label="关闭编辑对话弹窗"
                  data-slot="edit-session-modal-close"
                  disabled={saving}
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-50"
                >
                  <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </DialogPrimitive.Close>
              </header>

              {/* 表单主体（独立滚动区） */}
              <form onSubmit={(e) => void handleSave(e)} className="flex min-h-0 flex-1 flex-col">
                <div className="contain-panel min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
                  {/* 1. 对话名称 */}
                  <section className="space-y-1.5">
                    <label
                      htmlFor="verdor-edit-session-title"
                      className="block text-[12.5px] font-medium text-foreground"
                    >
                      对话名称
                    </label>
                    <input
                      id="verdor-edit-session-title"
                      data-slot="edit-session-title-input"
                      type="text"
                      value={titleDraft}
                      onChange={(event) => setTitleDraft(event.target.value)}
                      placeholder="输入对话名称…"
                      maxLength={MAX_TITLE_LENGTH}
                      disabled={saving}
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none disabled:opacity-60"
                    />
                  </section>

                  {/* 2. 关联项目（支持多选） */}
                  <section className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-medium text-foreground">
                        关联项目（可多选）
                      </span>
                      <span className="text-[11.5px] text-muted-foreground tabular">
                        {selectedRepoIds.length > 0 ? `已选 ${selectedRepoIds.length} 项` : '未关联'}
                      </span>
                    </div>

                    {registeredRepos.length > 0 ? (
                      <div
                        data-slot="edit-session-repo-list"
                        className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5"
                      >
                        {registeredRepos.map((repo) => {
                          const checked = selectedRepoIds.includes(repo.repoId);
                          return (
                            <label
                              key={repo.repoId}
                              data-slot="edit-session-repo-option"
                              data-checked={checked ? 'true' : 'false'}
                              className={cn(
                                'flex items-center gap-2.5 rounded-md border px-3 py-2 text-left tx-fast cursor-pointer',
                                checked
                                  ? 'border-primary/45 bg-primary/10 text-foreground'
                                  : 'border-border bg-background/60 text-foreground hover:bg-accent/55',
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={saving}
                                onChange={() => toggleRepo(repo.repoId)}
                                className="sr-only"
                              />
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'flex size-4 shrink-0 items-center justify-center rounded-sm border tx-fast',
                                  checked
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-input bg-background',
                                )}
                              >
                                {checked ? <Check className="size-3" strokeWidth={2.25} /> : null}
                              </span>
                              <FolderGit2
                                className={cn(
                                  'size-3.5 shrink-0',
                                  checked ? 'text-primary' : 'text-muted-foreground',
                                )}
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12.5px] font-medium leading-tight">
                                  {repo.displayName}
                                </span>
                                {repo.originRootPath ? (
                                  <span
                                    title={repo.originRootPath}
                                    className="mt-0.5 block truncate font-mono text-[10.5px] text-muted-foreground"
                                  >
                                    {truncatePath(repo.originRootPath, 46)}
                                  </span>
                                ) : null}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2.5 text-[12px] text-muted-foreground">
                        <span>
                          {loadingRepos ? '正在加载项目库…' : '项目库暂无已登记项目，可前往设置添加。'}
                        </span>
                        {!loadingRepos ? (
                          <button
                            type="button"
                            onClick={() => {
                              closeEditSessionModal();
                              openSettingsModal('projects');
                            }}
                            className="shrink-0 rounded-md px-2 py-1 text-[11.5px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/10"
                          >
                            管理项目库
                          </button>
                        ) : null}
                      </div>
                    )}

                    {selectedRepoIds.length === 0 ? (
                      <div
                        data-slot="edit-session-free-chat-hint"
                        className="flex items-center gap-1.5 rounded-md border border-border/80 bg-muted/40 px-3 py-2 text-[11.5px] text-muted-foreground"
                      >
                        <MessageSquare className="size-3.5 shrink-0 opacity-80" strokeWidth={1.75} />
                        <span>未选项目 · 将作为自由对话运行</span>
                      </div>
                    ) : null}
                  </section>

                  {/* 3. 会话标签 + 内联「+ 新建标签」 */}
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[12.5px] font-medium text-foreground">会话标签</span>
                        {selectedTagIds.length > 0 ? (
                          <span className="text-[11px] text-muted-foreground tabular">
                            已选 {selectedTagIds.length}
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        data-slot="edit-session-toggle-create-tag"
                        onClick={() => {
                          setCreateTagOpen((prev) => !prev);
                          setCreateTagError(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/10"
                      >
                        <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        <span>{createTagOpen ? '收起新建' : '新建标签'}</span>
                      </button>
                    </div>

                    {/* 标签多选列表 */}
                    {mergedTags.length > 0 ? (
                      <div data-slot="edit-session-tag-list" className="flex flex-wrap gap-1.5">
                        {mergedTags.map((tag) => {
                          const selected = selectedTagIds.includes(tag.tagId);
                          const Icon = resolveTagIcon(tag.icon);
                          const colorOpt = resolveTagColorOption(tag.colorToken);
                          const isAi = Boolean(tag.aiBinding);
                          const aiTitle = isAi
                            ? tag.aiBinding?.reason?.trim()
                              ? `AI 标注：${tag.aiBinding.reason.trim()}`
                              : '由 AI 自动标注'
                            : tag.name;

                          return (
                            <button
                              key={tag.tagId}
                              type="button"
                              aria-pressed={selected}
                              data-slot="edit-session-tag-option"
                              data-selected={selected ? 'true' : 'false'}
                              data-tag-origin={isAi ? 'ai' : 'user'}
                              title={aiTitle}
                              disabled={saving}
                              onClick={() => toggleTag(tag.tagId)}
                              className={cn(
                                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium tx-fast cursor-pointer',
                                selected
                                  ? cn(colorOpt.pillClassName, 'ring-1 ring-inset ring-current/25')
                                  : 'border border-border bg-background/70 text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                              )}
                            >
                              <Icon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                              <span>{tag.name}</span>
                              {isAi ? (
                                <span
                                  data-slot="edit-session-tag-ai-badge"
                                  className="rounded bg-background/80 px-1 py-px text-[9.5px] font-normal text-muted-foreground"
                                >
                                  AI 标注
                                </span>
                              ) : null}
                              {selected ? (
                                <Check className="size-3 shrink-0 opacity-85" strokeWidth={2} aria-hidden="true" />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-border/80 bg-muted/30 px-3 py-2 text-[12px] text-muted-foreground">
                        {loadingTagDefinitions
                          ? '正在加载标签库…'
                          : '暂无可用标签，点击右上角「+ 新建标签」即可快速创建。'}
                      </div>
                    )}

                    {/* 原地展开的内联「+ 新建标签」表单（不套二级弹窗） */}
                    {createTagOpen ? (
                      <div
                        ref={createTagSectionRef}
                        data-slot="edit-session-create-tag-panel"
                        className="space-y-3 rounded-lg border border-border bg-muted/35 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-[12px] font-medium text-foreground">
                            <TagIcon className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                            <span>新建自定义标签</span>
                          </span>
                          {/* 实时预览胶囊 */}
                          <span
                            data-slot="create-tag-preview"
                            className={cn(
                              'inline-flex max-w-[160px] items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-medium',
                              previewColorOpt.pillClassName,
                            )}
                          >
                            <PreviewIcon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                            <span className="truncate">{newTagName.trim() || '标签预览'}</span>
                          </span>
                        </div>

                        {/* 标签名称输入 */}
                        <input
                          ref={createTagInputRef}
                          data-slot="create-tag-name-input"
                          type="text"
                          value={newTagName}
                          onChange={(event) => {
                            setNewTagName(event.target.value);
                            if (createTagError) setCreateTagError(null);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              void handleCreateTag();
                            }
                          }}
                          placeholder="输入标签名称（1–16 字）…"
                          maxLength={MAX_TAG_NAME_LENGTH}
                          disabled={creatingTag}
                          className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
                        />

                        {/* 12 枚精选图标网格 */}
                        <div className="space-y-1">
                          <span className="text-[11px] text-muted-foreground">选择图标</span>
                          <div className="grid grid-cols-6 gap-1.5">
                            {TAG_ICON_OPTIONS.map((opt) => {
                              const OptIcon = opt.icon;
                              const active = newTagIcon === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  title={opt.label}
                                  aria-label={`选择图标：${opt.label}`}
                                  aria-pressed={active}
                                  onClick={() => setNewTagIcon(opt.id)}
                                  className={cn(
                                    'flex h-8 items-center justify-center rounded-md border tx-fast cursor-pointer',
                                    active
                                      ? 'border-primary bg-primary/12 text-primary'
                                      : 'border-border bg-background/75 text-muted-foreground hover:bg-accent hover:text-foreground',
                                  )}
                                >
                                  <OptIcon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* 6 档纸墨语义色圆点 */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-muted-foreground">语义色</span>
                            <div className="flex items-center gap-1.5">
                              {TAG_COLOR_OPTIONS.map((colorOpt) => {
                                const active = newTagColor === colorOpt.id;
                                return (
                                  <button
                                    key={colorOpt.id}
                                    type="button"
                                    title={colorOpt.label}
                                    aria-label={`选择颜色：${colorOpt.label}`}
                                    aria-pressed={active}
                                    onClick={() => setNewTagColor(colorOpt.id)}
                                    className={cn(
                                      'flex size-5 items-center justify-center rounded-full tx-fast cursor-pointer',
                                      active
                                        ? 'ring-2 ring-ring ring-offset-2 ring-offset-card'
                                        : 'opacity-80 hover:opacity-100',
                                    )}
                                    style={{ backgroundColor: colorOpt.swatchVar }}
                                  >
                                    {active ? (
                                      <Check
                                        className="size-3 text-primary-foreground"
                                        strokeWidth={2.5}
                                        aria-hidden="true"
                                      />
                                    ) : null}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={creatingTag}
                              onClick={() => {
                                setCreateTagOpen(false);
                                setCreateTagError(null);
                              }}
                              className="h-7 px-2 text-[11.5px]"
                            >
                              取消
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              data-slot="create-tag-submit-button"
                              disabled={creatingTag || !newTagName.trim()}
                              onClick={() => void handleCreateTag()}
                              className="h-7 px-2.5 text-[11.5px]"
                            >
                              {creatingTag ? '创建中…' : '创建并应用'}
                            </Button>
                          </div>
                        </div>

                        {createTagError ? (
                          <p className="text-[11.5px] text-destructive">{presentError(createTagError).message}</p>
                        ) : null}
                      </div>
                    ) : null}
                  </section>

                  {saveError ? (
                    <div
                      role="alert"
                      className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12px] text-destructive"
                    >
                      {presentError(saveError).message}
                    </div>
                  ) : null}
                </div>

                {/* 底部操作栏 */}
                <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-card px-5 py-3.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving && !allowDismissWhileSaving}
                    onClick={closeEditSessionModal}
                  >
                    {saving && allowDismissWhileSaving ? '后台保存并关闭' : '取消'}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    data-slot="edit-session-save-button"
                    disabled={saving}
                  >
                    {saving ? '保存中…' : '保存更改'}
                  </Button>
                </footer>
              </form>
            </ModalLayerContext.Provider>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
EditSessionModal.displayName = 'EditSessionModal';
