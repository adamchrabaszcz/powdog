// The few parts of Node's `process` the command-line entry points use; no full Node types, so the rest
// of the code can't reach for Node by accident (ADR 0010, 0012).

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode?: number;
};
