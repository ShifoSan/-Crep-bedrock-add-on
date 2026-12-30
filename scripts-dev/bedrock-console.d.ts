/**
 * @file Minimal ambient typing for the Bedrock Script API global `console` object.
 * Lives outside packs under `scripts-dev/` so `tsc --noEmit` stays strict without DOM/Node bleed.
 */
declare const console: {
  log(...data: unknown[]): void;
  warn(...data: unknown[]): void;
  error(...data: unknown[]): void;
};
