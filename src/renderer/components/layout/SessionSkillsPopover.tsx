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
import { BookOpen, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import { normalizeSkillList, type SkillInfo__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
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
  const effectiveProjectId =
    propProjectId !== undefined ? propProjectId : (storeSession?.projectId ?? '');
  const effectiveWorkspacePath =
    propWorkspacePath !== undefined
      ? sanitizeWorkspaceRpcRoot(propWorkspacePath)
      : effectiveSessionId && effectiveProjectId
        ? ''
        : sanitizeWorkspaceRpcRoot(storeSession?.workspaceRoot || storeSession?.effectiveCwd);

  const [open, setOpen] = React.useState(defaultOpen);
  const [skills, setSkills] = React.useState<SkillInfo__Output[]>(() =>
    initialSkills ? normalizeSkillList(initialSkills) : [],
  );
  const [loading, setLoading] = React.useState(false);
  const [busySkillName, setBusySkillName] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const [readOnlyLegacy, setReadOnlyLegacy] = React.useState(initialReadOnlyLegacy);

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mountedRef = React.useRef(true);
  const activeSessionIdRef = React.useRef(effectiveSessionId);
  const requestGenRef = React.useRef(0);
  const busyRef = React.useRef(false);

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
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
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

      {open ? (
        <div
          role="dialog"
          aria-label="会话动态 Skills"
          data-slot="session-skills-dialog"
          className={cn(
            'popover-glass absolute top-[calc(100%+6px)] z-[var(--z-popover)] w-[348px] max-w-[calc(100vw-24px)] rounded-xl border border-border p-3 text-[12.5px] text-popover-foreground shadow-lg',
            align === 'end' ? 'right-0' : 'left-0',
          )}
        >
          {/* 弹层顶栏 */}
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <Sparkles className="size-3.5 text-primary" strokeWidth={1.75} />
              <span>会话 Skills</span>
              <span className="font-mono text-[11px] font-normal text-muted-foreground tabular">
                {enabledCount}/{skills.length}
              </span>
            </div>
            <div className="flex items-center gap-1">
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

          {/* 旧版守护进程 UNIMPLEMENTED 只读降级提示 */}
          {readOnlyLegacy ? (
            <div
              role="status"
              data-slot="session-skills-readonly-banner"
              className="mb-2.5 rounded-lg border border-amber/35 bg-amber/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-foreground"
            >
              当前守护进程版本暂不支持会话内 Skill 热切换，已降级为只读模式。
            </div>
          ) : null}

          {/* 请求异常提示 */}
          {errorText ? (
            <div
              role="alert"
              data-slot="session-skills-error"
              className="mb-2.5 rounded-lg border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive"
            >
              {errorText}
            </div>
          ) : null}

          {/* Skill 列表主体 */}
          {loading && skills.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-muted-foreground">
              <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
              <span>正在加载会话 Skills…</span>
            </div>
          ) : skills.length === 0 ? (
            <div
              data-slot="session-skills-empty"
              className="rounded-lg bg-muted/45 px-3 py-4 text-center text-[12px] text-muted-foreground"
            >
              当前工作区与全局目录暂未发现可用 Skill。
            </div>
          ) : (
            <div
              data-slot="session-skills-list"
              className="max-h-64 space-y-1 overflow-y-auto pr-0.5"
            >
              {skills.map((skill) => {
                const scopeMeta = resolveSkillScopeMeta(skill.scope);
                const isBusy = busySkillName === skill.name;
                return (
                  <div
                    key={skill.name}
                    data-slot="session-skill-item"
                    data-skill-name={skill.name}
                    className={cn(
                      'flex items-center justify-between gap-2.5 rounded-lg border px-2.5 py-2 tx-fast',
                      skill.enabled
                        ? 'border-primary/25 bg-primary/5'
                        : 'border-border/70 bg-background/60',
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
                            title="包含附属 references/ 参考资料，可按需渐进读取"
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
                          className="mt-0.5 truncate text-[11.5px] text-muted-foreground"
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
                        aria-label={`${skill.enabled ? '停用' : '启用'} Skill ${skill.name}`}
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

          {/* 底部说明 */}
          <div className="mt-2.5 border-t border-border/70 pt-2 text-[11px] text-muted-foreground">
            {readOnlyLegacy
              ? '升级 VerdorDaemon 后即可在对话中途零重启热插拔 Skill。'
              : '切换后立即生效，下一轮对话按需增量披露，不污染原仓库目录。'}
          </div>
        </div>
      ) : null}
    </div>
  );
};
SessionSkillsPopover.displayName = 'SessionSkillsPopover';
