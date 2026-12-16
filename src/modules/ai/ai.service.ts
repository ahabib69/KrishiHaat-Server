import { QueryFilter } from 'mongoose';
import { TBatch } from '../batch/batch.interface';
import { Batch } from '../batch/batch.model';
import { Crop } from '../crop/crop.model';
import { ASSISTANT_RULES, MAX_BATCHES_IN_PROMPT, MAX_BATCHES_IN_REPLY, REFUSED_ANSWER } from './ai.constant';
import { AiGemini, TChatMessage } from './ai.gemini';
import { TChatPayload } from './ai.validation';

// Only what a visitor can already see on the public batch list. The operator's email is never loaded.
const BATCH_FIELDS =
  'title cropName category image district farmName harvestDate pricePerKg availableKg minOrderKg deliveryCharge';

// Dates are written the way people in Bangladesh read them, for example "5 January 2027"
const formatDate = (date: Date) => {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });
};

// Titles, farm names and descriptions are typed by operators and admins.
// Putting each on a single line stops a text from looking like a second row of data.
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// Gemini sometimes writes Markdown even when it is told not to. The chat page shows plain text,
// so the symbols are taken out here: **bold**, # headings and "* " list marks.
const toPlainText = (answer: string) => {
  return answer
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^(\s*)\*\s+/gm, '$1- ');
};

// The batches a buyer can pre-order at this moment: open, and the harvest date is still ahead.
// This is the same rule the order API uses.
const getOpenBatches = async () => {
  const filter: QueryFilter<TBatch> = { status: 'open', harvestDate: { $gte: new Date() } };

  const [batches, total] = await Promise.all([
    Batch.find(filter).select(BATCH_FIELDS).sort({ harvestDate: 1, _id: 1 }).limit(MAX_BATCHES_IN_PROMPT),
    Batch.countDocuments(filter),
  ]);

  return { batches, total };
};

type TOpenBatch = Awaited<ReturnType<typeof getOpenBatches>>['batches'][number];

const describeBatch = (batch: TOpenBatch) => {
  const stock = batch.availableKg > 0 ? `${batch.availableKg} kg` : '0 kg - SOLD OUT';

  return [
    `- "${oneLine(batch.title)}"`,
    `crop: ${oneLine(batch.cropName)} (${batch.category})`,
    `district: ${batch.district}`,
    `farm: ${oneLine(batch.farmName)}`,
    `harvest date: ${formatDate(batch.harvestDate)}`,
    `price: ${batch.pricePerKg} taka per kg`,
    `in stock: ${stock}`,
    `minimum order: ${batch.minOrderKg} kg`,
    `delivery charge: ${batch.deliveryCharge} taka`,
  ].join(' | ');
};

// Builds the instruction for Gemini: the fixed rules + what is in MongoDB right now.
// It is built again for every question, so a new batch, a new price or sold stock shows up at once.
const buildSystemInstruction = async (batches: TOpenBatch[], totalBatches: number) => {
  const crops = await Crop.find({ isActive: true }).sort({ name: 1 });

  const lines = [
    ASSISTANT_RULES,
    '',
    'KRISHIHAAT DATA (read from the database just now)',
    `Today's date: ${formatDate(new Date())}`,
    '',
  ];

  if (batches.length === 0) {
    lines.push('OPEN BATCHES: none. There is no batch that can be pre-ordered on KrishiHaat right now.');
  } else {
    lines.push(`OPEN BATCHES that can be pre-ordered now (${totalBatches}):`);
    lines.push(...batches.map(describeBatch));

    if (totalBatches > batches.length) {
      lines.push(
        `Only the ${batches.length} batches with the nearest harvest date are listed. The rest are on the Batches page.`,
      );
    }
  }

  lines.push('');

  if (crops.length === 0) {
    lines.push('CROPS: none listed.');
  } else {
    lines.push('CROPS KrishiHaat works with. A crop can be pre-ordered only if an open batch above names it:');
    lines.push(
      ...crops.map((crop) => {
        return `- ${oneLine(crop.name)} | category: ${crop.category} | season: ${oneLine(crop.season)} | about: ${oneLine(crop.description)}`;
      }),
    );
  }

  lines.push('END OF KRISHIHAAT DATA');

  return lines.join('\n');
};

const chat = async (payload: TChatPayload) => {
  // No API key = no answer, so there is no reason to read the database first
  AiGemini.checkIsReady();

  const { batches, total } = await getOpenBatches();
  const systemInstruction = await buildSystemInstruction(batches, total);

  // Earlier questions and answers first, the new question last
  const messages: TChatMessage[] = [...payload.history, { role: 'user', text: payload.message }];

  const answer = await AiGemini.generateAnswer(systemInstruction, messages);

  if (answer === null) {
    return { reply: REFUSED_ANSWER, batches: [] };
  }

  // The batches the answer talks about go back as real records from MongoDB, so the chat page
  // can show their price, stock and harvest date from the database next to the AI's text.
  // A batch the AI made up is not in MongoDB, so it can never appear here.
  const reply = toPlainText(answer);
  const replyText = reply.toLowerCase();
  const mentionedBatches = batches
    .filter((batch) => replyText.includes(oneLine(batch.title).toLowerCase()))
    .slice(0, MAX_BATCHES_IN_REPLY);

  return { reply, batches: mentionedBatches };
};

export const AiService = {
  chat,
};
