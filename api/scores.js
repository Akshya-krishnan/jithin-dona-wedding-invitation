/**
 * Shared rose-gathering scoreboard: every guest sees the best bouquet made for
 * Jithin and for Dona so far, and tries to beat it.
 *   GET  /api/scores                    → { groom, bride, plays }
 *   POST /api/scores { side, score }    → the updated board
 */
import { redis, redisConfigured, readBody, send } from './_redis.js';

const KEY = 'jd:scores';
const MAX_SCORE = 999;

// Keep the higher of the stored and the new score, atomically.
const KEEP_MAX = `
local cur = tonumber(redis.call('HGET', KEYS[1], ARGV[1]) or '0')
local new = tonumber(ARGV[2])
if new > cur then redis.call('HSET', KEYS[1], ARGV[1], new) end
redis.call('HINCRBY', KEYS[1], 'plays', 1)
return redis.call('HGETALL', KEYS[1])`;

function toBoard(flat) {
  const map = {};
  for (let i = 0; flat && i < flat.length; i += 2) map[flat[i]] = Number(flat[i + 1]) || 0;
  return { groom: map.groom || 0, bride: map.bride || 0, plays: map.plays || 0 };
}

export default async function handler(req, res) {
  if (!redisConfigured()) return send(res, 503, { error: 'Shared storage is not connected' });

  try {
    if (req.method === 'GET') {
      const [flat] = await redis(['HGETALL', KEY]);
      return send(res, 200, toBoard(flat));
    }

    if (req.method === 'POST') {
      const body = readBody(req);
      const side = body.side === 'bride' ? 'bride' : body.side === 'groom' ? 'groom' : null;
      const score = Math.floor(Number(body.score));
      if (!side || !Number.isFinite(score) || score < 0 || score > MAX_SCORE) {
        return send(res, 400, { error: 'Invalid score' });
      }
      const [flat] = await redis(['EVAL', KEEP_MAX, 1, KEY, side, score]);
      return send(res, 200, toBoard(flat));
    }

    res.setHeader('Allow', 'GET, POST');
    return send(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    return send(res, 500, { error: 'Could not reach the scores store' });
  }
}
