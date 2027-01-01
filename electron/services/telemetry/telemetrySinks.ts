export interface TelemetrySinkDeps {
  /** App version, for the Sentry `release` tag. Omit → falls back to APP_VERSION. */
  getVersion?: () => string;
  /** Read a persisted setting (telemetryInstallId). */
  getSetting?: (key: string) => unknown;
  /** Persist a setting (telemetryInstallId). */
  setSetting?: (key: string, value: unknown) => void;
  /** Process env. Defaults to process.env. */
  env?: NodeJS.ProcessEnv;
  /**
   * Send records to our own server (the 'natively' sink, desktopRelayCore.mjs),
   * which forwards them with its keys. main.ts sets it in packaged builds.
   */
  relay?: boolean;
}

/** Peepshow never constructs remote telemetry sinks, even with inherited env keys. */
export function buildTelemetrySinks(_isUndetectable: boolean, _deps: TelemetrySinkDeps = {}): Array<Record<string, unknown>> {
    return [{ name: 'local-jsonl', enabled: true }];
}
