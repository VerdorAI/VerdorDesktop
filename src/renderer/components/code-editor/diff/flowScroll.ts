// 外层滚动容器只有一个输入所有者；虚拟列表挂载的各文件仅订阅同一次提交。
const flows = new WeakMap<HTMLElement, { listeners: Set<() => void>; dispose: () => void }>();

export function subscribeFlow(parent: HTMLElement, draw: () => void) {
  let flow = flows.get(parent);
  if (!flow) {
    const listeners = new Set<() => void>();
    let actual = parent.scrollTop;
    let target = actual;
    const commit = () => {
      actual = parent.scrollTop;
      listeners.forEach(render => render());
    };
    const scroll = () => {
      if (actual === parent.scrollTop) return;
      target = parent.scrollTop;
      commit();
    };
    const wheel = (event: WheelEvent) => {
      if (event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey ||
          !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const max = parent.scrollHeight - parent.clientHeight;
      if (max <= 0) return;
      event.preventDefault();
      if (actual !== parent.scrollTop) target = parent.scrollTop;
      const unit = event.deltaMode === 2 ? parent.clientHeight : event.deltaMode === 1 ? 21 : 1;
      // 保留触控板小数余量，几何只使用浏览器实际落点。原生 scroll 延后到达时不再重绘。
      target = Math.max(0, Math.min(max, target + event.deltaY * unit));
      parent.scrollTop = target;
      if (actual !== parent.scrollTop) commit();
    };
    parent.addEventListener('wheel', wheel, { passive: false });
    parent.addEventListener('scroll', scroll, { passive: true });
    flow = { listeners, dispose() {
      parent.removeEventListener('wheel', wheel);
      parent.removeEventListener('scroll', scroll);
      flows.delete(parent);
    } };
    flows.set(parent, flow);
  }
  flow.listeners.add(draw);
  return () => {
    flow.listeners.delete(draw);
    if (!flow.listeners.size) flow.dispose();
  };
}
