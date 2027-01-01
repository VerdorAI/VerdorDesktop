/**
 * `[Renderer]` Git 单条提交轻量只读信息卡（无变更文件列表与 Diff 查看器）。
 *
 * @remarks
 * 承接 `design/0070` 修订决策（具体差异对比留待后续 GitHub 与其他插件实现）：
 * - 仅展示提交标题与正文、作者/提交者与时间戳、完整哈希复制、全部引用徽章、
 *   合并提交轻标注「合并提交 · 对比主父分支」、可点击父提交短哈希跳转胶囊与快捷动作；
 * - 固定消费语义毛玻璃表面 `.popover-glass` 与 `z-[var(--z-popover)]`，严禁引入 `DiffViewer`
 *   或调用 `loadGitCommitFileDiff`；
 * - 全局壳体默认 `user-select: none`，仅标题、正文、作者与哈希显式 `select-text`。
 */

import * as React from 'react';
import {
  Check,
  Copy,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  MessageSquarePlus,
  RefreshCw,
  Tag,
  X,
} from 'lucide-react';
import type {
  GitCommitSummary__Output,
  GitRefDecoration__Output,
} from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatDateTimeIntl } from '@/lib/formatIntl';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import { useUiStore } from '@/stores/ui.store';
import { commitDetailKey, useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出信息卡属性契约
// ==============================

/**
 * {@link GitCommitInfoCard} 组件属性。
 */
export interface GitCommitInfoCardProps {
  /** 所属物理仓库根路径。 */
  readonly root: string;
  /** 目标提交完整哈希。 */
  readonly commitHash: string;
  /** 来自历史列表的提交摘要，用于详情接口返回前的即时占位展示。 */
  readonly summaryHint?: GitCommitSummary__Output | null;
  /** 点击关闭按钮或按下 `Escape` 时的回调。 */
  readonly onClose: () => void;
  /** 点击父提交短哈希胶囊跳转的回调。 */
  readonly onSelectParentCommit: (parentHash: string) => void;
  /** 将当前提交引用追加到活跃会话输入框草稿的回调。 */
  readonly onQuoteToComposer: (commit: GitCommitSummary__Output) => void;
  /** 是否以内嵌模式渲染于 `@base-ui/react/popover` 容器内（省略外层玻璃边框与阴影）。 */
  readonly embedded?: boolean;
  /** 可选附加容器类名（用于控制宽高或定位）。 */
  readonly className?: string;
}

// ==============================
// 私有格式化与徽章辅助函数
// ==============================

function isUnimplementedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /UNIMPLEMENTED|not implemented/i.test(msg);
}

function formatCommitTimestamp(
  unixRaw: string | number | undefined,
  locale: string,
): string {
  const sec = Number(unixRaw);
  if (!Number.isFinite(sec) || sec <= 0) return '';
  return formatDateTimeIntl(sec * 1000, {
    locale,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getRefDotColor(ref: GitRefDecoration__Output): string {
  const kind = (ref.kind || '').toLowerCase();
  const full = ref.fullRef || '';
  if (kind === 'head' || ref.name === 'HEAD' || full === 'HEAD' || ref.isCurrent) {
    return 'var(--verdor-lapis)';
  }
  if (kind === 'tag' || full.startsWith('refs/tags/')) {
    return 'var(--verdor-amber)';
  }
  if (kind === 'remote' || full.startsWith('refs/remotes/')) {
    return 'var(--muted-foreground)';
  }
  return 'var(--emphasis)';
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ==============================
// 导出轻量提交信息卡组件
// ==============================

/**
 * `[Renderer]` Git 单条提交轻量只读信息卡。
 *
 * @param props - 组件属性 {@link GitCommitInfoCardProps}
 * @returns 浮停于历史视图中的轻量提交详情卡片（零文件列表、零 Diff 渲染）
 */
export const GitCommitInfoCard: React.FC<GitCommitInfoCardProps> = ({
  root,
  commitHash,
  summaryHint,
  onClose,
  onSelectParentCommit,
  onQuoteToComposer,
  embedded = false,
  className,
}) => {
  const { t, locale } = useAppTranslation(['rightSide', 'common']);
  const detailKey = commitDetailKey(root, commitHash, 0);
  const detail = useWorkspaceStore((state) => state.gitCommitDetails[detailKey]);

  const [detailLoading, setDetailLoading] = React.useState(false);
  const [detailError, setDetailError] = React.useState<string | null>(null);
  const [detailUnimplemented, setDetailUnimplemented] = React.useState(false);
  const [detailRetrySeq, setDetailRetrySeq] = React.useState(0);
  const [copiedHash, setCopiedHash] = React.useState(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  // 按需拉取提交正文与提交者信息（不拉取任何文件差异）。
  React.useEffect(() => {
    if (!root || !commitHash) return;
    const cached = useWorkspaceStore.getState().gitCommitDetails[detailKey];
    if (cached) {
      setDetailLoading(false);
      setDetailError(null);
      setDetailUnimplemented(false);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    setDetailUnimplemented(false);
    void useWorkspaceStore
      .getState()
      .loadGitCommitDetail(root, commitHash, 0)
      .catch((err: unknown) => {
        if (cancelled) return;
        if (isUnimplementedError(err)) {
          setDetailUnimplemented(true);
          setDetailError(null);
        } else {
          setDetailError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [commitHash, detailKey, detailRetrySeq, root]);

  const commit = detail?.commit ?? summaryHint ?? null;
  const effectiveHash = commit?.hash || commitHash;
  const shortHash = commit?.shortHash || effectiveHash.slice(0, 7);
  const isMergeCommit = (commit?.parentHashes.length ?? 0) > 1;
  const authorTime = formatCommitTimestamp(commit?.authorTimeUnix, locale);
  const committerTime = formatCommitTimestamp(detail?.committerTimeUnix, locale);
  const showCommitter = Boolean(
    detail &&
      (detail.committerName || detail.committerEmail) &&
      (detail.committerName !== commit?.authorName || detail.committerEmail !== commit?.authorEmail),
  );

  const handleCopyFullHash = () => {
    void copyTextSafe(effectiveHash).then((ok) => {
      if (!ok) return;
      setCopiedHash(true);
      useUiStore.getState().pushToast(t('git.history.copiedHashToast'));
      if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopiedHash(false), 1600);
    });
  };

  const handleCopyMessage = () => {
    const message = [commit?.subject ?? '', detail?.body ?? ''].filter(Boolean).join('\n\n');
    if (!message) return;
    void copyTextSafe(message).then((ok) => {
      if (ok) useUiStore.getState().pushToast(t('git.history.copiedMessageToast'));
    });
  };

  const quotableCommit: GitCommitSummary__Output = commit ?? {
    hash: effectiveHash,
    shortHash,
    parentHashes: [],
    subject: '',
    authorName: '',
    authorEmail: '',
    authorTimeUnix: '0',
    refs: [],
    isHead: false,
  };

  return (
    <section
      role="dialog"
      aria-label={t('git.commitInfo.dialogAria', { hash: shortHash })}
      data-slot="git-commit-info-card"
      data-commit-hash={effectiveHash}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
      className={cn(
        'group/hc flex flex-col overflow-hidden text-popover-foreground select-none',
        embedded
          ? 'max-h-[min(380px,64vh)] w-[min(368px,86vw)]'
          : 'popover-glass z-[var(--z-popover)] max-h-[min(380px,58%)] rounded-xl border border-[var(--popover-border,var(--border))]',
        className,
      )}
    >
      {/* 无头尾四边 16px 光学对称模式（零 border-b/border-t 分隔线与灰盒套娃） */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-xs">
        <div className="flex min-h-4 items-center justify-between gap-2 leading-none">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold text-foreground select-text">
              <GitCommitHorizontal
                className="size-3.5 shrink-0 text-[var(--verdor-lapis)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              {shortHash}
            </span>
            {isMergeCommit ? (
              <span
                data-slot="git-commit-merge-badge"
                className="inline-flex h-[18px] shrink-0 items-center gap-1 rounded-sm bg-[var(--verdor-lapis)]/12 px-1.5 text-[10px] font-medium leading-none text-[var(--verdor-lapis)]"
              >
                <GitMerge className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('git.commitInfo.mergeBadge')}</span>
              </span>
            ) : null}
          </div>
          <ActionTooltip content={t('git.commitInfo.closeAria')} side="bottom">
            <button
              type="button"
              data-slot="git-commit-info-close"
              aria-label={t('git.commitInfo.closeAria')}
              onClick={onClose}
              className="-my-1 -mr-[7px] inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </ActionTooltip>
        </div>

        <div className="mt-2.5 space-y-1.5">
          <h3 className="break-words text-[13.5px] font-semibold tracking-[-0.015em] leading-[1.38] text-foreground select-text">
            {commit?.subject || (detailLoading ? t('git.commitInfo.loadingSubject') : t('git.history.noSubject'))}
          </h3>
          {detail?.body ? (
            <p className="whitespace-pre-wrap break-words text-[12px] leading-[1.56] text-muted-foreground select-text">
              {detail.body}
            </p>
          ) : detailLoading && !detail ? (
            <p className="text-[11px] text-muted-foreground">{t('git.commitInfo.loadingBody')}</p>
          ) : detailUnimplemented ? (
            <p data-slot="git-commit-detail-unimplemented" className="text-[11px] text-muted-foreground">
              {t('git.commitInfo.detailUnimplemented')}
            </p>
          ) : detailError && !detail ? (
            <div className="flex items-center gap-2 text-[11px] text-destructive">
              <span className="min-w-0 flex-1 truncate">{detailError}</span>
              <button
                type="button"
                onClick={() => setDetailRetrySeq((n) => n + 1)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-foreground/[0.06] px-1.5 py-0.5 text-[10.5px] text-foreground tx-fast hover:bg-foreground/[0.11]"
              >
                <RefreshCw className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('common:actions.retry')}</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* 作者 / 提交者（无框流式排版，零灰盒包裹） */}
        {commit?.authorName || commit?.authorEmail || (showCommitter && detail) ? (
          <div className="mt-3 space-y-1 text-[11.5px] leading-[1.4] text-muted-foreground">
            {commit?.authorName || commit?.authorEmail ? (
              <div className="break-words select-text">
                {t('git.commitInfo.authorLabel')}
                <span className="font-medium text-foreground/85">
                  {commit.authorName || t('git.commitInfo.unknownPerson')}
                </span>
                {commit.authorEmail ? ` <${commit.authorEmail}>` : ''}
                {authorTime ? ` · ${authorTime}` : ''}
              </div>
            ) : null}
            {showCommitter && detail ? (
              <div className="break-words select-text">
                {t('git.commitInfo.committerLabel')}
                <span className="font-medium text-foreground/80">
                  {detail.committerName || t('git.commitInfo.unknownPerson')}
                </span>
                {detail.committerEmail ? ` <${detail.committerEmail}>` : ''}
                {committerTime ? ` · ${committerTime}` : ''}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 完整哈希 */}
        <div className="mt-2.5 flex items-center gap-1.5">
          <div className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-foreground/[0.045] px-2 py-1 font-mono text-[10.5px] text-foreground/80">
            <span className="break-all select-text">{effectiveHash}</span>
            <ActionTooltip content={t('git.history.copyFullHash')} side="top">
              <button
                type="button"
                data-slot="git-commit-copy-hash"
                aria-label={t('git.history.copyFullHash')}
                onClick={handleCopyFullHash}
                className="ml-0.5 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-foreground/[0.08] hover:text-foreground"
              >
                {copiedHash ? (
                  <Check className="size-3 text-[var(--verdor-done)]" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            </ActionTooltip>
          </div>
        </div>

        {/* 全部引用（Linear 方形微点风格，spec/0015 sm 4px） */}
        {(commit?.refs ?? []).length > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {(commit?.refs ?? []).map((ref) => {
              const isTag =
                (ref.kind || '').toLowerCase() === 'tag' ||
                (ref.fullRef || '').startsWith('refs/tags/');
              const dotColor = getRefDotColor(ref);
              return (
                <span
                  key={ref.fullRef || ref.name}
                  title={ref.fullRef || ref.name}
                  className="inline-flex h-5 max-w-full items-center gap-[5px] rounded-sm bg-foreground/[0.055] px-1.5 font-mono text-[10.5px] font-medium leading-none text-foreground/80"
                >
                  {isTag ? (
                    <Tag
                      className="size-2.5 shrink-0"
                      style={{ color: dotColor }}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  ) : (
                    <GitBranch
                      className="size-2.5 shrink-0"
                      style={{ color: dotColor }}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{ref.name || ref.fullRef}</span>
                </span>
              );
            })}
          </div>
        ) : null}

        {/* 父提交跳转标签 */}
        {(commit?.parentHashes ?? []).length > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] leading-none">
            <span className="text-[10.5px] text-muted-foreground/80">{t('git.commitInfo.parentsLabel')}</span>
            {(commit?.parentHashes ?? []).map((parentHash) => (
              <ActionTooltip
                key={parentHash}
                content={t('git.commitInfo.jumpToParentTitle', { hash: parentHash })}
                side="top"
              >
                <button
                  type="button"
                  data-slot="git-commit-parent-pill"
                  onClick={() => onSelectParentCommit(parentHash)}
                  className="cursor-pointer rounded-sm bg-foreground/[0.055] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-foreground/80 tx-fast hover:bg-[var(--verdor-lapis)]/12 hover:text-[var(--verdor-lapis)]"
                >
                  {parentHash.slice(0, 7)}
                </button>
              </ActionTooltip>
            ))}
          </div>
        ) : null}

        {/* 快捷动作（光学贴边幽灵操作行，零底部分隔线与厚底带） */}
        <div className="mt-3 flex min-h-4 flex-wrap items-center gap-1.5 leading-none">
          <button
            type="button"
            onClick={handleCopyFullHash}
            className="-my-[5px] -ml-1.5 inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('git.history.copyFullHash')}</span>
          </button>
          <button
            type="button"
            onClick={handleCopyMessage}
            className="-my-[5px] inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('git.history.copyMessage')}</span>
          </button>
          <button
            type="button"
            onClick={() => onQuoteToComposer(quotableCommit)}
            className="-my-[5px] -mr-1.5 ml-auto inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast group-hover/hc:text-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <MessageSquarePlus className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('git.history.quoteToChat')}</span>
          </button>
        </div>
      </div>
    </section>
  );
};
GitCommitInfoCard.displayName = 'GitCommitInfoCard';
