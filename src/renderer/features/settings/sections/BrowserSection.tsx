import * as React from 'react';
import { AppWindow, Pencil } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { notifyBrowserInternalCookiesChanged } from '@/app/Providers';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';
import { LinkPreviewMicroDemo } from '../components/LinkPreviewMicroDemo';
import {
  SettingsConditionalSubRow,
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSwitch,
} from '../components/SettingRow';

const DEFAULT_HOSTS = 'localhost, 127.0.0.1, ::1';

/** 只接受主机名或裸 IP，避免把端口、路径或用户信息误作信任范围。 */
function isHost(value: string): boolean {
  if (/[\s/?#@%\\[\]]/.test(value)) return false;
  try {
    const host = value.includes(':') ? `[${value}]` : value;
    return new URL(`https://${host}`).hostname.length > 0;
  } catch {
    return false;
  }
}

export function BrowserSection({ focusRowId }: { readonly focusRowId?: string | null }) {
  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const setWebPreviewEnabled = useUiStore((s) => s.setWebPreviewEnabled);
  const pushToast = useUiStore((s) => s.pushToast);

  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const isConnected = connectionStatus === 'connected';

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [summaryLoading, setSummaryLoading] = React.useState(false);
  const [allowInternalCookies, setAllowInternalCookies] = React.useState(false);
  const [browserSupported, setBrowserSupported] = React.useState(false);
  const [browserUseEnabled, setBrowserUseEnabled] = React.useState(true);
  const [enableFullCdpAccess, setEnableFullCdpAccess] = React.useState(false);
  const [allowedDomainsText, setAllowedDomainsText] = React.useState(DEFAULT_HOSTS);
  const [editing, setEditing] = React.useState(false);
  const [invalidHost, setInvalidHost] = React.useState(false);
  const editButtonRef = React.useRef<HTMLButtonElement>(null);
  const [browserSaving, setBrowserSaving] = React.useState(false);
  const platformCaps = getPlatformCapabilities();
  const canEmbedNativeBrowser = platformCaps.canEmbedNativeBrowser;
  const requestGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);

  const fetchSummary = React.useCallback(async () => {
    if (!isConnected) {
      setSummary(null);
      setBrowserSupported(false);
      return;
    }
    const gen = ++requestGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    setSummaryLoading(true);
    try {
      const data = await getVerdorClient().getConfigSummary();
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
      setSummary(data);
      setBrowserSupported(typeof data.allowBrowserInternalCookies === 'boolean');
      setAllowInternalCookies(Boolean(data.allowBrowserInternalCookies));
      setBrowserUseEnabled(
        typeof data.browserUseEnabled === 'boolean' ? data.browserUseEnabled : true,
      );
      setEnableFullCdpAccess(Boolean(data.enableFullCdpAccess));
      setAllowedDomainsText(data.browserUseAllowedDomains?.hosts.join(', ') ?? DEFAULT_HOSTS);
    } catch {
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
      setBrowserSupported(false);
    } finally {
      if (requestGenRef.current === gen && activeNodeKeyRef.current === expectedNode) {
        setSummaryLoading(false);
      }
    }
  }, [isConnected]);

  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    requestGenRef.current += 1;
    setSummary(null);
    setBrowserSupported(false);
    setEditing(false);
    setBrowserSaving(false);
    setAllowInternalCookies(false);
    setBrowserUseEnabled(false);
    setEnableFullCdpAccess(false);
    void fetchSummary();
    return () => {
      requestGenRef.current += 1;
    };
  }, [fetchSummary, nodeKey]);

  const handleToggleInternalCookies = async (next: boolean) => {
    if (!isConnected || browserSaving) return;
    const generation = requestGenRef.current;
    const prev = allowInternalCookies;
    setAllowInternalCookies(next);
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({
        allowBrowserInternalCookies: next,
      });
      if (generation !== requestGenRef.current) return;
      const resolved = Boolean(updated.allowBrowserInternalCookies);
      setSummary(updated);
      setAllowInternalCookies(resolved);
      notifyBrowserInternalCookiesChanged(resolved);
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setAllowInternalCookies(prev);
      pushToast(
        `更新内置浏览器 Cookie 授权失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      );
    } finally {
      if (generation === requestGenRef.current) setBrowserSaving(false);
    }
  };

  const handleToggleBrowserUse = async (next: boolean) => {
    if (!isConnected || browserSaving) return;
    const generation = requestGenRef.current;
    const prev = browserUseEnabled;
    setBrowserUseEnabled(next);
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ browserUseEnabled: next });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setBrowserUseEnabled(
        typeof updated.browserUseEnabled === 'boolean' ? updated.browserUseEnabled : next,
      );
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setBrowserUseEnabled(prev);
      pushToast(`更新内置浏览器控制开关失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      if (generation === requestGenRef.current) setBrowserSaving(false);
    }
  };

  const handleToggleFullCdpAccess = async (next: boolean) => {
    if (!isConnected || browserSaving) return;
    const generation = requestGenRef.current;
    const prev = enableFullCdpAccess;
    setEnableFullCdpAccess(next);
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ enableFullCdpAccess: next });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setEnableFullCdpAccess(Boolean(updated.enableFullCdpAccess));
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setEnableFullCdpAccess(prev);
      pushToast(`更新高级调试开关失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      if (generation === requestGenRef.current) setBrowserSaving(false);
    }
  };

  const confirmedHosts = summary?.browserUseAllowedDomains?.hosts.join(', ') ?? DEFAULT_HOSTS;
  const closeEditor = React.useCallback(() => {
    setEditing(false);
    editButtonRef.current?.focus();
  }, []);

  useSettingsInnerEscape(editing, closeEditor);

  const handleSaveAllowedDomains = async () => {
    if (!canConfigureBrowserUse || !browserUseEnabled || browserSaving) return;
    const generation = requestGenRef.current;
    const domains = [...new Set(allowedDomainsText.split(/[\n,，]+/).map((item) => item.trim()).filter(Boolean))];
    if (!domains.every(isHost)) {
      setInvalidHost(true);
      return;
    }
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({
        browserUseAllowedDomains: domains,
      });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setAllowedDomainsText((updated.browserUseAllowedDomains?.hosts ?? domains).join(', '));
      closeEditor();
      pushToast('已保存受信任的主机', 'info');
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setAllowedDomainsText(confirmedHosts);
      pushToast(`保存信任域名失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      if (generation === requestGenRef.current) setBrowserSaving(false);
    }
  };

  const canConfigureBrowserUse =
    isConnected &&
    canEmbedNativeBrowser &&
    activeNodeKeyRef.current === nodeKey &&
    !summaryLoading &&
    summary !== null &&
    typeof summary.browserUseEnabled === 'boolean';

  // 搜索直接命中 Cookie 子行时强制展开以便用户一眼看到原因与引导
  const showCookieSubRow =
    webPreviewEnabled || focusRowId === 'settings-row-browser-internal-cookies';

  const accessEnabled = canConfigureBrowserUse && browserUseEnabled;
  const accessTarget = focusRowId === 'settings-row-browser-use-domains' ||
    focusRowId === 'settings-row-browser-debug';

  return (
    <div data-slot="settings-browser-section" className="flex flex-col gap-6">
      {canEmbedNativeBrowser && (
        <div
          data-slot="settings-browser-use-enabled-row"
          data-settings-row-id="settings-row-browser-use"
          className={cn(
            '-mx-3 flex min-h-[68px] items-center gap-4 rounded-lg p-3 tx-fast hover:bg-accent/40',
            focusRowId === 'settings-row-browser-use' && 'settings-row-focus-pulse',
          )}
        >
          <AppWindow className="mx-0.5 hidden size-9 shrink-0 text-foreground/85 md:block" strokeWidth={1.6} aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">允许智能体控制内置浏览器</h2>
            <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
              {!isConnected ? '连接设备后即可管理浏览器权限。'
                : summaryLoading ? '正在读取浏览器权限…'
                : !canConfigureBrowserUse ? '当前设备暂不支持浏览器控制。'
                : '点击页面即可接管当前标签页。'}
            </p>
          </div>
          <SettingsSwitch
            checked={accessEnabled}
            disabled={!canConfigureBrowserUse || browserSaving}
            onCheckedChange={(checked) => {
              setEditing(false);
              void handleToggleBrowserUse(checked);
            }}
            ariaLabel="允许智能体控制内置浏览器"
            dataSlot="settings-browser-use-enabled-switch"
          />
        </div>
      )}
      {canEmbedNativeBrowser && (accessEnabled || accessTarget) && (
        <>
          <SettingsSectionDivider />
          <SettingsGroupCard title="网站访问" dataSlot="settings-browser-use-domains">
          <SettingsRow
            rowId="settings-row-browser-use-domains"
            focused={focusRowId === 'settings-row-browser-use-domains'}
            title="受信任的主机"
            description={accessEnabled ? '访问列表以外的网站时，会先征求你的同意。' : '请先开启浏览器控制。'}
          >
            <button
              ref={editButtonRef}
              type="button"
              aria-label="编辑受信任的主机"
              aria-expanded={editing}
              disabled={!accessEnabled || browserSaving}
              onClick={() => {
                setAllowedDomainsText(confirmedHosts);
                setInvalidHost(false);
                setEditing(!editing);
              }}
              className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md border border-transparent px-2 py-1.5 text-muted-foreground tx-fast hover:border-border/70 hover:bg-accent/60 hover:text-foreground disabled:opacity-50"
            >
              <span className="max-w-[min(19vw,240px)] truncate font-mono text-xs">{confirmedHosts || '无'}</span>
              <Pencil className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
            </button>
          </SettingsRow>
          {editing && accessEnabled && (
            <form
              data-settings-inner-escape="true"
              className="my-2 flex flex-wrap items-center gap-2 rounded-lg border border-border/65 bg-secondary/35 p-3 text-[13px]"
              onSubmit={(event) => {
                event.preventDefault();
                void handleSaveAllowedDomains();
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
                event.stopPropagation();
                event.preventDefault();
                closeEditor();
              }}
            >
              <input
                autoFocus
                aria-label="主机列表"
                aria-invalid={invalidHost}
                placeholder="用逗号分隔多个主机"
                value={allowedDomainsText}
                onChange={(event) => {
                  setAllowedDomainsText(event.target.value);
                  setInvalidHost(false);
                }}
                disabled={browserSaving}
                data-slot="settings-browser-use-domains-input"
                className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-[12.5px] text-foreground select-text tx-fast focus:border-primary/65 focus:outline-none aria-invalid:border-destructive"
              />
              <button
                type="button"
                className="h-8 cursor-pointer rounded-md border border-input bg-background/80 px-2.5 text-[12.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                onClick={closeEditor}
              >
                取消
              </button>
              <button
                type="submit"
                disabled={browserSaving}
                className="h-8 cursor-pointer rounded-md bg-primary px-3 text-[12.5px] font-medium text-primary-foreground tx-fast hover:opacity-90 disabled:opacity-50"
                data-slot="settings-browser-use-domains-save"
              >
                保存
              </button>
              {invalidHost && <p role="alert" className="w-full text-[12px] text-destructive">请只填写主机名或 IP 地址。</p>}
            </form>
          )}
          <SettingsRow
            title="高级调试"
            rowId="settings-row-browser-debug"
            focused={focusRowId === 'settings-row-browser-debug'}
            description={accessEnabled ? '每次检查页面布局和样式前，都需要你确认。' : '请先开启浏览器控制。'}
          >
            <SettingsSwitch
              checked={enableFullCdpAccess}
              disabled={!accessEnabled || browserSaving}
              onCheckedChange={(checked) => void handleToggleFullCdpAccess(checked)}
              ariaLabel="高级调试"
              dataSlot="settings-browser-use-full-cdp-switch"
            />
          </SettingsRow>
          </SettingsGroupCard>
        </>
      )}
      {canEmbedNativeBrowser && <SettingsSectionDivider />}
      <SettingsGroupCard title="链接预览" dataSlot="settings-browser-preview-card">
        <SettingsRow
          rowId="settings-row-web-preview"
          focused={focusRowId === 'settings-row-web-preview'}
          dataSlot="settings-web-preview"
          title="自动预览公网链接"
          description="在本机显示对话中链接的网页摘要。"
        >
          <SettingsSwitch
            checked={webPreviewEnabled}
            onCheckedChange={setWebPreviewEnabled}
            ariaLabel="公网链接自动预览"
            dataSlot="settings-web-preview-switch"
          />
        </SettingsRow>

        {/* 渐进披露子行：开启公网链接自动预览后展开 Cookie 授权开关 */}
        <SettingsConditionalSubRow
          open={showCookieSubRow}
          rowId="settings-row-browser-internal-cookies"
          focused={focusRowId === 'settings-row-browser-internal-cookies'}
          dataSlot="settings-browser-internal-cookies"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-medium leading-5 text-foreground">
                允许使用内置浏览器 Cookie
              </div>
              <div className="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
                {!isConnected || !browserSupported
                  ? '当前设备服务暂不支持此项，连接新版服务后即可开启'
                  : !webPreviewEnabled
                    ? '需先开启上方「公网链接自动预览」后生效；跨站跳转自动清除凭据'
                    : '仅在同一网站内使用登录状态，跨站跳转时移除凭据。'}
              </div>
            </div>
            <SettingsSwitch
              checked={allowInternalCookies}
              disabled={!isConnected || !browserSupported || !webPreviewEnabled || browserSaving}
              onCheckedChange={(checked) => void handleToggleInternalCookies(checked)}
              ariaLabel="允许使用内置浏览器 Cookie"
              dataSlot="settings-browser-internal-cookies-switch"
            />
          </div>
        </SettingsConditionalSubRow>

        <LinkPreviewMicroDemo
          webPreviewEnabled={webPreviewEnabled}
          allowInternalCookies={allowInternalCookies && browserSupported && isConnected}
          className="mt-2"
        />
      </SettingsGroupCard>
    </div>
  );
}