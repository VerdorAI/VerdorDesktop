/**
 * `[Renderer]` 远端直连节点配置表单子视图（`RemoteNodeCard` 内部拆分，仅随内存会话持有瞬态凭据）。
 */

import { Globe, Lock, ShieldCheck, Terminal } from 'lucide-react';
import { AsyncActionButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  REMOTE_INPUT_CLASS,
  TRANSPORT_LABEL,
  type DirectRemoteTab,
  type RemoteNodeFormValues,
} from './remoteNodeConfig';

// ==============================
// 导出属性契约与远端配置表单组件
// ==============================

/**
 * {@link RemoteNodeForms} 组件的输入属性。
 *
 * @internal
 */
export interface RemoteNodeFormsProps {
  /** 当前平台运行态允许展示的传输协议选项卡列表。 */
  availableTabs: readonly DirectRemoteTab[];
  /** 当前选中的传输协议。 */
  transport: DirectRemoteTab;
  /** 切换传输协议页签时触发的回调（同时清理表单报错）。 */
  onTransportChange: (tab: DirectRemoteTab) => void;
  /** 表单各字段的当前受控值快照。 */
  values: RemoteNodeFormValues;
  /** 更新指定表单字段值的回调。 */
  onFieldChange: <K extends keyof RemoteNodeFormValues>(
    field: K,
    value: RemoteNodeFormValues[K],
  ) => void;
  /** 表单校验或连接握手报错信息；无错误时为 `null`。 */
  formError: string | null;
  /** 清空所有输入字段并重置表单错误的回调。 */
  onReset: () => void;
  /** 点击「仅保存配置」时触发的异步处理函数（剥离内存 Bearer Token）。 */
  onSaveOnly: () => Promise<void>;
  /** 点击「保存并连接」时触发的异步处理函数。 */
  onConnectSubmit: () => Promise<void>;
}

/**
 * `[Renderer]` 新建与编辑直连远端节点（HTTPS / Direct TLS / SSH 隧道）的受控表单面板。
 *
 * @remarks
 * 按 `transport` 动态切换专属输入项：`direct_tcp` 强制突出服务端叶子证书 SHA-256 指纹钉扎字段，
 * 所有含认证令牌的场景均在界面明确告知凭据仅内存会话持有而不持久化。
 *
 * @param props - 组件属性，参见 {@link RemoteNodeFormsProps}
 * @returns 远端配置表单节点
 * @internal
 */
export function RemoteNodeForms({
  availableTabs,
  transport,
  onTransportChange,
  values,
  onFieldChange,
  formError,
  onReset,
  onSaveOnly,
  onConnectSubmit,
}: RemoteNodeFormsProps) {
  const { t } = useAppTranslation('nav');
  return (
    <div className="mt-4 space-y-3.5 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          role="tablist"
          ariaLabel={t('connection.remote.tabGroupAria')}
          value={transport}
          onChange={onTransportChange}
          className="bg-muted"
          itemClassName="text-[12.5px]"
          options={availableTabs.map((tab) => ({
            value: tab,
            dataSlot: `remote-tab-${tab}`,
            label: (
              <>
                {tab === 'connect_https' ? (
                  <Globe className="size-3.5" strokeWidth={1.75} />
                ) : tab === 'direct_tcp' ? (
                  <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                ) : (
                  <Terminal className="size-3.5" strokeWidth={1.75} />
                )}
                <span>{TRANSPORT_LABEL[tab]}</span>
              </>
            ),
          }))}
        />
        <span className="text-[11.5px] text-muted-foreground">
          {t('connection.remote.credentialsMemoryOnly')}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-[12px] font-medium text-muted-foreground">
            {t('connection.remote.nodeNameLabel')}
          </label>
          <input
            type="text"
            value={values.profileName}
            onChange={(e) => onFieldChange('profileName', e.target.value)}
            placeholder={t('connection.remote.nodeNamePlaceholder')}
            className={REMOTE_INPUT_CLASS}
          />
        </div>

        {transport === 'connect_https' ? (
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted-foreground">
              {t('connection.remote.httpsAddressLabel')}
            </label>
            <input
              type="url"
              value={values.address}
              onChange={(e) => onFieldChange('address', e.target.value)}
              placeholder="https://daemon.example.com:7443"
              className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12.5px]')}
            />
          </div>
        ) : null}

        {transport === 'direct_tcp' ? (
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted-foreground">
              {t('connection.remote.tlsAddressLabel')}
            </label>
            <input
              type="text"
              value={values.address}
              onChange={(e) => onFieldChange('address', e.target.value)}
              placeholder="100.64.0.2:7443"
              className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12.5px]')}
            />
          </div>
        ) : null}

        {transport === 'ssh_tunnel' ? (
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted-foreground">
              {t('connection.remote.sshTargetLabel')}
            </label>
            <input
              type="text"
              value={values.sshTarget}
              onChange={(e) => onFieldChange('sshTarget', e.target.value)}
              placeholder="dev@gpu-workstation"
              className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12.5px]')}
            />
          </div>
        ) : null}
      </div>

      {transport === 'direct_tcp' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <label className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
              <Lock className="size-3 text-emphasis" strokeWidth={1.75} />
              {t('connection.remote.certSha256Label')}
            </label>
            <input
              type="text"
              value={values.certSha256}
              onChange={(e) => onFieldChange('certSha256', e.target.value)}
              placeholder={t('connection.remote.certSha256Placeholder')}
              className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12px]')}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted-foreground">
              {t('connection.remote.sniLabel')}
            </label>
            <input
              type="text"
              value={values.serverName}
              onChange={(e) => onFieldChange('serverName', e.target.value)}
              placeholder="daemon.internal"
              className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12.5px]')}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted-foreground">
              {t('connection.remote.bearerTokenLabel')}
            </label>
            <input
              type="password"
              value={values.bearerToken}
              onChange={(e) => onFieldChange('bearerToken', e.target.value)}
              placeholder={t('connection.remote.bearerTokenPlaceholder')}
              className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12.5px]')}
            />
          </div>
        </div>
      ) : null}

      {transport === 'connect_https' ? (
        <div className="space-y-1">
          <label className="text-[12px] font-medium text-muted-foreground">
            {t('connection.remote.bearerTokenLabel')}
          </label>
          <input
            type="password"
            value={values.bearerToken}
            onChange={(e) => onFieldChange('bearerToken', e.target.value)}
            placeholder={t('connection.remote.bearerTokenPlaceholder')}
            className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12.5px]')}
          />
        </div>
      ) : null}

      {transport === 'ssh_tunnel' ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1 sm:col-span-2">
            <label className="text-[12px] font-medium text-muted-foreground">
              {t('connection.remote.remoteSocketLabel')}
            </label>
            <input
              type="text"
              value={values.remoteSocketPath}
              onChange={(e) => onFieldChange('remoteSocketPath', e.target.value)}
              placeholder="/home/dev/.verdor/daemon/d-8f41c.sock"
              className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12px]')}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted-foreground">
              {t('connection.remote.sshPortLabel')}
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={values.sshPort}
              onChange={(e) => onFieldChange('sshPort', e.target.value)}
              placeholder="22"
              className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12.5px] tabular')}
            />
          </div>
          <div className="space-y-1 sm:col-span-3">
            <label className="text-[12px] font-medium text-muted-foreground">
              {t('connection.remote.identityFileLabel')}
            </label>
            <input
              type="text"
              value={values.identityFile}
              onChange={(e) => onFieldChange('identityFile', e.target.value)}
              placeholder="~/.ssh/id_ed25519"
              className={cn(REMOTE_INPUT_CLASS, 'font-mono text-[12px]')}
            />
          </div>
        </div>
      ) : null}

      {formError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12.5px] text-destructive">
          <ErrorMessage error={formError} />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onReset}>
          {t('connection.remote.clear')}
        </Button>
        <AsyncActionButton variant="outline" size="sm" onClick={onSaveOnly}>
          {t('connection.remote.saveOnly')}
        </AsyncActionButton>
        <AsyncActionButton
          variant="default"
          size="sm"
          loadingText={t('connection.remote.handshaking')}
          onClick={onConnectSubmit}
        >
          {t('connection.remote.saveAndConnect')}
        </AsyncActionButton>
      </div>
    </div>
  );
}
