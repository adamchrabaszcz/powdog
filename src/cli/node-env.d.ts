// The few parts of Node's `process` the command-line entry points use; no full Node types, so the rest
// of the code can't reach for Node by accident (ADR 0010, 0012).

declare const process: {
  argv: string[];
  execPath: string;
  env: Record<string, string | undefined>;
  exitCode?: number;
};

// The menu bar reads its token from the macOS Keychain with the `security` command (#25).
// `spot-add.test.ts` runs `npm run spot-add`'s script with Node in a folder of its own (#273).
declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options: { encoding: 'utf8'; stdio: ('ignore' | 'pipe')[]; cwd?: string }): string;
}

// The menu bar reads its icon from docs/brand (#94); the conventions test reads the source as text (#193);
// `npm run spot-check` reads the entry at the path it's given and the EAWS region files' folder (#272);
// `npm run spot-verify` writes the verified entry and its table, `npm run spot-add` the catalogue (#273), whose
// test runs it in a folder of its own.
// `npm run tours-build` keeps the height tiles in a cache folder and writes each spot's file next to a temporary
// name (#337); its test runs it on made-up tiles in a folder of its own.
declare module 'node:fs' {
  export function readFileSync(path: URL): { toString(encoding: 'base64'): string };
  export function readFileSync(path: string): Uint8Array;
  export function readFileSync(path: URL | string, encoding: 'utf8'): string;
  export function readdirSync(path: URL, options: { recursive: true }): string[];
  export function readdirSync(path: string): string[];
  export function writeFileSync(path: string, data: string | Uint8Array): void;
  export function mkdtempSync(prefix: string): string;
  export function mkdirSync(path: string, options?: { recursive: true }): void;
  export function existsSync(path: string): boolean;
  export function renameSync(from: string, to: string): void;
  export function rmSync(path: string, options: { force: true }): void;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:path' {
  export function join(...parts: string[]): string;
}

// The tile's deflate (#337): `inflateSync`, which the height reader gets as a parameter.
declare module 'node:zlib' {
  export function inflateSync(bytes: Uint8Array): Uint8Array;
}
