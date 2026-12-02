export interface KeybindingDefinition {
  readonly id: string;
  /**
   * Chord string such as `mod+k`, `mod+b`, `mod+shift+i`, `escape`.
   * `mod` resolves to Meta (Cmd) on macOS and Control on Windows/Linux.
   */
  readonly combo: string;
  /** Optional human description for shortcut help menus. */
  readonly description?: string;
  /** When false (default), ignored while focus is inside input/textarea/contentEditable. */
  readonly allowInInput?: boolean;
  /** Whether to call `event.preventDefault()` when matched. Defaults to true. */
  readonly preventDefault?: boolean;
  readonly handler: (event: KeyboardEvent) => void;
}

export interface ParsedCombo {
  readonly key: string;
  readonly mod: boolean;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };

  if (el.isContentEditable) return true;
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : null;
  if (role === 'textbox' || role === 'combobox') {
    return true;
  }
  return false;
}

export function parseKeyCombo(combo: string): ParsedCombo {
  const parts = combo
    .toLowerCase()
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);

  let mod = false;
  let ctrl = false;
  let meta = false;
  let alt = false;
  let shift = false;
  let key = '';

  for (const part of parts) {
    switch (part) {
      case 'mod':
      case 'cmdorctrl':
        mod = true;
        break;
      case 'ctrl':
      case 'control':
        ctrl = true;
        break;
      case 'meta':
      case 'cmd':
      case 'command':
        meta = true;
        break;
      case 'alt':
      case 'option':
        alt = true;
        break;
      case 'shift':
        shift = true;
        break;
      case 'esc':
        key = 'escape';
        break;
      default:
        key = part;
        break;
    }
  }

  return { key, mod, ctrl, meta, alt, shift };
}

export function matchesKeybinding(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  combo: string,
  mac = isMacPlatform(),
): boolean {
  const parsed = parseKeyCombo(combo);
  if (!parsed.key) return false;

  const eventKey = (event.key || '').toLowerCase();
  if (eventKey !== parsed.key) return false;

  const expectMeta = parsed.meta || (parsed.mod && mac);
  const expectCtrl = parsed.ctrl || (parsed.mod && !mac);

  return (
    Boolean(event.metaKey) === expectMeta &&
    Boolean(event.ctrlKey) === expectCtrl &&
    Boolean(event.altKey) === parsed.alt &&
    Boolean(event.shiftKey) === parsed.shift
  );
}

/**
 * Registers global keybindings on `target` (defaults to `window`) with automatic
 * input-focus conflict filtering. Returns an unsubscribe cleanup callback.
 */
export function registerKeybindings(
  bindings: readonly KeybindingDefinition[],
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> | null =
    typeof window !== 'undefined' ? window : null,
): () => void {
  if (!target || bindings.length === 0) {
    return () => {};
  }

  const mac = isMacPlatform();

  const onKeyDown = (rawEvent: Event): void => {
    const event = rawEvent as KeyboardEvent;
    if (event.defaultPrevented || event.isComposing) return;

    const inInput = isEditableTarget(event.target);

    for (const binding of bindings) {
      if (inInput && !binding.allowInInput) {
        continue;
      }
      if (!matchesKeybinding(event, binding.combo, mac)) {
        continue;
      }
      if (binding.preventDefault !== false) {
        event.preventDefault();
      }
      binding.handler(event);
      return;
    }
  };

  target.addEventListener('keydown', onKeyDown);
  return () => {
    target.removeEventListener('keydown', onKeyDown);
  };
}
