// pi ends at the first error that nobody catches, and takes the work of its agent along. So all
// that calls April from outside of pi's own events goes through here: timers, processes, sockets
// and what is still on its way when a session ends. pi's ctx throws at every use after that.

export class Guard {
  private readonly report: (error: Error) => void;
  private isOver = false;

  constructor(report: (error: Error) => void) {
    this.report = report;
  }

  /** The session is gone: nothing may happen any more, and nobody can be told. */
  end(): void {
    this.isOver = true;
  }

  run(act: () => unknown): void {
    if (this.isOver) return;
    try {
      const result = act();
      if (result instanceof Promise) result.catch((error: Error) => this.fail(error));
    } catch (error) {
      this.fail(error as Error);
    }
  }

  wrap<Given extends unknown[]>(act: (...given: Given) => unknown): (...given: Given) => void {
    return (...given) => this.run(() => act(...given));
  }

  private fail(error: Error): void {
    if (this.isOver) return;
    try {
      this.report(error);
    } catch {
      // The session has ended a moment ago.
      this.isOver = true;
    }
  }
}
