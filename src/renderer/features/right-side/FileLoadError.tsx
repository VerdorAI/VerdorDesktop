import { CircleAlert, FileQuestion, LockKeyhole, RotateCw } from 'lucide-react';
import { cn } from '@/lib/utils';

const titles = {
  tree: '无法加载文件列表',
  search: '无法搜索文件',
  preview: '无法预览文件',
  append: '无法继续读取文件',
  diff: '无法加载差异',
};

type Operation = keyof typeof titles;

function describeFailure(message: string, operation: Operation) {
  const folder = operation === 'tree' || operation === 'search';
  const target = folder ? '文件夹' : '文件';
  if (/permission[_ ]?denied|EACCES|EPERM|access denied|无权限|没有.*权限|权限不足|拒绝访问/i.test(message)) {
    return { Icon: LockKeyhole, description: `当前没有读取权限，请检查${target}的访问权限后重试。` };
  }
  if (/not[_ ]?found|ENOENT|no such file|不存在|未找到/i.test(message)) {
    return { Icon: FileQuestion, description: `未找到${target}，可能已移动或删除。请确认路径后重试。` };
  }
  if (operation === 'preview' || operation === 'append') {
    if (/暂不支持读取外部文件|UNIMPLEMENTED/i.test(message)) {
      return { description: '当前服务版本不支持读取外部文件，请升级并重启服务后再打开。', permanent: true };
    }
    if (/is a directory|EISDIR|是(?:一个)?(?:目录|文件夹)/i.test(message)) {
      return { description: '这是一个文件夹，请选择其中的文件预览。', permanent: true };
    }
    if (/regular file|常规文件|symlink|符号链接|FIFO|unix socket file/i.test(message)) {
      return { description: '不支持预览此类文件，请选择普通文件。', permanent: true };
    }
    if (/too large|size limit|超出.*上限/i.test(message)) {
      return { description: '文件超出预览大小上限，请使用其他应用打开。', permanent: true };
    }
  }
  return { description: '暂时无法加载内容，请稍后重试。' };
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
  const { Icon = CircleAlert, description, permanent } = describeFailure(message, operation);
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
      <p className="text-sm font-medium">{titles[operation]}</p>
      <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{description}</p>
      {!permanent && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs tx-fast cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RotateCw aria-hidden="true" className="size-3.5" />重试
        </button>
      )}
    </div>
  );
}
