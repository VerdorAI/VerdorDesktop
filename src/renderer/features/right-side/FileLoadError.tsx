import { CircleAlert, FileQuestion, LockKeyhole, RotateCw } from 'lucide-react';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { cn } from '@/lib/utils';

const titleKeys = {
  tree: 'fileLoadError.titles.tree',
  search: 'fileLoadError.titles.search',
  preview: 'fileLoadError.titles.preview',
  append: 'fileLoadError.titles.append',
  diff: 'fileLoadError.titles.diff',
} as const;

type Operation = keyof typeof titleKeys;

function describeFailure(
  message: string,
  operation: Operation,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const folder = operation === 'tree' || operation === 'search';
  const target = folder
    ? t('fileLoadError.targetFolder')
    : t('fileLoadError.targetFile');
  if (/permission[_ ]?denied|EACCES|EPERM|access denied|无权限|没有.*权限|权限不足|拒绝访问/i.test(message)) {
    return { Icon: LockKeyhole, description: t('fileLoadError.permissionDenied', { target }) };
  }
  if (/not[_ ]?found|ENOENT|no such file|不存在|未找到/i.test(message)) {
    return { Icon: FileQuestion, description: t('fileLoadError.notFound', { target }) };
  }
  if (operation === 'preview' || operation === 'append') {
    if (/暂不支持读取外部文件|UNIMPLEMENTED/i.test(message)) {
      return { description: t('fileLoadError.externalUnsupported'), permanent: true };
    }
    if (/is a directory|EISDIR|是(?:一个)?(?:目录|文件夹)/i.test(message)) {
      return { description: t('fileLoadError.isDirectory'), permanent: true };
    }
    if (/regular file|常规文件|symlink|符号链接|FIFO|unix socket file/i.test(message)) {
      return { description: t('fileLoadError.notRegularFile'), permanent: true };
    }
    if (/too large|size limit|超出.*上限/i.test(message)) {
      return { description: t('fileLoadError.tooLarge'), permanent: true };
    }
  }
  return { description: t('fileLoadError.generic') };
}

/** 文件与差异面板的局部告警；重试由调用方按当前路径、分页或搜索条件执行。 */
export function FileLoadError({
  operation,
  message,
  onRetry,
  centered = false,
  className,
}: {
  operation: Operation;
  message: string;
  onRetry: () => void;
  /** 是否在整块预览/列表容器内水平且垂直居中展示（整页错误态设为 `true`，尾部追加错误保持 `false`）。 */
  centered?: boolean;
  className?: string;
}) {
  const locale = getActiveRendererLocale();
  const t = (key: string, options?: Record<string, unknown>) =>
    rendererI18n.t(key.includes(':') ? key : `rightSide:${key}`, { lng: locale, ...options });
  const { Icon = CircleAlert, description, permanent } = describeFailure(message, operation, t);
  return (
    <div
      data-slot="file-load-error"
      role="alert"
      className={cn(
        'flex min-w-0 flex-col items-center justify-center gap-2 px-4 py-6 text-center text-foreground select-none',
        centered && 'min-h-full w-full flex-1',
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
      <p className="text-sm font-medium">{t(titleKeys[operation])}</p>
      <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{description}</p>
      {!permanent && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs tx-fast cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RotateCw aria-hidden="true" className="size-3.5" />{t('common:actions.retry')}
        </button>
      )}
    </div>
  );
}
