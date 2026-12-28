/**
 * `[Renderer]` 结构化错误行内展示组件（三层本地化解析 + 默认折叠脱敏排障详情，对应 `design/0079`、`spec/0007`）。
 */

import * as React from 'react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError, presentStructuredError } from '@/lib/presentError';

/** 行内错误可嵌入表单和通知，不把服务端原文放进 DOM 或复制内容，并随语言热切实时重渲染。 */
export function ErrorMessage({
  error,
  action,
  errorReason,
  errorMetadata,
}: {
  error: unknown;
  action?: string;
  errorReason?: string | null;
  errorMetadata?: Readonly<Record<string, string>> | null;
}) {
  const { t, i18n } = useAppTranslation(['diagnostics', 'errors']);
  const { message, detail } = React.useMemo(
    () =>
      errorReason
        ? presentStructuredError({
            errorReason,
            errorMetadata,
            fallbackMessage: typeof error === 'string' ? error : error instanceof Error ? error.message : '',
            action,
          })
        : presentError(error, action),
    [action, error, errorMetadata, errorReason, i18n.language],
  );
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
        {expanded ? t('diagnostics:details.collapse') : t('diagnostics:details.expand')}
      </button>
      {expanded ? (
        <span className="block max-h-28 select-text overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-muted-foreground">
          {detail}
        </span>
      ) : null}
    </span>
  );
}
