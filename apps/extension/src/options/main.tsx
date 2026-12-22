import React, { useState, useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { storage, SupportingDocSlot } from '../storage';
import { Author, Paper, ExtensionSettings, SupportingDocMeta } from '../shared/schemas';
import { saveApiKey, loadApiKey, isApiKeySet } from '../background/key-store';

// --- Design Tokens ---
const THEME = {
  colors: {
    bg: '#f8fafc',
    card: '#ffffff',
    border: '#e2e8f0',
    textPrimary: '#0f172a',
    textSecondary: '#64748b',
    accent: '#6366f1', // Indigo
    accentHover: '#4f46e5',
    success: '#10b981',
    successBg: '#ecfdf5',
    error: '#ef4444',
    errorBg: '#fef2f2',
    warning: '#f59e0b',
    muted: '#f1f5f9',
  },
  shadows: {
    sm: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
    md: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)',
    lg: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
  },
  radius: {
    sm: '4px',
    md: '8px',
    lg: '12px',
    full: '9999px',
  }
};

// --- UI Components ---

const Card = ({ children, style, className }: any) => (
  <div style={{
    backgroundColor: THEME.colors.card,
    borderRadius: THEME.radius.lg,
    border: `1px solid ${THEME.colors.border}`,
    boxShadow: THEME.shadows.sm,
    padding: '1.5rem',
    ...style
  }}>
    {children}
  </div>
);

const Button = ({ children, onClick, variant = 'primary', disabled, style }: any) => {
  const variants: any = {
    primary: { bg: THEME.colors.accent, color: '#fff', hover: THEME.colors.accentHover },
    secondary: { bg: THEME.colors.muted, color: THEME.colors.textPrimary, hover: '#e2e8f0' },
    danger: { bg: THEME.colors.error, color: '#fff', hover: '#dc2626' },
    ghost: { bg: 'transparent', color: THEME.colors.textSecondary, hover: THEME.colors.muted },
  };
  const v = variants[variant];
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        padding: '0.5rem 1rem',
        borderRadius: THEME.radius.md,
        backgroundColor: v.bg,
        color: v.color,
        fontWeight: '600',
        fontSize: '0.875rem',
        border: 'none',
        cursor: disabled ? 'not-allowed' : 'pointer',
        transition: 'all 0.2s ease',
        opacity: disabled ? 0.6 : 1,
        ...style
      }}
      onMouseEnter={(e) => !disabled && (e.currentTarget.style.backgroundColor = v.hover)}
      onMouseLeave={(e) => !disabled && (e.currentTarget.style.backgroundColor = v.bg)}
    >
      {children}
    </button>
  );
};

const Input = ({ label, children, ...props }: any) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '1rem' }}>
    {label && <label style={{ fontSize: '0.85rem', fontWeight: '600', color: THEME.colors.textSecondary }}>{label}</label>}
    {children || <input {...props} style={{
      padding: '0.625rem 0.875rem',
      borderRadius: THEME.radius.md,
      border: `1px solid ${THEME.colors.border}`,
      fontSize: '0.9rem',
      outline: 'none',
      width: '100%',
      boxSizing: 'border-box',
      transition: 'border-color 0.2s ease',
    }} />}
  </div>
);

const Badge = ({ children, variant = 'muted' }: any) => {
  const variants: any = {
    muted: { bg: THEME.colors.muted, color: THEME.colors.textSecondary },
    success: { bg: THEME.colors.successBg, color: THEME.colors.success },
    accent: { bg: '#eef2ff', color: THEME.colors.accent },
  };
  const v = variants[variant];
  return (
    <span style={{
      fontSize: '0.7rem',
      fontWeight: '700',
      padding: '0.2rem 0.5rem',
      borderRadius: THEME.radius.full,
      backgroundColor: v.bg,
      color: v.color,
      textTransform: 'uppercase',
      letterSpacing: '0.025em',
    }}>
      {children}
    </span>
  );
};

// --- Main Options Application ---

const Options = () => {
  const [activeTab, setActiveTab] = useState<'library' | 'setup'>('library');
  const [papers, setPapers] = useState<Paper[]>([]);
  const [selectedPaperId, setSelectedPaperId] = useState<string | null>(null);
  const [settings, setSettings] = useState<ExtensionSettings>({
    autoUploadPdf: false,
    modelName: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    rememberApiKey: true,
  });

  // API Key State
  const [nvidiaKeyInput, setNvidiaKeyInput] = useState('');
  const [tavilyKeyInput, setTavilyKeyInput] = useState('');
  const [isNvidiaKeySaved, setIsNvidiaKeySaved] = useState(false);
  const [isTavilyKeySaved, setIsTavilyKeySaved] = useState(false);
  const [isTestingConn, setIsTestingConn] = useState(false);
  const [connStatus, setConnStatus] = useState<string | null>(null);

  // PDF Extraction & 3-Document Upload State
  const [isExtracting, setIsExtracting] = useState(false);
  const [pendingPaperFileName, setPendingPaperFileName] = useState<string>('');
  const [pendingSupportingDocs, setPendingSupportingDocs] = useState<
    Partial<Record<SupportingDocSlot, { base64: string; fileName: string; mimeType: string; size: number }>>
  >({});
  const [extractedData, setExtractedData] = useState<{
    title: string;
    abstract: string;
    authors: Author[];
    primaryAuthorIndex: number;
  } | null>(null);

  // Library Edit State
  const [editingPaper, setEditingPaper] = useState<{
    id: string;
    title: string;
    abstract: string;
    keywordsText: string;
    authors: Author[];
    primaryAuthorIndex: number;
    paperFileName: string;
    supportingDocs: SupportingDocMeta[];
  } | null>(null);

  const [notification, setNotification] = useState<string | null>(null);

  useEffect(() => {
    storage.getPapers().then(loadedPapers => {
      setPapers(loadedPapers);
      storage.getSelectedPaperId().then(selectedId => {
        if (selectedId && loadedPapers.some(p => p.id === selectedId)) {
          setSelectedPaperId(selectedId);
        } else if (loadedPapers.length > 0) {
          setSelectedPaperId(loadedPapers[0].id);
          storage.setSelectedPaperId(loadedPapers[0].id);
        }
      });
    });
    storage.getSettings().then(setSettings);
    isApiKeySet('nvidia').then(setIsNvidiaKeySaved);
    isApiKeySet('tavily').then(setIsTavilyKeySaved);
    loadApiKey('nvidia').then(val => setNvidiaKeyInput(val));
    loadApiKey('tavily').then(val => setTavilyKeyInput(val));
  }, []);

  const showToast = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 4000);
  };

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        resolve(dataUrl.split(',')[1] || '');
      };
      reader.onerror = () => reject(new Error('Failed to read file.'));
      reader.readAsDataURL(file);
    });

  const handlePendingSupportingDoc = async (
    slot: SupportingDocSlot,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const base64 = await readFileAsBase64(file);
    setPendingSupportingDocs(prev => ({
      ...prev,
      [slot]: {
        base64,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
      },
    }));
    showToast(`✓ Added Supporting Document ${slot}: ${file.name}`);
    e.target.value = '';
  };

  const handleReplacePaperPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!editingPaper) return;
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      alert('Slot 1 is for the PAPER PDF only (.pdf).');
      return;
    }
    const base64 = await readFileAsBase64(file);
    await storage.savePdfBase64(editingPaper.id, base64, file.name, 'application/pdf', file.size);
    setEditingPaper({ ...editingPaper, paperFileName: file.name });
    showToast(`✓ Updated Paper PDF: ${file.name}`);
    e.target.value = '';
  };

  const handleEditSupportingDoc = async (
    slot: SupportingDocSlot,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    if (!editingPaper) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const base64 = await readFileAsBase64(file);
    const mimeType = file.type || 'application/octet-stream';
    await storage.saveSupportingDocBase64(
      editingPaper.id,
      slot,
      base64,
      file.name,
      mimeType,
      file.size
    );
    const filtered = editingPaper.supportingDocs.filter(d => d.slot !== slot);
    const updatedDocs = [...filtered, { slot, fileName: file.name, mimeType, size: file.size }].sort(
      (a, b) => a.slot - b.slot
    );
    setEditingPaper({ ...editingPaper, supportingDocs: updatedDocs });
    showToast(`✓ Saved Supporting Document ${slot}: ${file.name}`);
    e.target.value = '';
  };

  const handleRemoveEditSupportingDoc = async (slot: SupportingDocSlot) => {
    if (!editingPaper) return;
    await storage.deleteSupportingDocBase64(editingPaper.id, slot);
    setEditingPaper({
      ...editingPaper,
      supportingDocs: editingPaper.supportingDocs.filter(d => d.slot !== slot),
    });
    showToast(`Removed Supporting Document ${slot}`);
  };

  const handlePdfUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      alert('Please upload a valid PAPER PDF file (.pdf) in the first slot.');
      return;
    }

    setIsExtracting(true);
    setPendingPaperFileName(file.name);
    setNotification('Extracting paper metadata...');

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1];

      storage
        .savePdfBase64('temp_pending_pdf', base64, file.name, 'application/pdf', file.size)
        .catch(() => {});

      chrome.runtime.sendMessage(
        { type: 'EXTRACT_PDF', payload: { pdfBase64: base64 } },
        (response) => {
          setIsExtracting(false);
          if (chrome.runtime.lastError) {
            alert(`Error: ${chrome.runtime.lastError.message}`);
            return;
          }
          if (response?.status !== 'success') {
            alert(`Failed to extract PDF: ${response?.error || 'Unknown error'}`);
            return;
          }

          const res = response.data;
          setExtractedData({
            title: res.title || '',
            abstract: res.abstract || '',
            authors: (res.authors || []).map((a: any) => ({
              email: a.email || '',
              firstName: a.firstName || '',
              lastName: a.lastName || '',
              organization: a.organization || '',
              countryCode: a.countryCode || 'India',
            })),
            primaryAuthorIndex: 0,
          });
          showToast('✓ PAPER PDF processed! Review details & attach optional supporting docs.');
        }
      );
    };
    reader.readAsDataURL(file);
  };

  const saveExtractedPaperAndAuthors = async () => {
    if (!extractedData) return;
    if (!extractedData.title.trim()) {
      alert('Paper Title cannot be empty');
      return;
    }
    const newPaperId = 'paper_' + Date.now();
    const pendingPdf = await storage.getPdfBase64('temp_pending_pdf').catch(() => null);
    if (pendingPdf) {
      await storage
        .savePdfBase64(
          newPaperId,
          pendingPdf.base64,
          pendingPdf.fileName,
          pendingPdf.mimeType || 'application/pdf',
          pendingPdf.size || 0
        )
        .catch(() => {});
    }

    const supportingDocsMeta: SupportingDocMeta[] = [];
    for (const slot of [1, 2] as SupportingDocSlot[]) {
      const doc = pendingSupportingDocs[slot];
      if (!doc) continue;
      await storage
        .saveSupportingDocBase64(newPaperId, slot, doc.base64, doc.fileName, doc.mimeType, doc.size)
        .catch(() => {});
      supportingDocsMeta.push({
        slot,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        size: doc.size,
      });
    }

    const primaryAuthor = extractedData.authors[extractedData.primaryAuthorIndex] || extractedData.authors[0];
    const newPaper: Paper = {
      id: newPaperId,
      title: extractedData.title,
      abstract: extractedData.abstract,
      keywords: [],
      fullText: '',
      authors: extractedData.authors,
      primaryContactId: primaryAuthor?.email || '',
      paperFileName: pendingPdf?.fileName || pendingPaperFileName || undefined,
      supportingDocs: supportingDocsMeta,
      createdAt: Date.now(),
    };

    const updatedPapers = [newPaper, ...papers];
    setPapers(updatedPapers);
    setSelectedPaperId(newPaperId);
    await storage.savePapers(updatedPapers);
    await storage.setSelectedPaperId(newPaperId);
    showToast(`✓ Saved "${newPaper.title}" (${1 + supportingDocsMeta.length} doc${supportingDocsMeta.length > 0 ? 's' : ''})`);
    setExtractedData(null);
    setPendingPaperFileName('');
    setPendingSupportingDocs({});
  };

  const selectActivePaper = async (paperId: string) => {
    setSelectedPaperId(paperId);
    await storage.setSelectedPaperId(paperId);
    showToast('⭐ Active paper updated');
  };

  const startEditingPaper = (paper: Paper) => {
    const primaryIdx = paper.authors.findIndex(a => a.email === paper.primaryContactId);
    setEditingPaper({
      id: paper.id,
      title: paper.title,
      abstract: paper.abstract,
      keywordsText: (paper.keywords || []).join(', '),
      authors: paper.authors.map(a => ({ ...a })),
      primaryAuthorIndex: primaryIdx >= 0 ? primaryIdx : 0,
      paperFileName: paper.paperFileName || '',
      supportingDocs: (paper.supportingDocs || []).map(d => ({ ...d })),
    });
  };

  const cancelEditingPaper = () => {
    setEditingPaper(null);
  };

  const saveEditedPaper = async () => {
    if (!editingPaper) return;
    if (!editingPaper.title.trim()) {
      alert('Paper Title cannot be empty');
      return;
    }

    const keywords = editingPaper.keywordsText
      .split(',')
      .map(k => k.trim())
      .filter(Boolean);
    const primaryAuthor =
      editingPaper.authors[editingPaper.primaryAuthorIndex] || editingPaper.authors[0];

    const updatedPapers = papers.map(p =>
      p.id === editingPaper.id
        ? {
            ...p,
            title: editingPaper.title.trim(),
            abstract: editingPaper.abstract,
            keywords,
            authors: editingPaper.authors.map(a => ({ ...a })),
            paperFileName: editingPaper.paperFileName || p.paperFileName,
            supportingDocs: editingPaper.supportingDocs.map(d => ({ ...d })),
            primaryContactId: primaryAuthor?.email || '',
          }
        : p
    );

    setPapers(updatedPapers);
    await storage.savePapers(updatedPapers);
    showToast(`✓ Updated "${editingPaper.title.trim()}"`);
    setEditingPaper(null);
  };

  const removePaper = async (paperId: string) => {
    const updatedPapers = papers.filter(p => p.id !== paperId);
    setPapers(updatedPapers);
    await storage.savePapers(updatedPapers);
    await storage.deletePdfBase64(paperId).catch(() => {});
    if (editingPaper?.id === paperId) {
      setEditingPaper(null);
    }
    if (selectedPaperId === paperId) {
      const nextId = updatedPapers.length > 0 ? updatedPapers[0].id : null;
      setSelectedPaperId(nextId);
      if (nextId) await storage.setSelectedPaperId(nextId);
    }
    showToast('Paper removed');
  };

  const handleSaveNvidiaKey = async () => {
    await saveApiKey('nvidia', nvidiaKeyInput, settings.rememberApiKey);
    setIsNvidiaKeySaved(Boolean(nvidiaKeyInput));
    showToast('✓ NVIDIA Key saved');
  };

  const handleSaveTavilyKey = async () => {
    await saveApiKey('tavily', tavilyKeyInput, settings.rememberApiKey);
    setIsTavilyKeySaved(Boolean(tavilyKeyInput));
    showToast('✓ Tavily Key saved');
  };

  const handleTestConnection = async () => {
    setIsTestingConn(true);
    setConnStatus('Testing...');
    chrome.runtime.sendMessage(
      { type: 'TEST_CONNECTION', payload: { model: settings.modelName } },
      (res) => {
        setIsTestingConn(false);
        if (chrome.runtime.lastError) {
          setConnStatus(`❌ Error: ${chrome.runtime.lastError.message}`);
        } else if (res?.status === 'success') {
          setConnStatus(`✅ Success! ${res.data.model} responded in ${res.data.latencyMs}ms`);
        } else {
          setConnStatus(`❌ Failed: ${res?.error || 'Unknown error'}`);
        }
      }
    );
  };

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: THEME.colors.bg,
      color: THEME.colors.textPrimary,
      fontFamily: 'Inter, -apple-system, system-ui, sans-serif',
      padding: '2rem 1rem',
      display: 'flex',
      justifyContent: 'center'
    }}>
      <div style={{ width: '100%', maxWidth: '900px' }}>

        {/* Header */}
        <header style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '2rem'
        }}>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: '800', margin: 0, letterSpacing: '-0.025em' }}>
              Auto-CMT <span style={{ color: THEME.colors.accent }}>Settings</span>
            </h1>
            <p style={{ fontSize: '0.875rem', color: THEME.colors.textSecondary, margin: '0.25rem 0 0 0' }}>
              Configure your research automation environment
            </p>
          </div>
          <Badge variant="success">Extension Active</Badge>
        </header>

        {/* Global Notification */}
        {notification && (
          <div style={{
            position: 'fixed',
            top: '2rem',
            right: '2rem',
            backgroundColor: THEME.colors.textPrimary,
            color: '#fff',
            padding: '0.75rem 1.25rem',
            borderRadius: THEME.radius.md,
            fontSize: '0.875rem',
            fontWeight: '500',
            boxShadow: THEME.shadows.lg,
            zIndex: 1000,
            animation: 'slideIn 0.3s ease'
          }}>
            {notification}
          </div>
        )}

        {/* Tab Navigation */}
        <div style={{
          display: 'flex',
          gap: '0.5rem',
          marginBottom: '2rem',
          padding: '0.4rem',
          backgroundColor: THEME.colors.muted,
          borderRadius: THEME.radius.md,
          width: 'fit-content'
        }}>
          {(['library', 'setup'] as const).map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              style={{
                padding: '0.5rem 1.25rem',
                borderRadius: THEME.radius.sm,
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.875rem',
                fontWeight: '600',
                transition: 'all 0.2s ease',
                backgroundColor: activeTab === tab ? '#fff' : 'transparent',
                color: activeTab === tab ? THEME.colors.textPrimary : THEME.colors.textSecondary,
                boxShadow: activeTab === tab ? THEME.shadows.sm : 'none',
              }}
            >
              {tab === 'library' ? '📚 Paper Library' : '🔑 AI Setup'}
            </button>
          ))}
        </div>

        {activeTab === 'library' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>

            {/* Upload Section — Max 3 Documents */}
            <Card style={{ borderStyle: 'dashed', borderWidth: '2px', borderColor: THEME.colors.accent }}>
              <h2 style={{ fontSize: '1.1rem', fontWeight: '700', margin: '0 0 0.35rem 0' }}>
                Import Research Paper (Max 3 Documents)
              </h2>
              <p style={{ fontSize: '0.85rem', color: THEME.colors.textSecondary, margin: '0 0 1.25rem 0' }}>
                Upload your actual <strong>PAPER PDF</strong> in Slot 1, and optionally add up to 2 <strong>supporting documents</strong> (e.g. similarity score report, AI score report, or any related document).
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                {/* Slot 1: PAPER PDF only */}
                <div style={{
                  padding: '1rem',
                  borderRadius: THEME.radius.md,
                  backgroundColor: '#eef2ff',
                  border: `1px solid ${THEME.colors.accent}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '1rem',
                  flexWrap: 'wrap',
                }}>
                  <div style={{ textAlign: 'left', flex: 1 }}>
                    <div style={{ fontSize: '0.9rem', fontWeight: '700', color: THEME.colors.textPrimary }}>
                      1. PAPER PDF * <Badge variant="accent">Paper only</Badge>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary, marginTop: '0.2rem' }}>
                      Upload ONLY your main research PAPER PDF here. Used to extract title, abstract, and authors.
                    </div>
                    {pendingPaperFileName && (
                      <div style={{ fontSize: '0.78rem', fontWeight: '600', color: THEME.colors.success, marginTop: '0.25rem' }}>
                        ✓ Selected: {pendingPaperFileName}
                      </div>
                    )}
                  </div>
                  <div>
                    <input
                      type="file"
                      accept=".pdf,application/pdf"
                      onChange={handlePdfUpload}
                      disabled={isExtracting}
                      id="pdf-upload"
                      style={{ display: 'none' }}
                    />
                    <label htmlFor="pdf-upload" style={{
                      display: 'inline-block',
                      padding: '0.6rem 1.1rem',
                      backgroundColor: isExtracting ? THEME.colors.muted : THEME.colors.accent,
                      color: isExtracting ? THEME.colors.textSecondary : '#fff',
                      borderRadius: THEME.radius.md,
                      fontWeight: '600',
                      fontSize: '0.82rem',
                      cursor: isExtracting ? 'not-allowed' : 'pointer',
                    }}>
                      {isExtracting ? '⏳ Extracting...' : '📄 Select PAPER PDF'}
                    </label>
                  </div>
                </div>

                {/* Slots 2 & 3: Supporting Documents */}
                {([1, 2] as SupportingDocSlot[]).map(slot => {
                  const doc = pendingSupportingDocs[slot];
                  return (
                    <div key={slot} style={{
                      padding: '0.9rem 1rem',
                      borderRadius: THEME.radius.md,
                      backgroundColor: THEME.colors.muted,
                      border: `1px solid ${THEME.colors.border}`,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '1rem',
                      flexWrap: 'wrap',
                    }}>
                      <div style={{ textAlign: 'left', flex: 1 }}>
                        <div style={{ fontSize: '0.88rem', fontWeight: '700', color: THEME.colors.textPrimary }}>
                          {slot + 1}. Supporting Document {slot} <Badge>Optional</Badge>
                        </div>
                        <div style={{ fontSize: '0.76rem', color: THEME.colors.textSecondary, marginTop: '0.2rem' }}>
                          Supporting document for the actual PAPER (e.g., similarity score report, AI score report, or any related file).
                        </div>
                        {doc && (
                          <div style={{ fontSize: '0.78rem', fontWeight: '600', color: THEME.colors.success, marginTop: '0.25rem' }}>
                            ✓ Attached: {doc.fileName}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                        <input
                          type="file"
                          accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                          onChange={e => handlePendingSupportingDoc(slot, e)}
                          id={`supporting-doc-${slot}`}
                          style={{ display: 'none' }}
                        />
                        <label htmlFor={`supporting-doc-${slot}`} style={{
                          display: 'inline-block',
                          padding: '0.5rem 0.9rem',
                          backgroundColor: '#fff',
                          color: THEME.colors.textPrimary,
                          border: `1px solid ${THEME.colors.border}`,
                          borderRadius: THEME.radius.md,
                          fontWeight: '600',
                          fontSize: '0.78rem',
                          cursor: 'pointer',
                        }}>
                          {doc ? 'Replace' : '📎 Add File'}
                        </label>
                        {doc && (
                          <Button
                            onClick={() => setPendingSupportingDocs(prev => {
                              const next = { ...prev };
                              delete next[slot];
                              return next;
                            })}
                            variant="ghost"
                            style={{ fontSize: '0.75rem', color: THEME.colors.error, padding: '0.35rem 0.5rem' }}
                          >
                            Remove
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>

            {/* Extraction Review */}
            {extractedData && (
              <Card style={{ borderLeft: `4px solid ${THEME.colors.accent}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                  <h2 style={{ fontSize: '1.1rem', fontWeight: '700', margin: 0 }}>Review Extracted Data</h2>
                  <Badge variant="accent">AI Generated</Badge>
                </div>
                <div style={{ display: 'grid', gap: '1rem' }}>
                  <Input label="Paper Title *" value={extractedData.title} onChange={e => setExtractedData({ ...extractedData, title: e.target.value })} />
                  <Input label="Abstract">
                    <textarea
                      value={extractedData.abstract}
                      onChange={e => setExtractedData({ ...extractedData, abstract: e.target.value })}
                      style={{
                        padding: '0.625rem 0.875rem',
                        borderRadius: THEME.radius.md,
                        border: `1px solid ${THEME.colors.border}`,
                        fontSize: '0.9rem',
                        width: '100%',
                        minHeight: '100px',
                        boxSizing: 'border-box'
                      }}
                    />
                  </Input>

                  <div style={{ marginTop: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                      <h3 style={{ fontSize: '0.9rem', fontWeight: '600' }}>Authors</h3>
                      <Button onClick={() => setExtractedData({ ...extractedData, authors: [...extractedData.authors, { email: '', firstName: '', lastName: '', organization: '', countryCode: 'India' }] })} variant="secondary" style={{ fontSize: '0.75rem' }}>
                        + Add Author
                      </Button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                      {extractedData.authors.map((auth, idx) => (
                        <div key={idx} style={{
                          padding: '1rem',
                          borderRadius: THEME.radius.md,
                          backgroundColor: extractedData.primaryAuthorIndex === idx ? THEME.colors.successBg : THEME.colors.muted,
                          border: `1px solid ${extractedData.primaryAuthorIndex === idx ? THEME.colors.success : THEME.colors.border}`,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.75rem'
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', fontWeight: '700', cursor: 'pointer' }}>
                              <input
                                type="radio"
                                checked={extractedData.primaryAuthorIndex === idx}
                                onChange={() => setExtractedData({ ...extractedData, primaryAuthorIndex: idx })}
                              />
                              {extractedData.primaryAuthorIndex === idx ? 'Primary Contact' : `Author ${idx + 1}`}
                            </label>
                            <Button onClick={() => {
                              const updated = extractedData.authors.filter((_, i) => i !== idx);
                              setExtractedData({ ...extractedData, authors: updated, primaryAuthorIndex: Math.max(0, extractedData.primaryAuthorIndex - 1) });
                            }} variant="ghost" style={{ padding: '0.2rem 0.5rem', color: THEME.colors.error }}>
                              Remove
                            </Button>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.5rem' }}>
                            <Input value={auth.email} onChange={e => {
                              const updated = [...extractedData.authors];
                              updated[idx].email = e.target.value;
                              setExtractedData({ ...extractedData, authors: updated });
                            }} placeholder="Email *" />
                            <Input value={auth.firstName} onChange={e => {
                              const updated = [...extractedData.authors];
                              updated[idx].firstName = e.target.value;
                              setExtractedData({ ...extractedData, authors: updated });
                            }} placeholder="First Name *" />
                            <Input value={auth.lastName} onChange={e => {
                              const updated = [...extractedData.authors];
                              updated[idx].lastName = e.target.value;
                              setExtractedData({ ...extractedData, authors: updated });
                            }} placeholder="Last Name *" />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                  <Button onClick={saveExtractedPaperAndAuthors} style={{ marginTop: '1rem', width: '100%', padding: '0.8rem' }}>
                    💾 Save to Library & Set Active
                  </Button>
                </div>
              </Card>
            )}

            {/* Library List */}
            <section>
              <h2 style={{ fontSize: '1.1rem', fontWeight: '700', marginBottom: '1rem' }}>Your Paper Library</h2>
              {papers.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '3rem', color: THEME.colors.textSecondary, border: `1px dashed ${THEME.colors.border}`, borderRadius: THEME.radius.lg }}>
                  No papers found. Import a PDF to get started.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {papers.map(p => {
                    const isEditing = editingPaper?.id === p.id;
                    if (isEditing && editingPaper) {
                      return (
                        <Card key={p.id} style={{ borderLeft: `4px solid ${THEME.colors.accent}` }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                            <h3 style={{ fontSize: '1rem', fontWeight: '700', margin: 0 }}>Edit Paper</h3>
                            <Badge variant="accent">Editing</Badge>
                          </div>
                          <div style={{ display: 'grid', gap: '0.75rem' }}>
                            <Input
                              label="Paper Title *"
                              value={editingPaper.title}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                setEditingPaper({ ...editingPaper, title: e.target.value })
                              }
                            />
                            <Input label="Abstract">
                              <textarea
                                value={editingPaper.abstract}
                                onChange={e =>
                                  setEditingPaper({ ...editingPaper, abstract: e.target.value })
                                }
                                style={{
                                  padding: '0.625rem 0.875rem',
                                  borderRadius: THEME.radius.md,
                                  border: `1px solid ${THEME.colors.border}`,
                                  fontSize: '0.9rem',
                                  width: '100%',
                                  minHeight: '100px',
                                  boxSizing: 'border-box',
                                }}
                              />
                            </Input>
                            <Input
                              label="Keywords (comma-separated)"
                              value={editingPaper.keywordsText}
                              placeholder="e.g. machine learning, nlp, transformers"
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                setEditingPaper({ ...editingPaper, keywordsText: e.target.value })
                              }
                            />

                            <div style={{ marginTop: '0.5rem' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                <h4 style={{ fontSize: '0.9rem', fontWeight: '600', margin: 0 }}>Authors</h4>
                                <Button
                                  onClick={() =>
                                    setEditingPaper({
                                      ...editingPaper,
                                      authors: [
                                        ...editingPaper.authors,
                                        { email: '', firstName: '', lastName: '', organization: '', countryCode: 'India' },
                                      ],
                                    })
                                  }
                                  variant="secondary"
                                  style={{ fontSize: '0.75rem' }}
                                >
                                  + Add Author
                                </Button>
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                {editingPaper.authors.map((auth, idx) => (
                                  <div
                                    key={idx}
                                    style={{
                                      padding: '1rem',
                                      borderRadius: THEME.radius.md,
                                      backgroundColor:
                                        editingPaper.primaryAuthorIndex === idx
                                          ? THEME.colors.successBg
                                          : THEME.colors.muted,
                                      border: `1px solid ${
                                        editingPaper.primaryAuthorIndex === idx
                                          ? THEME.colors.success
                                          : THEME.colors.border
                                      }`,
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: '0.5rem',
                                    }}
                                  >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', fontWeight: '700', cursor: 'pointer' }}>
                                        <input
                                          type="radio"
                                          checked={editingPaper.primaryAuthorIndex === idx}
                                          onChange={() =>
                                            setEditingPaper({ ...editingPaper, primaryAuthorIndex: idx })
                                          }
                                        />
                                        {editingPaper.primaryAuthorIndex === idx ? 'Primary Contact' : `Author ${idx + 1}`}
                                      </label>
                                      <Button
                                        onClick={() => {
                                          const updated = editingPaper.authors.filter((_, i) => i !== idx);
                                          const nextPrimary =
                                            editingPaper.primaryAuthorIndex === idx
                                              ? 0
                                              : editingPaper.primaryAuthorIndex > idx
                                                ? editingPaper.primaryAuthorIndex - 1
                                                : editingPaper.primaryAuthorIndex;
                                          setEditingPaper({
                                            ...editingPaper,
                                            authors: updated,
                                            primaryAuthorIndex: Math.max(0, nextPrimary),
                                          });
                                        }}
                                        variant="ghost"
                                        style={{ padding: '0.2rem 0.5rem', color: THEME.colors.error }}
                                      >
                                        Remove
                                      </Button>
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.5rem' }}>
                                      <Input
                                        value={auth.email}
                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                          setEditingPaper({
                                            ...editingPaper,
                                            authors: editingPaper.authors.map((a, i) =>
                                              i === idx ? { ...a, email: e.target.value } : a
                                            ),
                                          })
                                        }
                                        placeholder="Email *"
                                      />
                                      <Input
                                        value={auth.firstName}
                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                          setEditingPaper({
                                            ...editingPaper,
                                            authors: editingPaper.authors.map((a, i) =>
                                              i === idx ? { ...a, firstName: e.target.value } : a
                                            ),
                                          })
                                        }
                                        placeholder="First Name *"
                                      />
                                      <Input
                                        value={auth.lastName}
                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                          setEditingPaper({
                                            ...editingPaper,
                                            authors: editingPaper.authors.map((a, i) =>
                                              i === idx ? { ...a, lastName: e.target.value } : a
                                            ),
                                          })
                                        }
                                        placeholder="Last Name *"
                                      />
                                      <Input
                                        value={auth.organization}
                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                          setEditingPaper({
                                            ...editingPaper,
                                            authors: editingPaper.authors.map((a, i) =>
                                              i === idx ? { ...a, organization: e.target.value } : a
                                            ),
                                          })
                                        }
                                        placeholder="Organization"
                                      />
                                      <Input
                                        value={auth.countryCode}
                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                          setEditingPaper({
                                            ...editingPaper,
                                            authors: editingPaper.authors.map((a, i) =>
                                              i === idx ? { ...a, countryCode: e.target.value } : a
                                            ),
                                          })
                                        }
                                        placeholder="Country"
                                      />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>

                            {/* Documents Section (Edit) */}
                            <div style={{ marginTop: '0.5rem' }}>
                              <h4 style={{ fontSize: '0.9rem', fontWeight: '600', margin: '0 0 0.6rem 0' }}>
                                Documents (Max 3)
                              </h4>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                <div style={{
                                  padding: '0.65rem 0.85rem',
                                  borderRadius: THEME.radius.md,
                                  backgroundColor: '#eef2ff',
                                  border: `1px solid ${THEME.colors.border}`,
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: '0.5rem',
                                }}>
                                  <div style={{ fontSize: '0.8rem' }}>
                                    <strong>1. PAPER PDF:</strong>{' '}
                                    {editingPaper.paperFileName || 'Not set'}
                                  </div>
                                  <div>
                                    <input
                                      type="file"
                                      accept=".pdf,application/pdf"
                                      id={`edit-paper-pdf-${editingPaper.id}`}
                                      onChange={handleReplacePaperPdf}
                                      style={{ display: 'none' }}
                                    />
                                    <label
                                      htmlFor={`edit-paper-pdf-${editingPaper.id}`}
                                      style={{
                                        padding: '0.3rem 0.65rem',
                                        fontSize: '0.74rem',
                                        fontWeight: '600',
                                        borderRadius: THEME.radius.sm,
                                        backgroundColor: '#fff',
                                        border: `1px solid ${THEME.colors.border}`,
                                        cursor: 'pointer',
                                      }}
                                    >
                                      Replace PDF
                                    </label>
                                  </div>
                                </div>

                                {([1, 2] as SupportingDocSlot[]).map(slot => {
                                  const existing = editingPaper.supportingDocs.find(d => d.slot === slot);
                                  return (
                                    <div key={slot} style={{
                                      padding: '0.65rem 0.85rem',
                                      borderRadius: THEME.radius.md,
                                      backgroundColor: THEME.colors.muted,
                                      border: `1px solid ${THEME.colors.border}`,
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'center',
                                      gap: '0.5rem',
                                    }}>
                                      <div style={{ fontSize: '0.8rem' }}>
                                        <strong>{slot + 1}. Supporting Doc {slot}:</strong>{' '}
                                        {existing ? existing.fileName : 'None (e.g., similarity / AI score report)'}
                                      </div>
                                      <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                                        <input
                                          type="file"
                                          accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                                          id={`edit-sup-${editingPaper.id}-${slot}`}
                                          onChange={e => handleEditSupportingDoc(slot, e)}
                                          style={{ display: 'none' }}
                                        />
                                        <label
                                          htmlFor={`edit-sup-${editingPaper.id}-${slot}`}
                                          style={{
                                            padding: '0.3rem 0.65rem',
                                            fontSize: '0.74rem',
                                            fontWeight: '600',
                                            borderRadius: THEME.radius.sm,
                                            backgroundColor: '#fff',
                                            border: `1px solid ${THEME.colors.border}`,
                                            cursor: 'pointer',
                                          }}
                                        >
                                          {existing ? 'Replace' : 'Add'}
                                        </label>
                                        {existing && (
                                          <Button
                                            onClick={() => handleRemoveEditSupportingDoc(slot)}
                                            variant="ghost"
                                            style={{ fontSize: '0.72rem', color: THEME.colors.error, padding: '0.2rem 0.45rem' }}
                                          >
                                            Remove
                                          </Button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.75rem', justifyContent: 'flex-end' }}>
                              <Button onClick={cancelEditingPaper} variant="secondary">
                                Cancel
                              </Button>
                              <Button onClick={saveEditedPaper} variant="primary">
                                💾 Save Changes
                              </Button>
                            </div>
                          </div>
                        </Card>
                      );
                    }

                    return (
                      <Card key={p.id} style={{
                        backgroundColor: selectedPaperId === p.id ? THEME.colors.successBg : THEME.colors.card,
                        border: selectedPaperId === p.id ? `1px solid ${THEME.colors.success}` : `1px solid ${THEME.colors.border}`,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                            <h3 style={{ fontSize: '1rem', fontWeight: '700', margin: 0 }}>{p.title}</h3>
                            {selectedPaperId === p.id && <Badge variant="success">Active</Badge>}
                            {(() => {
                              const count = 1 + (p.supportingDocs?.length || 0);
                              return <Badge>{count === 1 ? '1 PDF' : `${count} docs`}</Badge>;
                            })()}
                          </div>
                          <p style={{ fontSize: '0.8rem', color: THEME.colors.textSecondary, margin: 0, display: '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                            {p.abstract}
                          </p>
                        </div>
                        <div style={{ display: 'flex', gap: '0.5rem', marginLeft: '1rem' }}>
                          {selectedPaperId !== p.id && (
                            <Button onClick={() => selectActivePaper(p.id)} variant="secondary" style={{ fontSize: '0.75rem' }}>
                              Select
                            </Button>
                          )}
                          <Button onClick={() => startEditingPaper(p)} variant="secondary" style={{ fontSize: '0.75rem' }}>
                            Edit
                          </Button>
                          <Button onClick={() => removePaper(p.id)} variant="ghost" style={{ fontSize: '0.75rem', color: THEME.colors.error }}>
                            Delete
                          </Button>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
            <Card>
              <h2 style={{ fontSize: '1.1rem', fontWeight: '700', marginBottom: '0.5rem' }}>API Credentials</h2>
              <p style={{ fontSize: '0.875rem', color: THEME.colors.textSecondary, marginBottom: '1.5rem' }}>
                Your keys are stored encrypted locally. We never transmit them to our servers.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.875rem', fontWeight: '600' }}>NVIDIA API Key *</span>
                    {isNvidiaKeySaved && <Badge variant="success">Configured</Badge>}
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <Input type="password" value={nvidiaKeyInput} onChange={e => setNvidiaKeyInput(e.target.value)} placeholder="nvapi-..." />
                    <Button onClick={handleSaveNvidiaKey} style={{ height: '40px' }}>Save</Button>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.875rem', fontWeight: '600' }}>Tavily API Key (Optional)</span>
                    {isTavilyKeySaved && <Badge variant="success">Configured</Badge>}
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <Input type="password" value={tavilyKeyInput} onChange={e => setTavilyKeyInput(e.target.value)} placeholder="Paste API key..." />
                    <Button onClick={handleSaveTavilyKey} style={{ height: '40px' }}>Save</Button>
                  </div>
                </div>
              </div>
            </Card>

            <Card>
              <h2 style={{ fontSize: '1.1rem', fontWeight: '700', marginBottom: '1.5rem' }}>Model Configuration</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                <Input
                  label="Model Name"
                  value={settings.modelName}
                  onChange={e => {
                    const updated = { ...settings, modelName: e.target.value };
                    setSettings(updated);
                    storage.saveSettings(updated);
                  }}
                />

                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '1rem',
                  backgroundColor: THEME.colors.muted,
                  borderRadius: THEME.radius.md
                }}>
                  <div>
                    <div style={{ fontWeight: '600', fontSize: '0.9rem' }}>Remember API Keys</div>
                    <div style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary }}>Encrypted AES-GCM-256 local storage</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.rememberApiKey}
                    onChange={e => {
                      const updated = { ...settings, rememberApiKey: e.target.checked };
                      setSettings(updated);
                      storage.saveSettings(updated);
                    }}
                    style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                  />
                </div>

                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '1rem',
                  backgroundColor: THEME.colors.muted,
                  borderRadius: THEME.radius.md
                }}>
                  <div>
                    <div style={{ fontWeight: '600', fontSize: '0.9rem' }}>Auto-Attach PDF</div>
                    <div style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary }}>Automatically upload active paper during execution</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.autoUploadPdf}
                    onChange={e => {
                      const updated = { ...settings, autoUploadPdf: e.target.checked };
                      setSettings(updated);
                      storage.saveSettings(updated);
                    }}
                    style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                  />
                </div>

                <Button onClick={handleTestConnection} disabled={isTestingConn} variant="primary" style={{ width: '100%', padding: '0.8rem' }}>
                  {isTestingConn ? '⏳ Testing Connection...' : '🔌 Test API Connection'}
                </Button>

                {connStatus && (
                  <div style={{
                    padding: '0.75rem',
                    borderRadius: THEME.radius.md,
                    fontSize: '0.85rem',
                    fontWeight: '500',
                    backgroundColor: connStatus.startsWith('✅') ? THEME.colors.successBg : THEME.colors.errorBg,
                    color: connStatus.startsWith('✅') ? THEME.colors.success : THEME.colors.error,
                    border: `1px solid ${connStatus.startsWith('✅') ? THEME.colors.success : THEME.colors.error}`,
                    textAlign: 'center'
                  }}>
                    {connStatus}
                  </div>
                )}
              </div>
            </Card>
          </div>
        )}
      </div>

      <style>{`
        @keyframes slideIn {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
      `}</style>
    </div>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(<Options />);
