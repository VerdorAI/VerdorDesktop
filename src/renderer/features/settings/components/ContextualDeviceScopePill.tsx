/**
 * `[Renderer]` 设置中心「设置对象」单机目标切换胶囊薄包装（`design/0082` · `design/0045`）。
 *
 * @remarks
 * 显式锁定 `mode="target"`，读写设置域共享的 {@link useSettingsTargetNodeStore}，
 * 切换操作目标绝不断开或干扰主工作台多活连接池，并接入设置内层 `Escape` 退栈。
 */

import * as React from 'react';
import {
  ContextualDeviceScopePill as CommonContextualDeviceScopePill,
  type ContextualDeviceScopePillProps as CommonProps,
} from '@/components/common/ContextualDeviceScopePill';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';
import {
  useSettingsTargetNodeId,
  useSettingsTargetNodeStore,
} from '../settingsTargetNode';

export type ContextualDeviceScopePillProps = Pick<CommonProps, 'compact' | 'className'>;

export const ContextualDeviceScopePill: React.FC<ContextualDeviceScopePillProps> = ({
  compact = false,
  className,
}) => {
  const { t } = useAppTranslation('common');
  const targetNodeId = useSettingsTargetNodeId();
  const setSelectedNodeId = useSettingsTargetNodeStore((s) => s.setSelectedNodeId);
  const setSettingsSection = useUiStore((s) => s.setSettingsSection);
  const [open, setOpen] = React.useState(false);
  const dismissRef = React.useRef<(() => void) | null>(null);

  useSettingsInnerEscape(open, () => {
    dismissRef.current?.();
  });

  const handleManageDevices = React.useCallback(() => {
    setSettingsSection('devices');
  }, [setSettingsSection]);

  return (
    <CommonContextualDeviceScopePill
      mode="target"
      value={targetNodeId}
      onChange={setSelectedNodeId}
      popoverTitle={t('deviceScope.defaultPopoverTitle')}
      compact={compact}
      className={className}
      onOpenChange={setOpen}
      dismissRef={dismissRef}
      onManageDevices={handleManageDevices}
    />
  );
};
ContextualDeviceScopePill.displayName = 'ContextualDeviceScopePill';
