// Where the online service is. The only file to change when the app and the service live at different addresses.
// '' = same address as the app (Netlify, and serve.js on the PC). Another address (e.g. 'https://api.example.com') also
// needs that address in the CSP "connect-src" of index.html and CORS on the server.
export const API_BASE = '';
export const SYNC_URL = `${API_BASE}/api/sync`;
export const ANALYZE_URL = `${API_BASE}/api/analyze`;
