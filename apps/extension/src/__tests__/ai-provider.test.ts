// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../background/pdf-extractor', () => ({
  extractTextFromPdfBase64: vi.fn(),
}));

vi.mock('../background/key-store', () => ({
  loadApiKey: vi.fn(),
}));

vi.mock('../storage', () => ({
  storage: {
    getSettings: vi.fn(),
  },
}));

import { extractTextFromPdfBase64 } from '../background/pdf-extractor';
import { loadApiKey } from '../background/key-store';
import { storage } from '../storage';

import {
  parseModelJson,
  buildSystemPrompt,
  buildUserPrompt,
  TOOLS,
  DEFAULT_NVIDIA_MODEL,
  NVIDIA_ENDPOINT,
  NVIDIA_MAX_TOKENS,
  prepareMessages,
  buildPayload,
  parseResponse,
  NvidiaProvider,
} from '../background/ai-provider';
import type { DecideRequest } from '@cmt-autofill/contracts';

// ─────────────────────────────────────────────────────────────────────────────
// parseModelJson — pure function, no mocks needed
// ─────────────────────────────────────────────────────────────────────────────

describe('parseModelJson', () => {
  it('parses plain JSON', () => {
    expect(parseModelJson('{"foo": "bar"}')).toEqual({ foo: 'bar' });
  });

  it('strips ```json ... ``` fences', () => {
    expect(parseModelJson('```json\n{"foo": "bar"}\n```')).toEqual({ foo: 'bar' });
  });

  it('strips ``` ... ``` fences (no language tag)', () => {
    expect(parseModelJson('```\n{"foo": "bar"}\n```')).toEqual({ foo: 'bar' });
  });

  it('handles leading/trailing whitespace', () => {
    expect(parseModelJson('  { "x": 1 }  ')).toEqual({ x: 1 });
  });

  it('throws "Model returned invalid JSON" on bad input', () => {
    expect(() => parseModelJson('not json at all')).toThrow('Model returned invalid JSON');
  });

  it('throws on empty string', () => {
    expect(() => parseModelJson('')).toThrow('Model returned invalid JSON');
  });

  it('handles nested confidence structure (representative model output)', () => {
    const raw = JSON.stringify({
      sq_1: { value: true, confidence: 0.95, reason: 'Mentioned in abstract' },
      sq_2: { value: 'AI', confidence: 0.8, reason: 'Keywords contain AI' },
    });
    const result = parseModelJson(raw);
    expect(result.sq_1.value).toBe(true);
    expect(result.sq_1.confidence).toBe(0.95);
    expect(result.sq_2.value).toBe('AI');
  });

  it('parses model output wrapped in fences with trailing whitespace', () => {
    const raw = '```json\n{"a": 1}\n``` ';
    expect(parseModelJson(raw)).toEqual({ a: 1 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// buildSystemPrompt — pure function
// ─────────────────────────────────────────────────────────────────────────────

describe('buildSystemPrompt', () => {
  it('contains the expected role description', () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain('CMT (Conference Management Toolkit)');
  });

  it('contains confidence scoring thresholds (golden values from backend)', () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain('0.9–1.0');
    expect(prompt).toContain('0.7–0.89');
    expect(prompt).toContain('0.5–0.69');
    expect(prompt).toContain('< 0.5');
  });

  it('contains web_search tool instruction', () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain('web_search');
    expect(prompt).toContain('2026');
  });

  it('specifies the JSON output format', () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain('"value"');
    expect(prompt).toContain('"confidence"');
    expect(prompt).toContain('"reason"');
    expect(prompt).toContain('OUTPUT FORMAT');
  });

  it('does not include any placeholder text', () => {
    const prompt = buildSystemPrompt();
    expect(prompt).not.toContain('TODO');
    expect(prompt).not.toContain('undefined');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// buildUserPrompt — pure function
// ─────────────────────────────────────────────────────────────────────────────

const FIXTURE_REQUEST: DecideRequest = {
  paper: {
    title: 'Deep Learning for Autonomous Vehicles',
    abstract: 'This paper presents a novel approach to autonomous driving using deep neural networks.',
    keywords: ['deep learning', 'autonomous vehicles', 'neural networks'],
    fullText: 'Full text of the paper discussing autonomous driving...',
  },
  conference: {
    name: 'TestConf 2026',
    welcomeText: 'Welcome to TestConf 2026. Please fill all required fields.',
  },
  fields: [
    {
      id: 'sq_topic',
      kind: 'radio',
      label: 'Primary Topic Area',
      required: true,
      choices: [
        { id: 'ai', text: 'Artificial Intelligence' },
        { id: 'cv', text: 'Computer Vision' },
      ],
    },
    {
      id: 'sq_repro',
      kind: 'agreement',
      label: 'Reproducibility agreement',
      required: false,
    },
  ],
  authorSummary: {
    emails: ['alice@mit.edu', 'bob@stanford.edu'],
    organizations: ['MIT', 'Stanford University'],
    domains: ['mit.edu', 'stanford.edu'],
  },
};

describe('buildUserPrompt', () => {
  it('includes paper title', () => {
    expect(buildUserPrompt(FIXTURE_REQUEST)).toContain('Deep Learning for Autonomous Vehicles');
  });

  it('includes paper abstract', () => {
    expect(buildUserPrompt(FIXTURE_REQUEST)).toContain('novel approach to autonomous driving');
  });

  it('includes keywords comma-separated', () => {
    expect(buildUserPrompt(FIXTURE_REQUEST)).toContain('deep learning, autonomous vehicles, neural networks');
  });

  it('includes conference name', () => {
    expect(buildUserPrompt(FIXTURE_REQUEST)).toContain('TestConf 2026');
  });

  it('includes conference welcome text', () => {
    expect(buildUserPrompt(FIXTURE_REQUEST)).toContain('Welcome to TestConf 2026');
  });

  it('includes author emails', () => {
    const prompt = buildUserPrompt(FIXTURE_REQUEST);
    expect(prompt).toContain('alice@mit.edu');
    expect(prompt).toContain('bob@stanford.edu');
  });

  it('includes unique organisations (de-duped)', () => {
    const prompt = buildUserPrompt(FIXTURE_REQUEST);
    expect(prompt).toContain('MIT');
    expect(prompt).toContain('Stanford University');
  });

  it('serializes fields as JSON', () => {
    const prompt = buildUserPrompt(FIXTURE_REQUEST);
    expect(prompt).toContain('sq_topic');
    expect(prompt).toContain('Primary Topic Area');
    expect(prompt).toContain('sq_repro');
  });

  it('handles missing authorSummary gracefully', () => {
    const req: DecideRequest = { ...FIXTURE_REQUEST, authorSummary: undefined };
    const prompt = buildUserPrompt(req);
    expect(prompt).toContain('Deep Learning for Autonomous Vehicles');
    // Should not throw or include "undefined" literally
    expect(prompt).not.toContain('"undefined"');
  });

  it('handles missing welcomeText gracefully', () => {
    const req: DecideRequest = {
      ...FIXTURE_REQUEST,
      conference: { name: 'TestConf 2026', welcomeText: '' },
    };
    const prompt = buildUserPrompt(req);
    expect(prompt).toContain('TestConf 2026');
    // Empty welcomeText branch — no "Instructions" label
    expect(prompt).not.toContain('Instructions / Welcome Message');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// TOOLS schema — structure matches backend exactly
// ─────────────────────────────────────────────────────────────────────────────

describe('TOOLS', () => {
  it('defines exactly one tool', () => {
    expect(TOOLS).toHaveLength(1);
  });

  it('tool is type "function"', () => {
    expect(TOOLS[0].type).toBe('function');
  });

  it('tool name is "web_search"', () => {
    expect(TOOLS[0].function.name).toBe('web_search');
  });

  it('query parameter is required', () => {
    expect(TOOLS[0].function.parameters.required).toContain('query');
  });

  it('description mentions 2026 for grounding results', () => {
    expect(TOOLS[0].function.description).toContain('2026');
  });

  it('description mentions query must include 2026', () => {
    expect(TOOLS[0].function.parameters.properties.query.description).toContain('2026');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// NVIDIA NIM payload/message/response helpers
// ─────────────────────────────────────────────────────────────────────────────

describe('prepareMessages', () => {
  it('serializes dict tool_call arguments to JSON strings and attaches tool_call_id', () => {
    const msgs = prepareMessages([
      { role: 'user', content: 'hi' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            function: { name: 'web_search', arguments: { query: 'CMT 2026' } },
          },
        ],
      },
      { role: 'tool', name: 'web_search', content: 'search result' },
    ]);

    expect(msgs[1].tool_calls).toHaveLength(1);
    const tc = msgs[1].tool_calls[0];
    expect(tc.id).toMatch(/^call_/);
    expect(tc.type).toBe('function');
    expect(tc.function.arguments).toBe('{"query":"CMT 2026"}');
    expect(msgs[2].tool_call_id).toBe(tc.id);
  });

  it('preserves existing tool_call ids and JSON string arguments', () => {
    const msgs = prepareMessages([
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call_abc',
            type: 'function',
            function: { name: 'web_search', arguments: '{"query":"x"}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call_explicit', content: 'ok' },
    ]);

    expect(msgs[0].tool_calls[0].id).toBe('call_abc');
    expect(msgs[0].tool_calls[0].function.arguments).toBe('{"query":"x"}');
    expect(msgs[1].tool_call_id).toBe('call_explicit');
  });
});

describe('buildPayload', () => {
  it('uses NVIDIA defaults and omits tools, response_format, and reasoning_budget', () => {
    const payload = buildPayload({
      messages: [{ role: 'user', content: 'Reply with OK' }],
    });

    expect(payload).toEqual({
      model: DEFAULT_NVIDIA_MODEL,
      messages: [{ role: 'user', content: 'Reply with OK' }],
      temperature: 1.0,
      top_p: 0.95,
      max_tokens: NVIDIA_MAX_TOKENS,
      reasoning_effort: 'low',
      seed: 0,
      stream: false,
    });
    expect('tools' in payload).toBe(false);
    expect('response_format' in payload).toBe(false);
    expect('reasoning_budget' in payload).toBe(false);
  });

  it('ignores Ollama num_predict so max_tokens is never capped down', () => {
    const payload = buildPayload({
      messages: [{ role: 'user', content: 'hi' }],
      options: { num_predict: 4 },
    });

    expect(payload.max_tokens).toBe(NVIDIA_MAX_TOKENS);
    expect('num_predict' in payload).toBe(false);
  });

  it('includes tools when non-empty and response_format only when format is json', () => {
    const payload = buildPayload({
      messages: [{ role: 'user', content: 'hi' }],
      tools: TOOLS,
      format: 'json',
    });

    expect(payload.tools).toEqual(TOOLS);
    expect(payload.response_format).toEqual({ type: 'json_object' });
  });
});

describe('parseResponse', () => {
  it('parses tool_call arguments from JSON string to object and extracts finish_reason', () => {
    const parsed = parseResponse({
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            reasoning_content: 'thinking...',
            tool_calls: [
              {
                id: 'call_123',
                type: 'function',
                function: {
                  name: 'web_search',
                  arguments: '{"query":"CMT format 2026"}',
                },
              },
            ],
          },
        },
      ],
    });

    expect(parsed.done_reason).toBe('tool_calls');
    expect(parsed.finish_reason).toBe('tool_calls');
    expect(parsed.message.content).toBe('');
    expect(parsed.message.reasoning_content).toBe('thinking...');
    expect(parsed.message.tool_calls[0].id).toBe('call_123');
    expect(parsed.message.tool_calls[0].function.arguments).toEqual({
      query: 'CMT format 2026',
    });
  });

  it('falls back to {} on malformed tool_call arguments JSON', () => {
    const parsed = parseResponse({
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            tool_calls: [
              { id: 'call_bad', function: { name: 'web_search', arguments: '{not-json' } },
            ],
          },
        },
      ],
    });

    expect(parsed.message.tool_calls[0].function.arguments).toEqual({});
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// NvidiaProvider integration with mocked fetch
// ─────────────────────────────────────────────────────────────────────────────

describe('NvidiaProvider', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(extractTextFromPdfBase64).mockResolvedValue('Sample Paper Title\nAbstract text');
    vi.mocked(loadApiKey).mockImplementation(async (name: string) => {
      if (name === 'nvidia') return 'nvapi-test-key';
      if (name === 'tavily') return 'tvly-test-key';
      return '';
    });
    vi.mocked(storage.getSettings).mockResolvedValue({
      autoUploadPdf: true,
      modelName: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      rememberApiKey: true,
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('testConnection calls NVIDIA endpoint with bearer auth and no num_predict', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'OK' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock as any;

    const provider = new NvidiaProvider();
    const res = await provider.testConnection();

    expect(res.ok).toBe(true);
    expect(res.model).toBe(DEFAULT_NVIDIA_MODEL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(NVIDIA_ENDPOINT);
    expect(init.headers.authorization).toBe('Bearer nvapi-test-key');
    const body = JSON.parse(init.body);
    expect(body.model).toBe(DEFAULT_NVIDIA_MODEL);
    expect(body.max_tokens).toBe(64);
    expect(body.reasoning_effort).toBe('low');
    expect(body.stream).toBe(false);
    expect('options' in body).toBe(false);
  });

  it('decide handles tool call round-trip with JSON-string arguments and tool_call_id', async () => {
    const fetchMock = vi
      .fn()
      // 1st NVIDIA call returns a web_search tool call
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'call_ws1',
                      type: 'function',
                      function: {
                        name: 'web_search',
                        arguments: '{"query":"TestConf 2026 policy"}',
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // Tavily search call
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ answer: 'Policy answer' }), { status: 200 }),
      )
      // 2nd NVIDIA call returns final JSON decision
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: JSON.stringify({
                    sq_topic: { value: 'ai', confidence: 0.95, reason: 'Matches paper' },
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
    globalThis.fetch = fetchMock as any;

    const provider = new NvidiaProvider();
    const res = await provider.decide(FIXTURE_REQUEST);

    expect(res.model).toBe(DEFAULT_NVIDIA_MODEL);
    expect(res.answers.sq_topic.value).toBe('ai');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Inspect 2nd NVIDIA call payload to verify OpenAI-format history
    const secondNvidiaBody = JSON.parse(fetchMock.mock.calls[2][1].body);
    const assistantMsg = secondNvidiaBody.messages[2];
    const toolMsg = secondNvidiaBody.messages[3];
    expect(assistantMsg.tool_calls[0].id).toBe('call_ws1');
    expect(typeof assistantMsg.tool_calls[0].function.arguments).toBe('string');
    expect(toolMsg.role).toBe('tool');
    expect(toolMsg.tool_call_id).toBe('call_ws1');
    expect(toolMsg.content).toBe('Policy answer');
  });

  it('extractPdf sends response_format json_object and parses extracted fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  title: 'Test Paper',
                  abstract: 'Test Abstract',
                  authors: [
                    {
                      email: 'a@b.edu',
                      firstName: 'Alice',
                      lastName: 'Smith',
                      organization: 'IIT',
                      countryCode: 'US',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    globalThis.fetch = fetchMock as any;

    const provider = new NvidiaProvider();
    const res = await provider.extractPdf('base64data');

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.max_tokens).toBe(NVIDIA_MAX_TOKENS);
    expect(res.title).toBe('Test Paper');
    expect(res.authors[0].countryCode).toBe('India');
  });
});
