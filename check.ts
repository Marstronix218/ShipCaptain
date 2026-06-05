import 'dotenv/config';
import { createClient } from '@butterbase/sdk';
import { RocketRideClient } from 'rocketride';

async function check() {
  console.log('Checking Butterbase...');
  const bb = createClient({
    appId: process.env.BUTTERBASE_APP_ID!,
    apiUrl: process.env.BUTTERBASE_API_URL!,
    anonKey: process.env.BUTTERBASE_ANON_KEY,
  });
  const { error } = await bb.from('decisions').select('id').limit(1);
  if (error) console.error('  Butterbase FAIL:', error.message);
  else console.log('  Butterbase OK');

  console.log('Checking RocketRide...');
  const rr = new RocketRideClient();
  try {
    await rr.connect();
    console.log('  RocketRide OK');
    await rr.disconnect();
  } catch (e: any) {
    console.error('  RocketRide FAIL:', e.message);
  }

  console.log('Checking XTrace...');
  const res = await fetch('https://api.xtrace.ai/v1/memories?limit=1', {
    headers: {
      Authorization: `Bearer ${process.env.XTRACE_API_KEY}`,
      'X-Org-Id': process.env.XTRACE_ORG_ID ?? '',
    },
  });
  if (res.ok) console.log('  XTrace OK');
  else console.error('  XTrace FAIL:', res.status, await res.text());
}

check().catch(console.error);
