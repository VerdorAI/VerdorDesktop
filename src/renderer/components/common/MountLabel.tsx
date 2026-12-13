import { StatusMicroBadge } from '@/components/ui/status-badge';

/** 多仓来源标记。别名独立于路径、命令和复制内容，不参与链接解析。 */
export function MountLabel({ alias, labelSlot }: { readonly alias?: string; readonly labelSlot?: string }) {
  if (!alias) return null;
  return (
    <StatusMicroBadge
      data-slot="mount-label"
      tone="muted"
      title={alias}
      className="max-w-[min(12rem,40%)] shrink-0 overflow-hidden"
    >
      <span data-slot={labelSlot} className="min-w-0 truncate">{alias}</span>
    </StatusMicroBadge>
  );
}
