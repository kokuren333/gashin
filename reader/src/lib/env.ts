export interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
}
export interface Env {
  CONTENT?: { get(key: string): Promise<{ text(): Promise<string> } | null>; put(key: string, value: string): Promise<unknown> };
  INDEX?: { prepare(sql: string): Statement };
  ASSETS?: { fetch(request: Request): Promise<Response> };
  BASIC_USER?: string;
  BASIC_PASS?: string;
  SITE_ENV?: 'staging' | 'public';
  NOINDEX?: string;
  CACHE_ORIGIN?: string;
  BUILD_REVISION?: string;
  ENABLE_SHARED_SETS?: string;
  SHARED_ALLOW_PUBLIC?: string;
}
export interface Runtime {
  env?: Env;
  ctx?: { waitUntil(promise: Promise<unknown>): void };
}
export function runtime(locals: object): Runtime {
  return (locals as { runtime?: Runtime }).runtime ?? {};
}

/** Challenge presets are staging-only (Ren decision 2026-12-11: UI feels excessive;
 *  keep on staging, remove from production). Fail-closed: only SITE_ENV='staging'
 *  enables them; production ('public') and unset both hide the section and 404
 *  challenge URLs. Preset data itself is kept. */
export function challengeEnabled(env?: Env): boolean {
  return env?.SITE_ENV === 'staging';
}
