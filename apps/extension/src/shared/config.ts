declare const __MAX_CONFERENCES_TR__: number | undefined;

export const DEFAULT_MAX_CONFERENCES_TR = 5;

/**
 * Parses MAX_CONFERENCES_TR into a positive integer, falling back to 5.
 */
export function parseMaxConferencesTr(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  if (typeof raw === 'string') {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return DEFAULT_MAX_CONFERENCES_TR;
}

export const MAX_CONFERENCES_TR: number = parseMaxConferencesTr(
  typeof __MAX_CONFERENCES_TR__ !== 'undefined'
    ? __MAX_CONFERENCES_TR__
    : DEFAULT_MAX_CONFERENCES_TR
);

export const CMT_RECENT_URL = 'https://cmt3.research.microsoft.com/Conference/Recent';
export const DEFAULT_CONFERENCE_FILTER = 'india';
export const CONFERENCE_STEP_DELAY_MS = 2000;
