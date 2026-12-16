import { z } from 'zod';
import { MAX_HISTORY_MESSAGES, MAX_HISTORY_TEXT_LENGTH, MAX_MESSAGE_LENGTH } from './ai.constant';

const historyMessageSchema = z.object({
  role: z.enum(['user', 'model'], 'History role must be "user" or "model"'),
  text: z
    .string('History text is required')
    .trim()
    .min(1, 'History text cannot be empty')
    .max(MAX_HISTORY_TEXT_LENGTH, 'A history message is too long'),
});

// What the chat page sends: the new question and the earlier questions and answers of this chat.
// The server keeps no chat history, so the page sends it back with every question.
// Anything else in the body (a system instruction, batch data, a model name ...) is dropped by Zod:
// the instruction and the data always come from the server.
const chatValidationSchema = z.object({
  message: z
    .string('Message is required')
    .trim()
    .min(1, 'Write a question first')
    .max(MAX_MESSAGE_LENGTH, `A question can be at most ${MAX_MESSAGE_LENGTH} characters`),
  history: z
    .array(historyMessageSchema, 'History must be a list of messages')
    .max(MAX_HISTORY_MESSAGES, `History can hold at most ${MAX_HISTORY_MESSAGES} messages`)
    // History is whole question + answer pairs: user, model, user, model ...
    .refine(
      (history) =>
        history.length % 2 === 0 && history.every((item, i) => item.role === (i % 2 === 0 ? 'user' : 'model')),
      'History must be questions and answers in turn, starting with a question',
    )
    .default([]),
});

export type TChatPayload = z.infer<typeof chatValidationSchema>;

export const AiValidation = {
  chatValidationSchema,
};
