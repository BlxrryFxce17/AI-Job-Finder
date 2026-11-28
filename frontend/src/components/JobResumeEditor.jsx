import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { API_BASE } from '../useAppLogic';
import './JobResumeEditor.css';

export default function JobResumeEditor({ job, apiFetch, setJobs, compact = false }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [description, setDescription] = useState(job.jd || '');
  const [savedId, setSavedId] = useState(null);
  const dialog = useRef(null);
  const requestId = useRef(0);
  const controller = useRef(null);
  const id = String(job._id || job.id);
  const request = async (path, options = {}) => {
    const sequence = requestId.current;
    const response = await apiFetch(API_BASE + path, { ...options, signal: controller.current?.signal });
    const data = await response.json();
    if (sequence !== requestId.current) throw new Error('The editor was closed.');
    if (!response.ok || data.success === false) throw new Error(data.error || 'Could not complete this action.');
    return data;
  };
  const post = (path, body) => request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const prepare = async () => {
    const result = await post('/api/extension/resume-versions/preview', { jobId: id });
    setPreview(result);
    setEdits(Object.fromEntries((result.paragraphs || []).filter(p => p.editable).map(p => [p.id, p.text])));
    return result;
  };
  const suggestFor = async prepared => {
    const result = await post('/api/extension/resume-versions/suggestions', { jobId: id, fingerprint: prepared.fingerprint });
    setEdits(previous => ({ ...previous, ...Object.fromEntries(result.edits.map(edit => [edit.id, edit.text])) }));
    return 'Suggested wording is shown below each original paragraph. Review it against your experience before saving.';
  };
  const loadAndSuggest = async () => {
    const prepared = await prepare();
    if (prepared.format === 'docx') return suggestFor(prepared);
  };
  useEffect(() => {
    if (open) {
      dialog.current?.showModal();
      if (job.jd) run(loadAndSuggest);
    }
    else requestId.current++;
    return () => controller.current?.abort();
  }, [open]);
  const run = async operation => {
    if (busy) return;
    const sequence = ++requestId.current;
    controller.current = new AbortController();
    setBusy(true); setMessage('');
    try {
      const result = await operation();
      if (sequence === requestId.current && result) setMessage(result);
    } catch (error) {
      if (sequence === requestId.current) setMessage(error.message);
    } finally {
      if (sequence === requestId.current) setBusy(false);
    }
  };
  const show = event => {
    event.stopPropagation();
    setOpen(true); setBusy(false); setPreview(null); setSavedId(job.resumeVersionId || null); setDescription(job.jd || ''); setMessage('');
  };
  const close = () => { controller.current?.abort(); requestId.current++; setOpen(false); setBusy(false); };
  const upload = event => {
    const file = event.target.files[0];
    if (!file) return;
    run(async () => {
      if (file.size > 6 * 1024 * 1024) throw new Error('Choose a Word resume up to 6 MB.');
      const form = new FormData(); form.append('resume', file);
      await request('/api/profile/resume', { method: 'POST', body: form });
      return loadAndSuggest();
    });
  };
  const suggest = () => run(() => suggestFor(preview));
  const save = () => run(async () => {
    const result = await post('/api/extension/resume-versions', { jobId: id, fingerprint: preview.fingerprint,
      edits: Object.entries(edits).map(([paragraphId, text]) => ({ id: paragraphId, text })) });
    setSavedId(result.id);
    setJobs(previous => previous.map(item => String(item._id || item.id) === id || Boolean(job.id && item.id === job.id)
      ? { ...item, resumeVersionId: result.id } : item));
    return 'Word copy saved for this job. Email sending will attach this version.';
  });
  const download = () => run(async () => {
    const result = await request('/api/extension/resume-versions/' + savedId);
    const bytes = Uint8Array.from(atob(result.resumePdfBase64), char => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType }));
    const link = document.createElement('a'); link.href = url; link.download = result.resumeFilename;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  return <>
    <button type="button" className={compact ? 'icon-btn job-resume-trigger' : 'btn btn-secondary'} title="Tailor Word resume to this job description"
      aria-label={'Tailor resume for ' + job.role + ' at ' + job.company} onClick={show}>
      {compact ? 'CV' : 'Tailor resume'}
    </button>
    {open && createPortal(<dialog ref={dialog} className="job-resume-editor" onCancel={close} onClose={close}
      onClick={event => event.stopPropagation()} aria-labelledby={'resume-editor-title-' + id}>
      <header>
        <div><h2 id={'resume-editor-title-' + id}>Tailor your Word resume</h2><p>{job.role} · {job.company}</p></div>
        <button type="button" className="btn btn-ghost" aria-label="Close resume editor" onClick={close}>×</button>
      </header>
      <div className="job-resume-editor-body">
        <details><summary>Job description used</summary><p className="job-resume-jd">{preview?.jobDescription || job.jd || 'Add a job description to this job before tailoring.'}</p></details>
        {!job.jd && <label className="job-resume-upload">Job description
          <textarea className="job-resume-description" value={description} disabled={busy} onChange={event => setDescription(event.target.value)} />
          <button type="button" className="btn btn-secondary" disabled={busy || !description.trim()} onClick={() => run(async () => {
            await request('/api/jobs/' + encodeURIComponent(id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jd: description }) });
            setJobs(previous => previous.map(item => String(item._id || item.id) === id || Boolean(job.id && item.id === job.id) ? { ...item, jd: description } : item));
            return loadAndSuggest();
          })}>Save JD and load resume</button>
        </label>}
        <label className="job-resume-upload">Upload master Word resume
          <input type="file" accept=".docx" disabled={busy} onChange={upload} />
        </label>
        {!preview && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(loadAndSuggest)}>Load resume for this job</button>}
        {preview && preview.format !== 'docx' && <p>Upload a Word .docx source to edit its wording.</p>}
        {preview?.format === 'docx' && <>
          <p>Edit the text below each original paragraph. Longer edits can change the final page layout.</p>
          <div className="job-resume-editor-actions">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={suggest}>Suggest edits from this JD</button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(loadAndSuggest)}>Refresh from JD</button>
          </div>
          {preview.paragraphs.map(paragraph => <section className="job-resume-paragraph" key={paragraph.id}>
            <p>{paragraph.text}</p>
            {paragraph.editable && <>
              <textarea aria-label="Edit resume paragraph" value={edits[paragraph.id] ?? paragraph.text} disabled={busy}
                onChange={event => setEdits(previous => ({ ...previous, [paragraph.id]: event.target.value }))} />
              <button type="button" className="btn btn-ghost" disabled={busy}
                onClick={() => setEdits(previous => ({ ...previous, [paragraph.id]: paragraph.text }))}>Restore original</button>
            </>}
          </section>)}
        </>}
      </div>
      <footer>
        <p role="status">{busy ? 'Working…' : typeof message === 'string' ? message : ''}</p>
        <div>{savedId && <button type="button" className="btn btn-secondary" disabled={busy} onClick={download}>Download saved Word copy</button>}
          {preview?.format === 'docx' && <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>Save and use for this job</button>}
        </div>
      </footer>
    </dialog>, document.body)}
  </>;
}
