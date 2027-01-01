// The upstream hosted API is not a default provider in Peepshow.
export const DEFAULT_NATIVELY_API_URL = 'https://natively-disabled.invalid';
export function nativelyApiBase(env: NodeJS.ProcessEnv = process.env): string {
    // A private self-hosted deployment is optional; the outbound policy also
    // requires its exact HTTPS origin to be explicitly approved.
    return (env.NATIVELY_API_URL || DEFAULT_NATIVELY_API_URL).replace(/\/+$/, '');
}
