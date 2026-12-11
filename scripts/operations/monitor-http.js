'use strict';

const MAX_BYTES = 2 * 1024 * 1024;

function failure(code) { return Object.assign(new Error(code), { safeCode: code }); }

async function bodyWithinLimit(response, signal) {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) throw failure('response_too_large');
  if (!response.body) return '';
  const reader = response.body.getReader(), chunks = [];
  const cancel = () => { reader.cancel().catch(() => {}); };
  let length = 0;
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    if (signal?.aborted) throw failure('timeout');
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BYTES) throw failure('response_too_large');
      chunks.push(Buffer.from(value));
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function check({ name, pathname, validate }, { fetchImpl, timeoutMs, origin }) {
  const controller = new AbortController(), started = Date.now();
  let timer;
  try {
    const request = (async () => {
      const response = await fetchImpl(origin + pathname, {
        method: 'GET', redirect: 'error', signal: controller.signal,
        headers: { Accept: pathname.startsWith('/api/') ? 'application/json' : 'text/plain, text/html' },
      });
      const body = await bodyWithinLimit(response, controller.signal);
      validate(response, body);
      return { name, ok: true, httpStatus: response.status };
    })();
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(failure('timeout')); }, timeoutMs);
    });
    return { ...await Promise.race([request, deadline]), durationMs: Date.now() - started };
  } catch (error) {
    // Neither response bodies, redirect locations nor request errors enter logs.
    return { name, ok: false, code: error.safeCode || 'request_failed', durationMs: Date.now() - started };
  } finally { clearTimeout(timer); controller.abort(); }
}

function requireStatus(response, expected) {
  if (response.status !== expected) throw failure('unexpected_http_status');
}
function jsonResponse(response, text) {
  if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) throw failure('invalid_content_type');
  try { return JSON.parse(text); } catch { throw failure('invalid_json'); }
}


module.exports = { failure, bodyWithinLimit, check, requireStatus, jsonResponse };
