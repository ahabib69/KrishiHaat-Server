import config from '../../config';
import AppError from '../../utils/AppError';

// Everything that talks to Google Gemini lives in this file.
// The API key is read from the server .env and is only ever sent to Google, in a request header.
// The browser never calls Gemini: it calls POST /api/ai/chat and this server asks Gemini.

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

// The Next.js proxy in front of this server gives up after 30 seconds. All attempts together must
// finish before that, so one attempt gets 12 seconds and all of them together get 25 seconds.
const GEMINI_TIMEOUT_MS = 12000;
const GEMINI_TOTAL_MS = 25000;
const MIN_ATTEMPT_MS = 3000;

// A slow, busy or out-of-quota main model is retried with this lighter, faster one
const FALLBACK_MODEL = 'gemini-flash-lite-latest';

const NOT_AVAILABLE = 'The Harvest Assistant is not available right now. Please try again later.';
const TOO_MANY_QUESTIONS =
  'The Harvest Assistant has answered too many questions for now. Please wait a few minutes and try again.';
const NO_ANSWER = 'The Harvest Assistant could not answer just now. Please try again.';

// Reasons Gemini gives when it refuses to write an answer (unsafe or not allowed content)
const REFUSAL_REASONS = ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'];

export type TChatMessage = {
  // "user" wrote the question, "model" is an earlier answer of the assistant
  role: 'user' | 'model';
  text: string;
};

// The parts of a Gemini answer that we read
type TGeminiResponse = {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string };
};

// The user sees a short friendly message. The real reason goes to the server log for the developer.
const checkIsReady = () => {
  if (!config.gemini.apiKey) {
    console.error('Gemini: GEMINI_API_KEY is missing in the server .env file');
    throw new AppError(503, NOT_AVAILABLE);
  }
};

// Sends the conversation to Gemini and returns the answer text.
// Returns null when Gemini refuses to answer (blocked content), so the caller can reply politely.
const generateAnswer = async (systemInstruction: string, messages: TChatMessage[]) => {
  checkIsReady();

  const body = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: messages.map((message) => ({ role: message.role, parts: [{ text: message.text }] })),
    // A low temperature keeps the answers close to the facts we send
    generationConfig: { temperature: 0.3 },
  };

  let response: Response | undefined;
  let result: TGeminiResponse = {};
  const maxAttempts = 3;
  const deadline = Date.now() + GEMINI_TOTAL_MS;
  const timeLeft = () => deadline - Date.now();

  // Retry only transient quota/server failures and explicit aborts. Invalid credentials,
  // invalid models, network errors and other 4xx responses fail immediately.
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const model = attempt === 0 ? config.gemini.model : FALLBACK_MODEL;

    try {
      response = await fetch(`${GEMINI_URL}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.gemini.apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.min(GEMINI_TIMEOUT_MS, timeLeft())),
      });
    } catch (error) {
      const errorName = (error as Error)?.name;
      const isAbort = errorName === 'AbortError' || errorName === 'TimeoutError';
      if (!isAbort || attempt === maxAttempts - 1 || timeLeft() < MIN_ATTEMPT_MS) {
        console.error(errorName === 'TimeoutError' ? 'Gemini: request aborted due to timeout' : 'Gemini: request aborted');
        throw new AppError(502, NO_ANSWER);
      }
      const delayMs = 300 * 2 ** attempt + Math.floor(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      continue;
    }

    if (response.ok) {
      result = await response.json().catch(() => ({}));
      break;
    }

    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt === maxAttempts - 1 || timeLeft() < MIN_ATTEMPT_MS) {
      result = await response.json().catch(() => ({}));
      break;
    }

    const delayMs = 300 * 2 ** attempt + Math.floor(Math.random() * 250);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  if (!response) {
    throw new AppError(502, NO_ANSWER);
  }

  if (!response.ok) {
    console.error(
      `Gemini: request refused (HTTP ${response.status} ${result.error?.status || ''}):`,
      result.error?.message,
    );

    // 429 = the free quota (requests per minute or per day) is used up
    if (response.status === 429) {
      throw new AppError(429, TOO_MANY_QUESTIONS);
    }

    // 400, 401, 403, 404 = wrong API key or model name. Trying again will not help until the .env is fixed.
    if (response.status < 500) {
      throw new AppError(503, NOT_AVAILABLE);
    }

    throw new AppError(502, NO_ANSWER);
  }

  const candidate = result.candidates?.[0];
  const parts = candidate?.content?.parts || [];

  const answer = parts
    .filter((part) => !part.thought)
    .map((part) => part.text || '')
    .join('')
    .trim();

  if (answer) {
    return answer;
  }

  const refusalReason = result.promptFeedback?.blockReason || candidate?.finishReason || '';

  if (result.promptFeedback?.blockReason || REFUSAL_REASONS.includes(refusalReason)) {
    console.error('Gemini: refused to answer:', refusalReason);
    return null;
  }

  console.error('Gemini: the answer was empty:', refusalReason || 'no candidates');
  throw new AppError(502, NO_ANSWER);
};

export const AiGemini = {
  checkIsReady,
  generateAnswer,
};
