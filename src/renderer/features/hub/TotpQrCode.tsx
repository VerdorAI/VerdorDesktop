/**
 * `[Renderer]` TOTP 二次验证 `otpauth://` 二维码纯 SVG 渲染组件。
 *
 * @remarks
 * 遵循 `spec/0011` 依赖边界红线，本文件是全仓**唯一允许导入 `uqr`** 的模块。
 * 通过 `uqr` 的 `encode()` 将 `otpauth://` 链接编码为布尔矩阵并合成为单条锐利 SVG 路径，
 * 外层提供纯白静区衬底与高对比黑色前景（零硬编码 Hex 色值），在日和浅色与墨竹暗色双主题下
 * 均可由手机验证器应用直接清晰扫码。
 */

import * as React from 'react';
import { encode } from 'uqr';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与组件实现
// ==============================

/**
 * {@link TotpQrCode} 组件输入属性。
 */
export interface TotpQrCodeProps {
  /** 服务端签发的标准 `otpauth://totp/...` 二维码导入链接。 */
  readonly otpauthUri: string;
  /** 二维码 SVG 边长（单位：像素）。 */
  readonly size?: number;
  /** 可选附加到外层卡片容器的样式类名。 */
  readonly className?: string;
}

/**
 * 根据 `otpauth://` 链接生成单条 SVG `<path>` 矢量数据与模块矩阵尺寸。
 *
 * @param otpauthUri - 标准 TOTP `otpauth://` 字符串
 * @returns 包含矩阵边长 `matrixSize` 与合成矢量路径 `pathData` 的对象；输入为空或编码失败返回 `null`
 */
export function buildTotpQrPath(
  otpauthUri: string,
): { readonly matrixSize: number; readonly pathData: string } | null {
  const trimmed = otpauthUri.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const result = encode(trimmed, { ecc: 'M', border: 2 });
    const segments: string[] = [];
    for (let y = 0; y < result.size; y += 1) {
      const row = result.data[y];
      if (!row) continue;
      let runStart = -1;
      for (let x = 0; x <= result.size; x += 1) {
        const filled = x < result.size && Boolean(row[x]);
        if (filled && runStart === -1) {
          runStart = x;
        } else if (!filled && runStart !== -1) {
          const runLength = x - runStart;
          segments.push(`M${runStart} ${y}h${runLength}v1h-${runLength}z`);
          runStart = -1;
        }
      }
    }
    return {
      matrixSize: result.size,
      pathData: segments.join(''),
    };
  } catch {
    return null;
  }
}

/**
 * `[Renderer]` 验证器应用（TOTP）扫码二维码展示组件。
 *
 * @defaultValue `size = 188`
 */
export const TotpQrCode: React.FC<TotpQrCodeProps> = ({
  otpauthUri,
  size = 188,
  className,
}) => {
  const qr = React.useMemo(() => buildTotpQrPath(otpauthUri), [otpauthUri]);

  if (!qr) {
    return (
      <div
        data-slot="totp-qr-empty"
        className={cn(
          'flex items-center justify-center rounded-lg border border-dashed border-border bg-muted/40 p-4 text-center text-[12px] text-muted-foreground select-none',
          className,
        )}
        style={{ width: size, height: size }}
      >
        暂无法生成二维码，请改用下方手动密钥
      </div>
    );
  }

  return (
    <div
      data-slot="totp-qr-code"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-white p-2.5 text-black shadow-xs select-none',
        className,
      )}
    >
      <svg
        role="img"
        aria-label="验证器应用绑定二维码"
        width={size}
        height={size}
        viewBox={`0 0 ${qr.matrixSize} ${qr.matrixSize}`}
        shapeRendering="crispEdges"
        className="block"
      >
        <path d={qr.pathData} fill="currentColor" />
      </svg>
    </div>
  );
};
TotpQrCode.displayName = 'TotpQrCode';
