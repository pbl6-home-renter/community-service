/** Only structured, non-secret diagnostics may cross into delivery logs. */
export class PushDeliveryFailedError extends Error {
  constructor(
    readonly phase: 'oauth' | 'fcm-send',
    readonly status: number,
  ) {
    super(`Push ${phase} failed (HTTP ${status})`);
    this.name = 'PushDeliveryFailedError';
  }
}
