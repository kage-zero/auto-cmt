export type UploadResult = {
  status: 'uploaded' | 'disabled' | 'failed' | 'manual-required';
  method?: 'file-input' | 'drag-drop';
  message?: string;
  fileName?: string;
};

export interface BatchUploadSummary {
  status: 'uploaded' | 'disabled' | 'partial' | 'failed' | 'manual-required';
  results: UploadResult[];
  message: string;
}

/**
 * Creates a DataTransfer instance or a polyfilled container for Node/jsdom environments.
 */
function createDataTransfer() {
  if (typeof DataTransfer !== 'undefined') {
    return new DataTransfer();
  }
  const filesList: File[] = [];
  return {
    items: {
      add: (f: File) => filesList.push(f),
    },
    files: filesList as unknown as FileList,
  };
}

/**
 * Counts currently uploaded files displayed in CMT's DOM list.
 */
export function getUploadedFileCount(doc: Document = document): number {
  const list = doc.querySelectorAll('ul.inline-list > li, ul[data-bind*="foreach: files"] > li');
  return list.length;
}

/**
 * Checks if a file with matching name is rendered in CMT's uploaded files list.
 */
export function isFileNameUploaded(fileName: string, doc: Document = document): boolean {
  const links = Array.from(doc.querySelectorAll('ul.inline-list a, ul[data-bind*="foreach: files"] a'));
  const lowerName = fileName.toLowerCase();
  return links.some(a => (a.textContent || '').toLowerCase().includes(lowerName));
}

/**
 * Checks whether CMT is currently showing its "Uploading files..." spinner.
 */
function isCmtUploading(doc: Document): boolean {
  const indicators = Array.from(doc.querySelectorAll<HTMLElement>('div[data-bind*="uploading"], span'));
  return indicators.some(el => {
    const text = el.textContent?.trim().toLowerCase() ?? '';
    if (!text.includes('uploading files')) return false;
    const style = el.getAttribute('style') ?? '';
    return !style.includes('display: none');
  });
}

/**
 * Polls the DOM until upload success is verified or timeout occurs.
 */
export function waitForUploadSuccess(
  initialCount: number,
  fileName: string,
  timeoutMs = 15000,
  doc: Document = document
): Promise<boolean> {
  return new Promise(resolve => {
    const startTime = Date.now();
    const interval = setInterval(() => {
      const currentCount = getUploadedFileCount(doc);
      const nameMatch = isFileNameUploaded(fileName, doc);

      if (currentCount > initialCount || nameMatch) {
        clearInterval(interval);
        resolve(true);
        return;
      }

      const elapsed = Date.now() - startTime;
      // Allow extra time if CMT is actively displaying "Uploading files..."
      const maxWait = isCmtUploading(doc) ? timeoutMs * 2 : timeoutMs;
      if (elapsed >= maxWait) {
        clearInterval(interval);
        resolve(false);
      }
    }, 150);
  });
}

/**
 * Creates a DragEvent carrying the provided DataTransfer without triggering any OS file picker.
 */
function createSyntheticDragEvent(type: string, dataTransfer: any): Event {
  let evt: Event;
  try {
    evt = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
    if ((evt as any).dataTransfer?.files?.length) {
      return evt;
    }
  } catch (_e) {
    try {
      evt = new DragEvent(type, { bubbles: true, cancelable: true });
    } catch (_e2) {
      evt = new Event(type, { bubbles: true, cancelable: true });
    }
  }

  try {
    Object.defineProperty(evt, 'dataTransfer', {
      value: dataTransfer,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  } catch (_e) {
    (evt as any).dataTransfer = dataTransfer;
  }

  return evt;
}

/**
 * Strategy 1: Upload via CMT's existing hidden file input (`#submissionFormFile`).
 * NEVER clicks "Upload from Computer" or any button that opens an OS file dialog.
 */
async function tryFileInputUpload(
  file: File,
  initialCount: number,
  doc: Document,
  timeoutMs = 15000
): Promise<boolean> {
  const fileInput = doc.querySelector<HTMLInputElement>(
    '#submissionFormFile, input[type="file"][id*="File"], input[type="file"]'
  );

  if (!fileInput) {
    return false;
  }

  try {
    const dataTransfer = createDataTransfer();
    dataTransfer.items.add(file);

    try {
      fileInput.files = dataTransfer.files as FileList;
    } catch (_e) {
      Object.defineProperty(fileInput, 'files', {
        value: dataTransfer.files,
        writable: true,
        configurable: true,
      });
    }

    fileInput.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));

    console.log(`[PDF UPLOADER] Dispatched change event on file input for "${file.name}", waiting for CMT...`);
    return await waitForUploadSuccess(initialCount, file.name, timeoutMs, doc);
  } catch (err: any) {
    console.warn(`[PDF UPLOADER] File input strategy error: ${err.message}`);
    return false;
  }
}

/**
 * Strategy 2: Upload via CMT's Drag & Drop area (`#fileDropBox`).
 * CMT's modern XHR uploader binds Knockout event:{ dragover, dragleave, drop } directly
 * on #fileDropBox, so dropping a DataTransfer File uploads silently with no OS popup.
 */
async function tryDragDropUpload(
  file: File,
  initialCount: number,
  doc: Document,
  timeoutMs = 15000
): Promise<boolean> {
  const dropBox = doc.querySelector<HTMLElement>('#fileDropBox, .dropTarget');
  if (!dropBox) {
    console.warn('[PDF UPLOADER] Drop target (#fileDropBox) not found in DOM');
    return false;
  }

  try {
    const dataTransfer = createDataTransfer();
    dataTransfer.items.add(file);

    dropBox.dispatchEvent(createSyntheticDragEvent('dragenter', dataTransfer));
    dropBox.dispatchEvent(createSyntheticDragEvent('dragover', dataTransfer));
    dropBox.dispatchEvent(createSyntheticDragEvent('drop', dataTransfer));

    console.log(`[PDF UPLOADER] Dispatched synthetic drop on #fileDropBox for "${file.name}", waiting for CMT...`);
    return await waitForUploadSuccess(initialCount, file.name, timeoutMs, doc);
  } catch (err: any) {
    console.warn(`[PDF UPLOADER] Drag & drop strategy error: ${err.message}`);
    return false;
  }
}

/**
 * Main entry point: Attempts to attach a single File directly to CMT's submission form
 * without ever clicking a button that opens an OS file dialog.
 */
export async function uploadPdfToCmt(
  file: File,
  doc: Document = document,
  timeoutMs = 15000
): Promise<UploadResult> {
  const initialCount = getUploadedFileCount(doc);

  if (isFileNameUploaded(file.name, doc)) {
    return {
      status: 'uploaded',
      method: 'file-input',
      fileName: file.name,
      message: `File "${file.name}" is already present in submission files.`,
    };
  }

  console.log(`[PDF UPLOADER] Starting silent upload for "${file.name}" (${file.size} bytes)`);

  // Prefer #fileDropBox (CMT's modern XHR uploader) when no <input type="file"> exists in DOM.
  const hasFileInput = Boolean(
    doc.querySelector('#submissionFormFile, input[type="file"][id*="File"], input[type="file"]')
  );

  if (hasFileInput) {
    const fileInputSuccess = await tryFileInputUpload(file, initialCount, doc, timeoutMs);
    if (fileInputSuccess) {
      console.log(`[PDF UPLOADER] Upload SUCCESS via file input: "${file.name}"`);
      return {
        status: 'uploaded',
        method: 'file-input',
        fileName: file.name,
        message: `File "${file.name}" attached successfully via file input.`,
      };
    }
    console.warn('[PDF UPLOADER] File input strategy failed or timed out. Trying #fileDropBox drop...');
  }

  const dragDropSuccess = await tryDragDropUpload(file, initialCount, doc, timeoutMs);
  if (dragDropSuccess) {
    console.log(`[PDF UPLOADER] Upload SUCCESS via Drag & Drop: "${file.name}"`);
    return {
      status: 'uploaded',
      method: 'drag-drop',
      fileName: file.name,
      message: `File "${file.name}" attached successfully via Drag & Drop.`,
    };
  }

  console.error(`[PDF UPLOADER] Could not attach "${file.name}" automatically.`);
  return {
    status: 'failed',
    fileName: file.name,
    message: 'PDF could not be attached automatically. Please upload it manually.',
  };
}

/**
 * Sequentially attaches up to 3 documents (Paper PDF + optional supporting docs)
 * to the CMT submission form, waiting for each file before sending the next.
 */
export async function uploadDocumentsToCmt(
  files: File[],
  doc: Document = document,
  timeoutMs = 15000
): Promise<BatchUploadSummary> {
  if (files.length === 0) {
    return {
      status: 'manual-required',
      results: [],
      message: 'No stored documents found. Please upload files manually.',
    };
  }

  const results: UploadResult[] = [];
  for (const file of files) {
    const result = await uploadPdfToCmt(file, doc, timeoutMs);
    results.push(result);
    if (result.status !== 'uploaded') {
      console.warn(`[PDF UPLOADER] Stopping further checks or continuing after failed file: "${file.name}"`);
    }
  }

  const uploadedCount = results.filter(r => r.status === 'uploaded').length;
  if (uploadedCount === results.length) {
    return {
      status: 'uploaded',
      results,
      message: `Attached ${uploadedCount}/${results.length} file(s) automatically.`,
    };
  }
  if (uploadedCount > 0) {
    return {
      status: 'partial',
      results,
      message: `Attached ${uploadedCount}/${results.length} file(s). Please upload remaining file(s) manually.`,
    };
  }
  return {
    status: 'failed',
    results,
    message: 'Files could not be attached automatically. Please upload them manually.',
  };
}
