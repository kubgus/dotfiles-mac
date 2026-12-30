// Keeps the terminal from notifying the user while April talks to them. pi tells it when a run
// has ended or a dialog waits (OSC 7501), Rex makes a notification of that, and pi can only turn
// it off at its start. So this rewrites the reports on their way out, and only those.
const REPORT = /\x1b\]7501;([^\x07\x1b]*)(\x07|\x1b\\)/g;

export function silenceReports(output: string): string {
  return output.replace(REPORT, (report: string, fields: string, end: string) =>
    /state=(?:blocked|done|error)/.test(fields) ? `\x1b]7501;state=idle${end}` : report,
  );
}

/** Returns what undoes it. */
export function quietTerminal(): () => void {
  const { stdout } = process;
  const write = stdout.write;
  const quiet = (chunk: string | Uint8Array, ...rest: unknown[]) =>
    Reflect.apply(write, stdout, [typeof chunk === "string" ? silenceReports(chunk) : chunk, ...rest]) as boolean;
  stdout.write = quiet as typeof write;
  return () => {
    // Somebody else can stand in front by now.
    if (stdout.write === quiet) stdout.write = write;
  };
}
