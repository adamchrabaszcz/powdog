// Types for the tests' stand-ins only (fake-cloudflare.ts): the few parts of Node's built-in SQLite they
// use, and SQL files loaded as text by Vite. The Worker code itself uses neither.

declare module 'node:sqlite' {
  interface StatementSync {
    run(...values: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    get(...values: unknown[]): unknown;
    all(...values: unknown[]): unknown[];
  }
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
  }
}

declare module '*.sql?raw' {
  const sql: string;
  export default sql;
}
