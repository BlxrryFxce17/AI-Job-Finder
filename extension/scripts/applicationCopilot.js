(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  let job = null, currentKey = '', preview = null, busy = false, updating = false;
  const text = (id, value) => { if ($(id)) $(id).textContent = value; };
  const notice = value => text('copilot-message', value);
  window.createCopilotWorkspace = () => `
    <div class="copilot-intro"><span class="copilot-live">Your workspace</span><h1>One job.<br>Your best application.</h1><p>Capture it. Make it yours. Fill the form.</p></div>
    <section class="copilot-job"><div class="copilot-section-line"><span>Current job</span><span id="copilot-captured">Not saved</span></div><h2 id="copilot-job-title">Open a job to get started</h2><p id="copilot-job-company">Or capture a posting on this page.</p><button id="copilot-capture" class="copilot-outline" type="button">Capture this job</button></section>
    <section class="copilot-resume"><div class="copilot-section-line"><h2>Your resume</h2><button id="copilot-edit-profile" class="copilot-link" type="button">Manage</button></div><div class="copilot-file"><span class="copilot-file-icon" id="copilot-file-kind">CV</span><div><strong id="copilot-resume-name">Connect your account</strong><p id="copilot-resume-note">Your original stays unchanged.</p></div></div><label class="copilot-upload-label">Upload master Word resume<input id="copilot-docx-upload" type="file" accept=".docx"></label><div class="copilot-resume-actions"><button id="copilot-tailor" class="copilot-outline" type="button">Tailor to this job</button><button id="copilot-original" class="copilot-link" type="button" hidden>Use original</button><button id="copilot-download" class="copilot-link" type="button" hidden>Download</button></div><div id="copilot-resume-preview" hidden><p id="copilot-editor-help">Choose the verified experience to include in your ATS copy. Only the order and selection change.</p><button id="copilot-suggest" class="copilot-outline" type="button" hidden>Suggest job-specific edits</button><div id="copilot-resume-lines"></div><button id="copilot-use-resume" class="copilot-primary" type="button">Use this resume</button></div><details id="copilot-versions"><summary>Saved versions for this job</summary><div id="copilot-version-list">Capture a job to see its versions.</div></details></section>
    <section class="copilot-fill"><div class="copilot-section-line"><h2>Application</h2><span id="ai-percent-badge" class="copilot-percent">0%</span></div><span id="ai-status-text" role="status">Ready when you are</span><div class="ai-progress-track"><div id="ai-progress-bar" class="ai-progress-fill" style="width:0%"></div></div><button id="ai-card-action-btn" class="copilot-primary" type="button">Fill application</button><div class="copilot-step"><span id="ai-step-badge-text">Current page</span><span id="ai-step-page-hint"></span></div><div id="ai-checklist-container" class="ai-checklist-container"><p>Application fields will appear here.</p></div><button id="ai-btn-next-page" class="copilot-outline" type="button"><span id="ai-btn-next-label">Continue to next step</span><span id="ai-btn-next-icon">→</span></button><p class="copilot-hint">You stay in control of the final submission.</p></section>
    <details class="copilot-questions"><summary><span>Application questions</span><span id="ai-qa-count-badge">0</span></summary><button id="ai-btn-gen-all-qa" type="button" class="copilot-outline">Answer from my profile</button><div id="ai-qa-list"></div></details><p id="copilot-message" class="copilot-message" role="status" aria-live="polite"></p>`;

  async function request(action, payload) {
    const response = await window.safeMsg({ action, payload });
    if (!response?.success) throw new Error(response?.error || 'Could not complete this action. Reconnect your account and retry.');
    return response;
  }
  async function run(button, action) {
    if (busy) return;
    busy = true; button.disabled = true; const label = button.textContent; button.textContent = 'Working…'; notice('');
    try { await action(); } catch (error) { notice(error.message); }
    finally { busy = false; button.disabled = false; button.textContent = label; }
  }
  function jobPayload() {
    job = { ...window.extractJobDetails(), url: location.href };
    currentKey = window.CopilotWorkflow.jobKey(location.href) + '|' + (job.company || '') + '|' + (job.role || '');
    if (!window.requireJobIdentity(job)) throw new Error('Confirm the job details first.');
    if (!job?.company || !job?.role || !job?.description) throw new Error('Open a job with its description before tailoring a resume.');
    return { company: job.company, role: job.role, jobDescription: job.description, url: job.url || location.href };
  }
  async function loadVersions() {
    const list = $('copilot-version-list'); if (!list || !currentKey) return;
    list.replaceChildren();
    try {
      const response = await request('LIST_RESUME_VERSIONS', { url: job?.url || location.href, company: job?.company, role: job?.role });
      if (!response.versions?.length) list.textContent = 'No tailored versions for this job yet.';
      for (const version of response.versions || []) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'copilot-version';
        button.textContent = `${version.filename} · ${new Date(version.createdAt).toLocaleDateString()}`;
        button.addEventListener('click', () => run(button, () => useVersion(version._id)));
        const row = document.createElement('div'), remove = document.createElement('button');
        row.className = 'copilot-version-row'; remove.className = 'copilot-link'; remove.type = 'button'; remove.textContent = 'Delete'; remove.setAttribute('aria-label', 'Delete ' + version.filename);
        remove.onclick = () => run(remove, async () => {
          await request('DELETE_RESUME_VERSION', { id: version._id });
          if (window.__copilotSelectedResume?.versionId === version._id) { await request('CLEAR_SELECTED_RESUME'); await resetResume(); }
          await loadVersions();
        });
        row.append(button, remove); list.append(row);
      }
    } catch (error) { list.textContent = error.message; }
  }
  async function useVersion(id) {
    const key = currentKey, epoch = window.__copilotAccountEpoch || 0;
    const data = await request('GET_RESUME_VERSION', { id });
    if (key !== currentKey || epoch !== (window.__copilotAccountEpoch || 0)) return;
    if (data.company !== job?.company || data.role !== job?.role || data.jobKey !== window.CopilotWorkflow.jobKey(location.href)) {
      throw new Error('This resume belongs to a different job. Select or save a copy for the current job.');
    }
    await request('SET_SELECTED_RESUME', { id, jobKey: currentKey });
    if (key !== currentKey || epoch !== (window.__copilotAccountEpoch || 0)) return;
    window.__copilotSelectedResume = { ...data, versionId: id, hasResumePdf: true, jobKey: currentKey, pageKey: window.CopilotWorkflow.jobKey(location.href) };
    text('copilot-file-kind', data.format === 'docx' ? 'DOCX' : 'PDF');
    text('copilot-resume-name', data.resumeFilename); text('copilot-resume-note', 'Selected for application forms and outreach for this job.');
    $('copilot-original').hidden = false; $('copilot-download').hidden = false;
    const attached = await window.attachResumeForCurrentJob(window.__copilotSelectedResume);
    if (key !== currentKey || epoch !== (window.__copilotAccountEpoch || 0)) return;
    notice(attached ? 'Your selected resume is attached to the current form.'
      : 'Resume selected for this job. Fill application will attach it when a supported resume field is available.');
  }
  async function resetResume() {
    const key = currentKey, epoch = window.__copilotAccountEpoch || 0;
    window.__copilotSelectedResume = null;
    $('copilot-original').hidden = true; $('copilot-download').hidden = true; $('copilot-resume-preview').hidden = true;
    const data = await request('GET_CV_DATA');
    if (key !== currentKey || epoch !== (window.__copilotAccountEpoch || 0)) return;
    text('copilot-file-kind', data.resumeData?.format === 'docx' ? 'DOCX' : 'PDF');
    text('copilot-resume-name', data.resumeData?.hasResumePdf ? data.resumeData.resumeFilename || 'resume.pdf' : 'No resume uploaded');
    text('copilot-resume-note', 'Original resume · unchanged');
    if (!currentKey) return;
    const saved = await request('GET_SELECTED_RESUME', { jobKey: currentKey });
    if (key !== currentKey || epoch !== (window.__copilotAccountEpoch || 0) || !saved.resumeData) return;
    window.__copilotSelectedResume = { ...saved.resumeData, jobKey: currentKey, pageKey: window.CopilotWorkflow.jobKey(location.href) };
    text('copilot-file-kind', saved.resumeData.format === 'docx' ? 'DOCX' : 'PDF');
    text('copilot-resume-name', saved.resumeData.resumeFilename); text('copilot-resume-note', 'Selected for application forms and outreach for this job.');
    $('copilot-original').hidden = false; $('copilot-download').hidden = false;
  }
  async function updateJob(force = false) {
    if (updating || !$('copilot-job-title')) return;
    updating = true;
    try {
      if (!window.isJobPortal()) {
        if (force || currentKey) {
          currentKey = ''; job = null; preview = null;
          text('copilot-job-title', 'No job detected on this page');
          text('copilot-job-company', 'You can still manage your profile here.');
          text('copilot-version-list', 'Open a job to see its saved versions.');
          await resetResume();
        }
        return;
      }
      const next = window.extractJobDetails();
      const key = window.CopilotWorkflow.jobKey(location.href) + '|' + (next.company || '') + '|' + (next.role || '');
      job = { ...next, url: location.href };
      if (key !== currentKey || force) {
        currentKey = key; preview = null; text('copilot-captured', 'Not saved');
        text('copilot-job-title', job.role || 'Open a job to get started'); text('copilot-job-company', [job.company, job.location].filter(Boolean).join(' · ') || 'Capture the job on this page.');
        await resetResume(); await loadVersions();
      }
    } catch (error) { notice(error.message); } finally { updating = false; }
  }
  window.mountCopilotWorkspace = () => {
    $('copilot-edit-profile').onclick = () => window.openSidebar('profile');
    $('copilot-capture').onclick = event => run(event.currentTarget, async () => {
      const payload = jobPayload(); await request('CAPTURE_JOB', payload); text('copilot-captured', 'Saved'); notice('Job saved to your dashboard.');
    });
    $('copilot-tailor').onclick = event => run(event.currentTarget, async () => {
      const payload = jobPayload(), key = currentKey;
      const response = await request('PREVIEW_RESUME', payload);
      if (key !== currentKey) return;
      preview = { ...response, contextKey: key };
      const list = $('copilot-resume-lines'); list.replaceChildren();
      $('copilot-suggest').hidden = response.format !== 'docx';
      text('copilot-editor-help', response.format === 'docx'
        ? 'Edit the wording for this job. Check every suggestion against your experience, then save a Word copy.'
        : 'Select the verified experience to include in your PDF copy. Upload a Word resume to edit its wording.');
      if (response.format === 'docx') {
        response.paragraphs.forEach(paragraph => {
          const block = document.createElement('div'); block.className = 'copilot-paragraph';
          const original = document.createElement('p'); original.textContent = paragraph.text; block.append(original);
          if (paragraph.editable) {
            const editor = document.createElement('textarea');
            editor.dataset.docxId = paragraph.id; editor.value = paragraph.text; editor.rows = 3;
            editor.setAttribute('aria-label', 'Edit resume paragraph');
            const undo = document.createElement('button'); undo.type = 'button'; undo.className = 'copilot-link';
            undo.textContent = 'Restore original'; undo.onclick = () => { editor.value = paragraph.text; };
            block.append(editor, undo);
          }
          list.append(block);
        });
      } else {
        response.lines.forEach((line, i) => {
          const label = document.createElement('label'), check = document.createElement('input'), copy = document.createElement('span');
          check.type = 'checkbox'; check.value = i; check.checked = true; copy.textContent = line.text; label.append(check, copy); list.append(label);
        });
      }
      $('copilot-resume-preview').hidden = false; notice('Edit and save the copy to select it for this job.');
    });
    $('copilot-suggest').onclick = event => run(event.currentTarget, async () => {
      const payload = jobPayload();
      if (!preview || preview.contextKey !== currentKey) throw new Error('Open a new preview for this job.');
      const key = currentKey, fingerprint = preview.fingerprint;
      const response = await request('SUGGEST_RESUME_EDITS', { ...payload, fingerprint });
      if (key !== currentKey || preview?.fingerprint !== fingerprint) return;
      for (const edit of response.edits) {
        const editor = [...$('copilot-resume-lines').querySelectorAll('textarea')].find(input => input.dataset.docxId === edit.id);
        if (editor) editor.value = edit.text;
      }
      notice('Suggestions are in the editable fields below each original paragraph. Review them before saving.');
    });
    $('copilot-use-resume').onclick = event => run(event.currentTarget, async () => {
      const payload = jobPayload();
      if (!preview || preview.contextKey !== currentKey) throw new Error('Tailor this job again to refresh the preview.');
      const key = currentKey;
      const indices = [...$('copilot-resume-lines').querySelectorAll('input:checked')].map(input => Number(input.value));
      const edits = [...$('copilot-resume-lines').querySelectorAll('textarea')].map(input => ({ id: input.dataset.docxId, text: input.value }));
      const response = await request('SAVE_RESUME_VERSION', { ...payload, indices, edits, fingerprint: preview.fingerprint });
      if (key !== currentKey) return;
      await useVersion(response.id); $('copilot-resume-preview').hidden = true; await loadVersions();
    });
    $('copilot-docx-upload').onchange = event => run($('copilot-tailor'), async () => {
      const file = event.target.files[0]; if (!file) return;
      if (!/\.docx$/i.test(file.name) || file.size > 6 * 1024 * 1024) throw new Error('Choose a .docx file up to 6 MB.');
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Could not read the Word file.')); reader.readAsDataURL(file);
      });
      await request('UPLOAD_CV', { filename: file.name, base64 });
      preview = null; $('copilot-resume-preview').hidden = true;
      await request('CLEAR_SELECTED_RESUME'); await resetResume();
      notice('Word source saved. Choose Tailor to this job to edit a separate copy.');
      event.target.value = '';
    });
    $('copilot-original').onclick = event => run(event.currentTarget, async () => { await request('CLEAR_SELECTED_RESUME'); await resetResume(); });
    $('copilot-download').onclick = () => {
      const resume = window.__copilotSelectedResume; if (!resume) return;
      const bytes = Uint8Array.from(atob(resume.resumePdfBase64), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: resume.mimeType || 'application/pdf' })), anchor = document.createElement('a');
      anchor.href = url; anchor.download = resume.resumeFilename; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    // Follow split-view postings and SPA navigation without polling or duplicate listeners.
    let timer;
    new MutationObserver(mutations => {
      if (!window.sidebarOpen || !mutations.some(m => !m.target.closest?.('#ai-copilot-sidebar, #ai-copilot-dock-tab'))) return;
      clearTimeout(timer); timer = setTimeout(() => updateJob(), 500);
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('copilot-job-changed', () => updateJob());
    window.addEventListener('popstate', () => updateJob());
    window.addEventListener('copilot-opened', () => updateJob());
    window.addEventListener('copilot-account-changed', () => { window.cachedProfile = null; window.cachedBrainRules = []; resetResume().catch(error => notice(error.message)); });
    updateJob(true);
  };
})();
