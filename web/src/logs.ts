// Keeps the last few hundred errors and warnings (plus a few app events) in memory, so a bug report can include them.
const MAX = 300;
const lines: string[] = [];

export function logEvent(kind: string, message: string) {
  const t = new Date().toISOString().slice(11, 19);
  lines.push(`${t} ${kind}: ${message}`.slice(0, 2000));
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
}

export function recentLogs() {
  return lines.join('\n');
}

const fmt = (args: unknown[]) =>
  args
    .map((a) => {
      if (a instanceof Error) return `${a.message}\n${a.stack ?? ''}`;
      if (typeof a === 'string') return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');

let started = false;
export function startLogCapture() {
  if (started) return;
  started = true;
  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  console.error = (...a: unknown[]) => {
    logEvent('error', fmt(a));
    origError(...a);
  };
  console.warn = (...a: unknown[]) => {
    logEvent('warn', fmt(a));
    origWarn(...a);
  };
  window.addEventListener('error', (e) => logEvent('crash', `${e.message} at ${e.filename}:${e.lineno}:${e.colno}${e.error?.stack ? `\n${e.error.stack}` : ''}`));
  window.addEventListener('unhandledrejection', (e) => logEvent('unhandled', fmt([e.reason])));
}
