/**
 * `[Renderer]` 工作区 Git 变更、Worktree、Skills/Slash 补全缓存与跨侧栏文件引用状态模块。
 *
 * @remarks
 * 本模块维护当前活跃工作区的版本控制与上下文元信息，并通过 {@link useUiStore} 协调
 * 从左侧聊天时间线/文件预览一键打开右侧栏 Git Diff 或文件浏览器 Sheet。
 */

import { create } from 'zustand';
import type {
  GetGitStatusResponse__Output,
  MentionCandidate__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  WorktreeInfo__Output,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { useUiStore } from './ui.store';

// ==============================
// 导出类型与引用模型
// ==============================

/**
 * 全屏工作区检查器支持的子页签标识。
 */
export type InspectorTab = 'diff' | 'worktrees' | 'checkpoints';

/**
 * 从右侧文件/代码视图回注到左侧对话输入框的代码或文件引用片段。
 */
export interface ComposerQuote {
  /** 引用条目的本地唯一标识。 */
  readonly id: string;
  /** 被引用文件相对或绝对路径。 */
  readonly filePath: string;
  /** 可选起始行号（1 基）。 */
  readonly startLine?: number;
  /** 可选结束行号（1 基）。 */
  readonly endLine?: number;
  /** 可选截取的代码片段预览文本。 */
  readonly snippet?: string;
  /** 在输入区展示的紧凑标签文案（如 `index.ts:L10-25`）。 */
  readonly label: string;
  /** 引用类别：`'code'` 表示代码选区片段，`'file'` 表示整文件引用。 */
  readonly kind: 'code' | 'file';
}

// ==============================
// 导出 Store 契约与实例
// ==============================

/**
 * 工作区状态库（{@link useWorkspaceStore}）的状态字段与操作契约。
 */
export interface WorkspaceStoreState {
  /** 当前工作区根目录绝对路径；未绑定时为空字符串。 */
  workspaceRoot: string;
  /** 当前工作区 Git 变更状态快照；未加载或失败时为 `null`。 */
  gitStatus: GetGitStatusResponse__Output | null;
  /** 当前工作区关联的 Git Worktree 列表。 */
  worktrees: WorktreeInfo__Output[];
  /** `@` 上下文路径补全结果内存缓存，键格式为 `${workspaceRoot}::${query}`。 */
  mentionsCache: Record<string, MentionCandidate__Output[]>;
  /** 当前工作区发现的可用技能（Skills）列表。 */
  skills: SkillInfo__Output[];
  /** 当前活跃会话支持的 Slash 指令列表。 */
  slashCommands: SlashCommandInfo__Output[];
  /** 工作区检查器当前激活的子页签。 */
  inspectorTab: InspectorTab;
  /** 当前选中待预览或审阅的文件路径；无选中时为 `null`。 */
  selectedFilePath: string | null;
  /** 待发送至对话输入框的代码/文件引用胶囊队列。 */
  composerQuotes: ComposerQuote[];
  /** 是否正在并行拉取 Git 状态与 Worktree 列表。 */
  loadingGit: boolean;
  /** 最近一次加载工作区 Git 信息失败的错误描述；无错误时为 `null`。 */
  lastError: string | null;

  /** 设置当前活跃工作区根路径。 */
  setWorkspaceRoot: (workspaceRoot: string) => void;
  /**
   * 并行拉取指定（或当前）工作区的 Git 状态与 Worktree 列表。
   *
   * @remarks
   * 目标根路径为空时直接清空 `gitStatus` 与 `worktrees` 而不发起远端请求。
   */
  loadWorkspaceGit: (workspaceRoot?: string) => Promise<void>;
  /**
   * 查询指定前缀的 `@` 引用候选文件列表并命中本地缓存。
   *
   * @param workspaceRoot - 目标工作区根目录
   * @param query - 路径或文件名查询关键字
   * @param limit - 最大返回候选数量；默认 `20`
   */
  completeMention: (
    workspaceRoot: string,
    query: string,
    limit?: number,
  ) => Promise<MentionCandidate__Output[]>;
  /** 加载指定（或当前）工作区可用的 Skills 列表；失败时保留已有缓存列表。 */
  loadSkills: (workspaceRoot?: string) => Promise<SkillInfo__Output[]>;
  /** 加载指定会话关联的 Slash 指令列表；`sessionId` 为空时清空列表。 */
  loadSlashCommands: (sessionId: string) => Promise<SlashCommandInfo__Output[]>;
  /** 切换工作区检查器激活的子页签。 */
  setInspectorTab: (tab: InspectorTab) => void;
  /**
   * 选中文件路径；传入非空路径时会自动将 `inspectorTab` 切至 `'diff'`。
   */
  selectFile: (filePath: string | null) => void;
  /**
   * 向输入区引用队列追加条目前先按 `(filePath, startLine, endLine, kind)` 去重，返回生成 ID。
   */
  enqueueComposerQuote: (quote: Omit<ComposerQuote, 'id'>) => string;
  /** 按引用 ID 从队列移除对应条目。 */
  removeComposerQuote: (id: string) => void;
  /** 清空全部待发送的代码/文件引用条目。 */
  clearComposerQuotes: () => void;
  /**
   * 跨侧联动：在右侧栏目标分栏打开 Git 模块；若提供 `filePath` 则同时展开 Diff 预览 Sheet。
   *
   * @param filePath - 可选待审阅的文件路径
   * @param paneIdx - 目标右侧栏分栏索引（`0` 主卡片 / `1` 下半卡片）；默认 `0`
   */
  openRightSideForDiff: (filePath?: string | null, paneIdx?: 0 | 1) => void;
  /**
   * 跨侧联动：在右侧栏目标分栏打开文件系统模块；若提供 `filePath` 则同时展开内容预览 Sheet。
   *
   * @param filePath - 可选待预览的文件路径
   * @param paneIdx - 目标右侧栏分栏索引；默认 `0`
   */
  openRightSideForFile: (filePath?: string | null, paneIdx?: 0 | 1) => void;
  /** 重置工作区路径、Git 缓存、引用队列及错误信息至初始空状态。 */
  reset: () => void;
}

/**
 * 管理当前工作区 Git 状态、补全缓存与跨侧栏文件联动动作的 Zustand Store。
 */
export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  workspaceRoot: '',
  gitStatus: null,
  worktrees: [],
  mentionsCache: {},
  skills: [],
  slashCommands: [],
  inspectorTab: 'diff',
  selectedFilePath: null,
  composerQuotes: [],
  loadingGit: false,
  lastError: null,

  setWorkspaceRoot: (workspaceRoot) => {
    set({ workspaceRoot });
  },

  loadWorkspaceGit: async (workspaceRoot) => {
    const targetRoot = workspaceRoot ?? get().workspaceRoot;
    if (!targetRoot) {
      set({ gitStatus: null, worktrees: [], loadingGit: false });
      return;
    }

    set({ workspaceRoot: targetRoot, loadingGit: true, lastError: null });
    try {
      const client = getVerdorClient();
      const [gitStatus, worktrees] = await Promise.all([
        client.getGitStatus(targetRoot),
        client.listWorktrees(targetRoot),
      ]);
      set({
        gitStatus,
        worktrees,
        loadingGit: false,
      });
    } catch (err) {
      set({
        gitStatus: null,
        worktrees: [],
        loadingGit: false,
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  completeMention: async (workspaceRoot, query, limit = 20) => {
    const cacheKey = `${workspaceRoot}::${query}`;
    const cached = get().mentionsCache[cacheKey];
    if (cached) return cached;

    const candidates = await getVerdorClient().completeMention(workspaceRoot, query, limit);
    set((prev) => ({
      mentionsCache: {
        ...prev.mentionsCache,
        [cacheKey]: candidates,
      },
    }));
    return candidates;
  },

  loadSkills: async (workspaceRoot) => {
    const targetRoot = workspaceRoot ?? get().workspaceRoot;
    if (!targetRoot) {
      set({ skills: [] });
      return [];
    }
    try {
      const skills = await getVerdorClient().listSkills(targetRoot);
      set({ skills });
      return skills;
    } catch {
      return get().skills;
    }
  },

  loadSlashCommands: async (sessionId) => {
    if (!sessionId) {
      set({ slashCommands: [] });
      return [];
    }
    try {
      const slashCommands = await getVerdorClient().listCommands(sessionId);
      set({ slashCommands });
      return slashCommands;
    } catch {
      return get().slashCommands;
    }
  },

  setInspectorTab: (inspectorTab) => {
    set({ inspectorTab });
  },

  selectFile: (selectedFilePath) => {
    set((prev) => ({
      selectedFilePath,
      inspectorTab: selectedFilePath ? 'diff' : prev.inspectorTab,
    }));
  },

  enqueueComposerQuote: (quote) => {
    const id = `quote-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((prev) => {
      const exists = prev.composerQuotes.some(
        (item) =>
          item.filePath === quote.filePath &&
          item.startLine === quote.startLine &&
          item.endLine === quote.endLine &&
          item.kind === quote.kind,
      );
      if (exists) return prev;
      return {
        composerQuotes: [...prev.composerQuotes, { ...quote, id }],
      };
    });
    return id;
  },

  removeComposerQuote: (id) => {
    set((prev) => ({
      composerQuotes: prev.composerQuotes.filter((item) => item.id !== id),
    }));
  },

  clearComposerQuotes: () => {
    set({ composerQuotes: [] });
  },

  openRightSideForDiff: (filePath, paneIdx = 0) => {
    const ui = useUiStore.getState();
    ui.openModuleInPane(paneIdx, 'git');
    if (filePath) {
      set({ selectedFilePath: filePath, inspectorTab: 'diff' });
      ui.selectItemForSheet(paneIdx, filePath);
    } else {
      set({ inspectorTab: 'diff' });
    }
  },

  openRightSideForFile: (filePath, paneIdx = 0) => {
    const ui = useUiStore.getState();
    ui.openModuleInPane(paneIdx, 'files');
    if (filePath) {
      set({ selectedFilePath: filePath });
      ui.selectItemForSheet(paneIdx, filePath);
    }
  },

  reset: () => {
    set({
      workspaceRoot: '',
      gitStatus: null,
      worktrees: [],
      mentionsCache: {},
      skills: [],
      slashCommands: [],
      inspectorTab: 'diff',
      selectedFilePath: null,
      composerQuotes: [],
      loadingGit: false,
      lastError: null,
    });
  },
}));
