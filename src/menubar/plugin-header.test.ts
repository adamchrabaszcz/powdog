import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// SwiftBar's About window (#96) is filled from the plugin's xbar metadata comments.

const base64 = readFileSync(new URL('../../menubar/powdog.30m.ts', import.meta.url)).toString('base64');
const source = new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
const tag = (name: string) => source.match(new RegExp(`<${name.replace(/\./g, '\\.')}>(.*?)</${name.replace(/\./g, '\\.')}>`))?.[1];

describe('the plugin header', () => {
  it('names the plugin, says what it does, and who made it', () => {
    expect(tag('xbar.title')).toBe('powdog');
    expect(tag('xbar.desc')).toMatch(/powder, splitboard and dog-tour picks/);
    expect(tag('xbar.author')).toBeTruthy();
    expect(tag('xbar.author.github')).toBe('adamchrabaszcz');
  });

  it('shows the colour logo from main, which is in the repository', () => {
    const image = tag('xbar.image')!;
    expect(image).toBe('https://raw.githubusercontent.com/adamchrabaszcz/powdog/main/docs/brand/logo-colour.png');
    expect(() => readFileSync(new URL('../../docs/brand/logo-colour.png', import.meta.url))).not.toThrow();
  });

  it('lists what it needs and links to the README’s menu bar section', () => {
    expect(tag('xbar.dependencies')).toMatch(/node.*Keychain/);
    expect(tag('xbar.abouturl')).toBe('https://github.com/adamchrabaszcz/powdog#the-menu-bar-macos');
  });

  it('keeps its run options, and no written version that would drift', () => {
    expect(tag('swiftbar.hideRunInTerminal')).toBe('true');
    expect(tag('xbar.version')).toBeUndefined();
  });
});
