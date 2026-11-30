// The app is called Logbook. "Devtime" may only remain in internal names (listed below).
import { describe, expect, it } from 'vitest';

const sources = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '../index.html', '../public/manifest.webmanifest'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Kept on purpose: the GitHub repo (until it is renamed). */
const ALLOWED = /kentr9593-hue\/devtime/g;

describe('the new name', () => {
  it('no Devtime in user-facing web text', () => {
    const bad = Object.entries(sources).flatMap(([file, text]) =>
      text
        .split('\n')
        .map((line, i) => ({ line: line.replace(ALLOWED, ''), at: `${file}:${i + 1}` }))
        .filter((l) => /Devtime/.test(l.line))
        .map((l) => `${l.at}  ${l.line.trim().slice(0, 80)}`),
    );
    expect(bad).toEqual([]);
  });
  it('tells people to type logbook, not the old command', () => {
    const bad = Object.entries(sources).flatMap(([file, text]) =>
      text
        .split('\n')
        // A line that only checks for an old keybind (grep -Eqs '(devtime|logbook) …') is fine.
        .map((line, i) => ({ line: line.replace(/\(devtime\|logbook\)/g, ''), at: `${file}:${i + 1}` }))
        .filter((l) => /\bdevtime(-update| --)|exec, devtime|exec-once = devtime/.test(l.line))
        .map((l) => l.at),
    );
    expect(bad).toEqual([]);
  });
});
