import { loadConfig } from './config.js';
import { createService } from './service.js';

const service = createService(loadConfig());

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    // Do not hang forever on a connection that does not close.
    setTimeout(() => process.exit(1), 20_000).unref();
    void service.stop().then(
      () => process.exit(0),
      () => process.exit(1)
    );
  });
}

try {
  await service.start();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
