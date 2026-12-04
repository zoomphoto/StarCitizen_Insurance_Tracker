/**
 * Content-script bridge injected on Hangar Ledger origins.
 * Listens for window.postMessage requests from the Hangar Ledger React app,
 * delegates authenticated RSI fetches to background.js, parses the returned
 * HTML safely with DOMParser inside this isolated content-script context,
 * and posts structured JSON results back to the web app.
 */
(() => {
  const EXT_VERSION = chrome.runtime.getManifest().version || '1.0.0';
  const CHANNEL_IN = 'HANGAR_LEDGER_TO_EXT';
  const CHANNEL_OUT = 'HANGAR_LEDGER_FROM_EXT';
  const MAX_PAGES = 100;
  const PAGE_DELAY_MS = 250;

  let activeSyncAborted = false;

  function postToPage(payload) {
    window.postMessage(
      {
        channel: CHANNEL_OUT,
        version: EXT_VERSION,
        ...payload,
      },
      window.location.origin,
    );
  }

  function sendToBackground(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve(response);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function cleanText(value) {
    return (value || '').replace(/\s+/g, ' ').trim();
  }

  function isLoggedOutHtml(doc, finalUrl, redirectedToLogin) {
    if (redirectedToLogin) return true;
    if (/\/(connect|sign-in|login)/i.test(finalUrl || '')) return true;

    const hasPledgeList = Boolean(
      doc.querySelector(
        'ul.list-items, #pledges, .pledges-list, input.js-pledge-id, .js-pledge-name, .empty-list',
      ),
    );
    if (hasPledgeList) return false;

    const hasSignInMarker = Boolean(
      doc.querySelector(
        'form[action*="signin"], form[action*="login"], #signin-form, input[name="password"]',
      ),
    );
    if (hasSignInMarker) return true;

    const title = (doc.title || '').toLowerCase();
    if (title.includes('sign in') || title.includes('log in') || title.includes('connect')) {
      return true;
    }

    return false;
  }

  function extractHandleFromHtml(doc) {
    const selectors = [
      '.c-account-sidebar__profile-info-handle',
      '.account-handle',
      '[data-testid="account-handle"]',
      'a[href*="/citizens/"]',
    ];
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      if (!el) continue;
      if (sel.includes('/citizens/')) {
        const href = el.getAttribute('href') || '';
        const match = href.match(/\/citizens\/([^/?#]+)/i);
        if (match && match[1]) return decodeURIComponent(match[1]);
      }
      const txt = cleanText(el.textContent).replace(/^@/, '');
      if (txt && txt.length >= 2 && txt.length <= 40) return txt;
    }
    return undefined;
  }

  function isShipKind(kindText, titleText) {
    const k = (kindText || '').toLowerCase().trim();
    const t = (titleText || '').toLowerCase().trim();

    if (
      /\b(skin|paint|upgrade|ccu|hangar|decoration|flair|fps|equipment|armor|weapon|component|poster|model|clothing|credit|uec|manual|soundtrack|pass|merchandise|trophy|module|pod|badge|title|voucher|ticket|insurance|download|digital|star citizen)\b/i.test(
        k,
      )
    ) {
      return false;
    }

    if (/\b(ship|vehicle|snub|rover|bike|mech|spacecraft|craft|tank)\b/i.test(k)) {
      return true;
    }

    // Fallback when `.kind` is missing on an item
    if (!k && t) {
      if (
        /\b(paint|skin|livery|upgrade|hangar|insurance|poster|model|suit|helmet|armor|rifle|pistol|jacket|shirt|uec|aUEC|star citizen digital download|squadron 42|flair|plushie|trophy|pennant|coin)\b/i.test(
          t,
        )
      ) {
        return false;
      }
      return true;
    }

    return false;
  }

  function extractBackgroundImageUrl(el) {
    if (!el) return undefined;
    const img = el.querySelector('img');
    if (img && img.getAttribute('src')) {
      const src = img.getAttribute('src');
      return src.startsWith('http') ? src : `https://robertsspaceindustries.com${src}`;
    }
    const style = el.getAttribute('style') || '';
    const m = style.match(/url\(['"]?([^'")]+)['"]?\)/i);
    if (m && m[1]) {
      const src = m[1];
      return src.startsWith('http') ? src : `https://robertsspaceindustries.com${src}`;
    }
    return undefined;
  }

  function extractInsurance(row) {
    const candidates = row.querySelectorAll(
      '.without-images .title, .also-contains .title, .items .title, .item .title',
    );
    for (const el of candidates) {
      const txt = cleanText(el.textContent);
      if (/\binsurance\b|\blti\b/i.test(txt)) {
        return txt;
      }
    }
    return undefined;
  }

  function parsePagination(doc, currentPage) {
    let maxPage = currentPage;
    let hasNext = false;

    const links = doc.querySelectorAll(
      '.pager a[href*="page="], .paginator a[href*="page="], .pagination a[href*="page="], a[href*="/account/pledges?page="], a[href*="?page="]',
    );

    for (const link of links) {
      const href = link.getAttribute('href') || '';
      const m = href.match(/[?&]page=(\d+)/i);
      if (m) {
        const num = parseInt(m[1], 10);
        if (!Number.isNaN(num) && num > maxPage) {
          maxPage = num;
        }
        if (num === currentPage + 1) {
          hasNext = true;
        }
      }
      const cls = (link.className || '').toLowerCase();
      const rel = (link.getAttribute('rel') || '').toLowerCase();
      if (
        (cls.includes('next') || rel === 'next') &&
        !cls.includes('disabled') &&
        !link.hasAttribute('disabled')
      ) {
        hasNext = true;
      }
    }

    return {
      totalPages: maxPage > currentPage ? maxPage : hasNext ? currentPage + 1 : currentPage,
      hasNext: hasNext || maxPage > currentPage,
    };
  }

  function parsePledgePageHtml(html, pageNumber) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    let rows = Array.from(doc.querySelectorAll('ul.list-items > li'));
    if (rows.length === 0) {
      rows = Array.from(doc.querySelectorAll('.pledge-row, [data-pledge-id]'));
    }

    const pledges = [];
    const ships = [];

    rows.forEach((row, rowIdx) => {
      const idInput = row.querySelector('input.js-pledge-id, input[name="pledge_id"]');
      const nameInput = row.querySelector('input.js-pledge-name, input[name="pledge_name"]');
      const valInput = row.querySelector('input.js-pledge-value, input[name="pledge_value"]');

      const pledgeId =
        cleanText(idInput ? idInput.value : '') ||
        cleanText(row.getAttribute('data-pledge-id')) ||
        `page-${pageNumber}-row-${rowIdx}`;

      const pledgeName =
        cleanText(nameInput ? nameInput.value : '') ||
        cleanText(row.querySelector('.js-pledge-name, .title-col h3, h3.title, .title')?.textContent) ||
        'RSI Pledge';

      const meltValue =
        cleanText(valInput ? valInput.value : '') ||
        cleanText(row.querySelector('.js-pledge-value')?.textContent) ||
        undefined;

      const rawDate = cleanText(row.querySelector('.date-col')?.textContent);
      const pledgeDate = rawDate ? rawDate.replace(/^created:\s*/i, '').trim() : undefined;
      const insurance = extractInsurance(row);

      pledges.push({ pledgeId, pledgeName });

      const itemEls = Array.from(row.querySelectorAll('.with-images .item'));
      let shipIdxInPledge = 0;

      for (const itemEl of itemEls) {
        const title = cleanText(itemEl.querySelector('.title')?.textContent);
        const kind = cleanText(itemEl.querySelector('.kind')?.textContent);
        const manufacturer = cleanText(itemEl.querySelector('.liner')?.textContent) || undefined;
        const imageUrl = extractBackgroundImageUrl(itemEl.querySelector('.image') || itemEl);

        if (!title) continue;
        if (!isShipKind(kind, title)) continue;

        ships.push({
          key: `${pledgeId}::${shipIdxInPledge}`,
          pledgeId,
          pledgeName,
          shipTitle: title,
          kind: kind || 'Ship',
          manufacturer,
          insurance,
          pledgeDate,
          meltValue,
          imageUrl,
        });
        shipIdxInPledge += 1;
      }

      // Fallback: if a Standalone Ship pledge had no `.with-images .item` nodes parsed
      if (shipIdxInPledge === 0 && /^standalone\s+ship\s*[-–:]/i.test(pledgeName)) {
        const fallbackTitle = pledgeName
          .replace(/^standalone\s+ship\s*[-–:]\s*/i, '')
          .replace(/\s*[-–]\s*(lti|warbond|iae|invictus|ilw|foundation festival|bis|edition).*$/i, '')
          .trim();
        if (fallbackTitle) {
          ships.push({
            key: `${pledgeId}::0`,
            pledgeId,
            pledgeName,
            shipTitle: fallbackTitle,
            kind: 'Ship',
            insurance,
            pledgeDate,
            meltValue,
          });
        }
      }
    });

    const pagination = parsePagination(doc, pageNumber);
    const handle = extractHandleFromHtml(doc);

    return {
      doc,
      pledges,
      ships,
      pagination,
      handle,
    };
  }

  async function handleCheckSession(requestId) {
    try {
      const resp = await sendToBackground({ type: 'HL_EXT_CHECK_SESSION' });
      if (!resp || !resp.ok) {
        postToPage({
          type: 'SESSION_STATUS',
          requestId,
          connected: true,
          loggedIn: false,
          error: (resp && resp.error) || 'Could not reach RSI.',
        });
        return;
      }

      const { pageResult, profile } = resp;
      const parser = new DOMParser();
      const doc = parser.parseFromString(pageResult.html || '', 'text/html');
      const loggedOut =
        !pageResult.ok || isLoggedOutHtml(doc, pageResult.finalUrl, pageResult.redirectedToLogin);

      const handle = (profile && profile.handle) || extractHandleFromHtml(doc);
      const displayName = (profile && profile.displayName) || undefined;

      postToPage({
        type: 'SESSION_STATUS',
        requestId,
        connected: true,
        loggedIn: !loggedOut,
        handle,
        displayName,
      });
    } catch (err) {
      postToPage({
        type: 'SESSION_STATUS',
        requestId,
        connected: true,
        loggedIn: false,
        error: err instanceof Error ? err.message : 'Extension session check failed.',
      });
    }
  }

  async function handleSyncHangar(requestId) {
    activeSyncAborted = false;
    const seenPledgeIds = new Set();
    const allShips = [];
    let totalPledges = 0;
    let pagesScanned = 0;
    let detectedHandle;
    let detectedDisplayName;
    let knownTotalPages;

    try {
      // Optional profile lookup in parallel with page 1
      const profilePromise = sendToBackground({ type: 'HL_EXT_FETCH_PROFILE' }).catch(() => null);

      for (let page = 1; page <= MAX_PAGES; page++) {
        if (activeSyncAborted) {
          postToPage({
            type: 'SYNC_RESULT',
            requestId,
            result: {
              loggedIn: true,
              handle: detectedHandle,
              displayName: detectedDisplayName,
              pagesScanned,
              totalPledges,
              ships: allShips,
              syncedAt: new Date().toISOString(),
              error: 'Sync cancelled.',
            },
          });
          return;
        }

        postToPage({
          type: 'SYNC_PROGRESS',
          requestId,
          progress: {
            page,
            totalPages: knownTotalPages,
            pledgesFound: totalPledges,
            shipsFound: allShips.length,
            status: knownTotalPages
              ? `Scanning RSI Hangar page ${page} of ${knownTotalPages}…`
              : `Scanning RSI Hangar page ${page}…`,
          },
        });

        const resp = await sendToBackground({ type: 'HL_EXT_FETCH_PAGE', page });
        if (!resp || !resp.ok || !resp.result) {
          throw new Error((resp && resp.error) || `Failed to load RSI Hangar page ${page}.`);
        }

        const { result: pageResult } = resp;
        const parsed = parsePledgePageHtml(pageResult.html || '', page);

        if (page === 1) {
          const profileResp = await profilePromise;
          if (profileResp && profileResp.profile) {
            detectedHandle = profileResp.profile.handle;
            detectedDisplayName = profileResp.profile.displayName;
          }
          if (!detectedHandle && parsed.handle) {
            detectedHandle = parsed.handle;
          }

          if (
            !pageResult.ok ||
            isLoggedOutHtml(parsed.doc, pageResult.finalUrl, pageResult.redirectedToLogin)
          ) {
            postToPage({
              type: 'SYNC_RESULT',
              requestId,
              result: {
                loggedIn: false,
                pagesScanned: 0,
                totalPledges: 0,
                ships: [],
                syncedAt: new Date().toISOString(),
                error: 'Not logged into robertsspaceindustries.com',
              },
            });
            return;
          }
        }

        if (parsed.pledges.length === 0) {
          break;
        }

        let newOnThisPage = 0;
        for (const p of parsed.pledges) {
          if (!seenPledgeIds.has(p.pledgeId)) {
            seenPledgeIds.add(p.pledgeId);
            newOnThisPage += 1;
          }
        }

        // Safety stop if RSI returns repeated pledges past the last page
        if (newOnThisPage === 0) {
          break;
        }

        pagesScanned = page;
        totalPledges += newOnThisPage;

        for (const ship of parsed.ships) {
          if (!allShips.some((existing) => existing.key === ship.key)) {
            allShips.push(ship);
          }
        }

        if (parsed.pagination.totalPages > (knownTotalPages || 1)) {
          knownTotalPages = parsed.pagination.totalPages;
        }

        postToPage({
          type: 'SYNC_PROGRESS',
          requestId,
          progress: {
            page,
            totalPages: knownTotalPages,
            pledgesFound: totalPledges,
            shipsFound: allShips.length,
            status: `Scanned page ${page}${knownTotalPages ? ` of ${knownTotalPages}` : ''} · Found ${allShips.length} pledged ${allShips.length === 1 ? 'ship' : 'ships'}`,
          },
        });

        if (!parsed.pagination.hasNext) {
          break;
        }

        await sleep(PAGE_DELAY_MS);
      }

      postToPage({
        type: 'SYNC_RESULT',
        requestId,
        result: {
          loggedIn: true,
          handle: detectedHandle,
          displayName: detectedDisplayName,
          pagesScanned,
          totalPledges,
          ships: allShips,
          syncedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      postToPage({
        type: 'SYNC_RESULT',
        requestId,
        result: {
          loggedIn: true,
          handle: detectedHandle,
          displayName: detectedDisplayName,
          pagesScanned,
          totalPledges,
          ships: allShips,
          syncedAt: new Date().toISOString(),
          error: err instanceof Error ? err.message : 'Unexpected error while scanning RSI Hangar.',
        },
      });
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL_IN) return;

    if (data.type === 'PING') {
      postToPage({ type: 'PONG', requestId: data.requestId });
      return;
    }

    if (data.type === 'CHECK_SESSION') {
      handleCheckSession(data.requestId);
      return;
    }

    if (data.type === 'SYNC_HANGAR') {
      handleSyncHangar(data.requestId);
      return;
    }

    if (data.type === 'ABORT_SYNC') {
      activeSyncAborted = true;
    }
  });

  // Announce presence immediately so the web app detects the extension right away
  postToPage({ type: 'EXT_READY' });
})();
