import * as React from 'react';
import {
  OUTSIDE_COLLAPSE_EXEMPT_SELECTORS,
  isOutsideCollapseExemptTarget,
} from './rightSideHelpers';

export { OUTSIDE_COLLAPSE_EXEMPT_SELECTORS, isOutsideCollapseExemptTarget };

export interface UseOutsideSheetCollapseOptions {
  /** Ref to the Right Side card root DOM element. */
  readonly cardRef: React.RefObject<HTMLElement | null>;
  /** Whether the card's Sheet overlay is currently expanded. */
  readonly sheetOpen: boolean;
  /** Callback invoked when a qualifying outside `mousedown` occurs. */
  readonly onCollapse: () => void;
  /** When true (e.g. mobile Web `< 768px` full-screen Sheet), disables outside-click collapse. */
  readonly disabled?: boolean;
}

/**
 * Listens for document `mousedown` events while a Right Side card's Sheet is open,
 * collapsing the Sheet automatically when the user clicks outside the card unless
 * disabled (mobile full-screen mode) or the click target falls inside an exempted
 * interactive control (drag handles, diff/file open triggers, dialogs, menus,
 * popovers, link hover cards, context menus, Base UI portals, or toast viewports).
 */
export function useOutsideSheetCollapse({
  cardRef,
  sheetOpen,
  onCollapse,
  disabled = false,
}: UseOutsideSheetCollapseOptions): void {
  const onCollapseRef = React.useRef(onCollapse);

  React.useEffect(() => {
    onCollapseRef.current = onCollapse;
  }, [onCollapse]);

  React.useEffect(() => {
    if (!sheetOpen || disabled || typeof document === 'undefined') {
      return;
    }

    const handleMouseDown = (event: MouseEvent) => {
      const cardEl = cardRef.current;
      const target = event.target;

      if (cardEl && target instanceof Node && cardEl.contains(target)) {
        return;
      }

      if (isOutsideCollapseExemptTarget(target)) {
        return;
      }

      onCollapseRef.current();
    };

    document.addEventListener('mousedown', handleMouseDown, true);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown, true);
    };
  }, [cardRef, sheetOpen, disabled]);
}
