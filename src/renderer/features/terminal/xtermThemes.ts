import type { ISearchDecorationOptions } from '@xterm/addon-search';
import type { ITheme } from '@xterm/xterm';

/** 幽篁终端的双主题 ANSI 色板与搜索装饰。 */
export const VERDOR_XTERM_THEMES = {
  dark: {
    background: '#1C1C1A', foreground: '#ECEBE6', cursor: '#4A9976', cursorAccent: '#1C1C1A',
    selectionBackground: '#4A99763D',
    black: '#282825', red: '#D46262', green: '#4A9976', yellow: '#D49B3E',
    blue: '#6CA0DC', magenta: '#B48EAD', cyan: '#56B6C2', white: '#ECEBE6',
    brightBlack: '#83817A', brightRed: '#F18D8D', brightGreen: '#78BC9C', brightYellow: '#EFBA62',
    brightBlue: '#9AC2F1', brightMagenta: '#DEB1D5', brightCyan: '#83D4DF', brightWhite: '#FFFFFF',
  },
  light: {
    background: '#FAF9F5', foreground: '#1E1D1A', cursor: '#1E4D3B', cursorAccent: '#FAF9F5',
    selectionBackground: '#1E4D3B29',
    black: '#1E1D1A', red: '#B84444', green: '#1E4D3B', yellow: '#8C5A15',
    blue: '#3A6EA5', magenta: '#8E5A82', cyan: '#2B7A78', white: '#77736A',
    brightBlack: '#605E55', brightRed: '#A43232', brightGreen: '#2D6D53', brightYellow: '#8E6116',
    brightBlue: '#285983', brightMagenta: '#78406B', brightCyan: '#246967', brightWhite: '#4D4B44',
  },
} satisfies Record<'dark' | 'light', ITheme>;

export const VERDOR_XTERM_SEARCH = {
  dark: {
    matchBackground: '#52452F', matchOverviewRuler: '#D49B3E',
    activeMatchBackground: '#315B47', activeMatchBorder: '#78BC9C', activeMatchColorOverviewRuler: '#78BC9C',
  },
  light: {
    matchBackground: '#F2E4C5', matchOverviewRuler: '#A96E1A',
    activeMatchBackground: '#C5DECE', activeMatchBorder: '#2D6D53', activeMatchColorOverviewRuler: '#2D6D53',
  },
} satisfies Record<'dark' | 'light', ISearchDecorationOptions>;
