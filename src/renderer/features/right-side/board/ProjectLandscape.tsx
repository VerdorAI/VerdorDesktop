import { memo, useId } from 'react';

/** 首卡共用一幅山景，遮罩让远山在上下文刻度前淡出。 */
export const ProjectLandscape = memo(function ProjectLandscape() {
  const pine = useId();
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 180 106"
      className="pointer-events-none absolute top-0 right-0 h-[85px] w-36 text-emphasis [mask-image:linear-gradient(to_right,transparent_20%,currentColor_73%),linear-gradient(to_bottom,currentColor_30%,transparent_66%)] [mask-composite:intersect] @[327px]:h-[106px] @[327px]:w-[180px]"
      fill="currentColor"
    >
      <defs>
        <path id={pine} d="M0 0l-1 5 .6-.4-1.4 3.8 1.1-.6L-2.6 12l2.4-.6V14h.5v-2.6l2 .5L.8 8l1 .4L.4 4.6l.7.7Z" />
      </defs>
      <path opacity=".05" d="M0 0h180v88H0z" />
      <circle cx="129" cy="27" r="10" opacity=".32" />
      <path opacity=".12" d="M0 53L19 49 36 42 52 45 71 36 82 37 94 30 99 31 105 29 114 36 118 36 124 40 140 34 155 36 180 20V89H0Z" />
      <path opacity=".2" d="M0 62L30 49 46 50 65 48 73 44 88 38 94 39 108 46 112 45 134 37 142 31 151 30 163 22 170 25 180 21V89H0Z" />
      <g opacity=".35">
        <path d="M0 65Q32 58 52 55L65 50 69 51 78 49 99 54 113 53 123 49 126 50 145 45 154 39 161 40 173 33 180 34V87H0Z" />
        {Array.from({ length: 32 }, (_, i) => (
          <use key={i} href={`#${pine}`} transform={`translate(${125 + i * 1.9} ${48 - i * .56 - Math.sin(i * 18) * 2}) scale(${.3 + i * .013 + Math.cos(i * 34) * .14})`} />
        ))}
      </g>
    </svg>
  );
});
