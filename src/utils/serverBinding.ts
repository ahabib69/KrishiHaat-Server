import type { Application } from 'express';
import type { Server } from 'http';

export const listenOnPlatformPort = (
  app: Application,
  port: number,
  nodeEnv: string,
  onListening: () => void,
): Server => {
  if (nodeEnv === 'production') {
    return app.listen(port, '0.0.0.0', onListening);
  }

  return app.listen(port, onListening);
};
