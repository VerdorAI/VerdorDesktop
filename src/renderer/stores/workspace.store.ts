import { create } from 'zustand';
import type {
  GetGitStatusResponse__Output,
  MentionCandidate__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  WorktreeInfo__Output,
} from '@shared/types/index';
import { getZephyrClient } from '@/platform/runtime';

export type InspectorTab = 'diff' | 'worktrees' | 'checkpoints';

export interface WorkspaceStoreState {
  workspaceRoot: string;
  gitStatus: GetGitStatusResponse__Output | null;
  worktrees: WorktreeInfo__Output[];
  mentionsCache: Record<string, MentionCandidate__Output[]>;
  skills: SkillInfo__Output[];
  slashCommands: SlashCommandInfo__Output[];
  inspectorTab: InspectorTab;
  selectedFilePath: string | null;
  loadingGit: boolean;
  lastError: string | null;

  setWorkspaceRoot: (workspaceRoot: string) => void;
  loadWorkspaceGit: (workspaceRoot?: string) => Promise<void>;
  completeMention: (
    workspaceRoot: string,
    query: string,
    limit?: number,
  ) => Promise<MentionCandidate__Output[]>;
  loadSkills: (workspaceRoot?: string) => Promise<SkillInfo__Output[]>;
  loadSlashCommands: (sessionId: string) => Promise<SlashCommandInfo__Output[]>;
  setInspectorTab: (tab: InspectorTab) => void;
  selectFile: (filePath: string | null) => void;
  reset: () => void;
}

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  workspaceRoot: '',
  gitStatus: null,
  worktrees: [],
  mentionsCache: {},
  skills: [],
  slashCommands: [],
  inspectorTab: 'diff',
  selectedFilePath: null,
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
      const client = getZephyrClient();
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

    const candidates = await getZephyrClient().completeMention(workspaceRoot, query, limit);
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
      const skills = await getZephyrClient().listSkills(targetRoot);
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
      const slashCommands = await getZephyrClient().listCommands(sessionId);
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
      loadingGit: false,
      lastError: null,
    });
  },
}));
