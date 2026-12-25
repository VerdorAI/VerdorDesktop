/**
 * `[Renderer]` 已登记项目三态图标组件（GitHub 自动拉取头像 / 本地 Git / 普通文件夹，`design/0076`）。
 *
 * @remarks
 * - 命中 GitHub 且具备守护进程本地缓存的 `iconDataUrl` 时展示真实组织图标，右下角附极简 GitHub 标识；
 * - 命中 `.git` 但无图标时展示竹青文件夹与 Git 分支角标；
 * - 普通本地目录展示素净文件夹图标，零外部网络直连请求。
 */

import * as React from 'react';
import { Folder, FolderGit2, GitBranch } from 'lucide-react';
import type { RegisteredRepo__Output } from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与项目头像组件
// ==============================

/** {@link RepoAvatar} 组件输入属性。 */
export interface RepoAvatarProps {
  /** 已登记项目元数据。 */
  readonly repo: RegisteredRepo__Output;
  /** 尺寸规格：`'sm'`（36px 列表行）或 `'lg'`（48px 详情身份铭牌）。 */
  readonly size?: 'sm' | 'lg';
  /** 可选附加容器类名。 */
  readonly className?: string;
}

const GitHubMiniMark: React.FC = () => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className="size-2.5 text-foreground"
  >
    <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.54 2.87 8.39 6.84 9.75.5.09.68-.22.68-.49 0-.24-.01-.87-.01-1.71-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05A9.38 9.38 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.26 10.26 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z" />
  </svg>
);

/**
 * `[Renderer]` 统一展示项目图标与 `.git` / GitHub 平台角标。
 */
export const RepoAvatar: React.FC<RepoAvatarProps> = ({ repo, size = 'sm', className }) => {
  const { t } = useAppTranslation('projects');
  const [imgFailed, setImgFailed] = React.useState(false);

  React.useEffect(() => {
    setImgFailed(false);
  }, [repo.iconDataUrl]);

  const gitMeta = repo.gitMeta;
  const isGitHub = gitMeta?.hostKind === 'github';
  const isGitRepo = Boolean(gitMeta?.isGitRepo);
  const hasCachedIcon = Boolean(repo.iconDataUrl && !imgFailed);

  const boxClass = size === 'lg' ? 'size-12 rounded-lg' : 'size-9 rounded-md';
  const iconClass = size === 'lg' ? 'size-5' : 'size-4';
  const cornerClass = size === 'lg' ? '-right-1 -bottom-1 size-[18px]' : '-right-1 -bottom-1 size-4';

  const title = isGitHub
    ? t('avatar.githubTitle', { name: gitMeta?.remoteOwner || repo.displayName })
    : isGitRepo
      ? t('common.localGitRepo')
      : t('common.localFolder');

  return (
    <div
      data-slot="repo-avatar"
      data-git-host={gitMeta?.hostKind || (isGitRepo ? 'local' : 'none')}
      title={title}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center border border-border/80 bg-muted/70',
        boxClass,
        className,
      )}
    >
      <div className="flex size-full items-center justify-center overflow-hidden rounded-[inherit]">
        {hasCachedIcon ? (
          <img
            src={repo.iconDataUrl}
            alt=""
            aria-hidden="true"
            onError={() => setImgFailed(true)}
            className="size-full object-cover"
          />
        ) : isGitRepo ? (
          <FolderGit2 className={cn(iconClass, 'text-emphasis')} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Folder className={cn(iconClass, 'text-muted-foreground')} strokeWidth={1.75} aria-hidden="true" />
        )}
      </div>

      {isGitHub ? (
        <span
          aria-hidden="true"
          className={cn(
            'absolute flex items-center justify-center rounded-full border border-border bg-background',
            cornerClass,
          )}
        >
          <GitHubMiniMark />
        </span>
      ) : isGitRepo ? (
        <span
          aria-hidden="true"
          className={cn(
            'absolute flex items-center justify-center rounded-full border border-border bg-background text-emphasis',
            cornerClass,
          )}
        >
          <GitBranch className="size-2.5" strokeWidth={2} />
        </span>
      ) : null}
    </div>
  );
};
RepoAvatar.displayName = 'RepoAvatar';
