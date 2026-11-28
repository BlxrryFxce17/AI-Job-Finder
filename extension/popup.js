// Popup Controller for AI Job Application Copilot & Autofill

document.addEventListener('DOMContentLoaded', async () => {
  const statusBadge = document.getElementById('statusBadge');
  const statusText = document.getElementById('statusText');
  const noticeBanner = document.getElementById('noticeBanner');
  const profileSection = document.getElementById('profileSection');
  const authSection = document.getElementById('authSection');
  const actionsSection = document.getElementById('actionsSection');

  const profileName = document.getElementById('profileName');
  const profileRole = document.getElementById('profileRole');
  const profileEmail = document.getElementById('profileEmail');
  const profilePhone = document.getElementById('profilePhone');
  const profileLinks = document.getElementById('profileLinks');
  const skillsContainer = document.getElementById('skillsContainer');

  const btnAutoSync = document.getElementById('btnAutoSync');
  const btnToggleManualToken = document.getElementById('btnToggleManualToken');
  const manualTokenBox = document.getElementById('manualTokenBox');
  const tokenInput = document.getElementById('tokenInput');
  const btnSaveManualToken = document.getElementById('btnSaveManualToken');
  const btnOpenSidebarCurrentTab = document.getElementById('btnOpenSidebarCurrentTab');
  const btnAutofillCurrentTab = document.getElementById('btnAutofillCurrentTab');
  const btnLogJobCurrentTab = document.getElementById('btnLogJobCurrentTab');
  const toggleFloatingWidget = document.getElementById('toggleFloatingWidget');

  btnOpenSidebarCurrentTab.addEventListener('click', async () => {
    btnOpenSidebarCurrentTab.disabled = true;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id != null && (!tab.url || /^(https?|file):/i.test(tab.url))) {
        const openInPage = () => chrome.tabs.sendMessage(tab.id, { action: 'OPEN_SIDEBAR' }, { frameId: 0 });
        let opened = await openInPage().catch(() => null);
        if (!opened?.opened) {
          // Tabs that were already open before installation may have no listener.
          const target = { tabId: tab.id, frameIds: [0] };
          const scripts = chrome.runtime.getManifest().content_scripts[0];
          try {
            await chrome.scripting.insertCSS({ target, files: scripts.css });
            await chrome.scripting.executeScript({ target, files: scripts.js });
            opened = await openInPage();
          } catch { /* Some browser-managed pages also have https or file URLs. */ }
        }
        if (opened?.opened) { window.close(); return; }
      }
      // The browser owns pages such as New Tab and Settings. Open the same workspace independently.
      const url = chrome.runtime.getURL('workspace.html');
      const existing = (await chrome.tabs.query({ currentWindow: true })).find(tab => tab.url === url);
      if (existing) await chrome.tabs.update(existing.id, { active: true });
      else await chrome.tabs.create({ url });
      window.close();
    } catch (error) {
      showNotice(error.message || 'Could not open Copilot. Please try again.', 'error');
    } finally {
      btnOpenSidebarCurrentTab.disabled = false;
    }
  });

  function showNotice(msg, type = 'info', duration = 3500) {
    noticeBanner.textContent = msg;
    noticeBanner.className = `notice ${type}`;
    noticeBanner.style.display = 'flex';
    if (duration > 0) {
      setTimeout(() => {
        noticeBanner.style.display = 'none';
      }, duration);
    }
  }

  // Load floating widget preference
  chrome.storage.local.get(['show_floating_widget'], (res) => {
    toggleFloatingWidget.checked = res.show_floating_widget !== false;
  });

  toggleFloatingWidget.addEventListener('change', (e) => {
    chrome.storage.local.set({ show_floating_widget: e.target.checked });
  });

  // Toggle manual token box
  btnToggleManualToken.addEventListener('click', () => {
    manualTokenBox.style.display = manualTokenBox.style.display === 'block' ? 'none' : 'block';
  });

  btnSaveManualToken.addEventListener('click', async () => {
    const token = tokenInput.value.trim();
    if (!token) return showNotice('Enter a token to connect your account.', 'error');
    try {
      await chrome.runtime.sendMessage({ action: 'SAVE_TOKEN', payload: { token } });
      tokenInput.value = '';
      manualTokenBox.style.display = 'none';
      await init('manual');
    } catch (error) {
      showNotice(error.message, 'error');
    }
  });

  btnAutoSync.addEventListener('click', () => init('retry'));

  // 1-Click Autofill Active Page
  btnAutofillCurrentTab.addEventListener('click', async () => {
    btnAutofillCurrentTab.disabled = true;
    btnAutofillCurrentTab.innerHTML = '<span>⏳</span><span>Filling Form...</span>';
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) throw new Error('No active tab');

      const res = await chrome.tabs.sendMessage(tab.id, { action: 'DO_AUTOFILL' });
      if (res?.success) {
        showNotice(`✓ Autofilled ${res.fieldsFilled || 0} fields on this page!`, 'success');
      } else {
        showNotice(res?.message || 'No supported application form detected on this page.', 'info');
      }
    } catch (err) {
      showNotice('Form autofill failed: ' + (err.message || 'Make sure page is fully loaded'), 'error');
    } finally {
      btnAutofillCurrentTab.disabled = false;
      btnAutofillCurrentTab.innerHTML = '<span>⚡</span><span>Autofill Application Form</span>';
    }
  });

  // Log Current Job to Tracker
  btnLogJobCurrentTab.addEventListener('click', async () => {
    btnLogJobCurrentTab.disabled = true;
    btnLogJobCurrentTab.innerHTML = '<span>⏳</span><span>Logging Job...</span>';
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) throw new Error('No active tab');

      // Request job info extraction from page
      const pageInfo = await chrome.tabs.sendMessage(tab.id, { action: 'EXTRACT_JOB_INFO' }).catch(() => ({}));
      
      const company = pageInfo?.company || extractCompanyFromUrl(tab.url) || tab.title.split(/[-|]/)[0]?.trim() || 'Unknown Company';
      const role = pageInfo?.role || tab.title.split(/[-|]/)[1]?.trim() || 'Software Engineer';

      const res = await chrome.runtime.sendMessage({
        action: 'LOG_JOB',
        payload: {
          company,
          role,
          url: tab.url,
          status: 'Applied',
          notes: 'Auto-logged via Chrome Extension'
        }
      });

      if (res?.success) {
        showNotice(`✓ Logged "${company}" to Applied Jobs!`, 'success');
      } else {
        showNotice(res?.error || 'Failed to log job', 'error');
      }
    } catch (err) {
      showNotice('Error logging job: ' + err.message, 'error');
    } finally {
      btnLogJobCurrentTab.disabled = false;
      btnLogJobCurrentTab.innerHTML = '<span>💾</span><span>Log Job to Applied Tracker</span>';
    }
  });

  function extractCompanyFromUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      // greenhouse: boards.greenhouse.io/company
      if (u.hostname.includes('greenhouse.io')) {
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts[0]) return formatSlug(parts[0]);
      }
      // lever: jobs.lever.co/company
      if (u.hostname.includes('lever.co')) {
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts[0]) return formatSlug(parts[0]);
      }
      // ashby: jobs.ashbyhq.com/company
      if (u.hostname.includes('ashbyhq.com')) {
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts[0]) return formatSlug(parts[0]);
      }
      return u.hostname.replace(/^www\./, '').split('.')[0];
    } catch (_) {
      return '';
    }
  }

  function formatSlug(slug) {
    return slug.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  async function init(mode = 'open') {
    statusBadge.className = 'status-badge offline';
    statusText.textContent = 'Syncing profile…';
    profileSection.style.display = 'none';
    actionsSection.style.display = 'none';
    authSection.style.display = 'none';
    noticeBanner.style.display = 'none';
    btnAutoSync.disabled = true;

    const syncTab = activeOnly => chrome.runtime.sendMessage({ action: 'AUTO_SYNC_TOKEN', payload: { activeOnly } });
    const readProfile = () => chrome.runtime.sendMessage({ action: 'GET_PROFILE', payload: { freshOnly: true } });
    try {
      // The dashboard in focus is authoritative, even when a previous token still works.
      let session;
      if (mode !== 'manual') {
        session = await syncTab(true);
        if (!session?.success && !session?.noDashboard) throw new Error(session?.error || 'Could not read your dashboard session.');
      }
      if (mode === 'retry' && session?.noDashboard) {
        session = await syncTab(false);
        if (!session?.success && !session?.noDashboard) throw new Error(session?.error);
      }
      let result = await readProfile();
      if (result?.needsLogin && mode === 'open' && session?.noDashboard) {
        const recovered = await syncTab(false);
        if (!recovered?.success) throw new Error(recovered?.error || result.error);
        result = await readProfile();
      }
      if (!result?.success || result.isLocal || !result.profile) {
        throw new Error(result?.error || 'Could not load your saved profile. Try syncing again.');
      }

      const p = result.profile;
      profileName.textContent = p.fullName || 'Name not set';
      profileRole.textContent = p.title || 'Job title not set';
      profileEmail.textContent = p.email || 'Email not set';
      profilePhone.textContent = p.phone || 'Phone not set';

      const linksArr = [];
      if (p.github) linksArr.push('GitHub');
      if (p.linkedin) linksArr.push('LinkedIn');
      if (p.portfolio) linksArr.push('Portfolio');
      if (p.resumeUrl) linksArr.push('CV Drive');
      profileLinks.textContent = linksArr.length > 0 ? linksArr.join(' • ') : 'No links configured';

      // Render skill chips
      skillsContainer.innerHTML = '';
      if (Array.isArray(p.skills) && p.skills.length > 0) {
        p.skills.slice(0, 6).forEach(sk => {
          const chip = document.createElement('span');
          chip.className = 'skill-chip';
          chip.textContent = sk;
          skillsContainer.appendChild(chip);
        });
      }
      profileSection.style.display = 'block';
      actionsSection.style.display = 'block';
      statusBadge.className = 'status-badge online';
      statusText.textContent = 'Profile synced';
    } catch (error) {
      statusText.textContent = 'Sync needed';
      authSection.style.display = 'block';
      showNotice(error.message || 'Profile sync failed. Please try again.', 'error', 0);
    } finally {
      btnAutoSync.disabled = false;
    }
  }

  await init();
});
