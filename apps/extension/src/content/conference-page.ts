const CMT_ORIGIN = 'https://cmt3.research.microsoft.com';

/**
 * Finds the "Create new submission" button/link on a CMT conference landing page.
 */
export function findCreateSubmissionLink(doc: Document = document): HTMLAnchorElement | null {
  const byBind = doc.querySelector<HTMLAnchorElement>('a[data-bind*="createUrl"]');
  if (byBind && byBind.getAttribute('href')) return byBind;

  const byHref = doc.querySelector<HTMLAnchorElement>('a[href*="/Submission/Create"]');
  if (byHref) return byHref;

  const candidates = Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[role="button"], a.btn'));
  return (
    candidates.find(a => a.textContent?.toLowerCase().includes('create new submission')) ?? null
  );
}

/**
 * Resolves the absolute submission creation URL from an anchor element.
 */
export function resolveCreateSubmissionUrl(
  link: HTMLAnchorElement,
  baseUrl: string = CMT_ORIGIN
): string | null {
  const rawHref = link.getAttribute('href') || link.href;
  if (!rawHref) return null;

  try {
    const resolved = new URL(rawHref, baseUrl);
    if (resolved.origin !== CMT_ORIGIN) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

/**
 * Waits for Knockout to render the "Create new submission" anchor on the conference page.
 */
export function waitForCreateSubmissionLink(
  doc: Document = document,
  timeoutMs = 10000
): Promise<HTMLAnchorElement | null> {
  return new Promise(resolve => {
    const existing = findCreateSubmissionLink(doc);
    if (existing) {
      resolve(existing);
      return;
    }

    const root = doc.body || doc.documentElement;
    const observer = new MutationObserver(() => {
      const found = findCreateSubmissionLink(doc);
      if (found) {
        clearTimeout(timer);
        observer.disconnect();
        resolve(found);
      }
    });

    observer.observe(root, { childList: true, subtree: true, attributes: true });

    const timer = setTimeout(() => {
      observer.disconnect();
      resolve(findCreateSubmissionLink(doc));
    }, timeoutMs);
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'OPEN_CREATE_SUBMISSION') return;

    waitForCreateSubmissionLink(document, message.payload?.timeoutMs ?? 10000)
      .then(link => {
        if (!link) {
          sendResponse({
            status: 'error',
            error: 'No "Create new submission" link found on this conference page.',
          });
          return;
        }

        const createUrl = resolveCreateSubmissionUrl(link, window.location.href);
        if (!createUrl) {
          sendResponse({
            status: 'error',
            error: 'Found "Create new submission" link, but its URL could not be resolved.',
          });
          return;
        }

        console.log(`[CONFERENCE PAGE] Found "Create new submission": ${createUrl}`);
        // Respond before clicking so page navigation cannot close the message channel early.
        sendResponse({ status: 'success', data: { createUrl } });
        setTimeout(() => link.click(), 50);
      })
      .catch(err => sendResponse({ status: 'error', error: err.message }));

    return true;
  });
}
