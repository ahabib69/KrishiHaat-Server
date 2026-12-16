import { Request, Response } from 'express';

const notFound = (req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    errorSources: [{ path: req.originalUrl, message: 'This API route does not exist' }],
  });
};

export default notFound;
