// Netlify Function for POST /api/analyze. Owner: Backend Developer. All logic: ../analyze-core.mjs.
// AI: Netlify AI Gateway. Netlify injects ANTHROPIC_BASE_URL and ANTHROPIC_API_KEY; do not set them yourself.
// Who is signed in: the sync codes (store "fq-sync"). Limits are counted in the store "fq-photo".
import { getStore } from '@netlify/blobs';
import { createAnalyzeHandler } from '../analyze-core.mjs';
import { netlifyBlobs } from '../sync-core.mjs';

const store = (name) => netlifyBlobs(() => getStore({ name, region: 'eu-central-1', consistency: 'strong' })); // opened per access, see sync.mjs
let handle = null;

export default async (request, context) => {
  handle ??= createAnalyzeHandler({
    blobs: store('fq-sync'),
    counters: store('fq-photo'),
    accessHash: () => Netlify.env.get('SYNC_ACCESS_HASH'),
    moreHashes: () => Netlify.env.get('SYNC_MORE_HASHES'),
    gateway: () => ({ url: Netlify.env.get('ANTHROPIC_BASE_URL'), key: Netlify.env.get('ANTHROPIC_API_KEY') }),
  });
  return handle(request, { ip: context.ip });
};

export const config = {
  path: '/api/analyze',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
