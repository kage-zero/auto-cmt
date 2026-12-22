import {
  fillTitleAndAbstract,
  fillAuthors,
  scrapeFormMeta,
  scrapeAdditionalQuestions,
  fillAdditionalQuestions,
} from './cmt-logic';
import { getSelectedPaper, getAuthors } from '../shared/api-helpers';
import { storage, StoredPdfBase64 } from '../storage';
import { uploadDocumentsToCmt, BatchUploadSummary } from './pdf-uploader';

function storedDocToFile(doc: StoredPdfBase64): File {
  const binary = atob(doc.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const mimeType = doc.mimeType || 'application/pdf';
  const blob = new Blob([bytes], { type: mimeType });
  return new File([blob], doc.fileName, { type: mimeType });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'EXECUTE') {
    console.log('[CONTENT] EXECUTE received — starting fill pipeline');
    runFillPipeline(sendResponse);
    return true; // keep async channel open
  }
});

function waitForFormReady(timeoutMs = 8000): Promise<void> {
  return new Promise(resolve => {
    if (document.getElementById('titleTextbox')) {
      resolve();
      return;
    }

    const observer = new MutationObserver(() => {
      if (document.getElementById('titleTextbox')) {
        clearTimeout(timer);
        observer.disconnect();
        resolve();
      }
    });

    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
    });

    const timer = setTimeout(() => {
      observer.disconnect();
      resolve();
    }, timeoutMs);
  });
}

async function runFillPipeline(sendResponse: (r: any) => void) {
  try {
    await waitForFormReady();

    // ── Load stored data ──────────────────────────────────────────────────
    const [paper, authors, settings] = await Promise.all([
      getSelectedPaper(),
      getAuthors(),
      storage.getSettings(),
    ]);

    if (!paper) {
      sendResponse({ status: 'error', error: 'No paper found. Upload a paper PDF in extension options.' });
      return;
    }

    console.log(`[CONTENT] Loaded paper: "${paper.title}", authors: ${authors.length}`);

    // ── STEP 1 & 2: Deterministic fills (no LLM) ─────────────────────────
    console.log('[CONTENT] Step 1: Filling title & abstract...');
    await fillTitleAndAbstract(paper);

    console.log('[CONTENT] Step 2: Adding co-authors...');
    const coAuthors = authors.filter(a => a.email !== paper.primaryContactId);
    await fillAuthors(coAuthors);

    // ── STEP 3: Automatic Document Attachment (Paper PDF + up to 2 Supporting Docs)
    let pdfResult: BatchUploadSummary = {
      status: 'disabled',
      results: [],
      message: 'PDF auto-upload is OFF.',
    };
    if (!settings.autoUploadPdf) {
      console.log('[CONTENT] PDF auto-upload is OFF in settings.');
      pdfResult = {
        status: 'disabled',
        results: [],
        message: 'PDF auto-upload is OFF. Please upload files manually.',
      };
    } else {
      console.log(`[CONTENT] PDF auto-upload is ON — attaching stored documents for paper ID: ${paper.id}...`);
      const storedDocs = await storage.getAllPaperDocuments(paper.id).catch(() => []);
      if (storedDocs.length === 0) {
        console.warn('[CONTENT] No stored documents found for paper:', paper.id);
        pdfResult = {
          status: 'manual-required',
          results: [],
          message: 'No stored documents found. Please upload them manually.',
        };
      } else {
        const files = storedDocs.map(storedDocToFile);
        pdfResult = await uploadDocumentsToCmt(files);
      }
    }

    if (pdfResult.status === 'uploaded') {
      console.log(`[CONTENT] ✅ Document Attachment Success: ${pdfResult.message}`);
    } else if (pdfResult.status === 'partial' || pdfResult.status === 'failed' || pdfResult.status === 'manual-required') {
      console.warn(`[CONTENT] ⚠️ Document Attachment Warning: ${pdfResult.message}`);
    }

    // ── STEP 4: Scrape additional questions for LLM ────────────────────────
    console.log('[CONTENT] Step 4: Scraping additional questions for LLM...');
    const additionalFields = scrapeAdditionalQuestions();
    const meta = scrapeFormMeta();

    if (additionalFields.length === 0) {
      console.log('[CONTENT] No additional questions found. Done without LLM call.');
      sendResponse({
        status: 'success',
        model: 'none (deterministic only)',
        pdfUpload: pdfResult,
      });
      return;
    }

    console.log(`[CONTENT] Found ${additionalFields.length} additional fields — calling LLM via background...`);

    // ── STEP 5: LLM call (routed through background service worker) ───────
    const payload = {
      paper: {
        title: paper.title,
        abstract: paper.abstract,
        keywords: paper.keywords,
        fullText: paper.fullText,
      },
      conference: {
        name: meta.conference,
        welcomeText: meta.welcomeText,
      },
      fields: additionalFields,
      authorSummary: {
        emails: authors.map(a => a.email),
        organizations: authors.map(a => a.organization),
        domains: authors.map(a => a.organization),
      },
    };

    chrome.runtime.sendMessage({ type: 'DECIDE', payload }, (bgResponse) => {
      if (chrome.runtime.lastError) {
        sendResponse({ status: 'error', error: chrome.runtime.lastError.message, pdfUpload: pdfResult });
        return;
      }

      if (bgResponse?.status !== 'success') {
        sendResponse({ status: 'error', error: bgResponse?.error || 'LLM request failed', pdfUpload: pdfResult });
        return;
      }

      // ── STEP 6: Fill additional questions with LLM answers ────────────
      console.log('[CONTENT] Step 6: Filling additional questions from LLM answers...');
      try {
        fillAdditionalQuestions(bgResponse.data.answers);
        sendResponse({
          status: 'success',
          model: bgResponse.data.model,
          pdfUpload: pdfResult,
        });
      } catch (err: any) {
        sendResponse({ status: 'error', error: `Fill error: ${err.message}`, pdfUpload: pdfResult });
      }
    });

  } catch (err: any) {
    console.error('[CONTENT] Pipeline error:', err);
    sendResponse({ status: 'error', error: err.message });
  }
}
