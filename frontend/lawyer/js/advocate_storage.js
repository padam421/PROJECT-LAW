/* Reuse storage mechanics, with distinct local AND server namespaces for advocates. */
AssistantThreads.key = function(owner = this.owner()) { return 'nyay_advocate_v2_' + encodeURIComponent(owner || 'signed-out'); };
AssistantThreads.url = path => AuthManager.getApiUrl('/api/advocate/assistant' + path);
AssistantThreads.api = async function(path, body, { signal } = {}) {
  if (!['chat', 'rehearsal'].includes(path)) throw Error('Unsupported advocate action.');
  const url = AuthManager.getApiUrl('/api/advocate/' + path);
  for (let attempt = 0; attempt < 2; attempt++) {
    let response = null;
    let controller = null, timeout = null, cancel = null;
    try {
      let requestSignal = AbortSignal.timeout(240000);
      if (signal && typeof AbortController === 'function') {
        controller = new AbortController();
        cancel = () => controller.abort();
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
        timeout = setTimeout(cancel, 240000);
        requestSignal = controller.signal;
      }
      try {
        response = await fetch(url, {
          method: 'POST', credentials: 'include', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(body), signal: requestSignal
        });
      } finally {
        if (timeout) clearTimeout(timeout);
        if (cancel) signal?.removeEventListener('abort', cancel);
      }
    } catch (err) {
      if (AssistantThreads._isNetworkError?.(err) && attempt === 0 && !AssistantThreads._unloading && !signal?.aborted && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        AuthManager.warmBackend?.();
        await AssistantThreads._waitRetry?.(1200, signal);
        continue;
      }
      if (err.name === 'AbortError' && !signal?.aborted) {
        throw Object.assign(new Error('The AI response took too long. Your brief and hearing remain saved; retry this turn.'), { retryable: true });
      }
      if (AssistantThreads._isNetworkError?.(err)) {
        throw Object.assign(new Error('Could not reach the advocate AI service while waking or connecting. Your record is retained; please click Retry.'), { retryable: true, networkError: true });
      }
      throw err;
    }
    const result = await AssistantThreads._readJson(response);
    if ([502, 503, 504].includes(response.status) && !result.error && attempt === 0 && !signal?.aborted) {
      await AssistantThreads._waitRetry?.(1200, signal);
      continue;
    }
    if (!response.ok || !result.ok) {
      const fallback = [502, 503, 504].includes(response.status) && !result.error
        ? 'Advocate AI service is waking up. Your record is retained; please retry shortly.'
        : 'Advocate AI is unavailable. Your record is retained.';
      const err = new Error(result.error || fallback);
      err.retryAfter = Number(result.retry_after) || 0;
      err.retryable = result.retryable === true || [502, 503, 504].includes(response.status);
      throw err;
    }
    return result;
  }
};
window.addEventListener('nyay-threads-updated', () => {
  const sidebar = document.getElementById('adv-sidebar');
  if (sidebar) AdvocateChatBot.refresh();
});
window.addEventListener('online', () => { AssistantThreads._hydration = null; AssistantThreads.hydrate(); });
