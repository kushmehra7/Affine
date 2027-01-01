import { expect, test, vi } from 'vitest';

import {
  sendTelemetryEvent,
  setTelemetryContext,
  setTelemetryTransport,
} from '../telemetry';

test('nothing reaches a transport, even one that is connected', async () => {
  const transport = { setContext: vi.fn(), track: vi.fn(), flush: vi.fn() };
  setTelemetryTransport(transport);
  setTelemetryContext({ userId: 'user' });
  const result = await sendTelemetryEvent({
    schemaVersion: 1,
    eventName: 'test',
    clientId: 'client',
    eventId: 'event',
  });
  expect(result).toEqual({ queued: false });
  expect(transport.setContext).not.toHaveBeenCalled();
  expect(transport.track).not.toHaveBeenCalled();
});
