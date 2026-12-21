/**
 * ai-provider.ts
 *
 * NVIDIA NIM chat inference provider for the MV3 service worker.
 *
 * Uses the OpenAI-compatible Chat Completions endpoint:
 *   POST https://integrate.api.nvidia.com/v1/chat/completions
 *
 * Configuration:
 *  - API key is read from encrypted chrome.storage via key-store.ts ('nvidia')
 *  - Model name is read from chrome.storage.local settings (default:
 *    'nvidia/nemotron-3.5-lightning-30b-a3b')
 *  - PDF text extraction runs locally via pdf-extractor.ts (pdfjs-dist)
 */

import { DecideRequest, DecideResponse, ExtractPdfResponse } from '@cmt-autofill/contracts';
import { extractTextFromPdfBase64 } from './pdf-extractor';
import { loadApiKey } from './key-store';
import { storage } from '../storage';

// ─────────────────────────────────────────────────────────────────────────────
// NVIDIA NIM constants
// ─────────────────────────────────────────────────────────────────────────────

export const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';
export const NVIDIA_ENDPOINT = `${NVIDIA_BASE_URL}/chat/completions`;
export const DEFAULT_NVIDIA_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
export const NVIDIA_TEMPERATURE = 1.0;
export const NVIDIA_TOP_P = 0.95;
export const NVIDIA_MAX_TOKENS = 16384;
export const NVIDIA_REASONING_EFFORT = 'low';
export const NVIDIA_REASONING_BUDGET = 0;
export const NVIDIA_SEED = 0;

const MAX_ITERATIONS = 6;

// ─────────────────────────────────────────────────────────────────────────────
// OpenAI / NVIDIA chat message & tool-call types
// ─────────────────────────────────────────────────────────────────────────────

export interface NormalizedFunctionCall {
  name: string;
  arguments: Record<string, any>;
}

export interface NormalizedToolCall {
  id: string;
  type: string;
  function: NormalizedFunctionCall;
}

export interface NormalizedChatMessage {
  role: string;
  content: string;
  tool_calls: NormalizedToolCall[];
  reasoning_content?: string | null;
}

export interface ChatResponse {
  message: NormalizedChatMessage;
  done_reason: string;
  finish_reason: string;
  raw: Record<string, any>;
}

export interface ChatOptions {
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  seed?: number;
  // Intentionally ignored so Ollama-style num_predict cannot cap max_tokens down.
  num_predict?: number;
}

export interface BuildPayloadArgs {
  messages: Record<string, any>[];
  model?: string;
  tools?: Record<string, any>[];
  format?: string;
  options?: ChatOptions;
  stream?: boolean;
}

function generateToolCallId(): string {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    return `call_${Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')}`;
  }
  return `call_${Math.random().toString(16).substring(2, 10).padEnd(8, '0')}`;
}

function parseArgumentsObject(args: unknown): Record<string, any> {
  if (typeof args === 'string') {
    try {
      const parsed = JSON.parse(args);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  if (args && typeof args === 'object') {
    return args as Record<string, any>;
  }
  return {};
}

function serializeArguments(args: unknown): string {
  if (typeof args === 'string') {
    return args || '{}';
  }
  return JSON.stringify(args ?? {});
}

/**
 * Normalizes chat history for OpenAI/NVIDIA Chat Completions:
 * - Ensures assistant tool_calls carry an id, type: 'function', and JSON-string arguments.
 * - Attaches matching tool_call_id on role: 'tool' messages when omitted.
 */
export function prepareMessages(messages: Record<string, any>[]): Record<string, any>[] {
  const prepared: Record<string, any>[] = [];
  const pendingIds: string[] = [];

  for (const msg of messages) {
    const m: Record<string, any> = { ...msg };
    const role = m.role;

    if (role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      m.tool_calls = m.tool_calls.map((tc: any) => {
        const tcId: string = tc?.id || generateToolCallId();
        pendingIds.push(tcId);
        const fn = tc?.function ?? {};
        return {
          id: tcId,
          type: tc?.type || 'function',
          function: {
            name: fn.name || '',
            arguments: serializeArguments(fn.arguments),
          },
        };
      });
    } else if (role === 'tool' && !m.tool_call_id) {
      m.tool_call_id = pendingIds.shift() || generateToolCallId();
    }

    prepared.push(m);
  }

  return prepared;
}

/**
 * Builds the NVIDIA NIM Chat Completions request payload.
 * - Ignores num_predict so max_tokens is never capped down below NVIDIA_MAX_TOKENS.
 * - Omits tools when empty.
 * - Omits response_format unless format === 'json'.
 * - Includes reasoning_budget only when > 0.
 */
export function buildPayload({
  messages,
  model,
  tools,
  format,
  options,
  stream = false,
}: BuildPayloadArgs): Record<string, any> {
  const opts = options ?? {};
  const payload: Record<string, any> = {
    model: model || DEFAULT_NVIDIA_MODEL,
    messages: prepareMessages(messages),
    temperature: Number(opts.temperature ?? NVIDIA_TEMPERATURE),
    top_p: Number(opts.top_p ?? NVIDIA_TOP_P),
    max_tokens: Number(opts.max_tokens ?? NVIDIA_MAX_TOKENS),
    stream,
  };

  if (NVIDIA_REASONING_EFFORT) {
    payload.reasoning_effort = NVIDIA_REASONING_EFFORT;
  }
  if (NVIDIA_REASONING_BUDGET > 0) {
    payload.reasoning_budget = NVIDIA_REASONING_BUDGET;
  }
  if (opts.seed !== undefined) {
    payload.seed = Number(opts.seed);
  } else if (NVIDIA_SEED !== null && NVIDIA_SEED !== undefined) {
    payload.seed = NVIDIA_SEED;
  }
  if (tools && tools.length > 0) {
    payload.tools = tools;
  }
  if (format === 'json') {
    payload.response_format = { type: 'json_object' };
  }

  return payload;
}

/**
 * Parses an OpenAI/NVIDIA Chat Completions response into a normalized shape
 * with parsed tool-call argument objects.
 */
export function parseResponse(data: Record<string, any>): ChatResponse {
  const choice = data?.choices?.[0];
  if (!choice) {
    throw new Error('NVIDIA API returned no choices in response.');
  }

  const msg = choice.message ?? {};
  const toolCalls: NormalizedToolCall[] = Array.isArray(msg.tool_calls)
    ? msg.tool_calls.map((tc: any) => ({
        id: tc?.id || generateToolCallId(),
        type: tc?.type || 'function',
        function: {
          name: tc?.function?.name || '',
          arguments: parseArgumentsObject(tc?.function?.arguments),
        },
      }))
    : [];

  const finishReason: string = choice.finish_reason || 'stop';

  return {
    message: {
      role: msg.role || 'assistant',
      content: msg.content || '',
      tool_calls: toolCalls,
      reasoning_content: msg.reasoning_content ?? null,
    },
    done_reason: finishReason,
    finish_reason: finishReason,
    raw: data,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// JSON parsing — strips markdown code fences the model may wrap output in
// ─────────────────────────────────────────────────────────────────────────────

export function parseModelJson(raw: string): Record<string, any> {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```\s*$/i);
  const jsonStr = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    return JSON.parse(jsonStr);
  } catch (err: any) {
    console.error(`[AI PROVIDER] JSON parse failed. Raw content (first 500 chars):\n${raw.substring(0, 500)}`);
    throw new Error(`Model returned invalid JSON: ${err.message}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Tavily web search tool
// ─────────────────────────────────────────────────────────────────────────────

async function tavilySearch(query: string): Promise<string> {
  const apiKey = await loadApiKey('tavily');
  if (!apiKey) {
    console.warn('[TAVILY] Tavily API key not configured — skipping web search');
    return 'Search unavailable: Tavily API key not configured.';
  }

  console.log(`[TAVILY] Searching: "${query}"`);

  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      max_results: 5,
      include_answer: true,
      search_depth: 'basic',
    }),
  });

  if (!response.ok) {
    const txt = await response.text();
    console.error(`[TAVILY] HTTP ${response.status}: ${txt}`);
    return `Search failed: ${response.status} ${response.statusText}`;
  }

  const data = await response.json();
  console.log(`[TAVILY] Got answer: ${data.answer ? 'yes' : 'no'}, results: ${data.results?.length ?? 0}`);

  if (data.answer) return data.answer;
  return (data.results ?? [])
    .map((r: any) => `${r.title}\n${r.content}`)
    .join('\n\n---\n\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool schema
// ─────────────────────────────────────────────────────────────────────────────

export const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the web for information you are uncertain about, such as the meaning of ' +
        'a conference-specific term, a submission requirement, or any question whose context ' +
        'you cannot confidently answer from the paper alone. ' +
        'Always include "2026" in the query to get current results.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'A focused, specific search query. Must include "2026" to ground results ' +
              'to current year. Example: "CMT conference submission conflict domains format 2026"',
          },
        },
        required: ['query'],
      },
    },
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Prompts
// ─────────────────────────────────────────────────────────────────────────────

export function buildSystemPrompt(): string {
  return `You are an expert academic research assistant specializing in paper submissions to academic conferences using the Microsoft CMT (Conference Management Toolkit) platform.

YOUR ROLE:
You receive a research paper (full title, abstract, keywords, and full text) along with conference metadata and a list of form fields from the CMT submission form. Your job is to determine the best answer for each field based on the paper's content and the conference context.

WHAT YOU MUST DO:
- Analyze the paper carefully before answering any field
- Base ALL answers strictly on the paper content provided — never invent facts
- For each field, provide: a value, a confidence score (0–1), and a brief reason
- If you are unsure what a field is asking or need context about the conference, call web_search

HOW TO USE web_search:
- Use it when a field uses conference-specific terminology you don't recognize
- Use it when you need to understand what a specific question requires in an academic conference context
- ALWAYS include "2026" in your search query for current, relevant results
- Generate a specific, well-formed query — not a vague one

CONFIDENCE SCORING:
- 0.9–1.0 → Answer explicitly stated in the paper
- 0.7–0.89 → Strongly inferred from paper content
- 0.5–0.69 → Reasonable best guess given available context
- < 0.5 → Low confidence — the user should review this field manually

OUTPUT FORMAT:
Return a single valid JSON object only — no markdown, no code fences, no preamble. Keys are field IDs, values are:
{
  "<field_id>": {
    "value": <string | boolean | string[]>,
    "confidence": <number 0.0–1.0>,
    "reason": "<brief explanation>"
  }
}`;
}

export function buildUserPrompt(request: DecideRequest): string {
  const authorsSection = request.authorSummary
    ? `AUTHOR INFORMATION:
Emails: ${request.authorSummary.emails.join(', ')}
Organizations: ${[...new Set(request.authorSummary.organizations)].join(', ')}
Domains: ${[...new Set(request.authorSummary.domains)].join(', ')}`
    : '';

  return `=== PAPER ===
Title: ${request.paper.title}
Keywords: ${request.paper.keywords.join(', ')}

Abstract:
${request.paper.abstract}

Full Text:
${request.paper.fullText}

=== CONFERENCE ===
Name: ${request.conference.name}
${request.conference.welcomeText ? `Instructions / Welcome Message:\n${request.conference.welcomeText}` : ''}

=== AUTHORS ===
${authorsSection}

=== FORM FIELDS TO FILL ===
The following fields appear on the CMT submission form. Fill each one based on the paper above.
${JSON.stringify(request.fields, null, 2)}

Now return a JSON object with an entry for every field ID listed above.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Provider
// ─────────────────────────────────────────────────────────────────────────────

export class NvidiaProvider {
  private async getApiKey(): Promise<string> {
    return loadApiKey('nvidia');
  }

  private async getModel(): Promise<string> {
    const settings = await storage.getSettings();
    return settings.modelName || DEFAULT_NVIDIA_MODEL;
  }

  async chat(args: BuildPayloadArgs & { apiKey?: string }): Promise<ChatResponse> {
    const apiKey = args.apiKey ?? (await this.getApiKey());
    if (!apiKey) {
      throw new Error('No NVIDIA API key configured. Please set it in Options.');
    }

    const payload = buildPayload({
      messages: args.messages,
      model: args.model,
      tools: args.tools,
      format: args.format,
      options: args.options,
      stream: args.stream ?? false,
    });

    const response = await fetch(NVIDIA_ENDPOINT, {
      method: 'POST',
      headers: {
        // Direct browser-to-NVIDIA-NIM call with user's own key held locally in
        // encrypted storage. The user consents by entering their key in Options.
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`NVIDIA API ${response.status}: ${errorText}`);
    }

    const data = await response.json();
    return parseResponse(data);
  }

  // ── extractPdf ─────────────────────────────────────────────────────────────
  async extractPdf(pdfBase64: string): Promise<ExtractPdfResponse> {
    console.log('\n[AI PROVIDER] Starting extractPdf()');

    let pdfText = '';
    try {
      pdfText = await extractTextFromPdfBase64(pdfBase64);
      console.log(`[AI PROVIDER] Extracted ${pdfText.length} characters from PDF Page 1`);
    } catch (err: any) {
      console.error(`[AI PROVIDER] PDF parsing failed: ${err.message}`);
      throw new Error(`Failed to parse PDF file: ${err.message}`);
    }

    const apiKey = await this.getApiKey();
    const model = await this.getModel();

    const systemPrompt = `You are an expert academic paper metadata extractor.
Analyze the provided text from the first page of a research paper.
Extract the paper title, abstract, and all listed authors with their information.

Return ONLY a valid JSON object matching this exact schema:
{
  "title": "Exact paper title",
  "abstract": "Exact abstract text",
  "authors": [
    {
      "email": "author@domain.com",
      "firstName": "John",
      "lastName": "Doe",
      "organization": "University Name",
      "countryCode": "India"
    }
  ]
}

Rules:
- countryCode MUST be "India" for all authors.
- If email is not explicitly in the text for an author, generate a plausible email based on their name and institution.
- Split full author names accurately into firstName and lastName.
- Extract ALL authors listed.
- Return ONLY valid JSON — no markdown, no code fences, no extra text.`;

    const userPrompt = `Extract paper details and author list from the following text:\n\n${pdfText.substring(0, 4000)}`;

    try {
      const res = await this.chat({
        apiKey,
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        format: 'json',
        stream: false,
      });

      const rawContent: string = res.message.content;
      console.log('[AI PROVIDER] PDF extraction response received');

      if (!rawContent && res.finish_reason === 'length') {
        throw new Error('NVIDIA API exhausted max_tokens before returning PDF metadata.');
      }

      const content = parseModelJson(rawContent);

      return {
        title: content.title || 'Untitled Paper',
        abstract: content.abstract || '',
        authors: Array.isArray(content.authors)
          ? content.authors.map((a: any) => ({
              email: a.email || `${(a.firstName || 'author').toLowerCase()}.${(a.lastName || '').toLowerCase()}@example.com`,
              firstName: a.firstName || 'Author',
              lastName: a.lastName || '',
              organization: a.organization || '',
              countryCode: 'India', // always India per business rule
            }))
          : [],
      };
    } catch (err: any) {
      console.error(`[AI PROVIDER] PDF extraction failed: ${err.message}`);
      throw err;
    }
  }

  // ── decide ─────────────────────────────────────────────────────────────────
  async decide(request: DecideRequest): Promise<DecideResponse> {
    const apiKey = await this.getApiKey();
    const model = await this.getModel();

    // Never log the full key — masked display only
    const maskedKey = apiKey
      ? `${apiKey.substring(0, 6)}...${apiKey.substring(apiKey.length - 4)}`
      : 'NOT_SET';

    console.log('\n[AI PROVIDER] Starting decide()');
    console.log(`  Model:       ${model}`);
    console.log(`  API Key:     ${maskedKey}`);
    console.log(`  Conference:  ${request.conference.name}`);
    console.log(`  Fields:      ${request.fields.length}`);
    console.log(`  Paper:       "${request.paper.title}"`);

    const messages: Record<string, any>[] = [
      { role: 'system', content: buildSystemPrompt() },
      { role: 'user', content: buildUserPrompt(request) },
    ];

    let iteration = 0;

    try {
      while (iteration < MAX_ITERATIONS) {
        iteration++;
        console.log(`\n[AI PROVIDER] Iteration ${iteration} — sending ${messages.length} messages`);

        const res = await this.chat({
          apiKey,
          model,
          messages,
          tools: TOOLS,
          stream: false,
        });

        const assistantMsg = res.message;

        if (assistantMsg.tool_calls.length > 0) {
          console.log(`[AI PROVIDER] Model issued ${assistantMsg.tool_calls.length} tool call(s)`);

          // OpenAI/NVIDIA expects assistant tool_calls arguments as JSON strings.
          messages.push({
            role: assistantMsg.role,
            content: assistantMsg.content || '',
            tool_calls: assistantMsg.tool_calls.map(tc => ({
              id: tc.id,
              type: tc.type,
              function: {
                name: tc.function.name,
                arguments: serializeArguments(tc.function.arguments),
              },
            })),
          });

          for (const toolCall of assistantMsg.tool_calls) {
            const fnName = toolCall.function.name;
            const args = toolCall.function.arguments;

            console.log(`[AI PROVIDER] Tool call: ${fnName}(${JSON.stringify(args)})`);

            let toolResult = '';
            if (fnName === 'web_search') {
              toolResult = await tavilySearch(args.query ?? '');
            } else {
              toolResult = `Unknown tool: ${fnName}`;
              console.warn(`[AI PROVIDER] Unknown tool requested: ${fnName}`);
            }

            messages.push({
              role: 'tool',
              tool_call_id: toolCall.id,
              name: fnName,
              content: toolResult,
            });
          }

          continue;
        }

        const rawContent: string = assistantMsg.content;
        if (!rawContent && res.finish_reason === 'length') {
          throw new Error('NVIDIA API exhausted max_tokens before returning a final answer.');
        }

        console.log(`[AI PROVIDER] Final response (first 300 chars): ${rawContent.substring(0, 300)}`);

        const content = parseModelJson(rawContent);
        console.log(`[AI PROVIDER SUCCESS] Decisions for ${Object.keys(content).length} fields`);

        return {
          answers: content,
          model,
          requestId: Math.random().toString(36).substring(7),
        };
      }

      throw new Error(`NVIDIA exceeded ${MAX_ITERATIONS} tool-call iterations without a final answer`);
    } catch (err: any) {
      console.error(`[AI PROVIDER FAILED] ${err.message}`);
      throw err;
    }
  }

  /**
   * Tests connectivity with the stored NVIDIA API key.
   * Used by the TEST_CONNECTION service worker message handler.
   * The key is read from storage here — never passed through messages.
   */
  async testConnection(model?: string): Promise<{ ok: boolean; model: string; latencyMs: number }> {
    const apiKey = await this.getApiKey();
    if (!apiKey) throw new Error('No NVIDIA API key configured. Please set it in Options.');

    const resolvedModel = model || DEFAULT_NVIDIA_MODEL;
    const t0 = Date.now();
    await this.chat({
      apiKey,
      model: resolvedModel,
      messages: [{ role: 'user', content: 'Reply with OK' }],
      options: { max_tokens: 64 },
      stream: false,
    });

    return { ok: true, model: resolvedModel, latencyMs: Date.now() - t0 };
  }
}

export const nvidiaProvider = new NvidiaProvider();
