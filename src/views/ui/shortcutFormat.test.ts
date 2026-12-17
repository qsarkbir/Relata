import { describe, expect, it } from 'vitest';
import { ariaShortcut, formatShortcut } from './shortcutFormat';

describe('近道の表記', () => {
  it('FR-UI-06: Mac では ⌘ と ⇧ を詰めて書き、ほかでは Ctrl と + でつなぐ', () => {
    expect(formatShortcut('Mod+O', true)).toBe('⌘O');
    expect(formatShortcut('Mod+O', false)).toBe('Ctrl+O');
    expect(formatShortcut('Shift+Mod+Z', true)).toBe('⇧⌘Z');
    expect(formatShortcut('Mod+Shift+Z', false)).toBe('Ctrl+Shift+Z');
  });

  it('FR-UI-06: aria-keyshortcuts には修飾キーの名前（Control・Meta）を入れる', () => {
    expect(ariaShortcut('Mod+S', false)).toBe('Control+S');
    expect(ariaShortcut('Mod+S', true)).toBe('Meta+S');
  });
});
