import { vi } from 'vitest';
import config from '../src/config';

// A stand-in for Google Gemini. The tests never call the real API: global fetch is replaced
// by fakeFetch below, which answers the generateContent endpoint the way the real one does.

export const TEST_GEMINI_KEY = 'test-gemini-key-do-not-leak';
export const TEST_GEMINI_MODEL = 'gemini-flash-latest';

const GEMINI_HOST = 'generativelanguage.googleapis.com';

type TGeminiRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: {
    systemInstruction: { parts: { text: string }[] };
    contents: { role: string; parts: { text: string }[] }[];
    generationConfig: { temperature: number };
  };
  // The body exactly as it was sent, to search it for things that must not be there
  rawBody: string;
};

const json = (body: unknown, status = 200) => {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
};

// ---------- Answers the real API gives ----------

export const geminiAnswer = (text: string) => {
  return json({
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
  });
};

export const geminiError = (code: number, status: string, message: string) => {
  return json({ error: { code, message, status } }, code);
};

// Copied from the real API's answer to a wrong key
export const invalidKeyError = () =>
  geminiError(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.');

export const quotaError = () => {
  return geminiError(
    429,
    'RESOURCE_EXHAUSTED',
    'You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generate_content_free_tier_requests',
  );
};

export const fakeGemini = {
  // The text the fake model answers with
  answer: 'Hello from the Harvest Assistant.',
  // Set this in a test to make the fake API answer something else (an error, an empty answer ...)
  respond: null as null | (() => Response | Promise<Response>),
  // Every request that reached the fake API, newest last
  requests: [] as TGeminiRequest[],
};

const fakeFetch = async (input: string | URL | Request, options?: RequestInit) => {
  const url = new URL(String(input));

  if (url.hostname !== GEMINI_HOST) {
    throw new Error(`The tests must not call ${url.hostname}`);
  }

  const headers = options?.headers as Record<string, string>;
  const rawBody = String(options?.body);

  fakeGemini.requests.push({
    url: String(input),
    method: options?.method || 'GET',
    headers,
    body: JSON.parse(rawBody),
    rawBody,
  });

  if (fakeGemini.respond) {
    return fakeGemini.respond();
  }

  if (headers['x-goog-api-key'] !== TEST_GEMINI_KEY) {
    return invalidKeyError();
  }

  return geminiAnswer(fakeGemini.answer);
};

// Call in beforeAll: switches the fake API on
export const startFakeGemini = () => {
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
};

// Call in beforeEach, so one test never sees the requests or settings of another
export const resetFakeGemini = () => {
  config.gemini.apiKey = TEST_GEMINI_KEY;
  config.gemini.model = TEST_GEMINI_MODEL;

  fakeGemini.answer = 'Hello from the Harvest Assistant.';
  fakeGemini.respond = null;
  fakeGemini.requests = [];
};

export const lastGeminiRequest = () => fakeGemini.requests[fakeGemini.requests.length - 1];

// The system instruction (rules + live data) of the last request
export const lastInstruction = () => lastGeminiRequest().body.systemInstruction.parts[0].text;
