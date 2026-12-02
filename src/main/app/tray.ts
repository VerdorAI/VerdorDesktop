export type TrayConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface TrayManagerOptions {
  iconPath?: string;
  onActivateMainWindow?: () => void;
  onQuitRequested?: () => void;
}

/**
 * Minimal reserved system tray skeleton (design/0005 `main/app/tray.ts`).
 * Keeps clean lifecycle & status hooks ready for when `resources/icons/trayTemplate.png` lands.
 */
export class TrayManager {
  private status: TrayConnectionStatus = 'disconnected';
  private initialized = false;

  constructor(private readonly options: TrayManagerOptions = {}) {}

  public init(): void {
    // Reserved no-op until native tray template icons are shipped in resources/icons/.
    void this.options;
    this.initialized = true;
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  public getStatus(): TrayConnectionStatus {
    return this.status;
  }

  public setStatus(status: TrayConnectionStatus): void {
    this.status = status;
  }

  public dispose(): void {
    this.initialized = false;
  }
}
