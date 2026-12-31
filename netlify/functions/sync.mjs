// Netlify Function for POST /api/sync. Owner: Backend Developer. All logic: ../sync-core.mjs.
// Store: Netlify Blobs "fq-sync" in Frankfurt (eu-central-1), strong consistency (a device reads what it just wrote).
// SYNC_ACCESS_HASH (environment variable of the site) = fingerprint of the first sync code; see README "Sync".
// SYNC_MORE_HASHES (optional) = fingerprints of further people, separated by commas; each gets separate data.
import { getStore } from '@netlify/blobs';
import { createSyncHandler, netlifyBlobs } from '../sync-core.mjs';

let handle = null; // kept while the instance is warm (rate limit and the short "auth" look live in it)

export default async (request, context) => {
  handle ??= createSyncHandler({
    // opened anew for every access: Netlify's storage token comes with each request and expires while the instance is still warm
    blobs: netlifyBlobs(() => getStore({ name: 'fq-sync', region: 'eu-central-1', consistency: 'strong' })),
    accessHash: () => Netlify.env.get('SYNC_ACCESS_HASH'),
    moreHashes: () => Netlify.env.get('SYNC_MORE_HASHES'),
  });
  return handle(request, { ip: context.ip });
};

export const config = {
  path: '/api/sync',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
