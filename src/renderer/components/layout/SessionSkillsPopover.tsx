/**
 * `[Renderer]` 会话动态 Skill 热开关 Popover 控件（挂载于会话工作区顶栏）。
 *
 * @remarks
 * - 触发按钮遵循工作台无冗余文字准则：仅呈现 Lucide `Sparkles` 图标与紧凑启用计数徽标；
 * - 弹层运行于 `Z-30`（`var(--z-popover)`）并在展开期间经 `useUiStore.setPopoverOpen` 广播全局
 *   浮层遮挡信号，防止 Electron 原生 `WebContentsView` 穿透浮层；
 * - 严格遵循 `incidents/0004` 防回归红线：组件内所有 React Hook 一律置于任何条件 `return` 之前；
 * - 当旧版守护进程返回 `UNIMPLEMENTED` 时自动隐藏热切换开关并降级为只读模式提示。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { BookOpen, Check, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { normalizeSkillList, type SkillInfo__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
import {
  renderAnchoredPortal,
  useAnchoredPortalPosition,
} from '@/components/ui/anchored-portal';
import {
  PopoverEmptyState,
  PopoverSearchRow,
  PopoverSectionLabel,
} from '@/components/ui/headless-popover';
import { orderedDraftRepos } from '@/features/project-library/workspaceSelection';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与纯辅助函数
// ==============================

/**
 * {@link SessionSkillsPopover} 组件属性。
 */
export interface SessionSkillsPopoverProps {
  /** 运行模式：`'session'`（默认，绑定当前会话实时热切）或 `'draft'`（新建草稿态顶栏预选，绝不写往旧会话）。 */
  mode?: 'session' | 'draft';
  /** 可选目标设备节点 ID（多设备下显式定向至 `client.forNode(targetNodeId)` 拉取与切换技能）。 */
  targetNodeId?: string | null;
  /** 可选受控会话 ID；省略时自动读取 `useSessionStore` 当前活跃会话。 */
  sessionId?: string | null;
  /** 可选虚拟项目 ID；省略时读取当前会话 `projectId`。 */
  projectId?: string;
  /** 可选工作区根路径；省略时读取当前会话 `effectiveCwd || workspaceRoot`。 */
  workspacePath?: string;
  /** Popover 相对触发按钮的水平对齐方向，默认 `'start'`。 */
  align?: 'start' | 'end';
  /** 初始是否展开弹层（常用于单测或受控预览），默认 `false`。 */
  defaultOpen?: boolean;
  /** 可选预置技能列表（常用于单测初始化，不影响打开时实时刷新）。 */
  initialSkills?: readonly SkillInfo__Output[];
  /** 可选初始只读降级态（常用于单测验证 `UNIMPLEMENTED` 降级渲染）。 */
  initialReadOnlyLegacy?: boolean;
  /** 可选触发按钮文字标签（例如欢迎页选择卡右上角传 `'技能'`，缺省时保持纯图标紧凑样式）。 */
  triggerLabel?: string;
  /** 触发按钮视觉形态：`'capsule'`（默认圆角描边胶囊）或 `'ghost'`（无描边轻量文本按钮）。 */
  triggerVariant?: 'capsule' | 'ghost';
  /** 可选追加至根容器的自定义类名。 */
  className?: string;
}

/**
 * 技能来源作用域的展示标签与样式元数据。
 */
export interface SkillScopeBadgeMeta {
  /** 归一化后的作用域键。 */
  readonly key: 'project' | 'user' | 'plugin' | 'other';
  /** 面向 UI 的简洁中文来源标签。 */
  readonly label: string;
  /** 对应幽篁纸墨轩配色令牌类名。 */
  readonly className: string;
}

/**
 * 判断错误是否为旧版守护进程尚未实现 `UpdateSessionSkills` / `ListSkills` 的 `UNIMPLEMENTED` 降级信号。
 *
 * @remarks
 * 仅匹配结构化 gRPC `UNIMPLEMENTED`（数值状态码 `12` 或字符串 `'unimplemented'`）、
 * Connect 协议 `unimplemented` 错误码以及 `unknown service` / `unknown method` 信号；
 * 普通 HTTP `404`（例如会话不存在 `not_found`）不会被误判为旧版守护进程。
 */
export function isSessionSkillsUnimplemented(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as {
      grpcCode?: unknown;
      code?: unknown;
      rawCode?: unknown;
    };
    const numericCode =
      typeof errObj.grpcCode === 'number'
        ? errObj.grpcCode
        : typeof errObj.code === 'number'
          ? errObj.code
          : null;
    if (numericCode === 12) {
      return true;
    }
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }

  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(message) ||
    /"code"\s*:\s*"unimplemented"/i.test(message) ||
    /\bunknown\s+service\b/i.test(message) ||
    /\bunknown\s+method\b/i.test(message) ||
    /UpdateSessionSkills.*unavailable/i.test(message)
  );
}

function tSessionSkills(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(`sessionSkills.${key}`, {
      ns: 'composer',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

/**
 * 解析 Skill 的来源作用域徽标样式（`project` 项目 / `user|global` 全局 / `plugin` 插件）。
 */
export function resolveSkillScopeMeta(scope?: string): SkillScopeBadgeMeta {
  const normalized = (scope ?? '').trim().toLowerCase();
  if (normalized === 'project' || normalized === 'workspace' || normalized === 'repo') {
    return {
      key: 'project',
      label: tSessionSkills('scopeProject'),
      className: 'bg-emphasis/10 text-emphasis',
    };
  }
  if (normalized === 'plugin') {
    return {
      key: 'plugin',
      label: tSessionSkills('scopePlugin'),
      className: 'bg-amber/12 text-amber',
    };
  }
  if (normalized === 'user' || normalized === 'global') {
    return {
      key: 'user',
      label: tSessionSkills('scopeGlobal'),
      className: 'bg-muted text-muted-foreground',
    };
  }
  return {
    key: 'other',
    label: normalized || tSessionSkills('scopeGlobal'),
    className: 'bg-muted text-muted-foreground',
  };
}

/**
 * 根据后端返回的最新 `activeSkills` 快照，回填更新完整 Skill 列表的 `enabled` 状态。
 */
export function applyActiveSkillsSnapshot(
  currentSkills: readonly SkillInfo__Output[],
  activeSkills: readonly SkillInfo__Output[],
): SkillInfo__Output[] {
  const activeByName = new Map<string, SkillInfo__Output>();
  for (const item of normalizeSkillList(activeSkills)) {
    if (item.name) {
      activeByName.set(item.name, { ...item, enabled: true });
    }
  }

  const seen = new Set<string>();
  const merged: SkillInfo__Output[] = currentSkills.map((skill) => {
    seen.add(skill.name);
    const activeMatch = activeByName.get(skill.name);
    if (activeMatch) {
      return {
        ...skill,
        ...activeMatch,
        enabled: true,
      };
    }
    return {
      ...skill,
      enabled: false,
    };
  });

  for (const active of activeByName.values()) {
    if (!seen.has(active.name)) {
      merged.push(active);
    }
  }

  return merged;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 会话动态 Skill 热开关 Popover。
 */
export const SessionSkillsPopover: React.FC<SessionSkillsPopoverProps> = ({
  mode = 'session',
  targetNodeId: propTargetNodeId,
  sessionId: propSessionId,
  projectId: propProjectId,
  workspacePath: propWorkspacePath,
  align = 'start',
  defaultOpen = false,
  initialSkills,
  initialReadOnlyLegacy = false,
  triggerLabel,
  triggerVariant = 'capsule',
  className,
}) => {
  // 1. 严格遵守 incidents/0004 红线：所有 Store 订阅与 React Hook 必须无条件声明在任何早期 return 之前。
  const { t } = useAppTranslation('composer');
  const isDraftMode = mode === 'draft';
  const storeSession = useSessionStore((s) => s.view.session);
  const storeActiveSessionId = useSessionStore((s) => s.activeSessionId);
  const storeNodeIdBySessionId = useSessionStore((s) => s.nodeIdBySessionId);
  const storeDraftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const draftSkillNames = useSessionStore((s) => s.draftSkillNames);
  const toggleDraftSkill = useSessionStore((s) => s.toggleDraftSkill);
  const connectionFocusedNodeId = useConnectionStore((s) => s.focusedNodeId || s.activeNodeId);
  const projectActiveNodeId = useProjectStore((s) => s.activeNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);
  const topRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const topDraftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const pushToast = useUiStore((s) => s.pushToast);

  const effectiveSessionId = isDraftMode
    ? ''
    : (
        propSessionId !== undefined
          ? propSessionId
          : storeSession?.sessionId || storeActiveSessionId
      )?.trim() || '';
  const effectiveNodeId =
    (propTargetNodeId ?? '').trim() ||
    (!isDraftMode && effectiveSessionId ? storeNodeIdBySessionId[effectiveSessionId] : '') ||
    (connectionFocusedNodeId ?? '').trim() ||
    '';

  const targetProjectBucket =
    effectiveNodeId && effectiveNodeId !== projectActiveNodeId
      ? projectByNode[effectiveNodeId]
      : undefined;
  const registeredRepos = targetProjectBucket?.registeredRepos ?? topRegisteredRepos;
  const draftRepoIds = targetProjectBucket?.draftRepoIds ?? topDraftRepoIds;

  const matchedStoreSession =
    !isDraftMode && storeSession && storeSession.sessionId === effectiveSessionId
      ? storeSession
      : null;
  const effectiveProjectId = isDraftMode
    ? ''
    : propProjectId !== undefined
      ? propProjectId
      : (matchedStoreSession?.projectId ?? '');
  const draftSkillRoots = React.useMemo(() => {
    if (!isDraftMode) return [] as string[];
    if (propWorkspacePath !== undefined) {
      const clean = sanitizeWorkspaceRpcRoot(propWorkspacePath);
      return clean ? [clean] : [];
    }
    const ordered = orderedDraftRepos(draftRepoIds, registeredRepos);
    const roots = ordered
      .map((repo) => sanitizeWorkspaceRpcRoot(repo.originRootPath))
      .filter(Boolean);
    if (roots.length === 0) {
      const cleanFallback = sanitizeWorkspaceRpcRoot(storeDraftWorkspaceRoot);
      if (cleanFallback) roots.push(cleanFallback);
    }
    return roots;
  }, [draftRepoIds, isDraftMode, propWorkspacePath, registeredRepos, storeDraftWorkspaceRoot]);
  const effectiveWorkspacePath = isDraftMode
    ? draftSkillRoots[0] ?? ''
    : propWorkspacePath !== undefined
      ? sanitizeWorkspaceRpcRoot(propWorkspacePath)
      : effectiveSessionId && effectiveProjectId
        ? ''
        : sanitizeWorkspaceRpcRoot(
            matchedStoreSession?.workspaceRoot || matchedStoreSession?.effectiveCwd,
          );
  const activeTargetKey = isDraftMode
    ? `${effectiveNodeId}:draft:${draftSkillRoots.join('|')}`
    : `${effectiveNodeId}:${effectiveSessionId}`;

  const [open, setOpen] = React.useState(defaultOpen);
  const [skills, setSkills] = React.useState<SkillInfo__Output[]>(() =>
    initialSkills ? normalizeSkillList(initialSkills) : [],
  );
  const [loading, setLoading] = React.useState(false);
  const [busySkillName, setBusySkillName] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const [readOnlyLegacy, setReadOnlyLegacy] = React.useState(initialReadOnlyLegacy);
  const [skillQuery, setSkillQuery] = React.useState('');

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const popupRef = React.useRef<HTMLDivElement | null>(null);
  const mountedRef = React.useRef(true);
  const activeTargetKeyRef = React.useRef(activeTargetKey);
  const requestGenRef = React.useRef(0);
  const busyRef = React.useRef(false);
  const { isPortaled, portalStyle } = useAnchoredPortalPosition({
    open,
    anchorRef: containerRef,
    popupRef,
    placement: align === 'end' ? 'bottom-end' : 'bottom-start',
    offset: 6,
  });

  if (activeTargetKeyRef.current !== activeTargetKey) {
    activeTargetKeyRef.current = activeTargetKey;
    requestGenRef.current += 1;
  }

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSkills = React.useCallback(
    async (silent = false) => {
      if (!isDraftMode && !effectiveSessionId) return;
      const targetKey = activeTargetKey;
      const gen = ++requestGenRef.current;
      if (!silent) {
        setLoading(true);
        setErrorText(null);
      }
      const baseClient = getVerdorClient();
      const scopedClient =
        effectiveNodeId && typeof baseClient.forNode === 'function'
          ? baseClient.forNode(effectiveNodeId)
          : baseClient;
      try {
        let list: SkillInfo__Output[];
        if (isDraftMode) {
          if (draftSkillRoots.length <= 1) {
            list = await scopedClient.listSkills({
              workspacePath: draftSkillRoots[0] || undefined,
            });
          } else {
            const batches = await Promise.all(
              draftSkillRoots.map((rootPath) =>
                scopedClient.listSkills({ workspacePath: rootPath }).catch(() => []),
              ),
            );
            const dedup = new Map<string, SkillInfo__Output>();
            for (const batch of batches) {
              for (const item of normalizeSkillList(batch)) {
                if (item.name && !dedup.has(item.name)) {
                  dedup.set(item.name, item);
                }
              }
            }
            list = Array.from(dedup.values());
          }
        } else {
          list = await scopedClient.listSkills({
            sessionId: effectiveSessionId,
            projectId: effectiveProjectId || undefined,
            workspacePath: effectiveWorkspacePath || undefined,
          });
        }
        if (
          !mountedRef.current ||
          activeTargetKeyRef.current !== targetKey ||
          requestGenRef.current !== gen
        ) {
          return;
        }
        setSkills(normalizeSkillList(list));
        setReadOnlyLegacy(false);
        setErrorText(null);
      } catch (err) {
        if (
          !mountedRef.current ||
          activeTargetKeyRef.current !== targetKey ||
          requestGenRef.current !== gen
        ) {
          return;
        }
        if (isSessionSkillsUnimplemented(err)) {
          setReadOnlyLegacy(true);
          if (!silent) {
            setErrorText(null);
          }
        } else if (!silent) {
          setErrorText(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (
          mountedRef.current &&
          activeTargetKeyRef.current === targetKey &&
          requestGenRef.current === gen &&
          !silent
        ) {
          setLoading(false);
        }
      }
    },
    [
      activeTargetKey,
      draftSkillRoots,
      effectiveNodeId,
      effectiveProjectId,
      effectiveSessionId,
      effectiveWorkspacePath,
      isDraftMode,
    ],
  );

  // 切换活跃会话或草稿工作区时推进请求代次、重置瞬态/只读降级态并静默拉取计数（无初始预置数据时）。
  React.useEffect(() => {
    activeTargetKeyRef.current = activeTargetKey;
    requestGenRef.current += 1;
    setErrorText(null);
    setLoading(false);
    setBusySkillName(null);
    setReadOnlyLegacy(initialReadOnlyLegacy);
    busyRef.current = false;
    if (!isDraftMode && !effectiveSessionId) {
      setOpen(false);
      setSkills([]);
      return;
    }
    if (initialSkills) {
      setSkills(normalizeSkillList(initialSkills));
    } else {
      setSkills([]);
      void loadSkills(true);
    }
  }, [activeTargetKey, effectiveSessionId, initialReadOnlyLegacy, initialSkills, isDraftMode, loadSkills]);

  // 展开弹层时实时刷新列表，并广播全局浮层遮挡态以冻结原生嵌入式浏览器。
  React.useEffect(() => {
    if (!open || (!isDraftMode && !effectiveSessionId)) return;
    useUiStore.getState().setPopoverOpen(true);
    void loadSkills(false);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [effectiveSessionId, isDraftMode, loadSkills, open]);

  // 点击外部或按 Escape 关闭弹层。
  React.useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (containerRef.current?.contains(target) || popupRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleToggleSkill = React.useCallback(
    async (target: SkillInfo__Output) => {
      if (isDraftMode) {
        if (readOnlyLegacy) return;
        toggleDraftSkill(target.name);
        return;
      }
      const targetSessionId = effectiveSessionId;
      if (!targetSessionId || readOnlyLegacy || busyRef.current) return;

      const nextEnabled = !target.enabled;
      const previousSkills = skills;
      const optimisticSkills = previousSkills.map((item) =>
        item.name === target.name ? { ...item, enabled: nextEnabled } : item,
      );
      // 遵循 Daemon UpdateSessionSkills 增量语义：仅发送本次点击切换的单条 Skill 名称。
      const enabledSkillNames = nextEnabled ? [target.name] : [];
      const disabledSkillNames = nextEnabled ? [] : [target.name];
      const gen = ++requestGenRef.current;

      busyRef.current = true;
      setLoading(false);
      setBusySkillName(target.name);
      setErrorText(null);
      setSkills(optimisticSkills);

      const targetKeyAtSend = activeTargetKey;
      const baseClient = getVerdorClient();
      const scopedClient =
        effectiveNodeId && typeof baseClient.forNode === 'function'
          ? baseClient.forNode(effectiveNodeId)
          : baseClient;
      try {
        if (typeof scopedClient.updateSessionSkills !== 'function') {
          setSkills(previousSkills);
          setReadOnlyLegacy(true);
          setErrorText(null);
          return;
        }
        const res = await scopedClient.updateSessionSkills({
          sessionId: targetSessionId,
          enabledSkillNames,
          disabledSkillNames,
        });
        if (
          !mountedRef.current ||
          activeTargetKeyRef.current !== targetKeyAtSend ||
          requestGenRef.current !== gen
        ) {
          return;
        }
        const activeSkills = normalizeSkillList(res?.activeSkills);
        setSkills((current) => applyActiveSkillsSnapshot(current, activeSkills));
        pushToast(
          nextEnabled
            ? t('sessionSkills.enabledToast', { name: target.name })
            : t('sessionSkills.disabledToast', { name: target.name }),
        );
      } catch (err) {
        if (
          !mountedRef.current ||
          activeTargetKeyRef.current !== targetKeyAtSend ||
          requestGenRef.current !== gen
        ) {
          return;
        }
        setSkills(previousSkills);
        if (isSessionSkillsUnimplemented(err)) {
          setReadOnlyLegacy(true);
          setErrorText(null);
        } else {
          setErrorText(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (
          activeTargetKeyRef.current === targetKeyAtSend &&
          requestGenRef.current === gen
        ) {
          busyRef.current = false;
          if (mountedRef.current) {
            setBusySkillName(null);
          }
        }
      }
    },
    [
      activeTargetKey,
      effectiveNodeId,
      effectiveSessionId,
      isDraftMode,
      pushToast,
      readOnlyLegacy,
      skills,
      t,
      toggleDraftSkill,
    ],
  );

  const effectiveSkills = React.useMemo(() => {
    if (!isDraftMode) return skills;
    const selected = new Set(draftSkillNames);
    return skills.map((item) => ({
      ...item,
      enabled: selected.has(item.name),
    }));
  }, [draftSkillNames, isDraftMode, skills]);

  const enabledCount = React.useMemo(
    () => effectiveSkills.reduce((count, item) => count + (item.enabled ? 1 : 0), 0),
    [effectiveSkills],
  );

  const filteredSkills = React.useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return effectiveSkills;
    return effectiveSkills.filter((item) =>
      `${item.name} ${item.description ?? ''} ${item.scope ?? ''}`.toLowerCase().includes(q),
    );
  }, [effectiveSkills, skillQuery]);

  const triggerTitle = React.useMemo(() => {
    if (isDraftMode) {
      return t('sessionSkills.triggerTitleDraft', {
        enabled: enabledCount,
        total: effectiveSkills.length,
      });
    }
    if (readOnlyLegacy) {
      return t('sessionSkills.triggerTitleReadonly', {
        total: effectiveSkills.length,
      });
    }
    return t('sessionSkills.triggerTitleActive', {
      enabled: enabledCount,
      total: effectiveSkills.length,
    });
  }, [effectiveSkills.length, enabledCount, isDraftMode, readOnlyLegacy, t]);

  // 2. 所有 Hook 均已声明完毕，会话模式下无活跃会话时安全返回 null。
  if (!isDraftMode && !effectiveSessionId) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      data-slot="session-skills-popover"
      className={cn('relative inline-flex shrink-0 items-center', className)}
    >
      <button
        type="button"
        data-slot="session-skills-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={triggerTitle}
        title={triggerTitle}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'inline-flex items-center gap-1 text-[12px] tx-fast cursor-pointer',
          triggerVariant === 'ghost'
            ? cn(
                'h-[26px] rounded-md px-2',
                open
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
              )
            : cn(
                'h-7 rounded-full border px-2',
                open || enabledCount > 0
                  ? 'border-border bg-card/85 text-foreground hover:bg-accent'
                  : 'border-transparent bg-transparent text-muted-foreground hover:border-border hover:bg-accent hover:text-foreground',
              ),
        )}
      >
        <Sparkles
          className={cn(
            'size-3.5 shrink-0',
            enabledCount > 0 ? 'text-emphasis' : 'text-muted-foreground',
          )}
          strokeWidth={1.75}
        />
        {triggerLabel ? <span>{triggerLabel}</span> : null}
        {skills.length > 0 ? (
          triggerVariant === 'ghost' ? (
            enabledCount > 0 ? (
              <span
                data-slot="session-skills-count"
                className="font-mono text-[11px] font-medium text-emphasis tabular"
              >
                {enabledCount}
              </span>
            ) : null
          ) : (
            <span
              data-slot="session-skills-count"
              className="rounded-full bg-emphasis/12 px-1.5 py-0.2 font-mono text-[10.5px] font-medium text-emphasis tabular"
            >
              {enabledCount}
            </span>
          )
        ) : null}
      </button>

      {open
        ? renderAnchoredPortal(
            <div
              ref={popupRef}
              role="dialog"
              aria-label={t('sessionSkills.dialogAria')}
              data-slot="session-skills-dialog"
              style={portalStyle}
              className={cn(
                'popover-glass z-[var(--z-popover)] w-[min(336px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground select-none',
                !isPortaled && 'absolute top-[calc(100%+6px)]',
                !isPortaled && (align === 'end' ? 'right-0' : 'left-0'),
              )}
            >
              {/* 顶部无头锚点：技能 >= 4 时为内嵌柔底搜索行，< 4 时退化为无底色微标行 */}
              {skills.length >= 4 ? (
                <PopoverSearchRow
                  value={skillQuery}
                  onChange={setSkillQuery}
                  placeholder={t('sessionSkills.filterPlaceholder')}
                  ariaLabel={t('sessionSkills.filterAria')}
                  clearAriaLabel={t('sessionSkills.clearFilterAria')}
                  trailingSlot={
                    <>
                      <span
                        className={cn(
                          'shrink-0 font-mono text-[11px] tabular',
                          enabledCount > 0 ? 'font-semibold text-emphasis' : 'text-muted-foreground',
                        )}
                      >
                        {enabledCount}/{skills.length}
                      </span>
                      <button
                        type="button"
                        disabled={loading || busySkillName !== null}
                        onClick={() => void loadSkills(false)}
                        aria-label={t('sessionSkills.refreshAria')}
                        title={t('sessionSkills.refreshAria')}
                        className="flex size-5.5 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                      >
                        <RefreshCw
                          className={cn('size-3', loading && 'spin-slow')}
                          strokeWidth={1.75}
                        />
                      </button>
                    </>
                  }
                />
              ) : (
                <PopoverSectionLabel
                  title={
                    <span className="inline-flex items-center gap-1.5">
                      <span>{t('sessionSkills.sectionTitle')}</span>
                      {skills.length > 0 ? (
                        <span
                          className={cn(
                            'font-mono text-[11px] tabular',
                            enabledCount > 0
                              ? 'font-semibold text-emphasis'
                              : 'text-muted-foreground',
                          )}
                        >
                          {enabledCount}/{skills.length}
                        </span>
                      ) : null}
                    </span>
                  }
                >
                  <button
                    type="button"
                    disabled={loading || busySkillName !== null}
                    onClick={() => void loadSkills(false)}
                    aria-label={t('sessionSkills.refreshAria')}
                    title={t('sessionSkills.refreshAria')}
                    className="flex size-5.5 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                  >
                    <RefreshCw
                      className={cn('size-3', loading && 'spin-slow')}
                      strokeWidth={1.75}
                    />
                  </button>
                </PopoverSectionLabel>
              )}

              {/* 异常与只读降级提示区（无全宽横线，仅存在时柔和展开） */}
              {readOnlyLegacy || errorText ? (
                <div className="mt-1.5 space-y-1.5 px-0.5">
                  {readOnlyLegacy ? (
                    <div
                      role="status"
                      data-slot="session-skills-readonly-banner"
                      className="rounded-lg bg-amber/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-foreground"
                    >
                      {t('sessionSkills.readonlyBanner')}
                    </div>
                  ) : null}

                  {errorText ? (
                    <div
                      role="alert"
                      data-slot="session-skills-error"
                      className="rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive"
                    >
                      {presentError(errorText).message}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* 主体技能清单 */}
              <div className="mt-1">
                {loading && skills.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-muted-foreground">
                    <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
                    <span>{t('sessionSkills.loading')}</span>
                  </div>
                ) : skills.length === 0 ? (
                  <PopoverEmptyState
                    dataSlot="session-skills-empty"
                    title={t('sessionSkills.emptyTitle')}
                    description={t('sessionSkills.emptyDescription')}
                  />
                ) : filteredSkills.length === 0 ? (
                  <div className="py-5 text-center text-[11.5px] text-muted-foreground">
                    {t('sessionSkills.noMatchQuery', { query: skillQuery.trim() })}
                  </div>
                ) : (
                  <div
                    data-slot="session-skills-list"
                    className="max-h-64 space-y-0.5 overflow-y-auto"
                  >
                    {filteredSkills.map((skill) => {
                      const scopeMeta = resolveSkillScopeMeta(skill.scope);
                      const isBusy = busySkillName === skill.name;
                      const rowBody = (
                        <>
                          {!readOnlyLegacy ? (
                            <span
                              className={cn(
                                'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm border tx-fast',
                                skill.enabled
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-input bg-transparent',
                              )}
                            >
                              {isBusy ? (
                                <Loader2 className="size-2.5 spin-slow" strokeWidth={2.2} />
                              ) : skill.enabled ? (
                                <Check className="size-3" strokeWidth={2.4} />
                              ) : null}
                            </span>
                          ) : null}
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate font-mono text-[12px] font-medium text-foreground">
                                {skill.name}
                              </span>
                              <span
                                data-slot="skill-scope-badge"
                                data-scope={scopeMeta.key}
                                className={cn(
                                  'inline-flex shrink-0 items-center rounded-sm px-1.5 py-0.5 text-[10px] font-medium leading-none',
                                  scopeMeta.className,
                                )}
                              >
                                {scopeMeta.label}
                              </span>
                              {skill.hasReferences ? (
                                <span
                                  data-slot="skill-references-badge"
                                  title={t('sessionSkills.hasReferencesTitle')}
                                  className="inline-flex shrink-0 items-center text-muted-foreground/75"
                                >
                                  <BookOpen className="size-3" strokeWidth={1.75} />
                                </span>
                              ) : null}
                            </span>
                            {skill.description ? (
                              <span
                                title={skill.description}
                                className="mt-0.5 block truncate text-[11px] text-muted-foreground"
                              >
                                {skill.description}
                              </span>
                            ) : null}
                          </span>
                        </>
                      );

                      return (
                        <div
                          key={skill.name}
                          data-slot="session-skill-item"
                          data-skill-name={skill.name}
                        >
                          {!readOnlyLegacy ? (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={skill.enabled}
                              aria-label={
                                skill.enabled
                                  ? t('sessionSkills.toggleDisableAria', { name: skill.name })
                                  : t('sessionSkills.toggleEnableAria', { name: skill.name })
                              }
                              data-slot="session-skill-toggle"
                              data-skill-name={skill.name}
                              disabled={busySkillName !== null}
                              onClick={() => void handleToggleSkill(skill)}
                              className={cn(
                                'flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-55',
                                skill.enabled ? 'bg-emphasis/10' : 'hover:bg-accent/70',
                              )}
                            >
                              {rowBody}
                            </button>
                          ) : (
                            <div
                              className={cn(
                                'flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left',
                                skill.enabled && 'bg-emphasis/8',
                              )}
                            >
                              {rowBody}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>,
          )
        : null}
    </div>
  );
};
SessionSkillsPopover.displayName = 'SessionSkillsPopover';
