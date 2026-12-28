/**
 * `[Renderer]` 设置中心「浏览器」设备专属一级分区（链接自动预览、内置浏览器 Cookie 复用、Browser Use 受控白名单与调试，对应 `design/0007`、`design/0013`、`design/0061`、`design/0090`）。
 */

import * as React from 'react';
import { AppWindow, Pencil } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { notifyBrowserInternalCookiesChanged } from '@/app/Providers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';
import { LinkPreviewMicroDemo } from '../components/LinkPreviewMicroDemo';
import {
  SettingsConditionalSubRow,
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSwitch,
} from '../components/SettingRow';

// ==============================
// 私有域名常量与主机校验辅助
// ==============================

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

// ==============================
// 导出浏览器设置分区组件
// ==============================

/**
 * `[Renderer]` 设置中心「浏览器」一级分区，承载客户端本地公网链接预览与设备端 Browser Use 域白名单配置。
 *
 * @param props - 包含跨分组搜索聚焦定位行标识 `focusRowId` 的属性对象
 */
export function BrowserSection({ focusRowId }: { readonly focusRowId?: string | null }) {
  const { t } = useAppTranslation('settings');
  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const setWebPreviewEnabled = useUiStore((s) => s.setWebPreviewEnabled);
  const pushToast = useUiStore((s) => s.pushToast);

  const { targetNodeId, isConnected, nodeKey } = useSettingsTargetDevice();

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
  const targetNodeIdRef = React.useRef(targetNodeId);
  targetNodeIdRef.current = targetNodeId;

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
      const data = await getSettingsScopedClient(targetNodeIdRef.current).getConfigSummary();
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
      const updated = await getSettingsScopedClient(targetNodeIdRef.current).updateSettings({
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
        t('sections.browser.toasts.cookiesFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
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
      const updated = await getSettingsScopedClient(targetNodeIdRef.current).updateSettings({
        browserUseEnabled: next,
      });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setBrowserUseEnabled(
        typeof updated.browserUseEnabled === 'boolean' ? updated.browserUseEnabled : next,
      );
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setBrowserUseEnabled(prev);
      pushToast(
        t('sections.browser.toasts.browserUseFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
        'error',
      );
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
      const updated = await getSettingsScopedClient(targetNodeIdRef.current).updateSettings({
        enableFullCdpAccess: next,
      });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setEnableFullCdpAccess(Boolean(updated.enableFullCdpAccess));
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setEnableFullCdpAccess(prev);
      pushToast(
        t('sections.browser.toasts.fullCdpFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
        'error',
      );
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
      const updated = await getSettingsScopedClient(targetNodeIdRef.current).updateSettings({
        browserUseAllowedDomains: domains,
      });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setAllowedDomainsText((updated.browserUseAllowedDomains?.hosts ?? domains).join(', '));
      closeEditor();
      pushToast(t('sections.browser.toasts.domainsSaved'), 'info');
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setAllowedDomainsText(confirmedHosts);
      pushToast(
        t('sections.browser.toasts.domainsSaveFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
        'error',
      );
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
            <h2 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
              {t('sections.browser.heroTitle')}
            </h2>
            <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
              {!isConnected
                ? t('sections.browser.heroNotConnected')
                : summaryLoading
                  ? t('sections.browser.heroLoading')
                  : !canConfigureBrowserUse
                    ? t('sections.browser.heroUnsupported')
                    : t('sections.browser.heroHint')}
            </p>
          </div>
          <SettingsSwitch
            checked={accessEnabled}
            disabled={!canConfigureBrowserUse || browserSaving}
            onCheckedChange={(checked) => {
              setEditing(false);
              void handleToggleBrowserUse(checked);
            }}
            ariaLabel={t('sections.browser.heroAriaLabel')}
            dataSlot="settings-browser-use-enabled-switch"
          />
        </div>
      )}
      {canEmbedNativeBrowser && (accessEnabled || accessTarget) && (
        <>
          <SettingsSectionDivider />
          <SettingsGroupCard title={t('sections.browser.websiteAccessTitle')} dataSlot="settings-browser-use-domains">
          <SettingsRow
            rowId="settings-row-browser-use-domains"
            focused={focusRowId === 'settings-row-browser-use-domains'}
            title={t('sections.browser.trustedHostsTitle')}
            description={
              accessEnabled
                ? t('sections.browser.trustedHostsDescriptionEnabled')
                : t('sections.browser.trustedHostsDescriptionDisabled')
            }
          >
            <button
              ref={editButtonRef}
              type="button"
              aria-label={t('sections.browser.editTrustedHostsAriaLabel')}
              aria-expanded={editing}
              disabled={!accessEnabled || browserSaving}
              onClick={() => {
                setAllowedDomainsText(confirmedHosts);
                setInvalidHost(false);
                setEditing(!editing);
              }}
              className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md border border-transparent px-2 py-1.5 text-muted-foreground tx-fast hover:border-border/70 hover:bg-accent/60 hover:text-foreground disabled:opacity-50"
            >
              <span className="max-w-[min(19vw,240px)] truncate font-mono text-xs">
                {confirmedHosts || t('sections.browser.trustedHostsEmpty')}
              </span>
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
                aria-label={t('sections.browser.hostsListAriaLabel')}
                aria-invalid={invalidHost}
                placeholder={t('sections.browser.hostsListPlaceholder')}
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
                {t('sections.browser.cancel')}
              </button>
              <button
                type="submit"
                disabled={browserSaving}
                className="h-8 cursor-pointer rounded-md bg-primary px-3 text-[12.5px] font-medium text-primary-foreground tx-fast hover:opacity-90 disabled:opacity-50"
                data-slot="settings-browser-use-domains-save"
              >
                {t('sections.browser.save')}
              </button>
              {invalidHost && (
                <p role="alert" className="w-full text-[12px] text-destructive">
                  {t('sections.browser.invalidHostError')}
                </p>
              )}
            </form>
          )}
          <SettingsRow
            title={t('sections.browser.advancedDebugTitle')}
            rowId="settings-row-browser-debug"
            focused={focusRowId === 'settings-row-browser-debug'}
            description={
              accessEnabled
                ? t('sections.browser.advancedDebugDescriptionEnabled')
                : t('sections.browser.advancedDebugDescriptionDisabled')
            }
          >
            <SettingsSwitch
              checked={enableFullCdpAccess}
              disabled={!accessEnabled || browserSaving}
              onCheckedChange={(checked) => void handleToggleFullCdpAccess(checked)}
              ariaLabel={t('sections.browser.advancedDebugAriaLabel')}
              dataSlot="settings-browser-use-full-cdp-switch"
            />
          </SettingsRow>
          </SettingsGroupCard>
        </>
      )}
      {canEmbedNativeBrowser && <SettingsSectionDivider />}
      <SettingsGroupCard title={t('sections.browser.linkPreviewTitle')} dataSlot="settings-browser-preview-card">
        <SettingsRow
          rowId="settings-row-web-preview"
          focused={focusRowId === 'settings-row-web-preview'}
          dataSlot="settings-web-preview"
          title={t('sections.browser.autoPreviewTitle')}
          description={t('sections.browser.autoPreviewDescription')}
        >
          <SettingsSwitch
            checked={webPreviewEnabled}
            onCheckedChange={setWebPreviewEnabled}
            ariaLabel={t('sections.browser.autoPreviewAriaLabel')}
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
                {t('sections.browser.internalCookiesTitle')}
              </div>
              <div className="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
                {!isConnected || !browserSupported
                  ? t('sections.browser.internalCookiesUnsupported')
                  : !webPreviewEnabled
                    ? t('sections.browser.internalCookiesRequiresPreview')
                    : t('sections.browser.internalCookiesDescription')}
              </div>
            </div>
            <SettingsSwitch
              checked={allowInternalCookies}
              disabled={!isConnected || !browserSupported || !webPreviewEnabled || browserSaving}
              onCheckedChange={(checked) => void handleToggleInternalCookies(checked)}
              ariaLabel={t('sections.browser.internalCookiesAriaLabel')}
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