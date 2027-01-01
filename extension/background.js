const RSI_BASE = 'https://robertsspaceindustries.com';
const RSI_PLEDGES_URL = `${RSI_BASE}/en/account/pledges`;

const ALLOWED_ORIGINS = new Set([
  'https://fleetdock.space',
  'https://www.fleetdock.space',
  'https://sc-inventory-813a1.web.app',
  'https://sc-inventory-813a1.firebaseapp.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

const ALLOWED_GH_PAGES_PREFIX = 'https://zoomphoto.github.io/StarCitizen_Insurance_Tracker/';

function isTrustedSender(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  const senderUrl = sender.url || (sender.tab && sender.tab.url) || '';
  if (!senderUrl) return false;

  // Allow requests from the extension's own popup / internal pages
  if (senderUrl.startsWith(chrome.runtime.getURL(''))) {
    return true;
  }

  try {
    const parsed = new URL(senderUrl);
    if (ALLOWED_ORIGINS.has(parsed.origin)) {
      return true;
    }
    if (senderUrl.startsWith(ALLOWED_GH_PAGES_PREFIX)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isTrustedSender(sender)) {
    sendResponse({ ok: false, error: 'Untrusted origin.' });
    return false;
  }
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
