/**
 * Reserved preload namespace for future `zephyr.hub.v1` account & node directory APIs.
 * Intentionally empty in Phase 1 to keep `window.zephyr` 100% aligned with `ZephyrDesktopApi`.
 */
export type HubPreloadApi = Record<never, never>;

export const hubApi: HubPreloadApi = {};
