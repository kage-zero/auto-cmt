<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="auto-cmt — Chrome extension (MV3) that turns a paper PDF into a filled Microsoft CMT submission using NVIDIA NIM with no backend server and manual final submit">
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> ·
  <a href="#what-it-fills">What It Fills</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#privacy--permissions">Privacy &amp; Permissions</a> ·
  <a href="#good-to-know">Good to Know</a>
</p>

**auto-cmt** is a frontend-only Chrome extension (Manifest V3) that fills out **Microsoft CMT** (`cmt3.research.microsoft.com`) paper submission forms directly from your paper PDF. It runs entirely inside your browser with your own API keys—no backend server required—and **never clicks Submit**.

<p align="center">
  <img src="./assets/readme/workflow.svg" width="100%" alt="Four-step workflow: 01 Import PDF and review metadata in Options, 02 Deterministically fill title, abstract, co-authors, and PDF attachment, 03 Draft additional CMT questions with NVIDIA NIM and optional Tavily search, 04 Manually review and click Submit">
</p>

## Quick Start

Requires **Node.js 18+**, **Google Chrome** (or a Chromium-based browser), and an **NVIDIA API key** (`nvapi-...`) from [build.nvidia.com](https://build.nvidia.com).

### 1. Build the extension

```bash
npm install
npm run build
```

This outputs the unpacked extension bundle to `apps/extension/dist`.

### 2. Load in Chrome

1. Open `chrome://extensions/` and turn on **Developer mode**.
2. Click **Load unpacked**.
3. Select the `apps/extension/dist` folder.

### 3. Add your key & import a paper

1. Open the extension's **Options** page and switch to the **AI Setup** tab.
2. Paste your **NVIDIA API Key** and click **Save**.
3. *(Optional)* Add a **Tavily API Key** from [tavily.com](https://tavily.com) so the model can look up unfamiliar conference-specific terms during question answering.
4. Click **Test API Connection** to verify access.
5. Switch to **Paper Library**, click **Select PDF**, review the extracted title, abstract, and authors, and click **Save to Library & Set Active**.

### 4. Fill a CMT submission

1. Open a Microsoft CMT submission creation page (`*/Submission/Create*` or `*/Track/*/Submission/Create*`).
2. Click the **auto-cmt** toolbar icon and press **Execute Fill**.
3. Review every filled field and co-author row carefully, then submit the form yourself.

---

## What It Fills

| CMT Form Field | Mode | Behavior |
| --- | --- | --- |
| **Title & Abstract** | Deterministic | Populates `#titleTextbox` and `#abstractTextbox` directly from your active paper. |
| **Co-authors** | Deterministic | Opens CMT's inline **Add author** form for each co-author not already listed (skips duplicate emails and matches Country/Region). |
| **PDF Attachment** | Deterministic | Attaches the stored PDF via CMT's file input, falling back to synthetic drag-and-drop on `#fileDropBox` if needed. Can be turned off in **AI Setup**. |
| **Additional Questions** | AI-assisted | Reads `sq_*` fields (`text`, `textarea`, `radio`, `checkbox`, `dropdown`, `listbox`) and reproducibility prompts, then drafts values via NVIDIA NIM. Skipped completely when no extra questions exist on the page. |
| **Final Submit Button** | Never touched | Only the inline **Add author** submit action is triggered; final paper submission stays strictly manual. |

---

## Paper Library

Manage multiple submissions from the **Paper Library** tab in Options:

- **Import from PDF** — parses page 1 locally via `pdfjs-dist` and extracts structured title, abstract, and author records.
- **Edit after saving** — click **Edit** on any saved paper card to update its title, abstract, comma-separated keywords, and authors (primary contact, email, first/last name, organization, and country) inline without re-uploading.
- **Switch active paper** — click **Select** to choose which paper **Execute Fill** uses next.
- **Delete papers** — removes both metadata and the stored PDF payload for that entry.

---

## Configuration

All settings live under **Options → AI Setup**:

| Setting | Default | Description |
| --- | --- | --- |
| **NVIDIA API Key** | — | Required for PDF extraction and answering additional questions. |
| **Tavily API Key** | — | Optional. Enables the `web_search` tool when a form question needs conference context. |
| **Model Name** | `nvidia/nemotron-3.5-lightning-30b-a3b` | Chat model called at `https://integrate.api.nvidia.com/v1/chat/completions`. |
| **Remember API Keys** | On | Encrypts keys with **AES-GCM-256** in `chrome.storage.local`. Turn off to keep keys in session memory only (`chrome.storage.session`). |
| **Auto-Attach PDF** | On | Automatically attaches the active paper's PDF during **Execute Fill**. |

> **Default model parameters:** `temperature: 1.0`, `top_p: 0.95`, `max_tokens: 16384`, `reasoning_effort: "low"`, `seed: 0`, `stream: false`. Structured JSON mode (`response_format: { "type": "json_object" }`) is enabled for PDF extraction.

---

## Privacy & Permissions

<p align="center">
  <img src="./assets/readme/security-boundary.svg" width="100%" alt="Security boundary diagram showing AES-GCM-256 key vault and PDF parsing inside Chrome, isolated from the CMT content script, calling only cmt3.research.microsoft.com, integrate.api.nvidia.com, and optional api.tavily.com directly">
</p>

- **Browser-only execution:** Requests go directly from the extension's MV3 service worker to your configured provider endpoints—there is no intermediary backend or proxy.
- **Encrypted key storage:** When **Remember API Keys** is enabled, keys are encrypted at rest with a per-install AES-GCM-256 key via Web Crypto. When disabled, keys stay in `chrome.storage.session` and clear when the browser closes.
- **Sender & isolation checks:** The content script never receives your API keys, and the service worker rejects runtime messages whose `sender.id` does not match the extension.
- **Chrome permissions:** `storage` and `unlimitedStorage` (for paper metadata, PDFs, and encrypted keys).
- **Host permissions:** `https://cmt3.research.microsoft.com/*`, `https://integrate.api.nvidia.com/*`, and `https://api.tavily.com/*`.

---

## Good to Know

- **Check extracted countries:** Initial PDF extraction defaults author `countryCode` to `India`. Use **Edit** in **Paper Library** to adjust any co-author's country before running **Execute Fill**.
- **Page 1 metadata extraction:** Only the first page of the PDF is sent (up to 4,000 characters) to extract title, abstract, and authors. You can edit title, abstract, keywords, and authors anytime in **Paper Library**.
- **Supported CMT routes:** Runs on `https://cmt3.research.microsoft.com/*/Submission/Create*` and `https://cmt3.research.microsoft.com/*/Track/*/Submission/Create*`.
- **Upgrading from an older build:** If an older model name (such as `gemma4:31b`) is still saved in browser storage, update **Model Name** to `nvidia/nemotron-3.5-lightning-30b-a3b` in **AI Setup** and re-enter your NVIDIA API key.
- **Always review before submitting:** AI-drafted answers and auto-attached PDFs should be verified on the CMT page before you click Submit.
