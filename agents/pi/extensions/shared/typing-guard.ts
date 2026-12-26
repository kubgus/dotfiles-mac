// A dialog takes the focus while the user may be typing, and an enter meant for the prompt would answer it.
export const DIALOG_GUARD_MS = 700;

export class TypingGuard {
  /** The last sign that the user is writing something else. */
  private busyAt = Date.now();

  /** For a stray key, and for a dialog that comes back from under another one. */
  restart(): void {
    this.busyAt = Date.now();
  }

  get isActive(): boolean {
    return Date.now() - this.busyAt < DIALOG_GUARD_MS;
  }
}
