import 'dotenv/config';
import { handleSeedDemo } from '../src/handlers/seed-demo-handler.js';

const channelId = process.argv[2] ?? 'demo-eng-general';

await handleSeedDemo(channelId, async (text) => {
  console.log('[slack reply]', text);
});

console.log('Seed complete for channel:', channelId);
