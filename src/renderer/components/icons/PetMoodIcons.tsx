import * as React from 'react';
import { IconBase, type IconBaseProps } from './IconBase';

export type PetMoodKind =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'running'
  | 'approval_needed'
  | 'error';

export const PET_MOOD_LABELS: Readonly<Record<PetMoodKind, string>> = Object.freeze({
  idle: '静默打坐',
  listening: '侧耳倾听',
  thinking: '闭目推演',
  running: '挥毫执行',
  approval_needed: '等待审批',
  error: '异常警示',
});

interface PetMoodStyle {
  signalColor: string;
  outlineColor: string;
  mouthPath: string;
  cheekOpacity: number;
}

const PET_MOOD_STYLES: Record<PetMoodKind, PetMoodStyle> = {
  idle: {
    signalColor: 'var(--primary)',
    outlineColor: 'var(--primary)',
    mouthPath: 'M11.8 18.2Q14 19.2 16.2 18.2',
    cheekOpacity: 0.22,
  },
  listening: {
    signalColor: 'var(--primary)',
    outlineColor: 'var(--primary)',
    mouthPath: 'M12.1 18.1Q14 19.6 15.9 18.1',
    cheekOpacity: 0.32,
  },
  thinking: {
    signalColor: '#52b788',
    outlineColor: 'var(--primary)',
    mouthPath: 'M12.4 18.5H15.6',
    cheekOpacity: 0.14,
  },
  running: {
    signalColor: '#4da67e',
    outlineColor: 'var(--primary)',
    mouthPath: 'M11.4 17.8Q14 20.3 16.6 17.8',
    cheekOpacity: 0.36,
  },
  approval_needed: {
    signalColor: 'var(--zephyr-amber)',
    outlineColor: 'var(--zephyr-amber)',
    mouthPath: 'M11.9 19Q14 17.6 16.1 19',
    cheekOpacity: 0.25,
  },
  error: {
    signalColor: 'var(--destructive)',
    outlineColor: 'var(--destructive)',
    mouthPath: 'M11.6 19.1Q12.8 18 14 19.1T16.4 19.1',
    cheekOpacity: 0,
  },
};

export interface PetMoodIconProps extends Omit<IconBaseProps, 'children' | 'viewBox'> {
  mood: PetMoodKind;
  /** Hide top-right status signal dot when desired (default false). */
  hideSignalDot?: boolean;
}

/**
 * 幽篁灵 (Zephyr Pet) 6-state multi-color layered SVG icon (0fps static clarity).
 * Aligned with `0006-desktop-workbench-v1.html` and `design/0006 §4`.
 */
export const PetMoodIcon = React.forwardRef<SVGSVGElement, PetMoodIconProps>(
  ({ mood, size = 20, hideSignalDot = false, ...props }, ref) => {
    const leafGradId = React.useId();
    const style = PET_MOOD_STYLES[mood];

    return (
      <IconBase ref={ref} size={size} viewBox="0 0 28 28" {...props}>
        <defs>
          <linearGradient id={leafGradId} x1="13" y1="3" x2="21" y2="8" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#52b788" />
            <stop offset="100%" stopColor="#2d6a4f" />
          </linearGradient>
        </defs>

        {/* Body */}
        <circle
          cx="14"
          cy="15"
          r="9.5"
          fill="var(--card)"
          stroke={style.outlineColor}
          strokeWidth="1.4"
        />

        {/* Bamboo crown leaf */}
        <path
          d={
            mood === 'listening'
              ? 'M14 5.5C15.8 2.8 18.8 2.9 20.1 4.2C18.3 6.1 16.3 6.7 14 6.5Z'
              : 'M14 5.5C16.2 3.4 18.8 3.6 19.6 4.7C18 6.4 16.2 6.8 14 6.5Z'
          }
          fill={`url(#${leafGradId})`}
        />

        {/* Subtle warm blush cheeks */}
        {style.cheekOpacity > 0 ? (
          <>
            <circle cx="9.2" cy="16.9" r="1.35" fill="#e08a5e" opacity={style.cheekOpacity} />
            <circle cx="18.8" cy="16.9" r="1.35" fill="#e08a5e" opacity={style.cheekOpacity} />
          </>
        ) : null}

        {/* Mood-specific eyes */}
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

        {/* Mouth */}
        <path
          d={style.mouthPath}
          stroke={style.outlineColor}
          strokeWidth="1.35"
          strokeLinecap="round"
        />

        {/* Status signal dot */}
        {!hideSignalDot ? <circle cx="22.5" cy="7" r="3" fill={style.signalColor} /> : null}
      </IconBase>
    );
  },
);
PetMoodIcon.displayName = 'PetMoodIcon';
