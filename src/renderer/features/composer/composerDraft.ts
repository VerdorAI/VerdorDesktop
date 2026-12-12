import * as React from 'react';
import type { ExternalAttachmentItem } from './ComposerAttachments';

export interface ComposerDraft {
  readonly markup: string;
  readonly files: readonly ExternalAttachmentItem[];
}

export function sessionDraftKey(node: string, sessionId: string) {
  return JSON.stringify([node, 'session', sessionId]);
}

export function welcomeDraftKey(node: string, projects: readonly string[] | string) {
  return JSON.stringify([node, 'welcome', typeof projects === 'string' ? projects : [...projects].sort()]);
}

// 只在当前渲染窗口持有原始 File；路由卸载不等于删除草稿。
const drafts = new Map<string, ComposerDraft>();
const empty: ComposerDraft = { markup: '', files: [] };
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function readDraft(key: string): ComposerDraft {
  return drafts.get(key) ?? empty;
}

export function useComposerDraft(key: string) {
  const snapshot = () => readDraft(key);
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function updateDraft(key: string, patch: Partial<ComposerDraft>) {
  const previous = readDraft(key);
  const next = { ...previous, ...patch };
  if (previous.markup === next.markup && previous.files === next.files) return;
  if (next.markup || next.files.length) drafts.set(key, next);
  else drafts.delete(key);
  if (previous.files !== next.files) {
    for (const item of previous.files) {
      if (!next.files.includes(item) && item.previewUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
  }
  listeners.forEach((notify) => notify());
}

// 回执可能晚于路由切换、删除或再次编辑。只消费本次实际发送的内容。
export function consumeDraft(key: string, submitted: ComposerDraft) {
  const current = readDraft(key);
  if (current === submitted) {
    updateDraft(key, empty);
  } else if (submitted.files.length) {
    const files = current.files.filter((item) => !submitted.files.includes(item));
    if (files.length !== current.files.length) updateDraft(key, { files });
  }
}
