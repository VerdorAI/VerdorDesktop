/**
 * `[Renderer]` 市场右侧详情抽屉内嵌表单组件：自定义 MCP 服务表单与自定义市场源表单（`design/0037`）。
 *
 * @remarks
 * 严格遵循 Write-Only 凭据边界：环境变量值、请求头密钥与私有市场源访问令牌仅单向写入，
 * 绝不在客户端落盘或回显明文。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { CheckCircle2, ClipboardPaste, Loader2, Plus, Trash2 } from 'lucide-react';
import type {
  MarketSourceInfoDto,
  MarketSourceKind,
  MarketSourceScope,
  McpServerSummaryDto,
  UpsertMarketSourceInput,
  UpsertMcpServerInput,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { isAgentMarketSource, parseMcpServersJsonSnippet } from './marketHelpers';

// ==============================
// 自定义 MCP 服务新增/编辑表单
// ==============================

export interface MarketMcpFormProps {
  /** 编辑模式下传入既有 MCP 服务摘要；新建模式为空。 */
  readonly existing?: McpServerSummaryDto | null;
  readonly onSubmit: (input: UpsertMcpServerInput) => Promise<void>;
  readonly onCancel: () => void;
}

interface KeyValueRow {
  readonly id: number;
  readonly key: string;
  readonly value: string;
}

export const MarketMcpForm: React.FC<MarketMcpFormProps> = ({
  existing,
  onSubmit,
  onCancel,
}) => {
  const isEdit = Boolean(existing);
  const [name, setName] = React.useState(existing?.name ?? '');
  const [transport, setTransport] = React.useState<'stdio' | 'http' | 'sse' | 'streamable_http'>(
    (existing?.transport as 'stdio' | 'http' | 'sse' | 'streamable_http') || 'stdio',
  );
  const [command, setCommand] = React.useState('');
  const [argsText, setArgsText] = React.useState('');
  const [url, setUrl] = React.useState('');
  const [enabled, setEnabled] = React.useState(existing?.enabled ?? true);
  const [envRows, setEnvRows] = React.useState<KeyValueRow[]>([]);
  const [headerRows, setHeaderRows] = React.useState<KeyValueRow[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [jsonOpen, setJsonOpen] = React.useState(false);
  const [jsonText, setJsonText] = React.useState('');
  const [jsonFeedback, setJsonFeedback] = React.useState<{ ok: boolean; text: string } | null>(null);
  const rowSeedRef = React.useRef(1);

  const isStdio = transport === 'stdio';

  const handleApplyJsonSnippet = () => {
    const parsed = parseMcpServersJsonSnippet(jsonText);
    if (!parsed.ok) {
      setJsonFeedback({ ok: false, text: parsed.error });
      return;
    }
    const first = parsed.entries[0]!;
    if (!isEdit) {
      setName(first.name);
    }
    setTransport(first.transport);
    setCommand(first.command);
    setArgsText(first.args.join('\n'));
    setUrl(first.url);
    setEnvRows(
      Object.entries(first.env).map(([k, v]) => ({
        id: rowSeedRef.current++,
        key: k,
        value: v,
      })),
    );
    setHeaderRows(
      Object.entries(first.headers).map(([k, v]) => ({
        id: rowSeedRef.current++,
        key: k,
        value: v,
      })),
    );
    const extraHint =
      parsed.entries.length > 1
        ? `（检测到 ${parsed.entries.length} 个条目，已填入首个「${first.name}」）`
        : '';
    setJsonFeedback({ ok: true, text: `已解析并填充「${first.name}」配置${extraHint}` });
    setError(null);
  };

  const handleAddRow = (setter: React.Dispatch<React.SetStateAction<KeyValueRow[]>>) => {
    const id = rowSeedRef.current++;
    setter((prev) => [...prev, { id, key: '', value: '' }]);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请输入 MCP 服务名称');
      return;
    }
    if (isStdio && !command.trim()) {
      setError('本机命令模式需要填写启动命令');
      return;
    }
    if (!isStdio && !/^https?:\/\//i.test(url.trim())) {
      setError('远程连接地址需要以 http:// 或 https:// 开头');
      return;
    }

    const env: Record<string, string> = {};
    for (const row of envRows) {
      const k = row.key.trim();
      if (k) env[k] = row.value;
    }
    const headers: Record<string, string> = {};
    for (const row of headerRows) {
      const k = row.key.trim();
      if (k) headers[k] = row.value;
    }
    const args = argsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        name: trimmedName,
        transport,
        ...(isStdio ? { command: command.trim(), args } : { url: url.trim() }),
        ...(Object.keys(env).length > 0 ? { env } : {}),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        enabled,
      });
    } catch (err) {
      setError(presentError(err, '保存服务失败').message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      data-slot="market-mcp-form"
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-4 text-[12.5px]"
    >
      {/* 快捷粘贴 mcpServers JSON 一键解析填充 */}
      {!isEdit ? (
        <div
          data-slot="market-mcp-json-paste-box"
          className="rounded-lg border border-border/80 bg-muted/30 p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-foreground">
              <ClipboardPaste className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
              <span>粘贴 JSON 配置快速填充</span>
            </span>
            <button
              type="button"
              data-slot="market-mcp-json-toggle"
              onClick={() => setJsonOpen((v) => !v)}
              className="text-[11.5px] font-medium text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:underline"
            >
              {jsonOpen ? '收起' : '展开粘贴'}
            </button>
          </div>
          {jsonOpen ? (
            <div className="mt-2 space-y-2">
              <textarea
                rows={4}
                data-slot="market-mcp-json-textarea"
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                placeholder={'粘贴标准 mcpServers 配置片段，如：\n{"mcpServers":{"github":{"command":"npx","args":["-y","@modelcontextprotocol/server-github"]}}}'}
                className="w-full rounded-md border border-border bg-background p-2 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-[var(--verdor-lapis)] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2">
                {jsonFeedback ? (
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 text-[11.5px]',
                      jsonFeedback.ok ? 'text-primary' : 'text-destructive',
                    )}
                  >
                    {jsonFeedback.ok ? <CheckCircle2 className="size-3.5 shrink-0" /> : null}
                    <span>{jsonFeedback.text}</span>
                  </span>
                ) : (
                  <span className="text-[11px] text-muted-foreground">
                    自动识别启动命令、参数、远程地址与环境变量
                  </span>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-slot="market-mcp-json-parse-btn"
                  onClick={handleApplyJsonSnippet}
                >
                  解析填充
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label className="block font-medium text-foreground" htmlFor="market-mcp-name">
          服务标识名称
        </label>
        <input
          id="market-mcp-name"
          type="text"
          value={name}
          disabled={isEdit}
          onChange={(e) => setName(e.target.value)}
          placeholder="例如：github 或 company-docs"
          className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary/70 focus:outline-none disabled:opacity-60"
        />
      </div>

      <div className="space-y-1.5">
        <span className="block font-medium text-foreground">连接方式</span>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'stdio', label: '本机命令运行' },
              { id: 'streamable_http', label: '远程流式 HTTP' },
              { id: 'http', label: '远程 HTTP' },
              { id: 'sse', label: '远程事件流' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTransport(opt.id)}
              className={cn(
                'h-8 rounded-md border px-2.5 text-[12px] tx-fast cursor-pointer',
                transport === opt.id
                  ? 'border-primary/50 bg-primary/10 font-medium text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {isStdio ? (
        <>
          <div className="space-y-1.5">
            <label className="block font-medium text-foreground" htmlFor="market-mcp-command">
              启动命令
            </label>
            <input
              id="market-mcp-command"
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="例如：npx、uvx 或绝对可执行路径"
              className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary/70 focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block font-medium text-foreground" htmlFor="market-mcp-args">
              启动参数（每行一个，可选）
            </label>
            <textarea
              id="market-mcp-args"
              rows={3}
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
              placeholder={'-y\n@modelcontextprotocol/server-filesystem\n/path/to/dir'}
              className="w-full rounded-md border border-border bg-background p-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary/70 focus:outline-none"
            />
          </div>
        </>
      ) : (
        <div className="space-y-1.5">
          <label className="block font-medium text-foreground" htmlFor="market-mcp-url">
            服务端点地址
          </label>
          <input
            id="market-mcp-url"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://mcp.example.com/sse"
            className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary/70 focus:outline-none"
          />
        </div>
      )}

      {/* Write-Only 环境变量或请求头录入 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-medium text-foreground">
            {isStdio ? '环境变量（安全写入，不回显旧值）' : '自定义请求头（安全写入，不回显旧值）'}
          </span>
          <button
            type="button"
            onClick={() => handleAddRow(isStdio ? setEnvRows : setHeaderRows)}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
          >
            <Plus className="size-3" strokeWidth={1.75} />
            <span>添加项</span>
          </button>
        </div>

        {(isStdio ? envRows : headerRows).map((row) => (
          <div key={row.id} className="flex items-center gap-1.5">
            <input
              type="text"
              value={row.key}
              placeholder={isStdio ? '变量名（如 API_KEY）' : '头名称（如 Authorization）'}
              onChange={(e) => {
                const val = e.target.value;
                (isStdio ? setEnvRows : setHeaderRows)((prev) =>
                  prev.map((r) => (r.id === row.id ? { ...r, key: val } : r)),
                );
              }}
              className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-[11.5px] text-foreground select-text focus:border-primary/70 focus:outline-none"
            />
            <input
              type="password"
              value={row.value}
              placeholder="输入新值"
              onChange={(e) => {
                const val = e.target.value;
                (isStdio ? setEnvRows : setHeaderRows)((prev) =>
                  prev.map((r) => (r.id === row.id ? { ...r, value: val } : r)),
                );
              }}
              className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-[11.5px] text-foreground select-text focus:border-primary/70 focus:outline-none"
            />
            <button
              type="button"
              aria-label="移除该行"
              onClick={() =>
                (isStdio ? setEnvRows : setHeaderRows)((prev) =>
                  prev.filter((r) => r.id !== row.id),
                )
              }
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
        ))}
      </div>

      <label className="flex items-center gap-2 text-[12.5px] text-foreground cursor-pointer">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="size-3.5 accent-[var(--primary)]"
        />
        <span>保存后立即启用该 MCP 服务</span>
      </label>

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
        >
          {error}
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" size="sm" disabled={submitting} data-slot="market-mcp-form-submit">
          {submitting ? <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} /> : null}
          <span>{isEdit ? '保存修改' : '添加服务'}</span>
        </Button>
      </div>
    </form>
  );
};
MarketMcpForm.displayName = 'MarketMcpForm';

// ==============================
// 自定义市场源新增/编辑表单
// ==============================

export interface MarketSourceFormProps {
  readonly existing?: MarketSourceInfoDto | null;
  readonly onSubmit: (input: UpsertMarketSourceInput) => Promise<void>;
  readonly onCancel: () => void;
}

export const MarketSourceForm: React.FC<MarketSourceFormProps> = ({
  existing,
  onSubmit,
  onCancel,
}) => {
  const isEdit = Boolean(existing);
  const initialIsAgent = existing ? isAgentMarketSource(existing) : true;
  const [marketType, setMarketType] = React.useState<'agent' | 'verdor'>(
    initialIsAgent ? 'agent' : 'verdor',
  );
  const [id, setId] = React.useState(existing?.id ?? '');
  const [name, setName] = React.useState(existing?.name ?? '');
  const [scope, setScope] = React.useState<MarketSourceScope>(
    existing?.scope ?? (initialIsAgent ? 'agent_plugin' : 'verdor_plugin'),
  );
  const [kind, setKind] = React.useState<MarketSourceKind>(
    existing?.kind ?? (initialIsAgent ? 'agent_marketplace_git' : 'http_api'),
  );
  const [url, setUrl] = React.useState(existing?.url ?? '');
  const [authToken, setAuthToken] = React.useState('');
  const [clearAuth, setClearAuth] = React.useState(false);
  const [enabled, setEnabled] = React.useState(existing?.enabled ?? true);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleSelectMarketType = (nextType: 'agent' | 'verdor') => {
    setMarketType(nextType);
    if (nextType === 'agent') {
      setScope('agent_plugin');
      if (!kind.startsWith('agent_marketplace_')) {
        setKind('agent_marketplace_git');
      }
    } else {
      setScope('verdor_plugin');
      if (kind.startsWith('agent_marketplace_')) {
        setKind('http_api');
      }
    }
    setError(null);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    const derivedId =
      id.trim() ||
      trimmedName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);

    if (!derivedId || !/^[a-z0-9][a-z0-9._-]{0,47}$/i.test(derivedId)) {
      setError('源标识仅支持字母、数字与短横线（1–48 位）');
      return;
    }
    if (!trimmedName) {
      setError('请输入市场源显示名称');
      return;
    }
    if (kind === 'agent_marketplace_local') {
      if (!trimmedUrl.startsWith('/') && !/^[a-zA-Z]:[\\/]/.test(trimmedUrl)) {
        setError('本地市场目录需要填写绝对路径');
        return;
      }
    } else if (kind === 'agent_marketplace_git') {
      if (!trimmedUrl || trimmedUrl.startsWith('-')) {
        setError('请输入 Git 仓库地址（支持 https://、git@ 或 owner/repo 简写）');
        return;
      }
    } else if (!/^https?:\/\//i.test(trimmedUrl)) {
      setError('市场源地址需要以 https:// 或 http:// 开头');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        id: derivedId,
        name: trimmedName,
        kind,
        url: trimmedUrl,
        enabled,
        scope: marketType === 'agent' ? 'agent_plugin' : scope,
        ...(authToken.trim() ? { authToken: authToken.trim() } : {}),
        ...(clearAuth ? { clearAuth: true } : {}),
      });
    } catch (err) {
      setError(presentError(err, '保存市场源失败').message);
    } finally {
      setSubmitting(false);
    }
  };

  const showAuthField = !existing?.builtin && kind !== 'agent_marketplace_local';

  return (
    <form
      data-slot="market-source-form"
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-4 text-[12.5px]"
    >
      {/* 第一步：选择归属应用市场（Claude / Codex 市场 vs Verdor 市场） */}
      <div className="space-y-1.5">
        <span className="block font-medium text-foreground">所属插件市场</span>
        <div className="grid grid-cols-2 gap-2" data-slot="market-source-scope-selector">
          <button
            type="button"
            disabled={existing?.builtin}
            data-slot="market-source-scope-agent_plugin"
            aria-pressed={marketType === 'agent'}
            onClick={() => handleSelectMarketType('agent')}
            className={cn(
              'flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left tx-fast cursor-pointer disabled:opacity-60',
              marketType === 'agent'
                ? 'border-[var(--verdor-lapis)]/55 bg-[var(--verdor-lapis)]/10 text-foreground'
                : 'border-border bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            <span className="text-[12px] font-medium text-foreground">Claude / Codex 市场</span>
            <span className="text-[11px] text-muted-foreground">
              订阅 marketplace.json 插件库
            </span>
          </button>

          <button
            type="button"
            disabled={existing?.builtin}
            data-slot="market-source-scope-verdor_plugin"
            aria-pressed={marketType === 'verdor'}
            onClick={() => handleSelectMarketType('verdor')}
            className={cn(
              'flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left tx-fast cursor-pointer disabled:opacity-60',
              marketType === 'verdor'
                ? 'border-primary/55 bg-primary/10 text-foreground'
                : 'border-border bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            <span className="text-[12px] font-medium text-foreground">Verdor 插件市场</span>
            <span className="text-[11px] text-muted-foreground">
              幽篁原生扩展目录或私有源
            </span>
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="block font-medium text-foreground" htmlFor="market-source-name">
          市场源名称
        </label>
        <input
          id="market-source-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={marketType === 'agent' ? '例如：ai-marketplace 或团队插件库' : '例如：公司内部 Verdor 市场'}
          className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary/70 focus:outline-none"
        />
      </div>

      <div className="space-y-1.5">
        <label className="block font-medium text-foreground" htmlFor="market-source-id">
          唯一标识 ID
        </label>
        <input
          id="market-source-id"
          type="text"
          value={id}
          disabled={isEdit}
          onChange={(e) => setId(e.target.value)}
          placeholder={marketType === 'agent' ? '例如：ai-marketplace' : '例如：acme-corp'}
          className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary/70 focus:outline-none disabled:opacity-60"
        />
      </div>

      <div className="space-y-1.5">
        <span className="block font-medium text-foreground">接入方式</span>
        {marketType === 'agent' ? (
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'agent_marketplace_git', label: 'Git 仓库' },
                { id: 'agent_marketplace_url', label: '清单链接' },
                { id: 'agent_marketplace_local', label: '本地目录' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={existing?.builtin}
                onClick={() => setKind(opt.id)}
                className={cn(
                  'h-8 rounded-md border px-2 text-[12px] tx-fast cursor-pointer disabled:opacity-60',
                  kind === opt.id
                    ? 'border-[var(--verdor-lapis)]/50 bg-[var(--verdor-lapis)]/10 font-medium text-[var(--verdor-lapis)]'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                { id: 'http_api', label: '标准目录服务' },
                { id: 'static_index', label: '静态索引文件' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={existing?.builtin}
                onClick={() => setKind(opt.id)}
                className={cn(
                  'h-8 rounded-md border px-2.5 text-[12px] tx-fast cursor-pointer disabled:opacity-60',
                  kind === opt.id
                    ? 'border-primary/50 bg-primary/10 font-medium text-primary'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <label className="block font-medium text-foreground" htmlFor="market-source-url">
          {kind === 'agent_marketplace_local'
            ? '本地市场目录路径'
            : kind === 'agent_marketplace_git'
              ? 'Git 仓库地址（支持 owner/repo）'
              : '地址'}
        </label>
        <input
          id="market-source-url"
          type={kind === 'agent_marketplace_local' || kind === 'agent_marketplace_git' ? 'text' : 'url'}
          value={url}
          disabled={existing?.builtin}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={
            kind === 'agent_marketplace_git'
              ? '例如：xiaolfeng/ai-marketplace 或 https://github.com/org/plugins.git'
              : kind === 'agent_marketplace_url'
                ? 'https://example.com/api/v1/plugins/marketplace.json'
                : kind === 'agent_marketplace_local'
                  ? '/path/to/local-marketplace'
                  : kind === 'static_index'
                    ? 'https://internal.example.com/verdor-index.json'
                    : 'https://plugins.internal.example.com'
          }
          className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary/70 focus:outline-none disabled:opacity-60"
        />
      </div>

      {showAuthField ? (
        <div className="space-y-1.5">
          <label className="block font-medium text-foreground" htmlFor="market-source-token">
            访问令牌（可选，仅私有源需要，安全写入不回显）
          </label>
          <input
            id="market-source-token"
            type="password"
            value={authToken}
            onChange={(e) => {
              setAuthToken(e.target.value);
              if (e.target.value) setClearAuth(false);
            }}
            placeholder={existing?.authConfigured ? '已配置令牌，留空则保持不变' : '留空表示公开源'}
            className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary/70 focus:outline-none"
          />
          {existing?.authConfigured ? (
            <label className="flex items-center gap-2 text-[11.5px] text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={clearAuth}
                onChange={(e) => {
                  setClearAuth(e.target.checked);
                  if (e.target.checked) setAuthToken('');
                }}
                className="size-3.5 accent-[var(--primary)]"
              />
              <span>清除已保存的访问令牌</span>
            </label>
          ) : null}
        </div>
      ) : null}

      <label className="flex items-center gap-2 text-[12.5px] text-foreground cursor-pointer">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="size-3.5 accent-[var(--primary)]"
        />
        <span>启用此市场源</span>
      </label>

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
        >
          {error}
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" size="sm" disabled={submitting} data-slot="market-source-form-submit">
          {submitting ? <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} /> : null}
          <span>{isEdit ? '保存更改' : '添加市场源'}</span>
        </Button>
      </div>
    </form>
  );
};
MarketSourceForm.displayName = 'MarketSourceForm';
