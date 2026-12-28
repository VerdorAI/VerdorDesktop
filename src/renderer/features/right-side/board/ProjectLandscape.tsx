/**
 * `[Renderer]` 实况看板工作区首卡右上角双层水墨远山与孤月微光装饰 SVG 组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0011` 与 `spec/0008`；100% 绑定语义色 `currentColor`，自动适配全部四套主题。
 */

import { memo, useId } from 'react';

/**
 * `[Renderer]` 工作区首卡右上角柔雾水墨远山与孤月微光（`design/0011 v2`）。
 *
 * @remarks
 * 采用纯柔和贝塞尔曲线构筑双层远山薄雾 + 柔月微光，100% 消费语义色 `currentColor`（绑定 `text-emphasis`），
 * 通过双轴蒙版自然溶入四套主题纸墨底面，避免高频锯齿剪影干扰主标题与分支可读性。
 */
export const ProjectLandscape = memo(function ProjectLandscape() {
  const moonGlowId = useId();
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 210 108"
      fill="none"
      className="pointer-events-none absolute top-0 right-0 h-[88px] w-[168px] text-emphasis [mask-image:linear-gradient(to_right,transparent_8%,black_62%),linear-gradient(to_bottom,black_38%,transparent_94%)] [mask-composite:intersect] @[327px]:h-[104px] @[327px]:w-[204px]"
    >
      <defs>
        <radialGradient id={moonGlowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.26" />
          <stop offset="55%" stopColor="currentColor" stopOpacity="0.08" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="168" cy="24" r="24" fill={`url(#${moonGlowId})`} />
      <circle cx="168" cy="24" r="6.2" fill="currentColor" opacity="0.22" />
      <path
        d="M0 78 C 36 62, 64 46, 98 52 C 126 57, 146 34, 176 32 C 192 31, 202 36, 210 30 L 210 108 L 0 108 Z"
        fill="currentColor"
        opacity="0.08"
      />
      <path
        d="M0 88 C 44 74, 80 56, 118 62 C 148 66, 172 46, 210 42 L 210 108 L 0 108 Z"
        fill="currentColor"
        opacity="0.13"
      />
      <path
        d="M24 108 C 68 82, 108 74, 144 76 C 174 77, 192 64, 210 58 L 210 108 Z"
        fill="currentColor"
        opacity="0.19"
      />
    </svg>
  );
});
