/**
 * `[Renderer]` VerdorHub 已登录管理视图分区二：`vhub_` 设备接入令牌签发与吊销面板。
 */

import * as React from 'react';
import { Ban, Check, Copy, KeyRound, Plus, RefreshCw, Terminal } from 'lucide-react';
import type {
  HubCreateRelayTokenResult,
  HubRelayTokenInfo,
} from '@shared/contracts/desktop-api';
import { AsyncActionButton } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  buildDaemonHubConfigSnippet,
  copyHubText,
  formatHubErrorMessage,
  formatHubTimestamp,
} from './hub-passkey-browser';

// ==============================
// 导出属性契约与有效期选项常量
// ==============================

/**
 * {@link HubTokensPanel} 组件输入属性。
 */
export interface HubTokensPanelProps {
  /** 当前已登录的 VerdorHub 归一化地址（用于生成配置示例片段）。 */
  readonly hubUrl: string;
  /** 当前账号名下的脱敏中继令牌列表。 */
  readonly tokens: readonly HubRelayTokenInfo[];
  /** 是否正在加载或刷新令牌列表。 */
  readonly loading: boolean;
  /** 刷新令牌列表回调。 */
  readonly onRefresh: () => Promise<void> | void;
  /** 创建新接入令牌回调（返回含一次性明文的结果）。 */
  readonly onCreateToken: (
    label: string,
    expiresInSec?: number,
  ) => Promise<HubCreateRelayTokenResult>;
  /** 吊销指定令牌回调。 */
  readonly onRevokeToken: (tokenId: string) => Promise<void>;
}

const EXPIRY_PRESETS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly seconds: number | undefined;
}> = Object.freeze([
  { id: 'never', label: '长期有效', seconds: undefined },
  { id: '30d', label: '30 天', seconds: 30 * 86_400 },
  { id: '90d', label: '90 天', seconds: 90 * 86_400 },
  { id: '365d', label: '365 天', seconds: 365 * 86_400 },
]);

const INPUT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-background px-3 text-[13px] text-foreground select-text placeholder:text-muted-foreground/70 focus-visible:outline-none';

// ==============================
// 导出令牌管理面板组件
// ==============================

/**
 * `[Renderer]` VerdorHub 设备接入令牌（`vhub_`）创建、一次性展示与吊销管理面板。
 */
export const HubTokensPanel: React.FC<HubTokensPanelProps> = ({
  hubUrl,
  tokens,
  loading,
  onRefresh,
  onCreateToken,
  onRevokeToken,
}) => {
  const [label, setLabel] = React.useState('');
  const [expiryId, setExpiryId] = React.useState<string>('never');
  const [createdResult, setCreatedResult] = React.useState<HubCreateRelayTokenResult | null>(null);
  const [copiedToken, setCopiedToken] = React.useState(false);
  const [copiedSnippet, setCopiedSnippet] = React.useState(false);
  const [pendingRevokeId, setPendingRevokeId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const selectedExpiry = React.useMemo(
    () => EXPIRY_PRESETS.find((item) => item.id === expiryId) ?? EXPIRY_PRESETS[0],
    [expiryId],
  );

  const handleCreate = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setError(null);
    const trimmed = label.trim();
    if (!trimmed) {
      setError('请为新令牌填写便于识别的设备或用途备注。');
      return;
    }
    try {
      const result = await onCreateToken(trimmed, selectedExpiry.seconds);
      setCreatedResult(result);
      setLabel('');
      setCopiedToken(false);
      setCopiedSnippet(false);
    } catch (err) {
      setError(formatHubErrorMessage(err, '创建设备接入令牌失败，请重试。'));
    }
  };

  const handleRevoke = async (tokenId: string) => {
    setError(null);
    try {
      await onRevokeToken(tokenId);
      setPendingRevokeId(null);
    } catch (err) {
      setError(formatHubErrorMessage(err, '吊销令牌失败，请重试。'));
    }
  };

  const snippet = createdResult
    ? buildDaemonHubConfigSnippet(hubUrl, createdResult.plaintextToken)
    : '';

  return (
    <section data-slot="hub-tokens-panel" className="space-y-4 select-none">
      {/* 标题与刷新 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-[15px] font-semibold text-foreground">设备接入令牌</h2>
          <p className="text-[12px] text-muted-foreground">
            为每台需要远程访问的电脑签发独立接入令牌，随时可单独吊销并立即踢下线。
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-slot="hub-tokens-refresh-btn"
          disabled={loading}
          onClick={() => void onRefresh()}
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} strokeWidth={1.75} />
          <span>刷新列表</span>
        </Button>
      </div>

      {/* 创建令牌表单 */}
      <form
        onSubmit={(e) => void handleCreate(e)}
        data-slot="hub-token-create-form"
        className="space-y-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex items-center gap-2 text-[13.5px] font-medium text-foreground">
          <Plus className="size-4 text-primary" strokeWidth={1.75} />
          <span>创建新的设备接入令牌</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="space-y-1.5">
            <label
              htmlFor="hub-token-label-input"
              className="text-[12px] font-medium text-muted-foreground"
            >
              令牌备注名称
            </label>
            <input
              id="hub-token-label-input"
              type="text"
              data-slot="hub-token-label-input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="例如：办公室 Mac Studio"
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-[12px] font-medium text-muted-foreground">有效期</span>
            <div
              role="radiogroup"
              aria-label="令牌有效期"
              className="inline-flex rounded-md border border-border bg-muted/50 p-0.5"
            >
              {EXPIRY_PRESETS.map((preset) => {
                const active = preset.id === expiryId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setExpiryId(preset.id)}
                    className={cn(
                      'rounded-sm px-2.5 py-1 text-[12px] tx-fast cursor-pointer',
                      active
                        ? 'bg-card font-medium text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            data-slot="hub-tokens-error"
            className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
          >
            {error}
          </div>
        ) : null}

        <div className="flex justify-end">
          <AsyncActionButton
            type="submit"
            variant="default"
            size="sm"
            data-slot="hub-token-create-btn"
            loadingText="正在生成令牌…"
            onClick={() => handleCreate()}
          >
            <KeyRound className="size-3.5" strokeWidth={1.75} />
            <span>创建接入令牌</span>
          </AsyncActionButton>
        </div>
      </form>

      {/* 新签发令牌一次性明文展示卡片 */}
      {createdResult ? (
        <div
          data-slot="hub-token-created-reveal"
          className="space-y-3 rounded-xl border border-primary/45 bg-primary/6 p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Badge variant="default">已创建：{createdResult.token.label}</Badge>
                <Badge variant="amber">明文仅展示一次</Badge>
              </div>
              <p className="text-[12px] text-muted-foreground">
                请立即复制完整接入令牌并配置到目标电脑，收起后将无法再次查看明文。
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setCreatedResult(null)}
            >
              我已保存，收起
            </Button>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
            <code
              data-slot="hub-token-plaintext"
              className="select-text break-all font-mono text-[12.5px] font-medium text-foreground"
            >
              {createdResult.plaintextToken}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="hub-token-copy-btn"
              onClick={async () => {
                const ok = await copyHubText(createdResult.plaintextToken);
                if (ok) {
                  setCopiedToken(true);
                  window.setTimeout(() => setCopiedToken(false), 1800);
                }
              }}
            >
              {copiedToken ? (
                <>
                  <Check className="size-3.5 text-primary" strokeWidth={2} />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="size-3.5" strokeWidth={1.75} />
                  <span>复制令牌</span>
                </>
              )}
            </Button>
          </div>

          {/* 宿主机配置片段示例 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <Terminal className="size-3.5 text-primary" strokeWidth={1.75} />
                <span>目标电脑配置示例</span>
              </span>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyHubText(snippet);
                  if (ok) {
                    setCopiedSnippet(true);
                    window.setTimeout(() => setCopiedSnippet(false), 1800);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                {copiedSnippet ? (
                  <>
                    <Check className="size-3 text-primary" strokeWidth={2} />
                    <span>已复制示例</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3" strokeWidth={1.75} />
                    <span>复制配置片段</span>
                  </>
                )}
              </button>
            </div>
            <pre
              data-slot="hub-token-config-snippet"
              className="select-text overflow-x-auto rounded-lg border border-border bg-background/90 p-3 font-mono text-[11.5px] leading-relaxed text-foreground"
            >
              {snippet}
            </pre>
          </div>
        </div>
      ) : null}

      {/* 已有令牌列表 */}
      <div className="space-y-2">
        <div className="text-[12px] font-medium text-muted-foreground">
          已签发令牌（{tokens.length}）
        </div>

        {tokens.length === 0 ? (
          <div
            data-slot="hub-tokens-empty"
            className="rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center text-[12.5px] text-muted-foreground"
          >
            尚未创建任何设备接入令牌，请在上方填写备注后生成。
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {tokens.map((token) => {
              const isRevoked = token.revokedAtMs > 0;
              const isExpired =
                !isRevoked && token.expiresAtMs > 0 && token.expiresAtMs <= Date.now();
              const confirmingRevoke = pendingRevokeId === token.tokenId;

              return (
                <div
                  key={token.tokenId}
                  data-slot={`hub-token-row-${token.tokenId}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13.5px] font-medium text-foreground">
                        {token.label || '未命名令牌'}
                      </span>
                      <code className="select-text rounded-xs border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11.5px] text-muted-foreground">
                        {token.tokenPrefix}
                      </code>
                      {isRevoked ? (
                        <Badge variant="destructive">已吊销</Badge>
                      ) : isExpired ? (
                        <Badge variant="amber">已过期</Badge>
                      ) : (
                        <Badge variant="default">生效中</Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[11.5px] text-muted-foreground tabular">
                      <span>创建于 {formatHubTimestamp(token.createdAtMs)}</span>
                      <span>最近使用：{formatHubTimestamp(token.lastUsedAtMs, '尚未使用')}</span>
                      {token.expiresAtMs > 0 ? (
                        <span>到期：{formatHubTimestamp(token.expiresAtMs)}</span>
                      ) : (
                        <span>长期有效</span>
                      )}
                    </div>
                  </div>

                  {!isRevoked ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {confirmingRevoke ? (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setPendingRevokeId(null)}
                          >
                            取消
                          </Button>
                          <AsyncActionButton
                            variant="destructive"
                            size="sm"
                            data-slot={`hub-token-revoke-confirm-${token.tokenId}`}
                            loadingText="吊销中…"
                            onClick={() => handleRevoke(token.tokenId)}
                          >
                            确认吊销
                          </AsyncActionButton>
                        </>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-slot={`hub-token-revoke-btn-${token.tokenId}`}
                          onClick={() => setPendingRevokeId(token.tokenId)}
                        >
                          <Ban className="size-3.5" strokeWidth={1.75} />
                          <span>吊销</span>
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
HubTokensPanel.displayName = 'HubTokensPanel';
