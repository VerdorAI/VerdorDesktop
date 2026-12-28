/**
 * `[Renderer]` 产物工作台多设备视图辅助、设备微标、目标设备选择器与节点路由解析（`design/0085`、`design/0071`）。
 *
 * @remarks
 * - 零硬编码色值：全部设备语义色经 `@/components/ui/device-color-registry` 的 {@link resolveDeviceColorTone} 绑定 CSS 变量；
 * - 严守 `spec/0007` L0–L2 文案红线，零工程黑话，文案全部取自已冻结的 `rightSide:artifacts.*` 与 `common:deviceScope.*` 词典；
 * - 仅从 `@/stores/connection.store` 导入 `useConnectionStore` 以保障既有单测 mock 100% 兼容。
 */

import * as React from 'react';
import { Check } from 'lucide-react';
import {
  hasArtifactsV1Capability,
  type ArtifactSummaryDto,
} from '@shared/types/artifact';
import type { DeviceRecord } from '@shared/types/index';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  type ArtifactWithNodeDto,
  useArtifactStore,
} from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';

// ==============================
// 导出纯辅助函数
// ==============================

/** 解析设备面向用户展示的自然名称（别名 ＞ 主机名 ＞ 本机兜底文案 ＞ ID）。 */
export function resolveArtifactDeviceLabel(
  device: Pick<DeviceRecord, 'deviceId' | 'alias' | 'hostname' | 'isLocal'>,
  localFallback: string,
): string {
  const alias = device.alias?.trim();
  if (alias) return alias;
  const host = device.hostname?.trim();
  if (host) return host;
  return device.isLocal ? localFallback : device.deviceId;
}

/** 过滤出当前已连接的设备列表（本机置顶）。 */
export function listConnectedArtifactDevices(
  devices: readonly DeviceRecord[],
): DeviceRecord[] {
  return devices
    .filter((d) => d.status === 'connected')
    .sort((a, b) => {
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      return (a.alias || a.hostname || a.deviceId).localeCompare(
        b.alias || b.hostname || b.deviceId,
      );
    });
}

/** 过滤出已连接且具备 `artifacts.v1` 能力位的设备列表（本机置顶）。 */
export function listArtifactCapableConnectedDevices(
  devices: readonly DeviceRecord[],
): DeviceRecord[] {
  return listConnectedArtifactDevices(devices).filter((d) =>
    hasArtifactsV1Capability(d.handshake?.capabilities),
  );
}

/**
 * 解析「产物」全局画布当前生效的设备视角范围：
 * - 多设备池激活（`devices.length > 0`）时尊重 `viewScope`（`'all'` 或单台设备 ID）；
 * - 旧版单节点态（`devices.length === 0`）回落至 `fallbackNodeId || 'default'`。
 */
export function resolveArtifactsEffectiveScope(
  viewScope: 'all' | string,
  devices: readonly DeviceRecord[],
  fallbackNodeId: string | null | undefined,
): 'all' | string {
  if (devices.length === 0) {
    return (fallbackNodeId ?? '').trim() || 'default';
  }
  const clean = (viewScope ?? '').trim();
  if (!clean || clean === 'all') return 'all';
  return clean;
}

/**
 * 解析一条产物的真实归属设备节点 ID：
 * `explicitNodeId` ＞ `artifact.nodeId` ＞ `artifactStore.getArtifactNodeId(id)` ＞
 * `fallbackNodeId` ＞ `activeSessionKey.nodeId` ＞ `focusedNodeId` ＞ `activeNodeId` ＞ `'default'`。
 */
export function resolveArtifactTargetNodeId(params: {
  readonly explicitNodeId?: string | null;
  readonly artifact?: (ArtifactSummaryDto & { readonly nodeId?: string }) | null;
  readonly artifactId?: string | null;
  readonly fallbackNodeId?: string | null;
}): string {
  const explicit = (params.explicitNodeId ?? '').trim();
  if (explicit && explicit !== 'all') return explicit;

  const tagged = (params.artifact as ArtifactWithNodeDto | null | undefined)?.nodeId?.trim();
  if (tagged && tagged !== 'all') return tagged;

  const targetId = (params.artifact?.artifactId || params.artifactId || '').trim();
  if (targetId) {
    const mapped = useArtifactStore.getState().getArtifactNodeId(targetId)?.trim();
    if (mapped && mapped !== 'all') return mapped;
  }

  const fallback = (params.fallbackNodeId ?? '').trim();
  if (fallback && fallback !== 'all') return fallback;

  const sessionNodeId = useSessionStore.getState().activeSessionKey?.nodeId?.trim();
  if (sessionNodeId && sessionNodeId !== 'all') return sessionNodeId;

  const conn = useConnectionStore.getState();
  const focused = (conn.focusedNodeId || conn.activeNodeId || conn.localDeviceId || '').trim();
  if (focused && focused !== 'all') return focused;
  return 'default';
}

// ==============================
// 导出轻量设备微标与目标设备选择器组件
// ==============================

/** 轻量设备语义色点 + 别名徽标（用于「全部设备」混排的产物卡片、回收站与详情顶栏）。 */
export interface ArtifactDeviceBadgeProps {
  readonly device: Pick<DeviceRecord, 'deviceId' | 'alias' | 'hostname' | 'isLocal' | 'colorToken'>;
  readonly dataSlot?: string;
  readonly compact?: boolean;
  readonly className?: string;
}

/**
 * `[Renderer]` 轻量设备语义色点与别名徽标组件。
 *
 * @remarks
 * 用于「全部设备」混排场景下的产物卡片、回收站与详情顶栏，色阶经 `resolveDeviceColorTone`
 * 映射到语义 Token，零硬编码色值（`design/0085`、`spec/0008`）。
 *
 * @param props - 组件属性 {@link ArtifactDeviceBadgeProps}
 * @returns 设备微标胶囊元素
 */
export const ArtifactDeviceBadge: React.FC<ArtifactDeviceBadgeProps> = ({
  device,
  dataSlot = 'artifact-device-badge',
  compact = false,
  className,
}) => {
  const { t } = useAppTranslation('common');
  const tone = resolveDeviceColorTone(device.colorToken);
  const label = resolveArtifactDeviceLabel(device, t('deviceScope.localDevice'));

  return (
    <span
      data-slot={dataSlot}
      data-device-id={device.deviceId}
      title={label}
      style={{ backgroundColor: tone.softBg }}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10px] leading-none font-medium text-foreground/85',
        compact && 'px-1 text-[9.5px]',
        className,
      )}
    >
      <span
        aria-hidden="true"
        data-slot={`${dataSlot}-dot`}
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: tone.dotColor }}
      />
      <span className="max-w-[92px] truncate">{label}</span>
    </span>
  );
};
ArtifactDeviceBadge.displayName = 'ArtifactDeviceBadge';

/** 新建/上传产物表单顶部的单选「创建于设备」胶囊选择器（零硬编码色值、零原生 `<select>`）。 */
export interface ArtifactTargetDeviceSelectorProps {
  readonly devices: readonly DeviceRecord[];
  readonly value: string;
  readonly onChange: (deviceId: string) => void;
  readonly label: string;
  readonly disabled?: boolean;
  readonly dataSlot?: string;
}

/**
 * `[Renderer]` 新建或上传产物表单顶部的单选「创建于设备」胶囊选择器。
 *
 * @remarks
 * 采用 `role="radiogroup"` 语义胶囊，无原生 `<select>` 与硬编码色值；当可用设备列表为空时返回 `null`
 * （`design/0085`、`spec/0007`、`spec/0008`）。
 *
 * @param props - 组件属性 {@link ArtifactTargetDeviceSelectorProps}
 * @returns 目标设备单选胶囊组元素，或无设备时返回 `null`
 */
export const ArtifactTargetDeviceSelector: React.FC<ArtifactTargetDeviceSelectorProps> = ({
  devices,
  value,
  onChange,
  label,
  disabled = false,
  dataSlot = 'create-artifact-target-device',
}) => {
  const { t } = useAppTranslation('common');

  if (devices.length === 0) return null;

  return (
    <div data-slot={dataSlot} className="space-y-1.5">
      <span className="block text-[12px] font-medium text-foreground">{label}</span>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {devices.map((dev) => {
          const selected = dev.deviceId === value;
          const tone = resolveDeviceColorTone(dev.colorToken);
          const displayName = resolveArtifactDeviceLabel(dev, t('deviceScope.localDevice'));
          return (
            <button
              key={dev.deviceId}
              type="button"
              role="radio"
              aria-checked={selected}
              data-slot={`${dataSlot}-option`}
              data-device-id={dev.deviceId}
              disabled={disabled}
              onClick={() => {
                if (!disabled) onChange(dev.deviceId);
              }}
              className={cn(
                'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12px] tx-fast',
                selected
                  ? 'border-emphasis bg-emphasis/10 font-medium text-foreground'
                  : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                disabled && 'cursor-not-allowed opacity-50',
              )}
            >
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: tone.dotColor }}
              />
              <span className="max-w-[140px] truncate">{displayName}</span>
              {selected ? (
                <Check className="size-3 shrink-0 text-emphasis" strokeWidth={2.25} aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
};
ArtifactTargetDeviceSelector.displayName = 'ArtifactTargetDeviceSelector';
