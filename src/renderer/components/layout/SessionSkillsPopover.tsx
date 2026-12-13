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
import { BookOpen, Loader2, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import { normalizeSkillList, type SkillInfo__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
import {
  renderAnchoredPortal,
  useAnchoredPortalPosition,
} from '@/components/ui/anchored-portal';
import { getVerdorClient } from '@/platform/runtime';
import { sanitizeWorkspaceRpcRoot } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与纯辅助函数
// ==============================

/**
 * {@link SessionSkillsPopover} 组件属性。
 */
export interface SessionSkillsPopoverProps {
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

/**
 * 解析 Skill 的来源作用域徽标样式（`project` 项目 / `user|global` 全局 / `plugin` 插件）。
 */
export function resolveSkillScopeMeta(scope?: string): SkillScopeBadgeMeta {
  const normalized = (scope ?? '').trim().toLowerCase();
  if (normalized === 'project' || normalized === 'workspace' || normalized === 'repo') {
    return {
      key: 'project',
      label: '项目',
      className: 'border-primary/30 bg-primary/10 text-primary',
    };
  }
  if (normalized === 'plugin') {
    return {
      key: 'plugin',
      label: '插件',
      className: 'border-amber/35 bg-amber/12 text-amber',
    };
  }
  if (normalized === 'user' || normalized === 'global') {
    return {
      key: 'user',
      label: '全局',
      className: 'border-border bg-muted text-muted-foreground',
    };
  }
  return {
    key: 'other',
    label: normalized || '全局',
    className: 'border-border bg-muted text-muted-foreground',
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
  sessionId: propSessionId,
  projectId: propProjectId,
  workspacePath: propWorkspacePath,
  align = 'start',
  defaultOpen = false,
  initialSkills,
  initialReadOnlyLegacy = false,
  className,
}) => {
  // 1. 严格遵守 incidents/0004 红线：所有 Store 订阅与 React Hook 必须无条件声明在任何早期 return 之前。
  const storeSession = useSessionStore((s) => s.view.session);
  const storeActiveSessionId = useSessionStore((s) => s.activeSessionId);
  const pushToast = useUiStore((s) => s.pushToast);

  const effectiveSessionId = (
    propSessionId !== undefined
      ? propSessionId
      : storeSession?.sessionId || storeActiveSessionId
  )?.trim() || '';
  const matchedStoreSession =
    storeSession && storeSession.sessionId === effectiveSessionId ? storeSession : null;
  const effectiveProjectId =
    propProjectId !== undefined ? propProjectId : (matchedStoreSession?.projectId ?? '');
  const effectiveWorkspacePath =
    propWorkspacePath !== undefined
      ? sanitizeWorkspaceRpcRoot(propWorkspacePath)
      : effectiveSessionId && effectiveProjectId
        ? ''
        : sanitizeWorkspaceRpcRoot(
            matchedStoreSession?.workspaceRoot || matchedStoreSession?.effectiveCwd,
          );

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
  const activeSessionIdRef = React.useRef(effectiveSessionId);
  const requestGenRef = React.useRef(0);
  const busyRef = React.useRef(false);
  const { isPortaled, portalStyle } = useAnchoredPortalPosition({
    open,
    anchorRef: containerRef,
    popupRef,
    placement: align === 'end' ? 'bottom-end' : 'bottom-start',
    offset: 6,
  });

  if (activeSessionIdRef.current !== effectiveSessionId) {
    activeSessionIdRef.current = effectiveSessionId;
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
      const targetSessionId = effectiveSessionId;
      if (!targetSessionId) return;
      const gen = ++requestGenRef.current;
      if (!silent) {
        setLoading(true);
        setErrorText(null);
      }
      try {
        const list = await getVerdorClient().listSkills({
          sessionId: targetSessionId,
          projectId: effectiveProjectId || undefined,
          workspacePath: effectiveWorkspacePath || undefined,
        });
        if (
          !mountedRef.current ||
          activeSessionIdRef.current !== targetSessionId ||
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
          activeSessionIdRef.current !== targetSessionId ||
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
          activeSessionIdRef.current === targetSessionId &&
          requestGenRef.current === gen &&
          !silent
        ) {
          setLoading(false);
        }
      }
    },
    [effectiveProjectId, effectiveSessionId, effectiveWorkspacePath],
  );

  // 切换活跃会话时推进请求代次、重置瞬态/只读降级态并静默拉取计数（无初始预置数据时）。
  React.useEffect(() => {
    activeSessionIdRef.current = effectiveSessionId;
    requestGenRef.current += 1;
    setErrorText(null);
    setLoading(false);
    setBusySkillName(null);
    setReadOnlyLegacy(initialReadOnlyLegacy);
    busyRef.current = false;
    if (!effectiveSessionId) {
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
  }, [effectiveSessionId, initialReadOnlyLegacy, initialSkills, loadSkills]);

  // 展开弹层时实时刷新列表，并广播全局浮层遮挡态以冻结原生嵌入式浏览器。
  React.useEffect(() => {
    if (!open || !effectiveSessionId) return;
    useUiStore.getState().setPopoverOpen(true);
    void loadSkills(false);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [effectiveSessionId, loadSkills, open]);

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

      try {
        const res = await getVerdorClient().updateSessionSkills({
          sessionId: targetSessionId,
          enabledSkillNames,
          disabledSkillNames,
        });
        if (
          !mountedRef.current ||
          activeSessionIdRef.current !== targetSessionId ||
          requestGenRef.current !== gen
        ) {
          return;
        }
        const activeSkills = normalizeSkillList(res?.activeSkills);
        setSkills((current) => applyActiveSkillsSnapshot(current, activeSkills));
        pushToast(nextEnabled ? `已启用 Skill「${target.name}」` : `已停用 Skill「${target.name}」`);
      } catch (err) {
        if (
          !mountedRef.current ||
          activeSessionIdRef.current !== targetSessionId ||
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
          activeSessionIdRef.current === targetSessionId &&
          requestGenRef.current === gen
        ) {
          busyRef.current = false;
          if (mountedRef.current) {
            setBusySkillName(null);
          }
        }
      }
    },
    [effectiveSessionId, pushToast, readOnlyLegacy, skills],
  );

  const enabledCount = React.useMemo(
    () => skills.reduce((count, item) => count + (item.enabled ? 1 : 0), 0),
    [skills],
  );

  const filteredSkills = React.useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((item) =>
      `${item.name} ${item.description ?? ''} ${item.scope ?? ''}`.toLowerCase().includes(q),
    );
  }, [skillQuery, skills]);

  const triggerTitle = React.useMemo(() => {
    if (readOnlyLegacy) {
      return `会话 Skills（只读模式，共 ${skills.length} 项）`;
    }
    return `会话动态 Skills（已启用 ${enabledCount} / ${skills.length}）`;
  }, [enabledCount, readOnlyLegacy, skills.length]);

  // 2. 所有 Hook 均已声明完毕，无活跃会话时安全返回 null。
  if (!effectiveSessionId) {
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
          'inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[12px] tx-fast cursor-pointer',
          open || enabledCount > 0
            ? 'border-border bg-card/85 text-foreground hover:bg-accent'
            : 'border-transparent bg-transparent text-muted-foreground hover:border-border hover:bg-accent hover:text-foreground',
        )}
      >
        <Sparkles
          className={cn(
            'size-3.5 shrink-0',
            enabledCount > 0 ? 'text-primary' : 'text-muted-foreground',
          )}
          strokeWidth={1.75}
        />
        {skills.length > 0 ? (
          <span
            data-slot="session-skills-count"
            className="rounded-full bg-primary/12 px-1.5 py-0.2 font-mono text-[10.5px] font-medium text-primary tabular"
          >
            {enabledCount}
          </span>
        ) : null}
      </button>

      {open
        ? renderAnchoredPortal(
            <div
              ref={popupRef}
              role="dialog"
              aria-label="会话动态技能"
              data-slot="session-skills-dialog"
              style={portalStyle}
              className={cn(
                'popover-glass z-[var(--z-popover)] w-[min(364px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-0 text-[12px] text-popover-foreground',
                !isPortaled && 'absolute top-[calc(100%+6px)]',
                !isPortaled && (align === 'end' ? 'right-0' : 'left-0'),
              )}
            >
          {/* 1. 微沉页眉 */}
          <div className="flex items-center justify-between gap-2 border-b border-[var(--popover-hairline)] bg-[var(--popover-rail)] px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-primary/25 bg-primary/12 text-primary">
                <Sparkles className="size-3.5" strokeWidth={1.8} />
              </span>
              <span className="text-[12.5px] font-semibold text-foreground">对话技能</span>
              <span className="font-mono text-[11px] font-normal text-muted-foreground tabular">
                {enabledCount}/{skills.length}
              </span>
            </div>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                disabled={loading || busySkillName !== null}
                onClick={() => void loadSkills(false)}
                aria-label="刷新技能列表"
                title="刷新技能列表"
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
              >
                <RefreshCw
                  className={cn('size-3.5', loading && 'spin-slow')}
                  strokeWidth={1.75}
                />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭技能面板"
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* 多技能时自动浮现轻量筛选栏 */}
          {skills.length >= 4 ? (
            <div className="flex items-center gap-1.5 border-b border-[var(--popover-hairline)] px-3 py-2">
              <Search className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <input
                type="text"
                value={skillQuery}
                onChange={(e) => setSkillQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && skillQuery) {
                    e.preventDefault();
                    e.stopPropagation();
                    setSkillQuery('');
                  }
                }}
                placeholder="筛选技能名称或说明…"
                aria-label="筛选会话技能"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
              />
              {skillQuery ? (
                <button
                  type="button"
                  onClick={() => setSkillQuery('')}
                  aria-label="清空技能筛选"
                  className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <X className="size-3" strokeWidth={1.75} />
                </button>
              ) : null}
            </div>
          ) : null}

          {/* 异常与只读降级提示区 */}
          {readOnlyLegacy || errorText ? (
            <div className="space-y-2 border-b border-[var(--popover-hairline)] px-3 py-2">
              {readOnlyLegacy ? (
                <div
                  role="status"
                  data-slot="session-skills-readonly-banner"
                  className="rounded-lg border border-amber/35 bg-amber/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-foreground"
                >
                  当前服务版本暂不支持对话内实时开关技能，已切换为只读查看。
                </div>
              ) : null}

              {errorText ? (
                <div
                  role="alert"
                  data-slot="session-skills-error"
                  className="rounded-lg border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive"
                >
                  {presentError(errorText).message}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 2. 主体技能清单 */}
          <div className="px-2 py-2.5">
            {loading && skills.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-muted-foreground">
                <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />
                <span>正在加载对话技能…</span>
              </div>
            ) : skills.length === 0 ? (
              <div
                data-slot="session-skills-empty"
                className="rounded-lg border border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] px-3.5 py-4 text-center"
              >
                <div className="text-[12.5px] font-medium text-foreground">暂未发现可用技能</div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                  可在当前项目 <span className="font-mono">.agents/skills</span>、全局目录 <span className="font-mono">~/.verdor/daemon/skills</span> 或「设置 → 插件、MCP 与指令」导入启用技能。
                </p>
              </div>
            ) : filteredSkills.length === 0 ? (
              <div className="py-6 text-center text-[11.5px] text-muted-foreground">
                未找到匹配「{skillQuery.trim()}」的技能
              </div>
            ) : (
              <div
                data-slot="session-skills-list"
                className="max-h-64 space-y-0.5 overflow-y-auto"
              >
                {filteredSkills.map((skill) => {
                  const scopeMeta = resolveSkillScopeMeta(skill.scope);
                  const isBusy = busySkillName === skill.name;
                  return (
                    <div
                      key={skill.name}
                      data-slot="session-skill-item"
                      data-skill-name={skill.name}
                      className={cn(
                        'flex items-center justify-between gap-2.5 rounded-md px-2.5 py-2 tx-fast',
                        skill.enabled
                          ? 'bg-primary/8 ring-1 ring-primary/20'
                          : 'hover:bg-accent/60',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-mono text-[12px] font-medium text-foreground">
                            {skill.name}
                          </span>
                          <span
                            data-slot="skill-scope-badge"
                            data-scope={scopeMeta.key}
                            className={cn(
                              'inline-flex shrink-0 items-center rounded border px-1.5 py-0.2 text-[10px] font-medium leading-tight',
                              scopeMeta.className,
                            )}
                          >
                            {scopeMeta.label}
                          </span>
                          {skill.hasReferences ? (
                            <span
                              data-slot="skill-references-badge"
                              title="包含附属参考资料，可按需读取"
                              className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1.5 py-0.2 text-[10px] text-muted-foreground"
                            >
                              <BookOpen className="size-2.5" strokeWidth={1.75} />
                              <span>参考</span>
                            </span>
                          ) : null}
                        </div>
                        {skill.description ? (
                          <p
                            title={skill.description}
                            className="mt-0.5 truncate text-[11px] text-muted-foreground"
                          >
                            {skill.description}
                          </p>
                        ) : null}
                      </div>

                      {!readOnlyLegacy ? (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={skill.enabled}
                          aria-label={`${skill.enabled ? '停用' : '启用'}技能 ${skill.name}`}
                          data-slot="session-skill-toggle"
                          data-skill-name={skill.name}
                          disabled={busySkillName !== null}
                          onClick={() => void handleToggleSkill(skill)}
                          className={cn(
                            'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-50',
                            skill.enabled
                              ? 'border-primary bg-primary'
                              : 'border-input bg-muted',
                          )}
                        >
                          <span
                            className={cn(
                              'flex size-3.5 items-center justify-center rounded-full bg-card shadow-xs transition-transform duration-150',
                              skill.enabled ? 'translate-x-4' : 'translate-x-0',
                            )}
                          >
                            {isBusy ? (
                              <Loader2
                                className="size-2.5 text-muted-foreground spin-slow"
                                strokeWidth={2}
                              />
                            ) : null}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. 贴底状态说明脚栏 */}
          <div className="border-t border-[var(--popover-hairline)] bg-[var(--popover-footer)] px-3.5 py-2 text-[11px] text-muted-foreground">
            {readOnlyLegacy
              ? '升级后台服务后即可在对话中途实时开关技能。'
              : '切换后立即生效，按需加载，不改动项目目录。'}
          </div>
        </div>,
          )
        : null}
    </div>
  );
};
SessionSkillsPopover.displayName = 'SessionSkillsPopover';
