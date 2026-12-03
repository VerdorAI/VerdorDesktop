import * as React from 'react';
import { IconBase, type IconBaseProps } from './IconBase';

// ==============================
// 导出状态类型、标签映射与 Props
// ==============================

/**
 * `[Renderer]` 幽篁灵（Verdor Pet）的六种静态情绪状态标识。
 */
export type PetMoodKind =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'running'
  | 'approval_needed'
  | 'error';

/**
 * `[Renderer]` 幽篁灵各情绪状态对应的中文可读标签映射（只读冻结对象）。
 */
export const PET_MOOD_LABELS: Readonly<Record<PetMoodKind, string>> = Object.freeze({
  idle: '静默打坐',            // 无活跃推理与阻塞，处于空闲待命状态
  listening: '侧耳倾听',       // 正在接收用户输入或准备启动新一轮对话
  thinking: '闭目推演',        // 模型思考与内部推理流式进行中
  running: '挥毫执行',         // 正在调用工具或修改工作区文件
  approval_needed: '等待审批', // 存在待确认工具调用或高风险授权请求
  error: '异常警示',           // 当前会话或守护进程链路出现错误
});

/**
 * `[Renderer]` 幽篁灵情绪图标组件属性。
 */
export interface PetMoodIconProps extends Omit<IconBaseProps, 'children' | 'viewBox'> {
  /** 当前展示的情绪状态，用于控制面部表情、轮廓色与状态信号点颜色。 */
  mood: PetMoodKind;

  /**
   * 是否隐藏右上角状态信号圆点。
   *
   * @defaultValue false
   */
  hideSignalDot?: boolean;
}

// ==============================
// 私有情绪视觉样式映射
// ==============================

// 内部情绪外观样式描述。
interface PetMoodStyle {
  signalColor: string;  // 右上角状态指示圆点颜色令牌
  outlineColor: string; // 身体轮廓与嘴部描边颜色令牌
  mouthPath: string;    // 对应情绪嘴部矢量路径
  cheekOpacity: number; // 双颊红晕透明度（0 表示不渲染）
}

// 六种情绪状态对应的色彩与五官路径表。
const PET_MOOD_STYLES: Record<PetMoodKind, PetMoodStyle> = {
  idle: {
    signalColor: 'var(--primary)',
    outlineColor: 'var(--primary)',
    mouthPath: 'M11.8 18.2Q14 19.2 16.2 18.2',
    cheekOpacity: 0.22,
  }, // 空闲打坐姿态
  listening: {
    signalColor: 'var(--primary)',
    outlineColor: 'var(--primary)',
    mouthPath: 'M12.1 18.1Q14 19.6 15.9 18.1',
    cheekOpacity: 0.32,
  }, // 侧耳倾听姿态
  thinking: {
    signalColor: '#4a9976',
    outlineColor: 'var(--primary)',
    mouthPath: 'M12.4 18.5H15.6',
    cheekOpacity: 0.14,
  }, // 闭目推演姿态
  running: {
    signalColor: '#4a9976',
    outlineColor: 'var(--primary)',
    mouthPath: 'M11.4 17.8Q14 20.3 16.6 17.8',
    cheekOpacity: 0.36,
  }, // 挥毫执行姿态
  approval_needed: {
    signalColor: 'var(--verdor-amber)',
    outlineColor: 'var(--verdor-amber)',
    mouthPath: 'M11.9 19Q14 17.6 16.1 19',
    cheekOpacity: 0.25,
  }, // 等待审批告警姿态
  error: {
    signalColor: 'var(--destructive)',
    outlineColor: 'var(--destructive)',
    mouthPath: 'M11.6 19.1Q12.8 18 14 19.1T16.4 19.1',
    cheekOpacity: 0,
  }, // 异常警示姿态
};

// ==============================
// 导出幽篁灵图标组件
// ==============================

/**
 * `[Renderer]` 幽篁灵（Verdor Pet）六态多色分层 SVG 情绪图标。
 *
 * @remarks
 * 采用静态 0fps 高清晰矢量分层绘制（对应桌面工作台规范），结合主题 CSS 变量
 *（`--primary`、`--card`、`--foreground`、`--verdor-amber`、`--destructive`）实现明暗主题自适应；
 * 内部通过 `React.useId()` 隔离头顶竹叶渐变 ID，并支持透传 `ref` 至底层 `<svg>`。
 *
 * @defaultValue `size = 20`、`hideSignalDot = false`
 *
 * @example
 * ```tsx
 * <PetMoodIcon mood="thinking" size={24} label={PET_MOOD_LABELS.thinking} />
 * ```
 */
export const PetMoodIcon = React.forwardRef<SVGSVGElement, PetMoodIconProps>(
  ({ mood, size = 20, hideSignalDot = false, ...props }, ref) => {
    const leafGradId = React.useId();
    const style = PET_MOOD_STYLES[mood];

    return (
      <IconBase ref={ref} size={size} viewBox="0 0 28 28" {...props}>
        <defs>
          <linearGradient id={leafGradId} x1="13" y1="3" x2="21" y2="8" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4a9976" />
            <stop offset="100%" stopColor="#1e4d3b" />
          </linearGradient>
        </defs>

        {/* 灵体圆形轮廓 */}
        <circle
          cx="14"
          cy="15"
          r="9.5"
          fill="var(--card)"
          stroke={style.outlineColor}
          strokeWidth="1.4"
        />

        {/* 头顶竹叶冠饰 */}
        <path
          d={
            mood === 'listening'
              ? 'M14 5.5C15.8 2.8 18.8 2.9 20.1 4.2C18.3 6.1 16.3 6.7 14 6.5Z'
              : 'M14 5.5C16.2 3.4 18.8 3.6 19.6 4.7C18 6.4 16.2 6.8 14 6.5Z'
          }
          fill={`url(#${leafGradId})`}
        />

        {/* 暖色调面颊红晕 */}
        {style.cheekOpacity > 0 ? (
          <>
            <circle cx="9.2" cy="16.9" r="1.35" fill="#e08a5e" opacity={style.cheekOpacity} />
            <circle cx="18.8" cy="16.9" r="1.35" fill="#e08a5e" opacity={style.cheekOpacity} />
          </>
        ) : null}

        {/* 情绪差异化眼部表情 */}
        {mood === 'thinking' ? (
          <>
            <path d="M9.8 14.8H12.5" stroke="var(--foreground)" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M15.5 14.8H18.2" stroke="var(--foreground)" strokeWidth="1.4" strokeLinecap="round" />
          </>
        ) : mood === 'error' ? (
          <>
            <path d="M10.1 13.7L12.3 15.9M12.3 13.7L10.1 15.9" stroke="var(--destructive)" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M15.7 13.7L17.9 15.9M17.9 13.7L15.7 15.9" stroke="var(--destructive)" strokeWidth="1.4" strokeLinecap="round" />
          </>
        ) : mood === 'running' ? (
          <>
            <path d="M10 15.1Q11.2 13.5 12.4 15.1" stroke="var(--foreground)" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M15.6 15.1Q16.8 13.5 18 15.1" stroke="var(--foreground)" strokeWidth="1.4" strokeLinecap="round" />
          </>
        ) : (
          <>
            <circle
              cx="11.2"
              cy="14.8"
              r={mood === 'approval_needed' ? 1.45 : 1.2}
              fill="var(--foreground)"
            />
            <circle
              cx="16.8"
              cy="14.8"
              r={mood === 'approval_needed' ? 1.45 : 1.2}
              fill="var(--foreground)"
            />
          </>
        )}

        {/* 嘴部线条 */}
        <path
          d={style.mouthPath}
          stroke={style.outlineColor}
          strokeWidth="1.35"
          strokeLinecap="round"
        />

        {/* 右上角状态信号圆点 */}
        {!hideSignalDot ? <circle cx="22.5" cy="7" r="3" fill={style.signalColor} /> : null}
      </IconBase>
    );
  },
);
PetMoodIcon.displayName = 'PetMoodIcon';
