/**
 * `[Renderer]` 设置中心「设置对象」设备作用域切换胶囊薄包装（桌面端内嵌于 `SettingsNav` 作用域分水岭，移动端用于设备详情页顶部），复用通用无头 {@link CommonContextualDeviceScopePill} 并接入设置内层 `Escape` 退栈。
 */

import * as React from 'react';
import {
  ContextualDeviceScopePill as CommonContextualDeviceScopePill,
  type ContextualDeviceScopePillProps as CommonProps,
} from '@/components/common/ContextualDeviceScopePill';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';

export type ContextualDeviceScopePillProps = Pick<CommonProps, 'compact' | 'className'>;

export const ContextualDeviceScopePill: React.FC<ContextualDeviceScopePillProps> = ({
  compact = false,
  className,
}) => {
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
      compact={compact}
      className={className}
      onOpenChange={setOpen}
      dismissRef={dismissRef}
      onManageDevices={handleManageDevices}
    />
  );
};
ContextualDeviceScopePill.displayName = 'ContextualDeviceScopePill';
