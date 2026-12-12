import * as React from 'react';
import { presentError } from '@/lib/presentError';

/** 行内错误可嵌入表单和通知，不把服务端原文放进 DOM 或复制内容。 */
export function ErrorMessage({ error, action }: { error: unknown; action?: string }) {
  const { message, detail } = presentError(error, action);
  const [expanded, setExpanded] = React.useState(false);
  if (!detail) return <>{message}</>;
  return (
    <span className="min-w-0 max-w-full [overflow-wrap:anywhere]">
      {message}{' '}
      <button
        type="button"
        className="cursor-pointer text-xs text-muted-foreground hover:text-foreground"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? '收起详情' : '技术详情'}
      </button>
      {expanded ? (
        <span className="block max-h-28 select-text overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-muted-foreground">
          {detail}
        </span>
      ) : null}
    </span>
  );
}
