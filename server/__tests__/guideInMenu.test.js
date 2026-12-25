/** §C307 IR-23: the menu's guide link names a file this repository has, and each guide describes the menu line. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(path.join(repo, p), 'utf-8');

describe('"Leiðbeiningar" in the menu', () => {
  it('leads to a file on main', () => {
    const [, file] =
      /href="https:\/\/github\.com\/SigurdurVilhelmsson\/namsbokasafn-efni\/blob\/main\/([^"]+)"/.exec(
        read('server/public/js/layout.js')
      ) ?? [];
    expect(file).toBe('docs/editor-guide/README.is.md');
    expect(existsSync(path.join(repo, file))).toBe(true);
  });

  it.each([
    ['docs/editor-guide/README.is.md', '- **Leiðbeiningar** — Þessar leiðbeiningar'],
    ['docs/editor-guide/README.md', '- **Leiðbeiningar** (Guide) — This guide'],
  ])('%s lists it', (guide, line) => {
    expect(read(guide)).toContain(line);
  });
});
