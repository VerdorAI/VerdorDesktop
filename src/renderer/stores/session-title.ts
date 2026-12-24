/**
 * `[Renderer]` 会话标题就地重命名与校验协调工具。
 *
 * @remarks
 * 供左侧边栏会话列表（`ProjectTree` 双击重命名）与顶部标题栏（`TitleBar` 单击重命名）共用，
 * 复用与「编辑对话」弹窗一致的持久化契约：
 * - 裁剪首尾空白、折叠换行符并钳制在 {@link MAX_SESSION_TITLE_LENGTH} 字符以内；
 * - 空白输入静默取消回退原名，未发生变化时不发起冗余 RPC；
 * - 优先调用 `useSessionStore.updateSessionMetadata` 写入服务端元数据（自动标记 `userRenamed`
 *   防后续自动标题覆写），落盘成功后清除旧本机别名遮挡；
 * - 遇到旧版服务端返回 `UNIMPLEMENTED` / `HTTP 404|501` 时自动优雅降级为本机别名持久化。
 */

import type { SessionSummary__Output } from '@shared/types/index';
import { presentError } from '@/lib/presentError';
import { useProjectStore } from './project.store';
import { useSessionStore } from './session.store';
import { useUiStore } from './ui.store';

// ==============================
// 导出常量与结果契约类型
// ==============================

/** 对话标题最大允许字符长度（与编辑弹窗与服务端约束对齐）。 */
export const MAX_SESSION_TITLE_LENGTH = 160;

/**
 * {@link renameSessionTitle} 的输入参数。
 */
export interface RenameSessionTitleInput {
  /** 目标会话 ID。 */
  readonly sessionId: string;
  /** 用户提交的候选标题草稿（内部会自动规范化并裁剪）。 */
  readonly nextTitle: string;
  /** 可选提交前已展示的有效标题；省略时从当前 Store 快照自动解析。 */
  readonly currentTitle?: string;
}

/**
 * {@link renameSessionTitle} 的结构化执行结果。
 */
export type RenameSessionTitleResult =
  | { readonly status: 'noop' }
  | { readonly status: 'empty' }
  | { readonly status: 'unchanged'; readonly title: string }
  | {
      readonly status: 'saved';
      readonly title: string;
      readonly session: SessionSummary__Output;
    }
  | { readonly status: 'saved_local_alias'; readonly title: string }
  | { readonly status: 'error'; readonly message: string; readonly error: unknown };

// ==============================
// 私有辅助函数
// ==============================

// 从当前会话状态树中定位目标会话摘要（覆盖顶层列表、活跃视图与子会话映射）。
function findSessionInStore(sessionId: string): SessionSummary__Output | null {
  const state = useSessionStore.getState();
  if (state.view.session?.sessionId === sessionId) {
    return state.view.session;
  }
  const topLevel = state.sessions.find((item) => item.sessionId === sessionId);
  if (topLevel) {
    return topLevel;
  }
  for (const children of Object.values(state.subSessionsByParentId)) {
    const matched = children.find((item) => item.sessionId === sessionId);
    if (matched) {
      return matched;
    }
  }
  return null;
}

// ==============================
// 导出纯校验函数与重命名执行器
// ==============================

/**
 * 判断错误是否表示远端节点暂未实现 `UpdateSessionMetadata` RPC（`UNIMPLEMENTED` / `404` / `501`）。
 *
 * @param error - 捕获到的异常对象
 * @returns 属于未实现兼容错误时返回 `true`
 */
export function isSessionMetadataRpcUnimplemented(error: unknown): boolean {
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

/**
 * 规范化用户输入的单行对话标题草稿：折叠换行符、裁剪首尾空白并限制最大长度。
 *
 * @param raw - 原始输入框文本
 * @returns 规范化后的单行标题文本；全为空白时返回空串 `''`
 */
export function normalizeSessionTitleDraft(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, MAX_SESSION_TITLE_LENGTH);
}

/**
 * 判断指定会话当前是否允许就地重命名（已归档或正在归档中的会话为只读态）。
 *
 * @param session - 目标会话摘要或其最小投影
 * @param archivingSessionIds - 当前正在归档的会话 ID 映射表
 * @returns 可编辑时返回 `true`
 */
export function canRenameSessionTitle(
  session: Pick<SessionSummary__Output, 'sessionId' | 'archivedUnixMs'> | null | undefined,
  archivingSessionIds?: Readonly<Record<string, boolean>>,
): boolean {
  const sessionId = session?.sessionId?.trim();
  if (!sessionId) return false;
  if (Number(session?.archivedUnixMs) > 0) return false;
  if (archivingSessionIds?.[sessionId]) return false;
  return true;
}

/**
 * 解析进入就地重命名时的初始编辑草稿（优先取本机别名，其次取服务端原始标题；无标题时返回空串而非占位文案）。
 *
 * @param session - 目标会话摘要或其最小投影
 * @param localSessionAliases - 本机对话别名映射表
 * @returns 供输入框回填的真实初始标题
 */
export function resolveEditableSessionTitle(
  session: Pick<SessionSummary__Output, 'sessionId' | 'title'> | null | undefined,
  localSessionAliases?: Readonly<Record<string, string>>,
): string {
  if (!session?.sessionId) return '';
  const alias = localSessionAliases?.[session.sessionId]?.trim();
  if (alias) return alias;
  return session.title?.trim() ?? '';
}

/**
 * `[Renderer]` 执行会话标题重命名并同步 Store 与用户反馈提示。
 *
 * @param input - 重命名参数 {@link RenameSessionTitleInput}
 * @returns 结构化执行结果 {@link RenameSessionTitleResult}
 */
export async function renameSessionTitle(
  input: RenameSessionTitleInput,
): Promise<RenameSessionTitleResult> {
  const sessionId = input.sessionId.trim();
  if (!sessionId) {
    return { status: 'noop' };
  }

  const trimmedTitle = normalizeSessionTitleDraft(input.nextTitle);
  if (!trimmedTitle) {
    return { status: 'empty' };
  }

  const uiState = useUiStore.getState();
  const matchedSession = findSessionInStore(sessionId);
  const effectiveCurrentTitle =
    input.currentTitle !== undefined
      ? normalizeSessionTitleDraft(input.currentTitle)
      : resolveEditableSessionTitle(matchedSession, uiState.localSessionAliases);

  if (trimmedTitle === effectiveCurrentTitle) {
    return { status: 'unchanged', title: trimmedTitle };
  }

  try {
    const updated = await useSessionStore.getState().updateSessionMetadata({
      sessionId,
      title: trimmedTitle,
    });
    const finalTitle = updated.title?.trim() || trimmedTitle;
    useProjectStore
      .getState()
      .syncSessionProjectDisplayName(
        updated.projectId || matchedSession?.projectId,
        sessionId,
        finalTitle,
      );
    const latestUi = useUiStore.getState();
    if (latestUi.localSessionAliases[sessionId]) {
      latestUi.setLocalSessionAlias(sessionId, '');
    }
    latestUi.pushToast('已修改对话标题');
    return {
      status: 'saved',
      title: finalTitle,
      session: updated,
    };
  } catch (error) {
    const latestUi = useUiStore.getState();
    if (isSessionMetadataRpcUnimplemented(error)) {
      latestUi.setLocalSessionAlias(sessionId, trimmedTitle);
      latestUi.pushToast('当前服务端版本暂不支持同步对话标题，已在本机保存', 'warning');
      return {
        status: 'saved_local_alias',
        title: trimmedTitle,
      };
    }
    const message = presentError(error, '修改对话标题失败').message;
    latestUi.pushToast(message, 'error');
    return {
      status: 'error',
      message,
      error,
    };
  }
}
