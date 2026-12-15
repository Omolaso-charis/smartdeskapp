// SmartDesk phone-calendar feed.
//
// The app keeps a copy of the user's calendar file here so the phone's calendar can subscribe to it and refresh by itself.
// Each feed has a long random id (the private link) and a separate write key that only the user's device holds.
//
// GET    /cal/<id>.ics                -> the calendar file (what the phone subscribes to)
// POST   /api/cal { id, key, ics }    -> { ok }   save or update (first save claims the id for that key)
// DELETE /api/cal { id, key }         -> { ok }   stop sharing (the link stops working)
//
// Stored in Netlify Blobs (store "calendars"): { kh: sha256(key), ics, at }.

import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';

export const config = { path: ['/api/cal', '/cal/:file'] };

const ID_RE = /^[A-Za-z0-9_-]{24,64}$/;
const MAX_ICS = 512 * 1024;

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const store = () => getStore({ name: 'calendars', consistency: 'strong' });

function sameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(req.url).host; } catch { return false; }
}

export default async (req) => {
  const url = new URL(req.url);

  // The phone's calendar fetching the feed
  if (url.pathname.startsWith('/cal/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    const id = decodeURIComponent(url.pathname.slice(5)).replace(/\.ics$/i, '');
    if (!ID_RE.test(id)) return new Response('Not found', { status: 404 });
    const rec = await store().get(id, { type: 'json' });
    if (!rec || !rec.ics) return new Response('Not found', { status: 404 });
    return new Response(req.method === 'HEAD' ? null : rec.ics, {
      status: 200,
      headers: {
        'content-type': 'text/calendar; charset=utf-8',
        'content-disposition': 'inline; filename="smartdesk.ics"',
        'cache-control': 'no-cache',
        'x-robots-tag': 'noindex'
      }
    });
  }

  // The app saving or removing its feed
  if (req.method !== 'POST' && req.method !== 'DELETE') return json(405, { error: 'Use POST or DELETE.' });
  if (!sameOrigin(req)) return json(403, { error: 'Not allowed from this site.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Send JSON.' }); }
  const id = String(body && body.id || ''), key = String(body && body.key || '');
  if (!ID_RE.test(id) || key.length < 24 || key.length > 128) return json(400, { error: 'Bad link details.' });

  const s = store();
  const rec = await s.get(id, { type: 'json' });
  if (rec && rec.kh !== hash(key)) return json(403, { error: 'This link belongs to another device.' });

  if (req.method === 'DELETE') {
    if (rec) await s.delete(id);
    return json(200, { ok: true });
  }

  const ics = String(body.ics || '');
  if (!ics.startsWith('BEGIN:VCALENDAR') || !/END:VCALENDAR\s*$/.test(ics)) return json(400, { error: 'Not a calendar file.' });
  if (ics.length > MAX_ICS) return json(413, { error: 'Calendar too large.' });
  await s.setJSON(id, { kh: hash(key), ics, at: new Date().toISOString() });
  return json(200, { ok: true });
};
