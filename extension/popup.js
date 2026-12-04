const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const statusHint = document.getElementById('statusHint');
const recheckBtn = document.getElementById('recheckBtn');

function checkSession() {
  statusDot.className = 'dot';
  statusText.textContent = 'Checking RSI session…';
  statusHint.textContent = 'Contacting robertsspaceindustries.com/en/account/pledges…';

  chrome.runtime.sendMessage({ type: 'HL_EXT_CHECK_SESSION' }, (resp) => {
    if (chrome.runtime.lastError || !resp || !resp.ok) {
      statusDot.className = 'dot warn';
      statusText.textContent = 'Could not reach RSI';
      statusHint.textContent =
        (resp && resp.error) || 'Please check your internet connection and try again.';
      return;
    }

    const { pageResult, profile } = resp;
    const html = (pageResult && pageResult.html) || '';
    const hasPledgeMarkup =
      /list-items|js-pledge-id|js-pledge-name|empty-list/i.test(html);
    const loggedIn =
      Boolean(pageResult && pageResult.ok && !pageResult.redirectedToLogin) &&
      (hasPledgeMarkup || Boolean(profile && profile.handle));

    if (loggedIn) {
      statusDot.className = 'dot ok';
      const who =
        (profile && (profile.handle || profile.displayName)) || 'RSI Account';
      statusText.textContent = `Signed in as ${who}`;
      statusHint.textContent =
        'Ready! Open Hangar Ledger and click "RSI Hangar" to paginate and sync your pledged ships.';
    } else {
      statusDot.className = 'dot warn';
      statusText.textContent = 'Not signed into RSI';
      statusHint.textContent =
        'Click "Open RSI My Hangar" below to log in on robertsspaceindustries.com, then click "RSI Hangar" in Hangar Ledger.';
    }
  });
}

recheckBtn.addEventListener('click', checkSession);
checkSession();
