import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { AiService } from './ai.service';

const chat = catchAsync(async (req, res) => {
  // data = { reply, batches }: the assistant's answer and the real batches it mentioned
  const result = await AiService.chat(req.body);

  sendResponse(res, { statusCode: 200, message: 'Harvest Assistant answered', data: result });
});

export const AiController = {
  chat,
};
