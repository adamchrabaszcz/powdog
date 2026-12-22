// The few parts of Node's `process` the command-line entry points use; no full Node types, so the rest
// of the code can't reach for Node by accident (ADR 0010, 0012).

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode?: number;
};

// The menu bar reads its token from the macOS Keychain with the `security` command (#25).
declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options: { encoding: 'utf8'; stdio: ('ignore' | 'pipe')[] }): string;
}

// The menu bar reads its icon from docs/brand (#94); the conventions test reads the source as text (#193);
// `npm run spot-check` reads the entry at the path it's given and the EAWS region files' folder (#272).
declare module 'node:fs' {
  export function readFileSync(path: URL): { toString(encoding: 'base64'): string };
  export function readFileSync(path: URL | string, encoding: 'utf8'): string;
  export function readdirSync(path: URL, options: { recursive: true }): string[];
  export function readdirSync(path: string): string[];
}
