import express, { type Application } from 'express';
import type { Server } from 'http';
import { describe, expect, it, vi } from 'vitest';
import { listenOnPlatformPort } from '../src/utils/serverBinding';

describe('server host binding', () => {
  it('binds to all IPv4 interfaces and the supplied port in production', () => {
    const server = {} as Server;
    const listen = vi.fn(() => server);
    const app = { listen } as unknown as Application;
    const onListening = vi.fn();

    const result = listenOnPlatformPort(app, 4317, 'production', onListening);

    expect(result).toBe(server);
    expect(listen).toHaveBeenCalledWith(4317, '0.0.0.0', onListening);
  });

  it('keeps the platform-default host for local development', () => {
    const server = {} as Server;
    const listen = vi.fn(() => server);
    const app = { listen } as unknown as Application;
    const onListening = vi.fn();

    const result = listenOnPlatformPort(app, 5000, 'development', onListening);

    expect(result).toBe(server);
    expect(listen).toHaveBeenCalledWith(5000, onListening);
  });

  it('binds a real production listener to 0.0.0.0 on its assigned port', async () => {
    const server = listenOnPlatformPort(express(), 0, 'production', () => undefined);
    await new Promise<void>((resolve) => server.once('listening', resolve));

    try {
      const address = server.address();

      expect(address).not.toBeNull();
      expect(typeof address).not.toBe('string');
      if (address && typeof address !== 'string') {
        expect(address.address).toBe('0.0.0.0');
        expect(address.port).toBeGreaterThan(0);
      }
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
