import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { CMT_RECENT_URL, MAX_CONFERENCES_TR } from '../shared/config';
import type { BatchAutomationState, ConferenceRunResult } from '../background/batch-runner';
import { BATCH_STATE_KEY, createIdleBatchState } from '../background/batch-runner';

function isRecentConferencesUrl(url: string | undefined): boolean {
  if (!url) return false;
  return /^https:\/\/cmt3\.research\.microsoft\.com\/Conference\/Recent/i.test(url);
}

function isCreateSubmissionUrl(url: string | undefined): boolean {
  if (!url) return false;
  return /^https:\/\/cmt3\.research\.microsoft\.com\/.*\/Submission\/Create/i.test(url);
}

function statusColor(status: ConferenceRunResult['status']): string {
  switch (status) {
    case 'filled':
      return '#059669';
    case 'running':
      return '#4f46e5';
    case 'skipped':
    case 'error':
      return '#dc2626';
    default:
      return '#64748b';
  }
}

function statusBadge(status: ConferenceRunResult['status']): string {
  switch (status) {
    case 'filled':
      return 'PASS';
    case 'running':
      return 'Running';
    case 'skipped':
    case 'error':
      return 'FAIL';
    default:
      return 'Pending';
  }
}

const Popup = () => {
  const [status, setStatus] = useState('');
  const [currentUrl, setCurrentUrl] = useState('');
  const [batch, setBatch] = useState<BatchAutomationState>(() =>
    createIdleBatchState(MAX_CONFERENCES_TR)
  );

  const isRunning = batch.status === 'collecting' || batch.status === 'running';

  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.url) setCurrentUrl(tab.url);
    });

    chrome.runtime.sendMessage({ type: 'GET_BATCH_STATUS' }, (res) => {
      if (chrome.runtime.lastError) return;
      if (res?.status === 'success' && res.data) {
        setBatch(res.data as BatchAutomationState);
      }
    });

    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local' || !changes[BATCH_STATE_KEY]?.newValue) return;
      setBatch(changes[BATCH_STATE_KEY].newValue as BatchAutomationState);
    };

    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => chrome.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  const handleExecute = async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      setStatus('Error: No active browser tab found.');
      return;
    }

    const url = tab.url || '';
    if (isRecentConferencesUrl(url)) {
      setStatus(`Starting automation (up to ${MAX_CONFERENCES_TR} conferences)...`);
      chrome.runtime.sendMessage(
        {
          type: 'START_BATCH_AUTOMATION',
          payload: { tabId: tab.id, maxRows: MAX_CONFERENCES_TR },
        },
        (response) => {
          if (chrome.runtime.lastError) {
            setStatus(`Error: ${chrome.runtime.lastError.message}`);
          } else if (response?.status === 'success') {
            setBatch(response.data as BatchAutomationState);
            setStatus('Automation started.');
          } else {
            setStatus(`Error: ${response?.error || 'Could not start automation'}`);
          }
        }
      );
      return;
    }

    if (isCreateSubmissionUrl(url)) {
      setStatus('Filling current submission page...');
      chrome.tabs.sendMessage(tab.id, { type: 'EXECUTE' }, (response) => {
        if (chrome.runtime.lastError) {
          setStatus('Error: Reload the CMT page and try again.');
        } else if (response?.status === 'success') {
          setStatus(`Filled by ${response.model}!`);
        } else {
          setStatus(`Error: ${response?.error || 'Unknown error'}`);
        }
      });
      return;
    }

    setStatus('Open the CMT Recent Conferences page to run automation.');
  };

  const handleStop = () => {
    chrome.runtime.sendMessage({ type: 'STOP_BATCH_AUTOMATION' }, (res) => {
      if (chrome.runtime.lastError) return;
      if (res?.status === 'success' && res.data) {
        setBatch(res.data as BatchAutomationState);
        setStatus('Stopping after current step...');
      }
    });
  };

  const handleOpenRecent = () => {
    chrome.tabs.create({ url: CMT_RECENT_URL });
  };

  const handleClear = () => {
    chrome.runtime.sendMessage({ type: 'CLEAR_BATCH_STATUS' }, (res) => {
      if (chrome.runtime.lastError) return;
      if (res?.status === 'success' && res.data) {
        setBatch(res.data as BatchAutomationState);
        setStatus('');
      }
    });
  };

  const onSupportedPage =
    isRecentConferencesUrl(currentUrl) || isCreateSubmissionUrl(currentUrl);

  return (
    <div
      style={{
        padding: '1rem',
        width: '290px',
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        color: '#0f172a',
        backgroundColor: '#f8fafc',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '0.75rem',
        }}
      >
        <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>auto-cmt</h3>
        <span
          style={{
            fontSize: '0.7rem',
            fontWeight: 600,
            padding: '0.15rem 0.5rem',
            borderRadius: '999px',
            backgroundColor: '#e0e7ff',
            color: '#3730a3',
          }}
        >
          Max {MAX_CONFERENCES_TR} rows
        </span>
      </div>

      <button
        onClick={handleExecute}
        disabled={isRunning}
        style={{
          width: '100%',
          padding: '0.6rem',
          cursor: isRunning ? 'not-allowed' : 'pointer',
          backgroundColor: isRunning ? '#94a3b8' : '#6366f1',
          color: '#ffffff',
          fontWeight: 700,
          fontSize: '0.9rem',
          border: 'none',
          borderRadius: '8px',
        }}
      >
        {isRunning ? 'Running...' : 'Execute'}
      </button>

      {isRunning && (
        <button
          onClick={handleStop}
          style={{
            width: '100%',
            marginTop: '0.45rem',
            padding: '0.45rem',
            cursor: 'pointer',
            backgroundColor: '#fee2e2',
            color: '#b91c1c',
            fontWeight: 600,
            fontSize: '0.8rem',
            border: '1px solid #fecaca',
            borderRadius: '8px',
          }}
        >
          Stop
        </button>
      )}

      {!onSupportedPage && !isRunning && (
        <button
          onClick={handleOpenRecent}
          style={{
            width: '100%',
            marginTop: '0.45rem',
            padding: '0.45rem',
            cursor: 'pointer',
            backgroundColor: '#ffffff',
            color: '#334155',
            fontWeight: 600,
            fontSize: '0.78rem',
            border: '1px solid #cbd5e1',
            borderRadius: '8px',
          }}
        >
          Open CMT Recent Conferences
        </button>
      )}

      {status && (
        <p
          style={{
            fontSize: '0.78rem',
            margin: '0.65rem 0 0 0',
            color: status.startsWith('Error') ? '#dc2626' : '#334155',
            textAlign: 'center',
          }}
        >
          {status}
        </p>
      )}

      {batch.status !== 'idle' && (
        <div
          style={{
            marginTop: '0.75rem',
            padding: '0.6rem',
            borderRadius: '8px',
            backgroundColor: '#ffffff',
            border: '1px solid #e2e8f0',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.75rem',
              fontWeight: 700,
              marginBottom: '0.35rem',
            }}
          >
            <span style={{ textTransform: 'capitalize' }}>
              {batch.status} · {batch.currentIndex}/{batch.total || batch.maxRows}
            </span>
            {!isRunning && (
              <button
                onClick={handleClear}
                style={{
                  padding: '0.15rem 0.5rem',
                  fontSize: '0.68rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: '#f1f5f9',
                  color: '#475569',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                }}
              >
                Clear
              </button>
            )}
          </div>

          {batch.currentConference && (
            <div
              style={{
                fontSize: '0.72rem',
                color: '#475569',
                marginBottom: '0.4rem',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
              title={batch.currentConference}
            >
              {batch.currentConference}
            </div>
          )}

          {batch.results.length > 0 && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.3rem',
                maxHeight: '150px',
                overflowY: 'auto',
              }}
            >
              {batch.results.map((r, i) => (
                <div
                  key={`${r.url}-${i}`}
                  style={{
                    fontSize: '0.7rem',
                    padding: '0.3rem 0.45rem',
                    borderRadius: '6px',
                    backgroundColor: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.4rem',
                  }}
                >
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontWeight: 600,
                    }}
                    title={r.name}
                  >
                    {i + 1}. {r.name}
                  </span>
                  <span style={{ color: statusColor(r.status), fontWeight: 700, flexShrink: 0 }}>
                    {statusBadge(r.status)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(<Popup />);
