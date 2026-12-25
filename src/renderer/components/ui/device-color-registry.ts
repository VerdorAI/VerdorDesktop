/**
 * `[Renderer]` 幽篁 8 档设备语义色注册表（`design/0082` · `spec/0008`）。
 *
 * @remarks
 * 严格遵守 `spec/0008` 与 `scripts/check-ui-sop.mjs` 规则 C：
 * - 100% 绑定 CSS 语义令牌 `var(--device-tone-*)` 与 `var(--device-tone-*-soft)`，
 *   严禁书写任何 `#RRGGBB` / `#RGB` 硬编码回退色值；
 * - 全部 4 套主题文件（`qinqi-seal-{light,dark}`、`moon-grove-{light,dark}`）均已成对声明这 8 档变量。
 */

import {
  DEVICE_COLOR_IDS,
  isDeviceColorId,
  type DeviceColorId,
} from '@shared/types/connection';

// ==============================
// 导出设备语义色描述符与查询工具
// ==============================

/** 单档设备语义色板描述（用于色点、胶囊底色与设置页色板选择器）。 */
export interface DeviceColorToneDescriptor {
  /** 语义色唯一标识。 */
  readonly id: DeviceColorId;
  /** i18n 键名（位于 `common:deviceColors.<id>`）。 */
  readonly i18nKey: `deviceColors.${DeviceColorId}`;
  /** 前景与圆点 CSS 变量表达式。 */
  readonly dotColor: string;
  /** 柔和胶囊底色 CSS 变量表达式。 */
  readonly softBg: string;
  /** CSS 变量名（不带 `var()`）。 */
  readonly cssVar: string;
  /** 柔和底色 CSS 变量名（不带 `var()`）。 */
  readonly softCssVar: string;
}

/** 默认本机设备首选语义色。 */
export const DEFAULT_LOCAL_DEVICE_COLOR: DeviceColorId = 'bamboo';

/** 8 档设备语义色权威有序清单。 */
export const DEVICE_COLOR_TONES: readonly DeviceColorToneDescriptor[] = DEVICE_COLOR_IDS.map(
  (id) => ({
    id,
    i18nKey: `deviceColors.${id}` as const,
    dotColor: `var(--device-tone-${id})`,
    softBg: `var(--device-tone-${id}-soft)`,
    cssVar: `--device-tone-${id}`,
    softCssVar: `--device-tone-${id}-soft`,
  }),
);

const DEVICE_COLOR_BY_ID: Readonly<Record<DeviceColorId, DeviceColorToneDescriptor>> =
  DEVICE_COLOR_TONES.reduce(
    (acc, entry) => {
      acc[entry.id] = entry;
      return acc;
    },
    {} as Record<DeviceColorId, DeviceColorToneDescriptor>,
  );

/**
 * 按设备语义色 ID 查询描述符，非法或缺失值回退至 `'bamboo'`。
 */
export function resolveDeviceColorTone(
  colorToken?: string | null,
): DeviceColorToneDescriptor {
  if (isDeviceColorId(colorToken)) {
    return DEVICE_COLOR_BY_ID[colorToken];
  }
  return DEVICE_COLOR_BY_ID[DEFAULT_LOCAL_DEVICE_COLOR];
}

/**
 * 为尚未手选颜色的设备按稳定确定性哈希分配默认语义色（本机固定 `'bamboo'`）。
 */
export function pickDefaultDeviceColor(
  deviceId: string,
  isLocal = false,
): DeviceColorId {
  if (isLocal) return DEFAULT_LOCAL_DEVICE_COLOR;
  const clean = deviceId.trim();
  if (!clean) return 'lapis';
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // 远端设备优先避开索引 0（bamboo，常用于本机），从 1..7 循环分配
  const remotePool = DEVICE_COLOR_IDS.slice(1);
  return remotePool[(hash >>> 0) % remotePool.length] ?? 'lapis';
}
