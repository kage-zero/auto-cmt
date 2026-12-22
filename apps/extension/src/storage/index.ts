import { Author, Paper, ExtensionSettings } from '../shared/schemas';

export type SupportingDocSlot = 1 | 2;

export interface StoredPdfBase64 {
  base64: string;
  fileName: string;
  mimeType?: string;
  size?: number;
  updatedAt: number;
}

export const storage = {
  async getAuthors(): Promise<Author[]> {
    const data = await chrome.storage.local.get('authors');
    return data.authors || [];
  },
  async saveAuthors(authors: Author[]): Promise<void> {
    await chrome.storage.local.set({ authors });
  },
  async getPapers(): Promise<Paper[]> {
    const data = await chrome.storage.local.get('papers');
    return data.papers || [];
  },
  async savePapers(papers: Paper[]): Promise<void> {
    await chrome.storage.local.set({ papers });
  },
  async getSelectedPaperId(): Promise<string | null> {
    const data = await chrome.storage.local.get('selectedPaperId');
    return data.selectedPaperId || null;
  },
  async setSelectedPaperId(selectedPaperId: string): Promise<void> {
    await chrome.storage.local.set({ selectedPaperId });
  },
  async getSettings(): Promise<ExtensionSettings> {
    const data = await chrome.storage.local.get('settings');
    return data.settings || { autoUploadPdf: true, modelName: 'nvidia/nemotron-3.5-lightning-30b-a3b', rememberApiKey: true };
  },
  async saveSettings(settings: ExtensionSettings): Promise<void> {
    await chrome.storage.local.set({ settings });
  },

  // ── Main Paper PDF storage (Slot 0 — PAPER only) ─────────────────────────
  async savePdfBase64(
    paperId: string,
    base64: string,
    fileName: string,
    mimeType = 'application/pdf',
    size = 0
  ): Promise<void> {
    const payload: StoredPdfBase64 = { base64, fileName, mimeType, size, updatedAt: Date.now() };
    const updates: Record<string, StoredPdfBase64> = {
      [`pdf_b64_${paperId}`]: payload,
      pdf_b64_active: payload,
    };
    await chrome.storage.local.set(updates);
  },

  async getPdfBase64(paperId?: string): Promise<StoredPdfBase64 | null> {
    const keys = paperId
      ? [`pdf_b64_${paperId}`, 'pdf_b64_active']
      : ['pdf_b64_active'];
    const data = await chrome.storage.local.get(keys);
    if (paperId && data[`pdf_b64_${paperId}`]?.base64) {
      return data[`pdf_b64_${paperId}`] as StoredPdfBase64;
    }
    if (data['pdf_b64_active']?.base64) {
      return data['pdf_b64_active'] as StoredPdfBase64;
    }
    return null;
  },

  // ── Supporting document storage (Slots 1 & 2 — optional) ─────────────────
  async saveSupportingDocBase64(
    paperId: string,
    slot: SupportingDocSlot,
    base64: string,
    fileName: string,
    mimeType = 'application/octet-stream',
    size = 0
  ): Promise<void> {
    const payload: StoredPdfBase64 = { base64, fileName, mimeType, size, updatedAt: Date.now() };
    await chrome.storage.local.set({ [`sup_doc_${paperId}_${slot}`]: payload });
  },

  async getSupportingDocBase64(
    paperId: string,
    slot: SupportingDocSlot
  ): Promise<StoredPdfBase64 | null> {
    const key = `sup_doc_${paperId}_${slot}`;
    const data = await chrome.storage.local.get(key);
    return data[key]?.base64 ? (data[key] as StoredPdfBase64) : null;
  },

  async deleteSupportingDocBase64(paperId: string, slot: SupportingDocSlot): Promise<void> {
    await chrome.storage.local.remove(`sup_doc_${paperId}_${slot}`);
  },

  /**
   * Returns all stored documents for a paper in upload order:
   * [Paper PDF, Supporting Doc 1, Supporting Doc 2].
   */
  async getAllPaperDocuments(paperId: string): Promise<StoredPdfBase64[]> {
    const [paperPdf, doc1, doc2] = await Promise.all([
      storage.getPdfBase64(paperId),
      storage.getSupportingDocBase64(paperId, 1),
      storage.getSupportingDocBase64(paperId, 2),
    ]);
    return [paperPdf, doc1, doc2].filter((d): d is StoredPdfBase64 => Boolean(d?.base64));
  },

  async deletePdfBase64(paperId: string): Promise<void> {
    await chrome.storage.local.remove([
      `pdf_b64_${paperId}`,
      `sup_doc_${paperId}_1`,
      `sup_doc_${paperId}_2`,
      'pdf_b64_active',
    ]);
  },
};
