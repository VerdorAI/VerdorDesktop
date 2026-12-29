/**
 * `[Renderer]` 幽篁内置终端双配色四态（月下竹影 × 琴漆朱批，明暗双主题）ANSI 色板与搜索高亮装饰定义。
 *
 * @remarks
 * 严格对齐 `spec/0008` 与 `design/0012` 语义色板体系，确保终端背景、选区与光标跟随主画布配色无割裂感。
 */

import type { ISearchDecorationOptions } from '@xterm/addon-search';
import type { ITheme } from '@xterm/xterm';
import type { ColorPalette } from '@shared/types/preferences';

/** 终端明暗色调。 */
export type XtermTone = 'dark' | 'light';

/**
 * 幽篁终端按「配色 × 明暗」组织的 ANSI 色板。
 *
 * @remarks
 * 光标跟随各配色主色，选区跟随选中强调色（`--emphasis`）；ANSI 八色保留程序输出约定的色相（含低饱和 green），
 * 只把明度与彩度收敛到对应配色的画布上，确保 `ls --color`、测试报告等输出仍可辨认。
 */
export const VERDOR_XTERM_THEMES = {
  moon: {
    dark: {
      background: '#121419', foreground: '#E6E7EA', cursor: '#A3B8DA', cursorAccent: '#121419',
      selectionBackground: '#A3B8DA33', overviewRulerBorder: '#00000000',
      black: '#181A20', red: '#E46C6C', green: '#7FB59A', yellow: '#D4AF6E',
      blue: '#8FA8D4', magenta: '#C4A3D6', cyan: '#7FBFD4', white: '#E6E7EA',
      brightBlack: '#7B7F89', brightRed: '#F09A9A', brightGreen: '#A2CDB7', brightYellow: '#E8C98F',
      brightBlue: '#B4C6E4', brightMagenta: '#DCC3E8', brightCyan: '#A6D7E6', brightWhite: '#FFFFFF',
    },
    light: {
      background: '#F6F5F1', foreground: '#1D1E22', cursor: '#2D4A6B', cursorAccent: '#F6F5F1',
      selectionBackground: '#2D4A6B29', overviewRulerBorder: '#00000000',
      black: '#1D1E22', red: '#AE3A3A', green: '#3E6E55', yellow: '#7F5A20',
      blue: '#2D4A6B', magenta: '#6A4F7C', cyan: '#2F6378', white: '#75767C',
      brightBlack: '#5D5E64', brightRed: '#9C3030', brightGreen: '#355F49', brightYellow: '#6E4E1B',
      brightBlue: '#3F6189', brightMagenta: '#5C4370', brightCyan: '#285667', brightWhite: '#4A4B50',
    },
  },
  qinqi: {
    dark: {
      background: '#141413', foreground: '#EAE8E3', cursor: '#D4CFC4', cursorAccent: '#141413',
      selectionBackground: '#86A6D633', overviewRulerBorder: '#00000000',
      black: '#1B1B19', red: '#E26A7A', green: '#8DB89C', yellow: '#D9A24D',
      blue: '#86A6D6', magenta: '#C4A3D6', cyan: '#7FBFD4', white: '#EAE8E3',
      brightBlack: '#7C7A74', brightRed: '#F0A5AF', brightGreen: '#AED0BA', brightYellow: '#EBC07E',
      brightBlue: '#A9C1E6', brightMagenta: '#DCC3E8', brightCyan: '#A6D7E6', brightWhite: '#FFFFFF',
    },
    light: {
      background: '#F7F6F3', foreground: '#1C1B19', cursor: '#23211E', cursorAccent: '#F7F6F3',
      selectionBackground: '#23211E24', overviewRulerBorder: '#00000000',
      black: '#1C1B19', red: '#A3303F', green: '#3E6E55', yellow: '#855712',
      blue: '#3C6194', magenta: '#6A4F7C', cyan: '#2F6378', white: '#73716B',
      brightBlack: '#5F5D58', brightRed: '#93293A', brightGreen: '#355F49', brightYellow: '#74490F',
      brightBlue: '#2F5283', brightMagenta: '#5C4370', brightCyan: '#285667', brightWhite: '#48463F',
    },
  },
} satisfies Record<ColorPalette, Record<XtermTone, ITheme>>;

/** 幽篁终端按「配色 × 明暗」组织的搜索高亮装饰（普通命中取副色，当前命中取选中强调色）。 */
export const VERDOR_XTERM_SEARCH = {
  moon: {
    dark: {
      matchBackground: '#4A3F2C', matchOverviewRuler: '#D4AF6E',
      activeMatchBackground: '#2E3D57', activeMatchBorder: '#A3B8DA', activeMatchColorOverviewRuler: '#A3B8DA',
    },
    light: {
      matchBackground: '#EEE0C4', matchOverviewRuler: '#7F5A20',
      activeMatchBackground: '#CBD6E6', activeMatchBorder: '#2D4A6B', activeMatchColorOverviewRuler: '#2D4A6B',
    },
  },
  qinqi: {
    dark: {
      matchBackground: '#4A3523', matchOverviewRuler: '#E58266',
      activeMatchBackground: '#2A364B', activeMatchBorder: '#86A6D6', activeMatchColorOverviewRuler: '#86A6D6',
    },
    light: {
      matchBackground: '#F2D9CF', matchOverviewRuler: '#A43E28',
      activeMatchBackground: '#DAD8D1', activeMatchBorder: '#23211E', activeMatchColorOverviewRuler: '#23211E',
    },
  },
} satisfies Record<ColorPalette, Record<XtermTone, ISearchDecorationOptions>>;
