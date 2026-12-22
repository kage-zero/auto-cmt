import {
  CONFERENCE_STEP_DELAY_MS,
  DEFAULT_CONFERENCE_FILTER,
  MAX_CONFERENCES_TR,
} from '../shared/config';

export interface ConferenceEntry {
  name: string;
  url: string;
}

export interface CollectConferencesOptions {
  doc?: Document;
  maxRows?: number;
  filterText?: string;
  delayMs?: number;
  waitTimeoutMs?: number;
}

const CMT_ORIGIN = 'https://cmt3.research.microsoft.com';

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function waitForFinder<T>(
  finder: () => T | null,
  root: Node,
  timeoutMs = 8000
): Promise<T | null> {
  return new Promise(resolve => {
    const initial = finder();
    if (initial) {
      resolve(initial);
      return;
    }

    const observer = new MutationObserver(() => {
      const found = finder();
      if (found) {
        clearTimeout(timer);
        observer.disconnect();
        resolve(found);
      }
    });

    observer.observe(root, { childList: true, subtree: true, attributes: true });

    const timer = setTimeout(() => {
      observer.disconnect();
      resolve(finder());
    }, timeoutMs);
  });
}

/**
 * Finds the "All Conferences" tab button on /Conference/Recent.
 * Distinguishes it from "My Conferences", which shares the same role and aria-controls.
 */
export function findAllConferencesTab(doc: Document = document): HTMLButtonElement | null {
  const byBind = doc.querySelector<HTMLButtonElement>(
    'button[role="tab"][data-bind*="allConferencesClick"], button[data-bind*="allConferencesClick"]'
  );
  if (byBind) return byBind;

  const tabButtons = Array.from(
    doc.querySelectorAll<HTMLButtonElement>(
      'button[role="tab"][aria-controls="conferenceListFormTable"], button[role="tab"], button.nav-link'
    )
  );
  return (
    tabButtons.find(b => /^all conferences\b/i.test(b.textContent?.trim() ?? '')) ?? null
  );
}

/**
 * Finds the conference filter input bound to Knockout's filterString observable.
 */
export function findFilterInput(doc: Document = document): HTMLInputElement | null {
  const byBind = doc.querySelector<HTMLInputElement>(
    'input[data-bind*="filterString"]'
  );
  if (byBind) return byBind;

  const byPlaceholder = doc.querySelector<HTMLInputElement>(
    'input.search-query[placeholder*="type to filter" i]'
  );
  if (byPlaceholder) return byPlaceholder;

  return doc.querySelector<HTMLInputElement>('input.search-query');
}

/**
 * Writes text into the Knockout filter input without clicking anything or pressing Enter.
 * Dispatches input, keyup, and change events so valueUpdate: 'afterkeydown' updates immediately.
 */
export function setKnockoutFilterValue(input: HTMLInputElement, value: string): void {
  const proto = Object.getPrototypeOf(input);
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(input, value);
  } else {
    input.value = value;
  }

  input.dispatchEvent(new Event('input', { bubbles: true }));
  // Trigger Knockout's afterkeydown subscription without synthesizing Enter.
  const lastChar = value.length > 0 ? value[value.length - 1] : '';
  input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: lastChar }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function normalizeConferenceUrl(href: string | null | undefined, baseUrl: string): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('javascript:') || trimmed === '#') return null;

  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.origin !== CMT_ORIGIN) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

/**
 * Extracts up to `maxRows` unique conference entries from the first <td> of each <tr>
 * inside table#conferenceListFormTable > tbody.
 */
export function extractConferenceRows(
  doc: Document = document,
  maxRows: number = MAX_CONFERENCES_TR,
  baseUrl: string = CMT_ORIGIN
): ConferenceEntry[] {
  if (maxRows <= 0) return [];

  const rows = Array.from(doc.querySelectorAll('#conferenceListFormTable tbody tr'));
  const entries: ConferenceEntry[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    if (entries.length >= maxRows) break;

    const firstCell = row.querySelector('td');
    const link = firstCell?.querySelector<HTMLAnchorElement>('a[href]');
    if (!link) continue;

    const url = normalizeConferenceUrl(link.getAttribute('href') || link.href, baseUrl);
    if (!url || seen.has(url)) continue;

    seen.add(url);
    entries.push({
      name: link.textContent?.trim() || url,
      url,
    });
  }

  return entries;
}

/**
 * Runs the /Conference/Recent workflow:
 * 1. Click the "All Conferences" tab button.
 * 2. Wait 2 seconds.
 * 3. Type "india" in the filter input (no click, no Enter).
 * 4. Wait 2 seconds.
 * 5. Extract up to maxRows conference URLs from #conferenceListFormTable tbody tr.
 */
export async function collectIndiaConferences(
  options: CollectConferencesOptions = {}
): Promise<ConferenceEntry[]> {
  const doc = options.doc ?? document;
  const maxRows = options.maxRows ?? MAX_CONFERENCES_TR;
  const filterText = options.filterText ?? DEFAULT_CONFERENCE_FILTER;
  const delayMs = options.delayMs ?? CONFERENCE_STEP_DELAY_MS;
  const waitTimeoutMs = options.waitTimeoutMs ?? 8000;

  const root = doc.body || doc.documentElement;

  const allTab = await waitForFinder(() => findAllConferencesTab(doc), root, waitTimeoutMs);
  if (!allTab) {
    throw new Error('Could not find the "All Conferences" tab button on this page.');
  }

  console.log('[CONFERENCE LIST] Clicking "All Conferences" tab...');
  allTab.click();
  await sleep(delayMs);

  const filterInput = await waitForFinder(() => findFilterInput(doc), root, waitTimeoutMs);
  if (!filterInput) {
    throw new Error('Could not find the conference filter input box.');
  }

  console.log(`[CONFERENCE LIST] Typing "${filterText}" into filter input (no Enter)...`);
  setKnockoutFilterValue(filterInput, filterText);
  await sleep(delayMs);

  const baseUrl = doc.location?.href || CMT_ORIGIN;
  let conferences = extractConferenceRows(doc, maxRows, baseUrl);

  if (conferences.length === 0) {
    // Allow Knockout one extra moment to finish rendering filtered table rows.
    const foundRows = await waitForFinder(
      () => {
        const list = extractConferenceRows(doc, maxRows, baseUrl);
        return list.length > 0 ? list : null;
      },
      root,
      Math.min(waitTimeoutMs, 3000)
    );
    conferences = foundRows ?? [];
  }

  console.log(`[CONFERENCE LIST] Collected ${conferences.length} conference(s) (limit: ${maxRows}).`);
  return conferences;
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'COLLECT_CONFERENCES') return;

    collectIndiaConferences({
      maxRows: message.payload?.maxRows ?? MAX_CONFERENCES_TR,
      filterText: message.payload?.filterText ?? DEFAULT_CONFERENCE_FILTER,
    })
      .then(conferences => sendResponse({ status: 'success', data: { conferences } }))
      .catch(err => sendResponse({ status: 'error', error: err.message }));

    return true;
  });
}
