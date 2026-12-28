/**
 * `[Renderer]` 多项目挂载来源标记微徽章组件（别名独立于物理路径与复制正文）。
 */

import { StatusMicroBadge } from '@/components/ui/status-badge';
import { cn } from '@/lib/utils';

/** 多仓来源标记。别名独立于路径、命令和复制内容，不参与链接解析。 */
export function MountLabel({
  alias,
  labelSlot,
  className,
}: {
  readonly alias?: string;
  readonly labelSlot?: string;
  readonly className?: string;
}) {
  if (!alias) return null;
  return (
    <StatusMicroBadge
      data-slot="mount-label"
      tone="muted"
      title={alias}
      className={cn('max-w-[min(12rem,40%)] shrink-0 overflow-hidden', className)}
    >
      <span data-slot={labelSlot} className="block min-w-0 truncate">{alias}</span>
    </StatusMicroBadge>
  );
}
