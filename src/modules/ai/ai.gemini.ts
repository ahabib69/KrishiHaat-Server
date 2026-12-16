import config from '../../config';
import AppError from '../../utils/AppError';

// Everything that talks to Google Gemini lives in this file.
// The API key is read from the server .env and is only ever sent to Google, in a request header.
// The browser never calls Gemini: it calls POST /api/ai/chat and this server asks Gemini.

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

// Stop waiting for Gemini after 20 seconds instead of keeping the user's request open.
// The Next.js proxy in front of this server gives up after 30 seconds, so our own friendly error must come first.
const GEMINI_TIMEOUT_MS = 20000;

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

  let response: Response;
  let result: TGeminiResponse;

  try {
    response = await fetch(`${GEMINI_URL}/${config.gemini.model}:generateContent`, {
      method: 'POST',
      // The key goes in a header, not in the URL, so it can never end up in an error message or a log
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.gemini.apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    });

    // An error page from a proxy in between may not be JSON. The status code still says what happened.
    result = await response.json().catch(() => ({}));
  } catch (error) {
    console.error('Gemini: could not get an answer:', (error as Error).message);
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
