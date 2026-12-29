/**
 * `[Renderer]` 「编辑对话」一站式居中模态弹窗（`Z-40`，对应 `design/0027`、`design/0067`、`design/0082`）。
 *
 * @remarks
 * 承接侧边栏右键菜单「编辑对话… / 管理与新建标签…」及悬浮卡编辑入口，一站式支持：
 * 1. **重命名对话标题**（优先写入服务端元数据；旧版服务端不支持时优雅回退至本机别名；
 *    开启 `auto_title` 且高阶能力模型就绪时支持按需重新生成候选标题，仅回填草稿不越权保存）；
 * 2. **多选关联项目**（从项目库已登记仓库多选挂载，全部取消勾选时实时提示转为自由对话）；
 * 3. **会话标签勾选、按需智能建议标签、直达「管理全部标签 ↗」与内联「+ 新建标签」**
 *    （支持常用 12 枚精选与展开全套 Lucide 动态图标检索 + 6 档纸墨语义色，不套二级弹窗；
 *    开启 `auto_tag` 时支持展示最多 3 枚已有标签的添加/移除建议芯片（绝不自动新建、修改或删除全局标签，BUG 0157）；
 *    已绑定且 `origin === 'TAG_ORIGIN_AI'` 的标签温和展示低对比度 `AI 标注` 小标）。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  FolderGit2,
  Loader2,
  MessageSquare,
  Plus,
  Sparkles,
  Tag as TagIcon,
  X,
} from 'lucide-react';
import type {
  GetConfigSummaryResponse__Output,
  SessionSummary__Output,
  SessionTagBinding__Output,
  SessionTagSuggestion__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { LucideIconPicker } from '@/components/ui/lucide-icon-picker';
import { ModalLayerContext, ModalOcclusionTracker } from '@/components/ui/modal-layer-context';
import {
  DEFAULT_TAG_ICON,
  TAG_COLOR_OPTIONS,
  TAG_ICON_OPTIONS,
  TagLucideIcon,
  resolveTagColorOption,
  type TagColorToken,
} from '@/components/ui/tag-registry';
import { isProviderReady } from '@/features/settings/components/modelProviderUtils';
import { truncatePath } from '@/lib/format';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useOpenProjectsHub } from '@/features/projects';
import { resolveSessionMounts, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { getLocalSessionAlias, useUiStore } from '@/stores/ui.store';
import { useWorkspaceCanvasStore } from '@/stores/workspace-canvas.store';

// ==============================
// 私有辅助函数
// ==============================

const MAX_TITLE_LENGTH = 160;
const MAX_TAG_NAME_LENGTH = 16;
const MAX_TAG_SUGGESTIONS = 3;

function isMetadataRpcUnimplemented(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as { grpcCode?: unknown; code?: unknown; rawCode?: unknown };
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /UNIMPLEMENTED/i.test(message) ||
    /\bHTTP\s+(404|501)\b/i.test(message) ||
    /not implemented/i.test(message) ||
    /unknown (?:service|method)/i.test(message)
  );
}

function isPlatformCapabilityReady(
  summary: GetConfigSummaryResponse__Output | null,
  featureKey: 'auto_title' | 'auto_tag',
): boolean {
  const cap = summary?.bambooCapabilities;
  if (!cap?.enabled) return false;
  if (cap.features?.[featureKey] !== true) return false;
  const supported = summary?.supportedPlatformCapabilities ?? [];
  if (supported.length > 0 && !supported.includes(featureKey)) return false;
  const providerId = cap.providerId?.trim();
  const modelId = cap.modelId?.trim();
  if (!providerId || !modelId) return false;
  const provider = (summary?.providers ?? []).find((item) => item.providerId === providerId);
  if (!provider || !isProviderReady(provider)) return false;
  return (provider.models ?? []).some((item) => item.id === modelId);
}

function normalizeTagSuggestionAction(rawAction?: string | null): 'add' | 'remove' | null {
  const normalized = (rawAction ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'add') return 'add';
  if (normalized === 'remove') return 'remove';
  return null;
}

function formatSessionAssistError(
  error: unknown,
  kind: 'title' | 'tag',
  t: (key: string) => string,
): string {
  if (isMetadataRpcUnimplemented(error)) {
    return kind === 'title'
      ? t('sidebar.editModal.assistError.titleUnimplemented')
      : t('sidebar.editModal.assistError.tagUnimplemented');
  }
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (/no visible conversation turns/i.test(raw)) {
    return kind === 'title'
      ? t('sidebar.editModal.assistError.titleNoTurns')
      : t('sidebar.editModal.assistError.tagNoTurns');
  }
  if (/capability is disabled|not ready|capability unavailable/i.test(raw)) {
    return kind === 'title'
      ? t('sidebar.editModal.assistError.titleCapabilityOff')
      : t('sidebar.editModal.assistError.tagCapabilityOff');
  }
  const presented = presentError(error).message;
  const genericFallback = String(
    rendererI18n.t('errors:fallbacks.generic', { lng: getActiveRendererLocale() }),
  );
  if (presented && presented !== genericFallback) {
    return presented;
  }
  return kind === 'title'
    ? t('sidebar.editModal.assistError.titleGeneric')
    : t('sidebar.editModal.assistError.tagGeneric');
}

function tagSuggestionKey(suggestion: SessionTagSuggestion__Output, index: number): string {
  const action = normalizeTagSuggestionAction(suggestion.action) ?? 'add';
  return `${action}::${(suggestion.existingTagId ?? '').trim()}::${(suggestion.name ?? '').trim().toLowerCase()}::${index}`;
}

interface MergedTagOption {
  readonly tagId: string;
  readonly name: string;
  readonly icon: string;
  readonly colorToken: string;
  readonly aiBinding?: SessionTagBinding__Output;
}

function useSafeRouter() {
  try {
    return useRouter({ warn: false });
  } catch {
    return undefined;
  }
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 「编辑对话」受控居中弹窗组件（直接订阅 `useUiStore.editSessionModalId`）。
 */
export function EditSessionModal(): React.JSX.Element | null {
  const { t } = useAppTranslation('nav');
  const router = useSafeRouter();
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const focusCreateTag = useUiStore((s) => s.editSessionModalFocusCreateTag);
  const closeEditSessionModal = useUiStore((s) => s.closeEditSessionModal);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const setLocalSessionAlias = useUiStore((s) => s.setLocalSessionAlias);
  const openProjectsHub = useOpenProjectsHub();
  const pushToast = useUiStore((s) => s.pushToast);

  const sessions = useSessionStore((s) => s.sessions);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const nodeIdBySessionId = useSessionStore((s) => s.nodeIdBySessionId);
  const activeSessionKey = useSessionStore((s) => s.activeSessionKey);
  const viewSession = useSessionStore((s) => s.view.session);
  const tagDefinitions = useSessionStore((s) => s.tagDefinitions);
  const loadingTagDefinitions = useSessionStore((s) => s.loadingTagDefinitions);

  const targetSessionNodeId = React.useMemo<string | undefined>(() => {
    if (!editSessionModalId) return undefined;
    const indexed = nodeIdBySessionId[editSessionModalId];
    if (indexed) return indexed;
    for (const [nid, list] of Object.entries(sessionsByNode)) {
      if (list.some((item) => item.sessionId === editSessionModalId)) {
        return nid;
      }
    }
    if (activeSessionKey?.sessionId === editSessionModalId && activeSessionKey.nodeId) {
      return activeSessionKey.nodeId;
    }
    return useConnectionStore.getState().activeNodeId || undefined;
  }, [activeSessionKey, editSessionModalId, nodeIdBySessionId, sessionsByNode]);

  const projectActiveNodeId = useProjectStore((s) => s.activeNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);
  const topRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const topProjectsById = useProjectStore((s) => s.projectsById);
  const topLoadingRepos = useProjectStore((s) => s.loadingRepos);

  const targetProjectBucket =
    targetSessionNodeId && targetSessionNodeId !== projectActiveNodeId
      ? projectByNode[targetSessionNodeId]
      : undefined;
  const registeredRepos = targetProjectBucket?.registeredRepos ?? topRegisteredRepos;
  const projectsById = targetProjectBucket?.projectsById ?? topProjectsById;
  const loadingRepos = targetProjectBucket?.loadingRepos ?? topLoadingRepos;

  const configSummary = useConnectionStore((s) => {
    if (targetSessionNodeId && s.configSummaryByNode[targetSessionNodeId] !== undefined) {
      return s.configSummaryByNode[targetSessionNodeId];
    }
    const nodeKey =
      targetSessionNodeId ||
      s.activeNodeId ||
      s.connection.endpointAddress ||
      (s.connection.status === 'connected' ? 'default' : null);
    if (!s.configSummary) return null;
    if (nodeKey && s.configSummaryNodeId && s.configSummaryNodeId !== nodeKey) {
      return null;
    }
    return s.configSummary;
  });

  const targetSession = React.useMemo<SessionSummary__Output | null>(() => {
    if (!editSessionModalId) return null;
    if (targetSessionNodeId && sessionsByNode[targetSessionNodeId]) {
      const fromBucket = sessionsByNode[targetSessionNodeId].find(
        (s) => s.sessionId === editSessionModalId,
      );
      if (fromBucket) return fromBucket;
    }
    const matched = sessions.find((s) => s.sessionId === editSessionModalId);
    if (matched) return matched;
    for (const list of Object.values(sessionsByNode)) {
      const found = list.find((s) => s.sessionId === editSessionModalId);
      if (found) return found;
    }
    if (viewSession?.sessionId === editSessionModalId) return viewSession;
    return null;
  }, [editSessionModalId, sessions, sessionsByNode, targetSessionNodeId, viewSession]);

  const getScopedClient = React.useCallback(() => {
    const base = getVerdorClient();
    const nid = (targetSessionNodeId ?? '').trim();
    return nid && typeof base.forNode === 'function' ? base.forNode(nid) : base;
  }, [targetSessionNodeId]);

  const open = Boolean(editSessionModalId && targetSession);
  const isTopLevelMutableSession = Boolean(
    targetSession &&
      !targetSession.parentSessionId?.trim() &&
      (targetSession.subsessionDepth ?? 0) === 0 &&
      (!targetSession.archivedUnixMs || targetSession.archivedUnixMs === '0'),
  );
  const canRegenerateTitle = Boolean(
    isTopLevelMutableSession &&
      isPlatformCapabilityReady(configSummary, 'auto_title') &&
      typeof getScopedClient().regenerateSessionTitle === 'function',
  );
  const canSuggestTags = Boolean(
    isTopLevelMutableSession &&
      isPlatformCapabilityReady(configSummary, 'auto_tag') &&
      typeof getScopedClient().suggestSessionTags === 'function',
  );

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

  // 平台内置高阶能力：按需重新生成标题与智能标签建议（独立竞态守卫）
  const [generatingTitle, setGeneratingTitle] = React.useState(false);
  const [titleGenHint, setTitleGenHint] = React.useState<string | null>(null);
  const [titleGenError, setTitleGenError] = React.useState<string | null>(null);
  const titleGenReqRef = React.useRef(0);

  const [suggestingTags, setSuggestingTags] = React.useState(false);
  const [tagSuggestions, setTagSuggestions] = React.useState<readonly SessionTagSuggestion__Output[]>([]);
  const [tagSuggestError, setTagSuggestError] = React.useState<string | null>(null);
  const tagSuggestReqRef = React.useRef(0);

  // 内联「+ 新建标签」表单状态（支持全套 Lucide 图标检索）
  const [createTagOpen, setCreateTagOpen] = React.useState(false);
  const [newTagName, setNewTagName] = React.useState('');
  const [newTagIcon, setNewTagIcon] = React.useState<string>(DEFAULT_TAG_ICON);
  const [newTagColor, setNewTagColor] = React.useState<TagColorToken>('neutral');
  const [showAllIcons, setShowAllIcons] = React.useState(false);
  const [creatingTag, setCreatingTag] = React.useState(false);
  const [createTagError, setCreateTagError] = React.useState<string | null>(null);

  const createTagInputRef = React.useRef<HTMLInputElement | null>(null);
  const createTagSectionRef = React.useRef<HTMLDivElement | null>(null);
  const initializedSessionIdRef = React.useRef<string | null>(null);

  // 组件卸载时作废全部在途高阶能力请求，防止卸载后写入状态
  React.useEffect(
    () => () => {
      titleGenReqRef.current += 1;
      tagSuggestReqRef.current += 1;
    },
    [],
  );

  // 打开弹窗或切换目标会话时水合草稿并拉取最新标签定义与项目库
  React.useEffect(() => {
    if (!editSessionModalId || !targetSession) {
      initializedSessionIdRef.current = null;
      titleGenReqRef.current += 1;
      tagSuggestReqRef.current += 1;
      setGeneratingTitle(false);
      setTitleGenHint(null);
      setTitleGenError(null);
      setSuggestingTags(false);
      setTagSuggestions([]);
      setTagSuggestError(null);
      setSaveError(null);
      setCreateTagError(null);
      return;
    }

    if (initializedSessionIdRef.current !== editSessionModalId) {
      initializedSessionIdRef.current = editSessionModalId;
      titleGenReqRef.current += 1;
      tagSuggestReqRef.current += 1;
      setGeneratingTitle(false);
      setTitleGenHint(null);
      setTitleGenError(null);
      setSuggestingTags(false);
      setTagSuggestions([]);
      setTagSuggestError(null);

      const initialTitle =
        getLocalSessionAlias(localSessionAliases, targetSessionNodeId, targetSession.sessionId) ||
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
      setNewTagIcon(DEFAULT_TAG_ICON);
      setNewTagColor('neutral');
      setShowAllIcons(false);
      setCreateTagOpen(Boolean(focusCreateTag));

      void useSessionStore.getState().loadTagDefinitions(targetSessionNodeId);
      void useProjectStore.getState().loadRegisteredRepos('', targetSessionNodeId);
    } else if (focusCreateTag) {
      setCreateTagOpen(true);
    }
  }, [
    editSessionModalId,
    focusCreateTag,
    localSessionAliases,
    projectsById,
    targetSession,
    targetSessionNodeId,
  ]);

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

  const handleRegenerateTitle = React.useCallback(async () => {
    if (!targetSession || !canRegenerateTitle || generatingTitle || saving) return;
    const client = getScopedClient();
    if (typeof client.regenerateSessionTitle !== 'function') return;
    const reqId = ++titleGenReqRef.current;
    const targetId = targetSession.sessionId;
    setGeneratingTitle(true);
    setTitleGenError(null);
    setTitleGenHint(null);
    try {
      const res = await client.regenerateSessionTitle(targetId);
      if (titleGenReqRef.current !== reqId) return;
      const suggested = (res?.suggestedTitle ?? '').trim();
      if (!suggested) {
        setTitleGenError(t('sidebar.editModal.titleGenEmpty'));
        return;
      }
      setTitleDraft(suggested.slice(0, MAX_TITLE_LENGTH));
      setTitleGenHint(t('sidebar.editModal.titleGenHint'));
    } catch (err) {
      if (titleGenReqRef.current !== reqId) return;
      setTitleGenError(formatSessionAssistError(err, 'title', t));
    } finally {
      if (titleGenReqRef.current === reqId) {
        setGeneratingTitle(false);
      }
    }
  }, [canRegenerateTitle, generatingTitle, getScopedClient, saving, t, targetSession]);

  const resolveMatchedTag = React.useCallback(
    (suggestion: SessionTagSuggestion__Output): MergedTagOption | null => {
      const explicitId = (suggestion.existingTagId ?? '').trim();
      if (explicitId) {
        const byId = mergedTags.find((tag) => tag.tagId === explicitId);
        if (byId) return byId;
      }
      const lowerName = (suggestion.name ?? '').trim().toLowerCase();
      if (!lowerName) return null;
      return mergedTags.find((tag) => tag.name.trim().toLowerCase() === lowerName) ?? null;
    },
    [mergedTags],
  );

  const handleSuggestTags = React.useCallback(async () => {
    if (!targetSession || !canSuggestTags || suggestingTags || saving) return;
    if (mergedTags.length === 0) {
      setTagSuggestions([]);
      setTagSuggestError(t('sidebar.editModal.noExistingTagsForSuggest'));
      return;
    }
    const client = getScopedClient();
    if (typeof client.suggestSessionTags !== 'function') return;
    const reqId = ++tagSuggestReqRef.current;
    const targetId = targetSession.sessionId;
    setSuggestingTags(true);
    setTagSuggestError(null);
    try {
      const res = await client.suggestSessionTags(targetId);
      if (tagSuggestReqRef.current !== reqId) return;
      // 防御性白名单过滤（BUG 0157）：仅保留命中本地已有全局标签且动作为 add/remove 的建议，绝不渲染或触发新建标签。
      const items = Array.isArray(res?.suggestions)
        ? res.suggestions
            .filter((item) => {
              if (!item || !(item.name ?? '').trim()) return false;
              const action = normalizeTagSuggestionAction(item.action);
              if (!action) return false;
              return Boolean(resolveMatchedTag(item));
            })
            .slice(0, MAX_TAG_SUGGESTIONS)
        : [];
      setTagSuggestions(items);
      if (items.length === 0) {
        setTagSuggestError(t('sidebar.editModal.noTagSuggestionMatched'));
      }
    } catch (err) {
      if (tagSuggestReqRef.current !== reqId) return;
      setTagSuggestError(formatSessionAssistError(err, 'tag', t));
    } finally {
      if (tagSuggestReqRef.current === reqId) {
        setSuggestingTags(false);
      }
    }
  }, [
    canSuggestTags,
    getScopedClient,
    mergedTags.length,
    resolveMatchedTag,
    saving,
    suggestingTags,
    t,
    targetSession,
  ]);

  const handleApplyTagSuggestion = React.useCallback(
    (suggestion: SessionTagSuggestion__Output, index: number) => {
      if (saving) return;
      const action = normalizeTagSuggestionAction(suggestion.action);
      if (!action) return;
      const matched = resolveMatchedTag(suggestion);
      if (!matched) return;
      const key = tagSuggestionKey(suggestion, index);
      setTagSuggestError(null);

      if (action === 'remove') {
        setSelectedTagIds((prev) => prev.filter((id) => id !== matched.tagId));
      } else {
        setSelectedTagIds((prev) => (prev.includes(matched.tagId) ? prev : [...prev, matched.tagId]));
      }
      setTagSuggestions((prev) =>
        prev.filter((item, idx) => tagSuggestionKey(item, idx) !== key),
      );
    },
    [resolveMatchedTag, saving],
  );

  const handleManageAllTags = React.useCallback(() => {
    closeEditSessionModal();
    const ui = useUiStore.getState();
    if (ui.settingsModalOpen) {
      ui.closeSettingsModal();
    }
    useArchiveStore.getState().setViewing(false);

    const nodeId = targetSessionNodeId || useConnectionStore.getState().activeNodeId;
    if (!router) return;
    if (!nodeId) {
      void router.navigate({ to: '/connect' as never });
      return;
    }
    useWorkspaceCanvasStore.getState().setLastProjectsView(nodeId, { view: 'tags' });
    void router.navigate({
      to: '/nodes/$nodeId/projects' as never,
      params: { nodeId } as never,
      search: { view: 'tags' } as never,
    });
  }, [closeEditSessionModal, router, targetSessionNodeId]);

  const handleCreateTag = React.useCallback(async () => {
    const trimmed = newTagName.trim();
    if (!trimmed) {
      setCreateTagError(t('sidebar.editModal.tagNameRequired'));
      createTagInputRef.current?.focus();
      return;
    }
    if (trimmed.length > MAX_TAG_NAME_LENGTH) {
      setCreateTagError(t('sidebar.editModal.tagNameTooLong', { max: MAX_TAG_NAME_LENGTH }));
      return;
    }

    setCreatingTag(true);
    setCreateTagError(null);
    try {
      const created = await useSessionStore.getState().upsertTagDefinition(
        {
          name: trimmed,
          icon: newTagIcon,
          colorToken: newTagColor,
        },
        targetSessionNodeId,
      );
      if (created.tagId) {
        setSelectedTagIds((prev) => (prev.includes(created.tagId) ? prev : [...prev, created.tagId]));
      }
      setNewTagName('');
      setNewTagIcon(DEFAULT_TAG_ICON);
      setNewTagColor('neutral');
      setShowAllIcons(false);
      setCreateTagOpen(false);
      pushToast(t('sidebar.editModal.toastTagCreated', { name: created.name || trimmed }), 'success');
    } catch (err) {
      if (isMetadataRpcUnimplemented(err)) {
        const tip = t('sidebar.editModal.tagCreateUnsupported');
        setCreateTagError(tip);
        pushToast(tip, 'warning');
      } else {
        const reason = err instanceof Error ? err.message : String(err);
        setCreateTagError(t('sidebar.editModal.tagCreateFailed', { reason }));
        pushToast(t('sidebar.editModal.tagCreateFailed', { reason }), 'error');
      }
    } finally {
      setCreatingTag(false);
    }
  }, [newTagColor, newTagIcon, newTagName, pushToast, t, targetSessionNodeId]);

  const handleSave = React.useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (!targetSession || saving) return;

      const trimmedTitle = titleDraft.trim();
      setSaving(true);
      setSaveError(null);
      try {
        const updated = await useSessionStore.getState().updateSessionMetadata(
          {
            sessionId: targetSession.sessionId,
            title: trimmedTitle || undefined,
            updateMountedRepos: true,
            repoIds: selectedRepoIds,
            updateTags: true,
            tagIds: selectedTagIds,
          },
          targetSessionNodeId,
        );
        if (trimmedTitle) {
          useProjectStore
            .getState()
            .syncSessionProjectDisplayName(
              updated.projectId || targetSession.projectId,
              targetSession.sessionId,
              updated.title?.trim() || trimmedTitle,
            );
        }
        // 服务端已持久化新标题时清空旧本地别名覆盖，避免遮挡服务端真实标题
        if (
          trimmedTitle &&
          getLocalSessionAlias(localSessionAliases, targetSessionNodeId, targetSession.sessionId)
        ) {
          setLocalSessionAlias(targetSession.sessionId, '', targetSessionNodeId);
        }
        useProjectStore.getState().syncActiveSessionFocus({ refreshGit: false });
        pushToast(t('sidebar.editModal.toastSaved'), 'success');
        closeEditSessionModal();
      } catch (err) {
        if (isMetadataRpcUnimplemented(err)) {
          if (trimmedTitle) {
            setLocalSessionAlias(targetSession.sessionId, trimmedTitle, targetSessionNodeId);
          }
          pushToast(t('sidebar.editModal.saveMetadataUnsupported'), 'warning');
          closeEditSessionModal();
        } else {
          const reason = err instanceof Error ? err.message : String(err);
          setSaveError(t('sidebar.editModal.saveFailed', { reason }));
          pushToast(t('sidebar.editModal.toastSaveFailed', { reason }), 'error');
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
      t,
      targetSession,
      targetSessionNodeId,
      titleDraft,
    ],
  );

  if (!open || !targetSession) {
    return null;
  }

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
                    {t('sidebar.editModal.title')}
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="mt-0.5 text-[12px] text-muted-foreground">
                    {t('sidebar.editModal.description')}
                  </DialogPrimitive.Description>
                </div>
                <DialogPrimitive.Close
                  aria-label={t('sidebar.editModal.closeAria')}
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
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="verdor-edit-session-title"
                        className="block text-[12.5px] font-medium text-foreground"
                      >
                        {t('sidebar.editModal.sessionNameLabel')}
                      </label>
                      {canRegenerateTitle ? (
                        <button
                          type="button"
                          data-slot="edit-session-regenerate-title-btn"
                          disabled={saving || generatingTitle}
                          onClick={() => void handleRegenerateTitle()}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {generatingTitle ? (
                            <Loader2 className="size-3 spin-slow" strokeWidth={1.75} aria-hidden="true" />
                          ) : (
                            <Sparkles className="size-3" strokeWidth={1.75} aria-hidden="true" />
                          )}
                          <span>
                            {generatingTitle
                              ? t('sidebar.editModal.generatingTitle')
                              : t('sidebar.editModal.generateTitle')}
                          </span>
                        </button>
                      ) : null}
                    </div>
                    <input
                      id="verdor-edit-session-title"
                      data-slot="edit-session-title-input"
                      type="text"
                      value={titleDraft}
                      onChange={(event) => {
                        setTitleDraft(event.target.value);
                        if (titleGenHint) setTitleGenHint(null);
                        if (titleGenError) setTitleGenError(null);
                      }}
                      placeholder={t('sidebar.editModal.titlePlaceholder')}
                      maxLength={MAX_TITLE_LENGTH}
                      disabled={saving || generatingTitle}
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none disabled:opacity-60"
                    />
                    {titleGenHint ? (
                      <p
                        data-slot="edit-session-title-gen-hint"
                        className="text-[11.5px] text-muted-foreground"
                      >
                        {titleGenHint}
                      </p>
                    ) : null}
                    {titleGenError ? (
                      <p
                        role="alert"
                        data-slot="edit-session-title-gen-error"
                        className="text-[11.5px] text-destructive"
                      >
                        {titleGenError}
                      </p>
                    ) : null}
                  </section>

                  {/* 2. 关联项目（支持多选） */}
                  <section className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-medium text-foreground">
                        {t('sidebar.editModal.linkedProjectsLabel')}
                      </span>
                      <span className="text-[11.5px] text-muted-foreground tabular">
                        {selectedRepoIds.length > 0
                          ? t('sidebar.editModal.selectedRepoCount', {
                              count: selectedRepoIds.length,
                            })
                          : t('sidebar.editModal.unlinked')}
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
                                  ? 'border-emphasis/45 bg-emphasis/10 text-foreground'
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
                                  checked ? 'text-emphasis' : 'text-muted-foreground',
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
                          {loadingRepos
                            ? t('sidebar.editModal.loadingRepos')
                            : t('sidebar.editModal.noReposHint')}
                        </span>
                        {!loadingRepos ? (
                          <button
                            type="button"
                            onClick={() => {
                              closeEditSessionModal();
                              openProjectsHub({ view: 'library' });
                            }}
                            className="shrink-0 rounded-md px-2 py-1 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10"
                          >
                            {t('sidebar.editModal.manageProjectLibrary')}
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
                        <span>{t('sidebar.editModal.freeChatHint')}</span>
                      </div>
                    ) : null}
                  </section>

                  {/* 3. 会话标签 + 智能建议标签 + 内联「+ 新建标签」 */}
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[12.5px] font-medium text-foreground">
                          {t('sidebar.editModal.sessionTagsLabel')}
                        </span>
                        {selectedTagIds.length > 0 ? (
                          <span className="text-[11px] text-muted-foreground tabular">
                            {t('sidebar.editModal.selectedTagCount', {
                              count: selectedTagIds.length,
                            })}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {canSuggestTags ? (
                          <button
                            type="button"
                            data-slot="edit-session-suggest-tags-btn"
                            disabled={saving || suggestingTags}
                            onClick={() => void handleSuggestTags()}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {suggestingTags ? (
                              <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} aria-hidden="true" />
                            ) : (
                              <Sparkles className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                            )}
                            <span>
                              {suggestingTags
                                ? t('sidebar.editModal.analyzingTags')
                                : t('sidebar.editModal.suggestTags')}
                            </span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          data-slot="edit-session-toggle-create-tag"
                          onClick={() => {
                            setCreateTagOpen((prev) => !prev);
                            setCreateTagError(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10"
                        >
                          <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>
                            {createTagOpen
                              ? t('sidebar.editModal.collapseCreateTag')
                              : t('sidebar.editModal.newTag')}
                          </span>
                        </button>
                        <button
                          type="button"
                          data-slot="edit-session-manage-all-tags-btn"
                          onClick={handleManageAllTags}
                          className="inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                        >
                          <span>管理全部标签</span>
                          <ArrowUpRight className="size-3" strokeWidth={1.85} aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {/* 智能建议候选标签芯片区（最多 3 枚） */}
                    {tagSuggestions.length > 0 ? (
                      <div
                        data-slot="edit-session-tag-suggestions"
                        className="space-y-2 rounded-lg border border-border bg-muted/35 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <Sparkles className="size-3 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                            <span>{t('sidebar.editModal.clickTagToApply')}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setTagSuggestions([])}
                            className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                          >
                            {t('sidebar.editModal.collapse')}
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {tagSuggestions.map((suggestion, index) => {
                            const matched = resolveMatchedTag(suggestion);
                            const action = normalizeTagSuggestionAction(suggestion.action);
                            if (!matched || !action) return null;
                            const key = tagSuggestionKey(suggestion, index);
                            const isRemove = action === 'remove';
                            const alreadySelected = selectedTagIds.includes(matched.tagId);
                            const colorOpt = resolveTagColorOption(matched.colorToken);
                            const reason = (suggestion.reason ?? '').trim();
                            const actionLabel = isRemove
                              ? alreadySelected
                                ? t('sidebar.editModal.actionRemove')
                                : t('sidebar.editModal.actionRemoved')
                              : alreadySelected
                                ? t('sidebar.editModal.actionSelected')
                                : t('sidebar.editModal.actionAdd');

                            return (
                              <button
                                key={key}
                                type="button"
                                data-slot="edit-session-tag-suggestion-chip"
                                data-suggestion-kind="existing"
                                data-suggestion-action={action}
                                title={reason || matched.name}
                                disabled={saving}
                                onClick={() => handleApplyTagSuggestion(suggestion, index)}
                                className="flex w-full items-start justify-between gap-2 rounded-md border border-border bg-background/85 p-1.5 pr-2.5 text-left tx-fast cursor-pointer hover:border-emphasis/45 hover:bg-accent/55 disabled:cursor-not-allowed disabled:opacity-55"
                              >
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={cn(
                                        'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11.5px] font-medium',
                                        colorOpt.pillClassName,
                                      )}
                                    >
                                      <TagLucideIcon
                                        name={matched.icon}
                                        className="size-3 shrink-0"
                                        strokeWidth={1.75}
                                        aria-hidden="true"
                                      />
                                      <span>{matched.name}</span>
                                    </span>
                                    <span
                                      className={cn(
                                        'rounded-sm px-1.5 py-0.5 text-[10px] font-medium',
                                        isRemove
                                          ? 'bg-destructive/10 text-destructive'
                                          : 'bg-muted text-muted-foreground',
                                      )}
                                    >
                                      {isRemove
                                        ? t('sidebar.editModal.suggestRemove')
                                        : t('sidebar.editModal.suggestAdd')}
                                    </span>
                                  </div>
                                  {reason ? (
                                    <p className="text-[11px] leading-snug text-muted-foreground">
                                      {reason}
                                    </p>
                                  ) : null}
                                </div>
                                <span
                                  className={cn(
                                    'mt-0.5 shrink-0 text-[11px] font-medium',
                                    isRemove ? 'text-destructive' : 'text-emphasis',
                                  )}
                                >
                                  {actionLabel}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {tagSuggestError ? (
                      <p
                        role="alert"
                        data-slot="edit-session-tag-suggest-error"
                        className="text-[11.5px] text-destructive"
                      >
                        {tagSuggestError}
                      </p>
                    ) : null}

                    {/* 标签多选列表 */}
                    {mergedTags.length > 0 ? (
                      <div data-slot="edit-session-tag-list" className="flex flex-wrap gap-1.5">
                        {mergedTags.map((tag) => {
                          const selected = selectedTagIds.includes(tag.tagId);
                          const colorOpt = resolveTagColorOption(tag.colorToken);
                          const isAi = Boolean(tag.aiBinding);
                          const aiTitle = isAi
                            ? tag.aiBinding?.reason?.trim()
                              ? t('sidebar.editModal.aiTagWithReason', {
                                  reason: tag.aiBinding.reason.trim(),
                                })
                              : t('sidebar.editModal.aiTagAuto')
                            : tag.name;

                          return (
                            <button
                              key={tag.tagId}
                              type="button"
                              aria-pressed={selected}
                              data-slot="edit-session-tag-option"
                              data-tag-id={tag.tagId}
                              data-selected={selected ? 'true' : 'false'}
                              data-tag-origin={isAi ? 'ai' : 'user'}
                              title={aiTitle}
                              disabled={saving}
                              onClick={() => toggleTag(tag.tagId)}
                              className={cn(
                                'inline-flex items-center gap-1.5 rounded-md py-1 pl-2.5 text-[12px] font-medium tx-fast cursor-pointer',
                                isAi && !selected ? 'pr-1' : 'pr-2.5',
                                selected
                                  ? cn(colorOpt.pillClassName, 'ring-1 ring-inset ring-current/25')
                                  : 'border border-border bg-background/70 text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                              )}
                            >
                              <TagLucideIcon
                                name={tag.icon}
                                className="size-3.5 shrink-0"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span>{tag.name}</span>
                              {isAi ? (
                                <span
                                  data-slot="edit-session-tag-ai-badge"
                                  className="rounded-xs bg-background/80 px-1 py-px text-[9.5px] font-normal leading-tight text-muted-foreground"
                                >
                                  {t('sidebar.editModal.aiTagBadge')}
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
                          ? t('sidebar.editModal.loadingTags')
                          : t('sidebar.editModal.noTagsHint')}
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
                            <span>{t('sidebar.editModal.createCustomTagTitle')}</span>
                          </span>
                          {/* 实时预览胶囊 */}
                          <span
                            data-slot="create-tag-preview"
                            className={cn(
                              'inline-flex max-w-[160px] items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] font-medium',
                              previewColorOpt.pillClassName,
                            )}
                          >
                            <TagLucideIcon
                              name={newTagIcon}
                              className="size-3 shrink-0"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              {newTagName.trim() || t('sidebar.editModal.tagPreviewFallback')}
                            </span>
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
                          placeholder={t('sidebar.editModal.tagNamePlaceholder')}
                          maxLength={MAX_TAG_NAME_LENGTH}
                          disabled={creatingTag}
                          className="flex h-8 w-full select-text rounded-md border border-input bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
                        />

                        {/* 12 枚精选快捷图标网格 + 展开全套 Lucide 动态图标检索 */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-muted-foreground">
                              {t('sidebar.editModal.chooseIcon')}
                            </span>
                            <button
                              type="button"
                              data-slot="edit-session-toggle-all-icons"
                              disabled={creatingTag}
                              onClick={() => setShowAllIcons((prev) => !prev)}
                              className="inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/10 disabled:opacity-50"
                            >
                              <span>{showAllIcons ? '收起图标库' : '更多图标'}</span>
                              {showAllIcons ? (
                                <ChevronUp className="size-3" strokeWidth={2} aria-hidden="true" />
                              ) : (
                                <ChevronDown className="size-3" strokeWidth={2} aria-hidden="true" />
                              )}
                            </button>
                          </div>
                          <div className="grid grid-cols-6 gap-1.5">
                            {TAG_ICON_OPTIONS.map((opt) => {
                              const active = newTagIcon === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  title={opt.label}
                                  aria-label={t('sidebar.editModal.chooseIconAria', {
                                    label: opt.label,
                                  })}
                                  aria-pressed={active}
                                  onClick={() => setNewTagIcon(opt.id)}
                                  className={cn(
                                    'flex h-8 items-center justify-center rounded-md border tx-fast cursor-pointer',
                                    active
                                      ? 'border-emphasis bg-emphasis/12 text-emphasis'
                                      : 'border-border bg-background/75 text-muted-foreground hover:bg-accent hover:text-foreground',
                                  )}
                                >
                                  <TagLucideIcon
                                    name={opt.id}
                                    className="size-3.5"
                                    strokeWidth={1.75}
                                    aria-hidden="true"
                                  />
                                </button>
                              );
                            })}
                          </div>
                          {showAllIcons ? (
                            <LucideIconPicker
                              compact
                              value={newTagIcon}
                              disabled={creatingTag}
                              onChange={setNewTagIcon}
                              dataSlot="edit-session-lucide-icon-picker"
                            />
                          ) : null}
                        </div>

                        {/* 6 档纸墨语义色圆点 */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-muted-foreground">
                              {t('sidebar.editModal.semanticColor')}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {TAG_COLOR_OPTIONS.map((colorOpt) => {
                                const active = newTagColor === colorOpt.id;
                                return (
                                  <button
                                    key={colorOpt.id}
                                    type="button"
                                    title={colorOpt.label}
                                    aria-label={t('sidebar.editModal.chooseColorAria', {
                                      label: colorOpt.label,
                                    })}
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
                              {t('sidebar.editModal.cancel')}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              data-slot="create-tag-submit-button"
                              disabled={creatingTag || !newTagName.trim()}
                              onClick={() => void handleCreateTag()}
                              className="h-7 px-2.5 text-[11.5px]"
                            >
                              {creatingTag
                                ? t('sidebar.editModal.creating')
                                : t('sidebar.editModal.createAndApply')}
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
                    {saving && allowDismissWhileSaving
                      ? t('sidebar.editModal.saveInBackgroundAndClose')
                      : t('sidebar.editModal.cancel')}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    data-slot="edit-session-save-button"
                    disabled={saving}
                  >
                    {saving ? t('sidebar.editModal.saving') : t('sidebar.editModal.saveChanges')}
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
