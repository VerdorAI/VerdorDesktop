/**
 * `[Renderer]` 幽篁中文查找替换面板与只读兼容配置（`design/0059 §三.1`）。
 */

import { search, searchKeymap } from '@codemirror/search';
import { EditorState, type Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';

/** 组装顶部停靠且全中文化文案的 CodeMirror 6 查找/替换面板扩展。 */
export function createVerdorSearchExtension(): Extension {
  return [
    search({ top: true }),
    keymap.of(searchKeymap),
    EditorState.phrases.of({
      Find: '查找',
      Replace: '替换',
      next: '下一个',
      previous: '上一个',
      all: '全部',
      'match case': '区分大小写',
      regexp: '正则',
      'by word': '全词',
      replace: '替换',
      'replace all': '全部替换',
      close: '关闭',
    }),
  ];
}
