export declare const ALLOWED_TYPES: ReadonlySet<string>;

export interface PrTitleHeaderOptions {
  prNumber?: number;
  author?: string;
}

export interface PrTitleHeaderResult {
  valid: boolean;
  type: string;
  length: number;
  maxLength: number;
  isDependabot: boolean;
  errors: string[];
}

export interface PrTitleCliIo {
  log: (msg: string) => void;
  error: (msg: string) => void;
  exit: (code: number) => void;
}

export declare function validatePrTitleHeader(
  rawTitle: string,
  options?: PrTitleHeaderOptions,
): PrTitleHeaderResult;

export declare function runPrTitleCli(
  isMain: boolean,
  env?: Record<string, string | undefined>,
  io?: PrTitleCliIo,
): number;
