import { useSyncExternalStore } from 'react';

const desktopQuery = '(min-width: 768px)';

function subscribeDesktop(onChange: () => void) {
  const query = window.matchMedia(desktopQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function useDesktopBoardLayout(): boolean {
  return useSyncExternalStore(subscribeDesktop, () => window.matchMedia(desktopQuery).matches, () => false);
}

/** 以窗口宽度约束悬浮能力，以对话可用宽度决定悬浮布局。 */
export function resolveBoardLayout(
  placement: 'embedded' | 'floating',
  chatAvailWidth: number,
  desktop: boolean,
): 'embedded' | 'column' | 'overlay' {
  if (placement === 'embedded' || !desktop) return 'embedded';
  return chatAvailWidth >= 960 ? 'column' : 'overlay';
}
