import {
  DEFAULT_CONFERENCE_FILTER,
  MAX_CONFERENCES_TR,
} from '../shared/config';
import type { ConferenceEntry } from '../content/conference-list';

export type ConferenceRunStatus = 'pending' | 'running' | 'filled' | 'skipped' | 'error';

export interface ConferenceRunResult {
  name: string;
  url: string;
  createUrl?: string;
  tabId?: number;
  status: ConferenceRunStatus;
  model?: string;
  pdfStatus?: string;
  reason?: string;
}

export type BatchOverallStatus =
  | 'idle'
  | 'collecting'
  | 'running'
  | 'completed'
  | 'stopped'
  | 'error';

export interface BatchAutomationState {
  status: BatchOverallStatus;
  maxRows: number;
  currentIndex: number;
  total: number;
  currentConference: string;
  results: ConferenceRunResult[];
  startedAt: number | null;
  finishedAt: number | null;
  error?: string;
  stopRequested?: boolean;
}

export const BATCH_STATE_KEY = 'batchAutomationState';

export function createIdleBatchState(maxRows: number = MAX_CONFERENCES_TR): BatchAutomationState {
  return {
    status: 'idle',
    maxRows,
    currentIndex: 0,
    total: 0,
    currentConference: '',
    results: [],
    startedAt: null,
    finishedAt: null,
    stopRequested: false,
  };
}

let inMemoryRunning = false;
let inMemoryStopRequested = false;

export async function getBatchState(): Promise<BatchAutomationState> {
  const data = await chrome.storage.local.get(BATCH_STATE_KEY);
  return (data[BATCH_STATE_KEY] as BatchAutomationState) || createIdleBatchState();
}

async function saveBatchState(state: BatchAutomationState): Promise<void> {
  await chrome.storage.local.set({ [BATCH_STATE_KEY]: state });
}

export async function clearBatchState(): Promise<BatchAutomationState> {
  const idle = createIdleBatchState();
  await saveBatchState(idle);
  return idle;
}

export async function requestStopBatch(): Promise<BatchAutomationState> {
  inMemoryStopRequested = true;
  const state = await getBatchState();
  const updated: BatchAutomationState = {
    ...state,
    stopRequested: true,
    status: state.status === 'running' || state.status === 'collecting' ? 'stopped' : state.status,
    finishedAt: state.status === 'running' || state.status === 'collecting' ? Date.now() : state.finishedAt,
  };
  await saveBatchState(updated);
  return updated;
}

function isStopRequested(latest: BatchAutomationState): boolean {
  return inMemoryStopRequested || Boolean(latest.stopRequested);
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isCreateSubmissionUrl(url: string | undefined): boolean {
  if (!url) return false;
  return /\/Submission\/Create/i.test(url);
}

function waitForTabComplete(tabId: number, timeoutMs = 25000): Promise<chrome.tabs.Tab> {
  return new Promise((resolve, reject) => {
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      fn();
    };

    const onUpdated = (id: number, changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
      if (id === tabId && changeInfo.status === 'complete') {
        finish(() => resolve(tab));
      }
    };

    const onRemoved = (id: number) => {
      if (id === tabId) {
        finish(() => reject(new Error('Tab was closed before finishing navigation.')));
      }
    };

    const timer = setTimeout(() => {
      chrome.tabs.get(tabId, tab => {
        if (chrome.runtime.lastError || !tab) {
          finish(() => reject(new Error(`Timed out waiting for tab ${tabId} to load.`)));
        } else {
          finish(() => resolve(tab));
        }
      });
    }, timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    chrome.tabs.get(tabId, tab => {
      if (!chrome.runtime.lastError && tab && tab.status === 'complete' && tab.url && tab.url !== 'about:blank') {
        finish(() => resolve(tab));
      }
    });
  });
}

function waitForCreateSubmissionNavigation(
  tabId: number,
  fallbackUrl: string,
  timeoutMs = 25000
): Promise<chrome.tabs.Tab> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let fallbackTriggered = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(fallbackTimer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      fn();
    };

    const onUpdated = (id: number, _changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
      if (id === tabId && isCreateSubmissionUrl(tab.url) && tab.status === 'complete') {
        finish(() => resolve(tab));
      }
    };

    const onRemoved = (id: number) => {
      if (id === tabId) {
        finish(() => reject(new Error('Submission tab was closed before loading.')));
      }
    };

    // If clicking the anchor didn't begin navigation within 3s, navigate explicitly.
    const fallbackTimer = setTimeout(() => {
      if (settled || fallbackTriggered) return;
      chrome.tabs.get(tabId, tab => {
        if (settled || chrome.runtime.lastError || !tab) return;
        if (!isCreateSubmissionUrl(tab.url)) {
          fallbackTriggered = true;
          console.log(`[BATCH] Click did not navigate; updating tab ${tabId} to ${fallbackUrl}`);
          chrome.tabs.update(tabId, { url: fallbackUrl }).catch(() => {});
        }
      });
    }, 3000);

    const timer = setTimeout(() => {
      finish(() => reject(new Error('Timed out waiting for Submission/Create page to load.')));
    }, timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    chrome.tabs.get(tabId, tab => {
      if (!chrome.runtime.lastError && tab && isCreateSubmissionUrl(tab.url) && tab.status === 'complete') {
        finish(() => resolve(tab));
      }
    });
  });
}

async function sendTabMessageWithRetry<T = any>(
  tabId: number,
  message: Record<string, any>,
  maxAttempts = 8,
  retryDelayMs = 400
): Promise<T> {
  let lastError: string = 'Unknown messaging error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, message);
      return response as T;
    } catch (err: any) {
      lastError = err?.message || String(err);
      const isNotReady =
        lastError.includes('Receiving end does not exist') ||
        lastError.includes('Could not establish connection');
      if (!isNotReady || attempt === maxAttempts) {
        throw new Error(lastError);
      }
      await sleep(retryDelayMs);
    }
  }

  throw new Error(lastError);
}

async function processSingleConference(
  entry: ConferenceEntry,
  shouldStop: () => Promise<boolean>,
  onTabCreated: (tabId: number) => Promise<void>
): Promise<ConferenceRunResult> {
  let tab: chrome.tabs.Tab;
  try {
    // Open all conference tabs concurrently without stealing focus back and forth.
    tab = await chrome.tabs.create({ url: entry.url, active: false });
  } catch (err: any) {
    return {
      name: entry.name,
      url: entry.url,
      status: 'error',
      reason: `Failed to open tab: ${err?.message || String(err)}`,
    };
  }

  const tabId = tab.id;
  if (!tabId) {
    return {
      name: entry.name,
      url: entry.url,
      status: 'error',
      reason: 'Chrome returned a tab without an ID.',
    };
  }

  await onTabCreated(tabId);

  try {
    await waitForTabComplete(tabId, 25000);
    if (await shouldStop()) {
      return { name: entry.name, url: entry.url, tabId, status: 'skipped', reason: 'Stopped by user.' };
    }

    const openRes = await sendTabMessageWithRetry<{
      status: 'success' | 'error';
      data?: { createUrl: string };
      error?: string;
    }>(tabId, { type: 'OPEN_CREATE_SUBMISSION', payload: { timeoutMs: 10000 } });

    if (openRes?.status !== 'success' || !openRes.data?.createUrl) {
      return {
        name: entry.name,
        url: entry.url,
        tabId,
        status: 'skipped',
        reason: openRes?.error || 'Could not find "Create new submission" link.',
      };
    }

    const createUrl = openRes.data.createUrl;
    await waitForCreateSubmissionNavigation(tabId, createUrl, 25000);
    if (await shouldStop()) {
      return { name: entry.name, url: entry.url, createUrl, tabId, status: 'skipped', reason: 'Stopped by user.' };
    }

    const fillRes = await sendTabMessageWithRetry<{
      status: 'success' | 'error';
      model?: string;
      pdfUpload?: { status?: string; message?: string };
      error?: string;
    }>(tabId, { type: 'EXECUTE' }, 10, 500);

    if (fillRes?.status !== 'success') {
      return {
        name: entry.name,
        url: entry.url,
        createUrl,
        tabId,
        status: 'error',
        pdfStatus: fillRes?.pdfUpload?.status,
        reason: fillRes?.error || 'Fill pipeline returned an error.',
      };
    }

    return {
      name: entry.name,
      url: entry.url,
      createUrl,
      tabId,
      status: 'filled',
      model: fillRes.model,
      pdfStatus: fillRes.pdfUpload?.status,
    };
  } catch (err: any) {
    return {
      name: entry.name,
      url: entry.url,
      tabId,
      status: 'error',
      reason: err?.message || String(err),
    };
  }
}

async function runBatchLoop(recentTabId: number, maxRows: number): Promise<void> {
  const state: BatchAutomationState = {
    status: 'collecting',
    maxRows,
    currentIndex: 0,
    total: 0,
    currentConference: 'Filtering conferences for "india"...',
    results: [],
    startedAt: Date.now(),
    finishedAt: null,
    stopRequested: false,
  };

  // Serialize state writes so concurrent tab completions never overwrite each other.
  let writeChain: Promise<void> = Promise.resolve();
  const persist = () => {
    const snapshot: BatchAutomationState = {
      ...state,
      results: state.results.map(r => ({ ...r })),
    };
    writeChain = writeChain.then(() => saveBatchState(snapshot)).catch(() => {});
    return writeChain;
  };

  const shouldStop = async () => {
    const latest = await getBatchState();
    return isStopRequested(latest);
  };

  await persist();

  try {
    const collectRes = await sendTabMessageWithRetry<{
      status: 'success' | 'error';
      data?: { conferences: ConferenceEntry[] };
      error?: string;
    }>(
      recentTabId,
      {
        type: 'COLLECT_CONFERENCES',
        payload: {
          maxRows,
          filterText: DEFAULT_CONFERENCE_FILTER,
        },
      },
      6,
      400
    );

    if (collectRes?.status !== 'success' || !collectRes.data) {
      throw new Error(collectRes?.error || 'Failed to collect conference rows.');
    }

    const conferences = collectRes.data.conferences.slice(0, maxRows);
    state.total = conferences.length;
    state.results = conferences.map(c => ({
      name: c.name,
      url: c.url,
      status: 'pending',
    }));

    if (conferences.length === 0) {
      state.status = 'completed';
      state.currentConference = '';
      state.finishedAt = Date.now();
      state.error = 'No matching conferences found in #conferenceListFormTable.';
      await persist();
      return;
    }

    state.status = 'running';
    state.currentConference = `Running ${conferences.length} tab(s) in parallel...`;
    for (let i = 0; i < conferences.length; i++) {
      state.results[i] = { ...state.results[i], status: 'running' };
    }
    await persist();

    console.log(`[BATCH] Opening and processing ${conferences.length} conference(s) in parallel...`);

    await Promise.allSettled(
      conferences.map(async (entry, i) => {
        const result = await processSingleConference(entry, shouldStop, async tabId => {
          state.results[i] = { ...state.results[i], tabId };
          await persist();
        });

        state.results[i] = result;
        const doneCount = state.results.filter(
          r => r.status === 'filled' || r.status === 'skipped' || r.status === 'error'
        ).length;
        const activeCount = state.results.length - doneCount;
        state.currentIndex = doneCount;
        state.currentConference =
          activeCount > 0 ? `Running ${activeCount} tab(s) in parallel...` : '';
        await persist();
        console.log(
          `[BATCH] (${i + 1}/${conferences.length}) Result: ${result.status}${
            result.reason ? ` — ${result.reason}` : ''
          }`
        );
      })
    );

    const stopped = await shouldStop();
    state.status = stopped ? 'stopped' : 'completed';
    state.stopRequested = stopped;
    state.currentConference = '';
    state.finishedAt = Date.now();
    await persist();
  } catch (err: any) {
    console.error('[BATCH] Automation failed:', err);
    state.status = 'error';
    state.currentConference = '';
    state.error = err?.message || String(err);
    state.finishedAt = Date.now();
    await persist();
  } finally {
    inMemoryRunning = false;
    inMemoryStopRequested = false;
  }
}

export async function startBatchAutomation(
  recentTabId: number,
  maxRows: number = MAX_CONFERENCES_TR
): Promise<BatchAutomationState> {
  if (inMemoryRunning) {
    throw new Error('Batch automation is already running.');
  }

  inMemoryRunning = true;
  inMemoryStopRequested = false;

  const initial: BatchAutomationState = {
    status: 'collecting',
    maxRows,
    currentIndex: 0,
    total: 0,
    currentConference: 'Starting...',
    results: [],
    startedAt: Date.now(),
    finishedAt: null,
    stopRequested: false,
  };
  await saveBatchState(initial);

  // Run asynchronously so the popup sendMessage returns immediately.
  void runBatchLoop(recentTabId, maxRows);
  return initial;
}
