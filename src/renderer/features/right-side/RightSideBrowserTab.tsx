import * as React from 'react';
import {
  ArrowLeft, ArrowRight, ExternalLink, Globe, MessageSquareQuote, Monitor,
  RotateCw, ShieldAlert, Smartphone, Wrench,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  BROWSER_LOCAL_URL_PRESETS,
  formatBrowserIssuesForQuote,
  useBrowserStore,
} from '@/stores/browser.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { validateBrowserInputUrl } from './browser/browserHelpers';
import { getNativeBrowserBridge } from './browser/browserSurface';
import { useBrowserOcclusion } from './browser/useBrowserOcclusion';
import { useWebBrowserHistory } from './browser/useWebBrowserHistory';

const recoveryButton = 'rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring';

/**
 * 右侧紧凑浏览器标签页，按运行时挂载原生 Chromium 或隔离的 Web 预览。
 *
 * @remarks 上下分栏各自维护地址、导航状态和视口预设。
 */
export const RightSideBrowserTab: React.FC<{ paneIdx: 0 | 1 }> = ({ paneIdx }) => {
  const paneKey = paneIdx === 0 ? 'pane-0' : 'pane-1';
  const { url, inputValue, preset, navState, snapshotDataUrl } = useBrowserStore((s) => s.byPane[paneKey]);
  const detectedLocalUrls = useBrowserStore((s) => s.detectedLocalUrls);
  const bridge = getNativeBrowserBridge();
  const { hostRef, isOccluded, viewport } = useBrowserOcclusion(paneIdx, bridge);
  const webHistory = useWebBrowserHistory(bridge ? '' : url, (target) => {
    useBrowserStore.getState().setPaneUrl(paneKey, target);
  });
  // 宿主同源文档须使用不透明源，避免脚本取得 iframe 元素后移除沙箱。
  const sameOrigin = Boolean(!bridge && url && typeof window !== 'undefined'
    && new URL(url).origin === window.location.origin);
  const [loadedFrame, setLoadedFrame] = React.useState<string>();
  const issueCount = (navState?.recentConsoleErrors.length ?? 0) + Number(Boolean(navState?.lastError));
  const isLoading = bridge ? navState?.isLoading : Boolean(url) && loadedFrame !== webHistory.frameKey;

  function runNative(operation: () => Promise<void>) {
    void operation().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      useUiStore.getState().pushToast(`浏览器操作失败：${message}`, 'error');
    });
  }

  function reload() {
    if (bridge && navState?.lastError) {
      useBrowserStore.getState().setPaneUrl(paneKey, url);
    } else if (bridge) {
      runNative(() => bridge.reload(paneKey));
    } else {
      webHistory.reload();
    }
  }

  function submit(raw: string) {
    const result = validateBrowserInputUrl(raw);
    if (!result.ok) {
      useUiStore.getState().pushToast(result.error, 'error');
      return;
    }
    const store = useBrowserStore.getState();
    store.setPaneUrl(paneKey, result.url);
    store.recordDetectedLocalUrl(result.url);
    if (!bridge && result.url === url) webHistory.reload();
  }

  function quoteIssues() {
    if (!url || !navState || !issueCount) return;
    const quote = formatBrowserIssuesForQuote(url, navState.recentConsoleErrors, navState.lastError);
    const workspace = useWorkspaceStore.getState();
    const existing = workspace.composerQuotes.find((item) =>
      item.filePath === quote.filePath && item.kind === quote.kind && item.label === quote.label);
    if (existing && existing.snippet !== quote.snippet) workspace.removeComposerQuote(existing.id);
    workspace.enqueueComposerQuote(quote);
    useUiStore.getState().pushToast('页面报错已加入对话输入框');
  }

  const externalLabel = bridge ? '在外部窗口打开' : '在新标签页打开';

  return (
    <div
      data-slot="right-side-browser-tab"
      data-browser-occluded={isOccluded}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <form
        className="flex h-10 shrink-0 items-center gap-0.5 border-b border-border bg-muted/35 px-1.5 sm:gap-1 sm:px-2"
        onSubmit={(event) => { event.preventDefault(); submit(inputValue); }}
      >
        <BrowserButton
          label="后退"
          disabled={bridge ? !navState?.canGoBack : !webHistory.canGoBack}
          onClick={() => bridge ? runNative(() => bridge.goBack(paneKey)) : webHistory.goBack()}
        >
          <ArrowLeft />
        </BrowserButton>
        <BrowserButton
          label="前进"
          disabled={bridge ? !navState?.canGoForward : !webHistory.canGoForward}
          onClick={() => bridge ? runNative(() => bridge.goForward(paneKey)) : webHistory.goForward()}
        >
          <ArrowRight />
        </BrowserButton>
        <BrowserButton label={isLoading ? '正在加载 · 刷新' : '刷新'} disabled={!url} onClick={reload}>
          <RotateCw className={isLoading ? 'motion-safe:animate-spin' : undefined} />
        </BrowserButton>
        <input
          aria-label="浏览器地址"
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          placeholder="输入预览地址"
          value={inputValue}
          onChange={(event) => useBrowserStore.getState().setInputValue(paneKey, event.target.value)}
          className="h-7 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 font-mono text-[11px] text-foreground outline-none focus:border-primary"
        />
        <BrowserButton
          label={preset === 'fill' ? '切换至手机视口（390×844）' : '切换至自适应视口'}
          pressed={preset === 'mobile_390'}
          onClick={() => useBrowserStore.getState().setPreset(paneKey, preset === 'fill' ? 'mobile_390' : 'fill')}
        >
          {preset === 'fill' ? <Monitor /> : <Smartphone />}
        </BrowserButton>
        <span title={bridge ? undefined : 'Web 预览无法打开 Chromium DevTools'}>
          <BrowserButton
            label={bridge ? '打开 Chromium DevTools' : 'Web 预览无法打开 Chromium DevTools'}
            disabled={!bridge || !url}
            onClick={() => bridge && runNative(() => bridge.openDevTools(paneKey))}
          >
            <Wrench />
          </BrowserButton>
        </span>
        <BrowserButton
          label={externalLabel}
          disabled={!url}
          onClick={() => {
            const target = validateBrowserInputUrl(url);
            if (target.ok) window.open(target.url, '_blank', 'noopener,noreferrer');
          }}
        >
          <ExternalLink />
        </BrowserButton>
        <BrowserButton
          label={issueCount ? `引用页面报错到对话（${issueCount} 条）` : '引用页面报错到对话'}
          disabled={!issueCount || !url}
          className={issueCount ? 'text-destructive' : undefined}
          onClick={quoteIssues}
        >
          <MessageSquareQuote />
          {issueCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 min-w-3 rounded-full bg-destructive px-0.5 text-center text-[8px] leading-3 text-white">
              {issueCount}
            </span>
          )}
        </BrowserButton>
      </form>

      {!bridge && url && (
        <p className="shrink-0 border-b border-border px-2.5 py-1 text-[10.5px] text-muted-foreground">
          若 X-Frame-Options 或 CSP 阻止嵌入，可在新标签页打开。
        </p>
      )}

      <div className="flex min-h-0 flex-1 px-1.5 pb-2 pt-1">
        <div
          ref={hostRef}
          data-slot="browser-viewport-host"
          className={cn(
            'relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-xl bg-background',
            preset === 'mobile_390' && 'bg-muted/40',
          )}
        >
          {!url ? (
            <BrowserEmptyState urls={detectedLocalUrls} onSelect={submit} />
          ) : bridge ? (
            <>
              {snapshotDataUrl && (
                <img
                  data-slot="browser-frozen-snapshot"
                  src={snapshotDataUrl}
                  alt="浏览器预览已冻结"
                  draggable={false}
                  className="pointer-events-none block bg-background object-fill"
                  style={viewport}
                />
              )}
              {navState?.lastError && (
                <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-auto bg-background p-4 text-center">
                  <ShieldAlert className="size-5 shrink-0 text-destructive" aria-hidden="true" />
                  <p className="text-[13px] font-medium">{navState.lastError.includes('ERR_CONNECTION_REFUSED') ? '目标本地服务未响应' : '页面加载失败'}</p>
                  <p className="max-w-full break-all font-mono text-[11px] text-muted-foreground">{navState.lastError}</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button type="button" className={recoveryButton} onClick={() => useUiStore.getState().openModuleInPane(paneIdx, 'terminal')}>切至终端查看</button>
                    <button type="button" className={recoveryButton} onClick={reload}>重试</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <iframe
              key={webHistory.frameKey}
              data-slot="browser-web-iframe"
              title="浏览器页面预览"
              src={url}
              sandbox={sameOrigin
                ? 'allow-scripts allow-forms allow-popups'
                : 'allow-scripts allow-forms allow-popups allow-same-origin'}
              referrerPolicy="no-referrer"
              onLoad={() => setLoadedFrame(webHistory.frameKey)}
              className={cn('block border-0 bg-background', preset === 'mobile_390' && 'rounded-xl shadow-sm')}
              style={viewport ?? { width: '100%', height: '100%' }}
            />
          )}
        </div>
      </div>
    </div>
  );
};

RightSideBrowserTab.displayName = 'RightSideBrowserTab';

interface BrowserButtonProps extends Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className' | 'disabled' | 'onClick'> {
  label: string;
  pressed?: boolean;
}

function BrowserButton({ label, disabled, pressed, children, className, onClick }: BrowserButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'relative flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 [&>svg]:size-3.5',
        pressed && 'bg-accent text-primary',
        className,
      )}
    >
      {children}
    </button>
  );
}

function BrowserEmptyState({ urls, onSelect }: { urls: readonly string[]; onSelect: (url: string) => void }) {
  const choices = [...new Set([...urls, ...BROWSER_LOCAL_URL_PRESETS])];
  return (
    <div className="max-h-full w-full max-w-sm overflow-auto px-4 py-4 text-center">
      <Globe className="mx-auto mb-2 size-7 text-primary/65" aria-hidden="true" />
      <p className="text-[13px] font-medium">预览开发页面</p>
      <p className="mt-1 text-[11px] text-muted-foreground">输入地址，或选择本地开发服务。</p>
      <div className="mt-3 flex flex-wrap justify-center gap-1.5">
        {choices.map((url) => (
          <button
            key={url}
            type="button"
            title={url}
            onClick={() => onSelect(url)}
            className="max-w-full truncate rounded-full border border-border bg-muted/40 px-2 py-1 font-mono text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {url.replace(/^http:\/\//, '').replace(/\/$/, '')}
          </button>
        ))}
      </div>
    </div>
  );
}
