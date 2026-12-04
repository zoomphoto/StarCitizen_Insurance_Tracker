const RSI_BASE = 'https://robertsspaceindustries.com';
const RSI_PLEDGES_URL = `${RSI_BASE}/en/account/pledges`;

async function fetchRsiPledgePage(page = 1) {
  const url = `${RSI_PLEDGES_URL}?page=${encodeURIComponent(page)}`;
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    redirect: 'follow',
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
  });

  const finalUrl = response.url || url;
  const redirectedToLogin =
    /\/(connect|sign-in|login|account\/login)/i.test(finalUrl) ||
    response.status === 401 ||
    response.status === 403;

  const html = response.ok ? await response.text() : '';
  return {
    ok: response.ok,
    status: response.status,
    finalUrl,
    redirectedToLogin,
    html,
  };
}

async function fetchRsiProfileOptional() {
  try {
    const res = await fetch(`${RSI_BASE}/api/account/v1/getProfile`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: '{}',
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (json && json.success === 1 && json.data) {
      return {
        handle: json.data.handle || json.data.nickname || undefined,
        displayName: json.data.displayname || json.data.display_name || undefined,
      };
    }
  } catch {
    // Non-fatal; we can still parse handle from HTML or omit it
  }
  return null;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'HL_EXT_FETCH_PAGE') {
    const page = Math.max(1, Number(message.page) || 1);
    fetchRsiPledgePage(page)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to reach robertsspaceindustries.com',
        }),
      );
    return true;
  }

  if (message.type === 'HL_EXT_CHECK_SESSION') {
    Promise.all([fetchRsiPledgePage(1), fetchRsiProfileOptional()])
      .then(([pageResult, profile]) => {
        sendResponse({
          ok: true,
          pageResult,
          profile,
        });
      })
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Could not contact RSI.',
        }),
      );
    return true;
  }

  if (message.type === 'HL_EXT_FETCH_PROFILE') {
    fetchRsiProfileOptional()
      .then((profile) => sendResponse({ ok: true, profile }))
      .catch(() => sendResponse({ ok: true, profile: null }));
    return true;
  }

  return false;
});
