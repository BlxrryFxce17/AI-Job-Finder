import React, { useState, useEffect, useRef } from 'react';

import { BarChart3, Briefcase, MailCheck, RotateCw, Mail, User, Settings, Inbox } from 'lucide-react';

export const NAV = [
  { id: 'applications', label: 'Jobs Search', icon: <Briefcase size={20} /> },
  { id: 'hr_dashboard', label: 'HR Discovery', icon: <User size={20} /> },
  { id: 'single_drafter', label: 'Email Drafter', icon: <Mail size={20} /> },
  { id: 'applied', label: 'Applied Jobs', icon: <MailCheck size={20} /> },
  { id: 'followups', label: 'Follow Ups', icon: <RotateCw size={20} /> },
  { id: 'inbox', label: 'Smart Inbox', icon: <Inbox size={20} /> },
  { id: 'safety', label: 'Safety & activity', icon: <BarChart3 size={20} /> },
  { id: 'resume', label: 'Profile Settings', icon: <User size={20} /> },
  { id: 'ai_settings', label: 'AI Settings', icon: <Settings size={20} /> },
];

export const API_BASE = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE || 'http://localhost:5000';

// Senior role detection helpers
export const isSeniorJob = (role = '', jd = '') => {
  const SENIOR_TITLE_REGEX = /\b(sr\.?|senior|lead|principal|staff|architect|director|vp|vice president|manager|head\b|chief|cto|cio|cpo|ceo|cfo|smts|pmts|sde[- ]?(2|ii|3|iii)|engineer[- ]?(2|ii|3|iii)|developer[- ]?(2|ii|3|iii)|level[- ]?(2|3)|sme|expert|officer)\b/i;
  const SENIOR_EXP_REGEX = /(?:5\+|[5-9]|\d{2})\+?\s*(?:-\s*\d+\s*)?(?:years?|yrs?)(?:\s+of)?\s+experience|minimum\s+(?:of\s+)?(?:5|[6-9]|\d{2})\+?\s*(?:years?|yrs?)/i;
  return SENIOR_TITLE_REGEX.test(role) || SENIOR_EXP_REGEX.test(jd);
};

// Junior role detection helpers
export const isJuniorJob = (role = '', jd = '') => {
  if (isSeniorJob(role, jd)) return false;
  const JUNIOR_TITLE_REGEX = /\b(jr\.?|junior|entry|entry[- ]level|fresher|freshers|intern|internship|associate|trainee|graduate|grad|sde[- ]?(1|i)\b|engineer[- ]?(1|i)\b|developer[- ]?(1|i)\b|level[- ]?1)\b/i;
  const JUNIOR_EXP_REGEX = /(?:0[- ](?:to[- ])?[1-2]|0\+?|[1-2])\s*(?:years?|yrs?)(?:\s+of)?\s+experience|\b(freshers?|no experience|entry[- ]level|recent graduates?)\b/i;
  return JUNIOR_TITLE_REGEX.test(role) || JUNIOR_EXP_REGEX.test(jd);
};

export const getJobLevel = (job) => {
  if (!job) return 'Mid';
  if (isSeniorJob(job.role || '', job.jd || '')) return 'Senior';
  if (isJuniorJob(job.role || '', job.jd || '')) return 'Junior';
  if (job.experienceLevel && ['Junior', 'Mid', 'Senior'].includes(job.experienceLevel)) {
    return job.experienceLevel;
  }
  return 'Mid';
};

const isJuniorQuery = (q = '') => {
  return /\b(jr\.?|junior|entry|entry[- ]level|fresher|freshers|intern|internship|associate|trainee|graduate)\b/i.test(q);
};

export const simplifySendError = (errorStr) => {
  if (!errorStr) return 'High bounce risk detected';
  const str = String(errorStr);
  if (/ENETUNREACH|ETIMEDOUT|Connection timeout|timeout/i.test(str)) {
    return 'Connection timeout: Email server could not be reached. Cloud hosts (like Render Free Tier) block outbound SMTP ports (465/587). Please connect your Gmail account via OAuth to send via Gmail API over HTTPS (Port 443), or run locally.';
  }
  if (/535-5.7.8|Invalid login|Username and Password not accepted/i.test(str)) {
    return 'Authentication failed: Google rejected the App Password. Check the 16-character Gmail App Password in your Profile.';
  }
  if (/Greeting timeout/i.test(str)) {
    return 'Server timeout: Gmail did not respond in time.';
  }
  if (/No valid Gmail API token, user App Password/i.test(str)) {
    return 'Missing credentials: Save your Gmail App Password in your Profile to send emails.';
  }
  return str;
};

export const extractPackage = (salaryStr = '', jd = '') => {
  if (salaryStr && salaryStr.trim()) return salaryStr.trim();
  if (!jd) return '';

  // 1. LPA / Lacs / Lakhs patterns (e.g. 4-8 LPA, 6 LPA, 5.5 to 8 Lakhs, INR 6,00,000 - 10,00,000 PA)
  const lpaMatch = jd.match(/(?:(?:INR|Rs\.?|₹)\s*)?(\d+(?:\.\d+)?\s*(?:-|to)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:LPA|Lacs?|Lakhs?)(?:\s*(?:per\s+annum|P\.?A\.?))?/i);
  if (lpaMatch) return lpaMatch[0].trim();

  // 2. Rupee monthly ranges (e.g. ₹25,000 - ₹45,000 / month, 30k - 50k / month)
  const rupeeKMatch = jd.match(/(?:(?:INR|Rs\.?|₹)\s*)?(\d+k)\s*(?:-|to)\s*(?:(?:INR|Rs\.?|₹)\s*)?(\d+k)(?:\s*(?:\/|per\s+)?(?:month|mo|pm|year|yr|annum))?/i);
  if (rupeeKMatch) return rupeeKMatch[0].trim();

  const rupeeMonthlyMatch = jd.match(/(?:(?:INR|Rs\.?|₹)\s*)(\d{1,3}(?:,\d{3})+)\s*(?:-|to)\s*(?:(?:INR|Rs\.?|₹)\s*)?(\d{1,3}(?:,\d{3})+)(?:\s*(?:\/|per\s+)?(?:month|mo|pm))?/i);
  if (rupeeMonthlyMatch) return rupeeMonthlyMatch[0].trim();

  // 3. Annual rupee ranges (e.g. ₹4,00,000 - ₹7,00,000)
  const rupeeAnnualMatch = jd.match(/(?:(?:INR|Rs\.?|₹)\s*)(\d{1,3}(?:,\d{3})+)\s*(?:-|to)\s*(?:(?:INR|Rs\.?|₹)\s*)?(\d{1,3}(?:,\d{3})+)(?:\s*(?:per\s+annum|P\.?A\.?|PA|\/yr))?/i);
  if (rupeeAnnualMatch) return rupeeAnnualMatch[0].trim();

  // 4. Foreign currency rates (e.g. $50k - $80k, $40 - $60 / hr, $60,000 - $90,000)
  const foreignMatch = jd.match(/(?:[\$€£]|USD|EUR|GBP)\s*(\d+(?:,\d{3})*(?:k)?)\s*(?:-|to)\s*(?:[\$€£]|USD|EUR|GBP)?\s*(\d+(?:,\d{3})*(?:k)?)(?:\s*(?:\/|per\s+)?(?:yr|year|hr|hour))?/i);
  if (foreignMatch) return foreignMatch[0].trim();

  return '';
};

export const extractWorkMode = (location = '', jd = '') => {
  const text = `${location} ${jd}`.toLowerCase();
  if (/\bremote\b|work from home|\bwfh\b/i.test(text)) return 'Remote';
  if (/\bhybrid\b/i.test(text)) return 'Hybrid';
  if (/\bon-?site\b|\bin-?office\b/i.test(text)) return 'On-site';
  return '';
};

export const parseRoleDisplay = (rawRole = '') => {
  if (!rawRole) return { title: 'General Position', meta: [] };
  let cleaned = rawRole.replace(/^(?:[A-Za-z0-9&., ]+\s+)?(?:Hiring|Hiring For|Urgent Opening For|Looking For)\s*:\s*/i, '').trim();
  if (cleaned.includes('|')) {
    const parts = cleaned.split('|').map(p => p.trim()).filter(Boolean);
    const title = parts[0];
    const meta = parts.slice(1);
    return { title, meta };
  }
  return { title: cleaned, meta: [] };
};

export function useAppLogic() {
  const [token, setToken] = useState(localStorage.getItem('token') || null);
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'dark');
  const [tab, setTab] = useState('applications');
  const [sidebarOpen, setSidebarOpen] = useState(window.innerWidth > 768);
  const [jobs, setJobs] = useState([]);
  const deletedJobIdsRef = useRef(new Set());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [sourceFilter, setSourceFilter] = useState('All');
  const [experienceFilter, setExperienceFilter] = useState('All');
  const [selectedLocations, setSelectedLocations] = useState(() => {
    try {
      const saved = localStorage.getItem('job_selected_locations');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(l => typeof l === 'string' && l.trim().length > 1);
          if (valid.length > 0) return valid;
        }
      }
    } catch (_) {}
    const oldLoc = localStorage.getItem('job_location_preference');
    return (oldLoc && oldLoc.trim().length > 1) ? [oldLoc] : ['All India'];
  });
  const locationFilter = selectedLocations[0] || 'All India';
  const setLocationFilter = (val) => {
    if (typeof val === 'function') {
      setSelectedLocations(prev => {
        const res = val(prev[0] || 'All India');
        return Array.isArray(res) ? res : [res];
      });
    } else {
      setSelectedLocations(Array.isArray(val) ? val : [val]);
    }
  };
  const [customLocation, setCustomLocation] = useState(() => {
    return localStorage.getItem('job_custom_location') || '';
  });
  const [fetchQuery, setFetchQuery] = useState('');
  // Default to high-yield fresher roles and persist in localStorage
  const [fetchQueries, setFetchQueries] = useState(() => {
    try {
      const saved = localStorage.getItem('job_fetch_queries');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return ['junior software developer', 'fresher software engineer', 'associate software engineer'];
  });

  useEffect(() => {
    try {
      localStorage.setItem('job_fetch_queries', JSON.stringify(fetchQueries));
    } catch (_) {}
  }, [fetchQueries]);

  const [fetching, setFetching] = useState(false);
  const [fetchingHR, setFetchingHR] = useState(false);
  const [hrSearchMode, setHrSearchMode] = useState('role');
  const [hrSearchReport, setHrSearchReport] = useState(null);
  const fetchAbortRef = useRef(null);
  const hrAbortRef = useRef(null);
  const [useApify, setUseApify] = useState(false);
  const [appliedViewType, setAppliedViewType] = useState('All');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newJob, setNewJob] = useState({ company: '', role: '', status: 'Sent' });
  const [toast, setToast] = useState(null);
  const [testingEmail, setTestingEmail] = useState(false);
  const [selectedMail, setSelectedMail] = useState(null);
  const [selectedJobDetails, setSelectedJobDetails] = useState(null);

  // Profile State
  const [profile, setProfile] = useState({ name: 'Loading...', title: '', phone: '', linkedin: '', github: '', portfolio: '', resumeUrl: '', projectUrl: '', resumeFilename: '', emailUser: '' });
  const [originalProfile, setOriginalProfile] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // Mismatch detection between frontend and DB
  const hasProfileInfoChanges = React.useMemo(() => {
    if (!originalProfile) return false;
    const fields = ['name', 'title', 'phone', 'linkedin', 'portfolio', 'github', 'experienceLevel', 'tone', 'resumeUrl', 'projectUrl'];
    return fields.some(f => (profile[f] || '').trim() !== (originalProfile[f] || '').trim());
  }, [profile, originalProfile]);

  const hasAiSettingsChanges = React.useMemo(() => {
    if (!originalProfile) return false;
    const currFlex = profile.enableFlex !== false;
    const origFlex = originalProfile.enableFlex !== false;
    const currInst = (profile.aiInstructions || '').trim();
    const origInst = (originalProfile.aiInstructions || '').trim();
    return currFlex !== origFlex || currInst !== origInst;
  }, [profile, originalProfile]);

  // Batch Selection
  const [selectedJobs, setSelectedJobs] = useState([]);
  const [batchProgress, setBatchProgress] = useState(null);
  const [batchState, setBatchState] = useState({ active: false, currentIndex: 0, total: 0, currentJob: null, logs: [] });

  // Inbox State
  const [inboxReplies, setInboxReplies] = useState([]);
  const [inboxLoading, setInboxLoading] = useState(false);

  const [showTutorial, setShowTutorial] = useState(() => {
    return localStorage.getItem('token') && !localStorage.getItem('tutorialSeen');
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

  const notify = (msg, type = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  };

  // Helper for authenticated fetch
  const apiFetch = async (url, options = {}) => {
    const headers = { ...options.headers };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(url, { ...options, headers });
    if (res.status === 401) {
      logout();
      throw new Error('Unauthorized');
    }
    return res;
  };

  const logout = () => {
    localStorage.removeItem('token');
    setToken(null);
    setJobs([]);
    setHrSearchReport(null);
    setProfile({ name: 'Loading...', title: '', phone: '', linkedin: '', github: '', portfolio: '', resumeFilename: '', emailUser: '' });
    setOriginalProfile(null);
  };


  const completeTutorial = () => {
    localStorage.setItem('tutorialSeen', 'true');
    setShowTutorial(false);
    setTab('resume');
  };

  useEffect(() => {
    // Check for token in URL parameters (OAuth callback)
    const urlParams = new URLSearchParams(window.location.search);
    const urlToken = urlParams.get('token');
    if (urlToken) {
      localStorage.setItem('token', urlToken);
      setToken(urlToken);
      if (!localStorage.getItem('tutorialSeen')) {
        setShowTutorial(true);
      } else {
        setTab('resume'); // Redirect to profile page on fresh login
      }
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  const loadJobs = async () => {
    if (!token) return;
    try {
      const r = await apiFetch(`${API_BASE}/api/jobs`);
      const d = await r.json();
      const filtered = Array.isArray(d)
        ? d
            .filter(j => {
              const idStr = String(j.id || '');
              const mongoIdStr = j._id ? String(j._id) : '';
              return !deletedJobIdsRef.current.has(idStr) && !deletedJobIdsRef.current.has(mongoIdStr);
            })
            .map(j => ({ ...j, id: j.id || (j._id ? String(j._id) : '') }))
        : [];
      setJobs(filtered);
    } catch { notify('Cannot reach backend', 'error'); }
    finally { setLoading(false); }
  };

  const loadProfile = async () => {
    if (!token) return;
    try {
      const r = await apiFetch(`${API_BASE}/api/profile`);
      const p = await r.json();
      if (!r.ok) throw new Error(p.error || 'Profile request failed');
      setProfile(p);
      setOriginalProfile(p);
      if (p.experienceLevel && isJuniorQuery(p.experienceLevel)) {
        setExperienceFilter(prev => prev === 'All' ? 'Junior' : prev);
      }
    } catch (err) { }
  };

  useEffect(() => {
    if (token) {
      loadJobs();
      loadProfile();

      // Auto-refresh jobs every 5 seconds for real-time tracking updates
      const trackingInterval = setInterval(loadJobs, 5000);
      return () => clearInterval(trackingInterval);
    } else {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    setStatusFilter('All');
  }, [tab]);

  // Bounce Checker Polling
  useEffect(() => {
    const checkBounces = async () => {
      if (!token) return;
      try {
        const r = await apiFetch(`${API_BASE}/api/jobs/check-bounces`);
        const d = await r.json();
        if (d.gmailReadIssue && localStorage.getItem('token') === token) {
          setProfile(previous => previous.gmailReadIssue === d.gmailReadIssue ? previous : { ...previous, gmailReadIssue: d.gmailReadIssue });
          setOriginalProfile(previous => previous && { ...previous, gmailReadIssue: d.gmailReadIssue });
        }
        if (d.newBounces > 0) {
          notify(`Detected ${d.newBounces} bounced email(s)!`, 'error');
          loadJobs();
        }
      } catch (err) { }
    };
    if (token) {
      const interval = setInterval(checkBounces, 30000);
      return () => clearInterval(interval);
    }
  }, [token]);

  const toggleSelectJob = (id) => {
    setSelectedJobs(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  };

  const updateStatus = async (id, status, emailRecipient = null, emailDraft = null, tracked = null) => {
    try {
      const body = { status };
      if (emailRecipient) body.emailRecipient = emailRecipient;
      if (emailDraft) body.emailDraft = emailDraft;
      if (tracked !== null) body.tracked = tracked;

      const r = await apiFetch(`${API_BASE}/api/jobs/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!r.ok) throw new Error('Status update failed');
      const updatedJob = await r.json();
      setJobs(p => p.map(j => String(j.id) === String(id) || String(j._id) === String(id) ? updatedJob : j));
    } catch { notify('Failed to update status', 'error'); }
  };

  const batchQueueRef = useRef([]);
  const isBatchingRef = useRef(false);

  const handleBatchSend = async (jobIds = null) => {
    const jobsToProcess = jobIds || selectedJobs;
    if (jobsToProcess.length === 0) return;

    batchQueueRef.current = [...new Set([...batchQueueRef.current, ...jobsToProcess])];

    if (isBatchingRef.current) {
        setBatchState(prev => ({
            ...prev,
            total: prev.currentIndex + batchQueueRef.current.length,
            logs: [...prev.logs, `Added ${jobsToProcess.length} job(s) to the queue...`]
        }));
        return;
    }

    isBatchingRef.current = true;
    setBatchProgress(0);
    setBatchState({ active: true, currentIndex: 0, total: batchQueueRef.current.length, currentJob: null, logs: [] });

    let processed = 0;
    const summary = { accepted: 0, blocked: 0, failed: 0, sentJobs: 0, skippedJobs: 0, failedJobs: 0 };

    while (batchQueueRef.current.length > 0 && isBatchingRef.current) {
      const jobId = batchQueueRef.current.shift();
      const job = jobs.find(j => j.id === jobId || (j._id && j._id.toString() === jobId.toString()));
      if (!job) continue;

      processed++;
      setBatchState(prev => ({
        ...prev,
        currentIndex: processed,
        currentJob: job,
        logs: [...prev.logs, `[${job.company}] Initializing outreach pipeline for "${job.role}"...`]
      }));

      const stage = async (pipelineStage, pipelineError = '') => {
        setJobs(prev => prev.map(j => String(j.id) === String(job.id) || String(j._id) === String(job._id) ? { ...j, pipelineStage, pipelineError } : j));
        const response = await apiFetch(`${API_BASE}/api/jobs/${job._id || job.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pipelineStage, pipelineError }) });
        if (!response.ok) throw new Error('Could not save queue progress');
      };
      let outcome = 'skipped';
      try {
        if (['Replied', 'Interview', 'Offer', 'Bounced'].includes(job.status) || ((job.sentAt || ['Sent', 'Opened'].includes(job.status)) && job.pipelineStage !== 'partial' && !job.sendSummary?.partial)) {
          setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Already contacted; skipped.`] }));
          continue;
        }
        const prepare = async (recipients) => {
          const response = await apiFetch(`${API_BASE}/api/outreach/prepare`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jobId: job._id || job.id, ...(recipients ? { recipients } : {}) }) });
          const result = await response.json();
          if (!response.ok) throw Object.assign(new Error(result.error || 'Recipient preparation failed'), { code: result.code });
          return result;
        };
        const initialPlan = await prepare();
        if (!job.emailRecipient && ['queued', 'running'].includes(initialPlan.emailLookupState)) {
          setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Recruiter email lookup is ${initialPlan.emailLookupState}. Skipped until the profile finishes updating.`] }));
          continue;
        }
        if (initialPlan.relevance.excluded) {
          await stage('filtered', initialPlan.relevance.reason);
          setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Profile match ${initialPlan.relevance.score}%: ${initialPlan.relevance.reason} Skipped before drafting.`] }));
          continue;
        }
        if (!initialPlan.allowed.length && (initialPlan.blocked.length || initialPlan.completed.length)) {
          summary.blocked += initialPlan.blocked.length;
          const reason = initialPlan.blocked.map(r => `${r.email}: ${r.reason} (${r.source})`).join('; ') || 'All recipients are already sent or awaiting delivery reconciliation';
          await stage('failed', reason);
          setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] No eligible recipients: ${reason}. No AI request used.`] }));
          continue;
        }
        await stage('verifying');
        let discoveredEmail = job.emailRecipient;
        let discoveryReason = job.deliverabilityReason || '';
        let deliverabilityScore = job.deliverabilityScore || 0;
        let currentHrName = job.hrName || null;

        let targetRecipients = (job.allRecipients && job.allRecipients.length > 0) ? job.allRecipients : [];

        // Invalidate mismatched or blacklisted registry domains previously cached in job state
        const firstDomain = (targetRecipients[0]?.email || discoveredEmail || '').split('@')[1]?.toLowerCase() || '';
        const isCorruptDomain = /^(instafinancials\.com|chicagomarathon\.com|nytimes\.com|rocketreach\.co)$/i.test(firstDomain);
        if (isCorruptDomain) {
          discoveredEmail = '';
          targetRecipients = [];
        }

        if (!discoveredEmail || targetRecipients.length === 0) {
          setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Running multi-layer email discovery & mailbox verification...`] }));
          const discRes = await apiFetch(`${API_BASE}/api/discover-email`, {
             method: 'POST', headers: { 'Content-Type': 'application/json' },
             body: JSON.stringify({
               jobId: job._id || job.id,
               company: job.company,
               jd: job.jd,
               hrName: job.hrName || null,
               hrLinkedInUrl: job.hrLinkedIn || null,
               applyLink: job.applyLink || null,
               failedEmails: job.failedEmails || []
             })
          });
          const discData = await discRes.json();
          discoveryReason = discData.deliverabilityReason || discData.error || discData.source || 'No company mailbox could be confirmed';
          discoveredEmail = discData.email || '';
          deliverabilityScore = discData.deliverabilityScore || 0;
          if (discData.allRecipients && discData.allRecipients.length > 0) {
            targetRecipients = discData.allRecipients;
          }
          if (discData.hrName) currentHrName = discData.hrName;

          if (discoveredEmail) {
            const recipientSummary = targetRecipients.length > 1
              ? `Found ${targetRecipients.length} company mailboxes (${targetRecipients.map(r => r.email).join(', ')})`
              : `Candidate mailbox: ${discoveredEmail} (Score: ${deliverabilityScore}%; mailbox existence may be unconfirmed)`;
            setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] ✅ ${recipientSummary}`] }));

            // Update job with allRecipients in DB and UI
            apiFetch(`${API_BASE}/api/jobs/${job._id || job.id}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                emailRecipient: discoveredEmail,
                allRecipients: targetRecipients,
                deliverabilityScore,
                deliverabilityStatus: 'deliverable',
                deliverabilityReason: discData.deliverabilityReason || 'Verified company mailboxes'
              })
            }).catch(() => {});

            setJobs(prev => prev.map(j => (String(j.id) === String(job.id) || String(j._id) === String(job._id)) ? {
              ...j,
              emailRecipient: discoveredEmail,
              allRecipients: targetRecipients,
              deliverabilityScore,
              deliverabilityStatus: 'deliverable'
            } : j));
          } else {
            const reason = discData?.deliverabilityReason || discData?.error || discData?.source || 'No verified recipient mailbox found';
            setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Discovery stopped: ${reason}`] }));
            if (discData.excluded) {
              const ids = new Set([job.id, job._id].filter(Boolean).map(String));
              setJobs(prev => prev.filter(item => ![item.id, item._id].some(id => id && ids.has(String(id)))));
              setSelectedJobs(prev => prev.filter(id => !ids.has(String(id))));
              setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Removed from HR results; future searches will skip this profile.`] }));
              continue;
            }

            // Update job list immediately in DB and UI
            apiFetch(`${API_BASE}/api/jobs/${job._id || job.id}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                emailRecipient: '',
                allRecipients: [],
                deliverabilityScore: 0,
                deliverabilityStatus: 'undeliverable',
                deliverabilityReason: reason
              })
            }).catch(() => {});

            setJobs(prev => prev.map(j => (String(j.id) === String(job.id) || String(j._id) === String(job._id)) ? {
              ...j,
              emailRecipient: '',
              allRecipients: [],
              deliverabilityScore: 0,
              deliverabilityStatus: 'undeliverable',
              deliverabilityReason: reason
            } : j));
          }
        } else {
          const recInfo = targetRecipients.length > 1
            ? `${targetRecipients.length} company mailboxes (${targetRecipients.map(r => r.email).join(', ')})`
            : `${discoveredEmail} (Score: ${deliverabilityScore > 0 ? deliverabilityScore + '%' : 'MX-checked'})`;
          setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Cached candidates (not proof of mailbox existence): ${recInfo}`] }));
        }

        if (discoveredEmail) {
          const plan = await prepare(targetRecipients.length ? targetRecipients : [{ email: discoveredEmail }]);
          for (const blocked of plan.blocked) setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Skipped ${blocked.email}: ${blocked.reason} (${blocked.source}, ${blocked.blockedAt ? new Date(blocked.blockedAt).toLocaleDateString() : 'date unknown'}).`] }));
          targetRecipients = plan.allowed;
          const dispatchRecipients = plan.allowed;
          summary.blocked += plan.blocked.length;
          for (const recipient of targetRecipients) {
            const evidence = recipient.mailboxConfirmed ? 'Mailbox confirmed' : 'Mailbox unconfirmed';
            setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] ${recipient.email}: ${evidence}; score ${recipient.deliverabilityScore || 'unknown'}${recipient.source ? '; ' + recipient.source : ''}${recipient.reason ? ' — ' + recipient.reason : ''}`] }));
          }
          if (!targetRecipients.length) {
            await stage('failed', 'No eligible recipients after blocklist and previous-send checks');
            setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] No eligible recipients. No AI request used.`] }));
            continue;
          }
          discoveredEmail = targetRecipients[0].email;
          await stage('drafting');
          setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Generating tailored pitch citing verified GitHub projects...`] }));
          const currentRecipient = targetRecipients[0];
          const genRes = await apiFetch(`${API_BASE}/api/generate-email`, {
             method: 'POST', headers: { 'Content-Type': 'application/json' },
             body: JSON.stringify({
               company: job.company,
               role: job.role,
               jd: job.jd,
               emailType: 'Cold Outreach / Networking',
               hrName: currentHrName,
               recipientEmail: discoveredEmail,
               recipientType: currentRecipient?.type || (discoveredEmail?.startsWith('hr@') ? 'hr' : discoveredEmail?.startsWith('talent@') ? 'talent' : discoveredEmail?.startsWith('recruitment@') ? 'recruitment' : undefined)
             })
          });
          const genData = await genRes.json();

          if (genData.draft) {
            await apiFetch(`${API_BASE}/api/jobs/${job._id || job.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ emailDraft: genData.draft }) });
            await stage('drafted');
            if (!isBatchingRef.current) break;
            const recipientCount = targetRecipients.length > 1 ? targetRecipients.length : 1;
            setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] Draft ready. Requesting server checks and dispatch for ${recipientCount > 1 ? `${recipientCount} individualized emails` : 'tailored email'}...`] }));
            const sendRes = await apiFetch(`${API_BASE}/api/send-email`, {
               method: 'POST', headers: { 'Content-Type': 'application/json' },
               body: JSON.stringify({
                 jobId: job._id || job.id,
                 body: genData.draft,
                 to: discoveredEmail,
                 recipients: dispatchRecipients,
                 sendToAll: true
               })
            });
            const sendData = await sendRes.json();
            summary.accepted += sendData.sentCount || 0;
            summary.blocked += sendData.blockedCount || 0;
            summary.failed += sendData.failedCount || 0;
            outcome = sendData.success ? 'sent' : 'failed';
            if (sendData.success) {
               await stage(sendData.partial ? 'partial' : 'sent', sendData.partial ? sendData.message : '');
               await loadJobs();
               setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] ${sendData.message}`, ...(sendData.results || []).map(result => `[${job.company}] ${result.email}: ${result.status === 'sent' ? 'accepted by mail provider; delivery not yet confirmed' : result.status}${result.reason ? ' — ' + result.reason : ''}`)] }));
            } else {
               await stage(sendData.cancelled ? 'drafted' : 'failed', sendData.error);
               setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] ${simplifySendError(sendData.error)}`, ...(sendData.results || []).map(result => `[${job.company}] ${result.email}: ${result.status === 'sent' ? 'accepted by mail provider; delivery not yet confirmed' : result.status}${result.reason ? ' — ' + result.reason : ''}`)] }));
            }
          } else {
            outcome = 'failed';
            await stage('failed', genData?.error || 'Draft generation failed');
            setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] ⚠️ Draft generation failed: ${genData?.error || 'Empty output from AI engine'}`] }));
          }
        } else {
          await stage('failed', discoveryReason || 'No verified mailbox found');
          setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] ⏩ Skipped: ${discoveryReason || 'No confirmed recipient. Use the official application link.'}`] }));
        }
      } catch (err) {
        outcome = err.code === 'EMPLOYER_UNRESOLVED' ? 'skipped' : 'failed';
        await stage(err.code === 'EMPLOYER_UNRESOLVED' ? 'filtered' : 'failed', err.message).catch(() => {});
        console.error(err);
        setBatchState(prev => ({ ...prev, logs: [...prev.logs, `[${job.company}] ❌ Error: ${simplifySendError(err.message)}`] }));
      }
      finally {
        if (outcome === 'sent') summary.sentJobs++;
        else if (outcome === 'failed') summary.failedJobs++;
        else summary.skippedJobs++;
        setBatchState(prev => {
          setBatchProgress((processed / prev.total) * 100);
          return prev;
        });
      }
    }

    if (isBatchingRef.current) {
      isBatchingRef.current = false;
      setBatchProgress(null);
      setSelectedJobs([]);
      setBatchState(prev => ({ ...prev, completed: true, logs: [...prev.logs,
        `Queue finished: ${processed} jobs processed; ${summary.sentJobs} contacted, ${summary.skippedJobs} skipped, ${summary.failedJobs} failed.`,
        `${summary.accepted} emails accepted by provider, ${summary.blocked} blocked, ${summary.failed} failed or uncertain. Acceptance does not confirm delivery; bounce monitoring remains active.`,
        'Results will stay open until you close this panel.'
      ] }));
      notify('Queue finished. Review the results.');
      await loadJobs();
    }
  };

  const cancelBatch = () => {
    const wasRunning = isBatchingRef.current;
    batchQueueRef.current = [];
    isBatchingRef.current = false;
    setBatchState(prev => ({ ...prev, active: false, logs: prev.completed ? prev.logs : [...prev.logs, '🛑 Batch cancelled by user.'] }));
    if (wasRunning) notify('Batch processing cancelled', 'info');
  };

  const handleProfileSave = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    setSavingProfile(true);
    try {
      const r = await apiFetch(`${API_BASE}/api/profile`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile)
      });
      const p = await r.json();
      if (!r.ok) throw new Error(p.error || 'Profile request failed');
      setProfile(p);
      setOriginalProfile(p);
      notify('Profile saved successfully');
    } catch { notify('Failed to save profile', 'error'); }
    finally { setSavingProfile(false); }
  };

  const [syncingGithub, setSyncingGithub] = useState(false);

  const syncGithub = async (githubUrl = null, githubToken = null) => {
    const targetUrl = githubUrl || profile.github;
    const targetToken = githubToken !== null ? githubToken : (profile.githubToken || '');
    if (!targetUrl) {
      notify('Please enter a GitHub profile URL or username first.', 'error');
      return;
    }
    setSyncingGithub(true);
    notify('Syncing GitHub repositories & deep README architecture...', 'info');
    try {
      const res = await apiFetch(`${API_BASE}/api/profile/sync-github`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          githubUrl: targetUrl,
          githubToken: targetToken
        })
      });
      const data = await res.json();
      if (data.success) {
        const nextProfile = { ...profile, ...data.profile, githubToken: targetToken || profile.githubToken };
        setProfile(nextProfile);
        setOriginalProfile(nextProfile);
        if (data.warning) {
          notify(data.warning, 'info');
        } else {
          notify(data.message || 'GitHub Insights Synced! 🚀');
        }
      } else {
        notify(data.error || 'Failed to sync GitHub', 'error');
      }
    } catch (err) {
      notify(err.message || 'Error syncing GitHub', 'error');
    } finally {
      setSyncingGithub(false);
    }
  };

  const handleResumeUpload = async (e) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const formData = new FormData();
    const file = e.target.files[0];
    formData.append('resume', file);
    notify('Uploading & Parsing Resume...', 'info');
    try {
      const r = await apiFetch(`${API_BASE}/api/profile/resume`, {
        method: 'POST', body: formData // don't set Content-Type header so browser sets multipart/form-data with boundary
      });
      const data = await r.json();
      if (data.success && /\.docx$/i.test(file.name)) {
        await loadProfile();
        notify('Word resume saved. Tailor a copy for each job in the extension.');
      } else if (data.success) {
        setProfile(data.profile);
        setOriginalProfile(data.profile);
        notify('Resume parsed and saved!');
      } else {
        notify(data.error || 'Failed to parse resume', 'error');
      }
    } catch { notify('Failed to upload resume', 'error'); }
  };

  const handleDelete = async (id) => {
    if (!id) return;
    const targetIdStr = String(id);

    // Track both id and _id in deletedJobIdsRef so polling never revives it
    const targetJob = jobs.find(j => String(j.id) === targetIdStr || String(j._id) === targetIdStr);
    if (targetJob) {
      if (targetJob.id) deletedJobIdsRef.current.add(String(targetJob.id));
      if (targetJob._id) deletedJobIdsRef.current.add(String(targetJob._id));
    } else {
      deletedJobIdsRef.current.add(targetIdStr);
    }

    // Optimistically update React state immediately
    setJobs(prev => prev.filter(j => String(j.id) !== targetIdStr && String(j._id) !== targetIdStr));
    setSelectedJobs(prev => prev.filter(jId => String(jId) !== targetIdStr));

    try {
      const res = await apiFetch(`${API_BASE}/api/jobs/${encodeURIComponent(targetIdStr)}`, {
        method: 'DELETE'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (targetJob) {
          if (targetJob.id) deletedJobIdsRef.current.delete(String(targetJob.id));
          if (targetJob._id) deletedJobIdsRef.current.delete(String(targetJob._id));
        } else {
          deletedJobIdsRef.current.delete(targetIdStr);
        }
        notify(data.error || 'Failed to delete job', 'error');
        loadJobs();
        return;
      }
      notify('Job deleted');
    } catch (err) {
      if (targetJob) {
        if (targetJob.id) deletedJobIdsRef.current.delete(String(targetJob.id));
        if (targetJob._id) deletedJobIdsRef.current.delete(String(targetJob._id));
      } else {
        deletedJobIdsRef.current.delete(targetIdStr);
      }
      console.error('Delete error:', err);
      notify('Failed to delete job', 'error');
      loadJobs();
    }
  };

  const handleBatchDelete = async (customIds = null) => {
    const idsToDelete = customIds || selectedJobs;
    if (!idsToDelete || idsToDelete.length === 0) return;

    // Collect all unique IDs (both id and _id) for all selected jobs
    const allIdsSet = new Set();
    const idsToRestore = [];
    idsToDelete.forEach(id => {
      const idStr = String(id);
      allIdsSet.add(idStr);
      deletedJobIdsRef.current.add(idStr);
      idsToRestore.push(idStr);
      const targetJob = jobs.find(j => String(j.id) === idStr || String(j._id) === idStr);
      if (targetJob) {
        if (targetJob.id) {
          const s = String(targetJob.id);
          allIdsSet.add(s);
          deletedJobIdsRef.current.add(s);
          idsToRestore.push(s);
        }
        if (targetJob._id) {
          const s = String(targetJob._id);
          allIdsSet.add(s);
          deletedJobIdsRef.current.add(s);
          idsToRestore.push(s);
        }
      }
    });

    const count = idsToDelete.length;

    // Optimistically remove from state immediately without replacing the UI with a spinner
    setJobs(prev => prev.filter(j => !allIdsSet.has(String(j.id)) && !allIdsSet.has(String(j._id))));
    setSelectedJobs(prev => prev.filter(jId => !allIdsSet.has(String(jId))));

    try {
      const res = await apiFetch(`${API_BASE}/api/jobs/bulk-delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobIds: Array.from(allIdsSet) })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        notify(`Successfully deleted ${data.deletedCount ?? count} job(s)`);
      } else {
        idsToRestore.forEach(id => deletedJobIdsRef.current.delete(id));
        notify(data?.error || 'Failed to delete selected jobs', 'error');
        loadJobs();
      }
    } catch (err) {
      idsToRestore.forEach(id => deletedJobIdsRef.current.delete(id));
      console.error('Bulk delete error:', err);
      notify('Error deleting selected jobs', 'error');
      loadJobs();
    }
  };

  const fetchInbox = async (searchQuery = '') => {
    setInboxLoading(true);
    try {
      const qParam = searchQuery && searchQuery.trim() ? `?q=${encodeURIComponent(searchQuery.trim())}` : '';
      const res = await apiFetch(`${API_BASE}/api/inbox${qParam}`);
      if (res.ok) {
        const data = await res.json();
        setInboxReplies(data.replies || []);
      }
    } catch (e) {
      console.error(e);
      notify('Failed to load inbox', 'error');
    } finally {
      setInboxLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'inbox' && inboxReplies.length === 0) {
      fetchInbox();
    }
  }, [tab]);

  useEffect(() => {
    if (selectedLocations && selectedLocations.length > 0) {
      localStorage.setItem('job_selected_locations', JSON.stringify(selectedLocations));
      localStorage.setItem('job_location_preference', selectedLocations[0]);
    }
  }, [selectedLocations]);

  useEffect(() => {
    localStorage.setItem('job_custom_location', customLocation);
  }, [customLocation]);

  const toggleLocation = (loc) => {
    if (loc === 'All India') {
      setSelectedLocations(['All India']);
      return;
    }
    setSelectedLocations(prev => {
      const withoutAllIndia = prev.filter(l => l !== 'All India');
      if (withoutAllIndia.includes(loc)) {
        const next = withoutAllIndia.filter(l => l !== loc);
        return next.length === 0 ? ['All India'] : next;
      } else {
        return [...withoutAllIndia, loc];
      }
    });
  };

  const removeLocation = (loc) => {
    setSelectedLocations(prev => {
      const next = prev.filter(l => l !== loc);
      return next.length === 0 ? ['All India'] : next;
    });
  };

  const addCustomLocation = (customLoc) => {
    const trimmed = (customLoc || '').trim();
    if (!trimmed || trimmed.length < 2) return;
    setSelectedLocations(prev => {
      const withoutAllIndia = prev.filter(l => l !== 'All India');
      if (withoutAllIndia.some(l => l.toLowerCase() === trimmed.toLowerCase())) return withoutAllIndia;
      return [...withoutAllIndia, trimmed];
    });
  };

  const handleFetchJobs = async () => {
    if (fetchQueries.length === 0) {
      notify('Please add at least one search query', 'error');
      return;
    }
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    setFetching(true);
    try {
      const effectiveLocs = selectedLocations.length > 0 ? selectedLocations : ['All India'];
      const r = await apiFetch(`${API_BASE}/api/jobs/fetch-jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          queries: fetchQueries,
          useApify,
          experience: experienceFilter,
          locations: effectiveLocs,
          location: effectiveLocs.join(', ')
        })
      });
      const d = await r.json();
      notify(d.message || 'Jobs fetched');
      loadJobs();
    } catch (err) {
      if (err.name === 'AbortError') {
        notify('Job search stopped', 'info');
      } else {
        notify('Failed to fetch jobs', 'error');
      }
    } finally {
      setFetching(false);
      fetchAbortRef.current = null;
    }
  };

  const handleStopFetchJobs = () => {
    if (fetchAbortRef.current) {
      fetchAbortRef.current.abort();
      fetchAbortRef.current = null;
    }
    setFetching(false);
  };

  const handleScrapeHR = async ({ query, locations, experience, mode = hrSearchMode }) => {
    if (mode === 'company' && !query?.trim()) { notify('Enter the company name to search', 'error'); return; }
    setHrSearchReport(null);
    const effectiveQuery = (query || 'technical recruiter').trim();
    const effectiveLocations = (locations && locations.length > 0) ? locations : ['All India'];
    const controller = new AbortController();
    hrAbortRef.current = controller;
    setFetchingHR(true);
    try {
      const r = await apiFetch(`${API_BASE}/api/hr/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          mode,
          query: effectiveQuery,
          experience: experience !== 'All' ? experience : '',
          locations: effectiveLocations,
          location: effectiveLocations.join(', ')
        })
      });
      const result = await r.json();
      setHrSearchReport({ ...result, query: effectiveQuery, mode });
      if (result.success) {
        if (result.jobs && Array.isArray(result.jobs) && result.jobs.length > 0) {
          setJobs(prev => {
            const existingIds = new Set(prev.map(j => String(j.id || j._id)));
            const fresh = result.jobs.filter(j => !existingIds.has(String(j.id || j._id)));
            return [...fresh, ...prev];
          });
        }
        const nonAll = effectiveLocations.filter(l => !['all', 'all india'].includes(l.toLowerCase()));
        const locText = nonAll.length > 0 ? ` in ${nonAll.join(', ')}` : '';
        notify(result.message || `Discovered ${result.count} new HR leads for "${effectiveQuery}"${locText}!`, result.count ? 'success' : 'info');
        await loadJobs();
      } else {
        notify(result.error || 'Failed to find HRs', 'error');
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        notify('HR discovery stopped', 'info');
      } else {
        notify('An error occurred while finding HRs', 'error');
      }
    } finally {
      setFetchingHR(false);
      hrAbortRef.current = null;
    }
  };

  const handleStopFetchHR = () => {
    if (hrAbortRef.current) {
      hrAbortRef.current.abort();
      hrAbortRef.current = null;
    }
    setFetchingHR(false);
  };

  const addFetchQuery = (e) => {
    e.preventDefault();
    if (fetchQuery.trim() && !fetchQueries.includes(fetchQuery.trim())) {
      setFetchQueries([...fetchQueries, fetchQuery.trim()]);
      setFetchQuery('');
    }
  };

  const removeFetchQuery = (q) => {
    setFetchQueries(fetchQueries.filter(item => item !== q));
  };

  const FRESHER_ROLE_PRESETS = [
    { label: 'Junior Dev', role: 'junior software developer' },
    { label: 'Fresher Eng', role: 'fresher software engineer' },
    { label: 'Associate SE', role: 'associate software engineer' },
    { label: 'Grad Trainee', role: 'graduate engineer trainee' },
    { label: 'SDE 1', role: 'entry level software engineer' }
  ];

  const toggleFetchQuery = (role) => {
    const trimmed = (role || '').trim();
    if (!trimmed) return;
    setFetchQueries(prev => {
      const exists = prev.some(q => q.toLowerCase() === trimmed.toLowerCase());
      if (exists) {
        if (prev.length <= 1) return prev;
        return prev.filter(q => q.toLowerCase() !== trimmed.toLowerCase());
      }
      return [...prev, trimmed];
    });
  };

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(30);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, sourceFilter, tab, itemsPerPage]);

  const trimmedSearch = (search || '').trim();

  const activeJobs = React.useMemo(() => {
    return (jobs || []).filter(j => {
      if (!j) return false;
      if (tab === 'applications') return !j.relevance?.excluded && (j.status === 'Found' || j.status === 'Drafting');
      if (tab === 'applied') {
        const isAppliedStatus = ['Sent', 'Opened', 'Bounced', 'Replied', 'LinkedIn_Sent', 'LinkedIn_Connected', 'LinkedIn_Replied'].includes(j.status);
        if (!isAppliedStatus) return false;
        if (appliedViewType === 'HR') return !!j.hrName;
        if (appliedViewType === 'Jobs') return !j.hrName;
        return true;
      }
      return true;
    }).filter(j => {
      // 1. Status Filter
      if (statusFilter !== 'All' && j.status !== statusFilter) return false;

      // 2. Source / Portal Filter
      if (sourceFilter !== 'All' && (!j.source || j.source.toLowerCase() !== sourceFilter.toLowerCase())) return false;

      // 3. Search Box Tokenized Matching
      if (!trimmedSearch) return true;

      const searchTokens = trimmedSearch.split(/\s+/).filter(Boolean);
      const roleLower = (j.role || '').toLowerCase();
      const companyLower = (j.company || '').toLowerCase();
      const jdLower = (j.jd || '').toLowerCase();
      const locLower = (j.location || '').toLowerCase();

      return searchTokens.every(token => {
        // If token is a junior indicator, verify the job is junior
        if (/\b(jr\.?|junior|entry|fresher|intern|associate)\b/i.test(token)) {
          return isJuniorJob(j.role, j.jd) || roleLower.includes(token);
        }
        return roleLower.includes(token) || companyLower.includes(token) || locLower.includes(token) || jdLower.includes(token);
      });
    }).sort((a, b) => {
      if (tab === 'applied') {
        const timeA = new Date(a.sentAt || a.updatedAt || a.createdAt || 0).getTime();
        const timeB = new Date(b.sentAt || b.updatedAt || b.createdAt || 0).getTime();
        return timeB - timeA; // Latest sent first
      }
      const timeA = new Date(a.createdAt || a.publishedAt || a.updatedAt || 0).getTime();
      const timeB = new Date(b.createdAt || b.publishedAt || b.updatedAt || 0).getTime();
      return timeB - timeA; // Latest found first
    });
  }, [jobs, tab, appliedViewType, statusFilter, sourceFilter, trimmedSearch]);

  const paginatedJobs = React.useMemo(() => {
    return activeJobs.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);
  }, [activeJobs, currentPage, itemsPerPage]);

  const totalPages = Math.ceil(activeJobs.length / itemsPerPage);

  const handlePurgeSeniorJobs = async () => {
    if (!window.confirm("Are you sure you want to remove all Senior/Lead job postings that you are not qualified for?")) {
      return;
    }
    try {
      const res = await apiFetch(`${API_BASE}/api/jobs/purge-senior`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        notify(data.message || `Removed ${data.deletedCount} senior roles.`);
        loadJobs();
      } else {
        notify(data.error || 'Failed to remove senior jobs', 'error');
      }
    } catch (err) {
      notify('Failed to purge senior jobs', 'error');
    }
  };

  const exportToCSV = () => {
    if (jobs.length === 0) {
      notify('No jobs to export', 'error');
      return;
    }
    const headers = ['Company', 'Role', 'Email', 'Status', 'Date Found', 'Date Sent'];
    const rows = jobs.map(j => [
      `"${(j.company || '').replace(/"/g, '""')}"`,
      `"${(j.role || '').replace(/"/g, '""')}"`,
      `"${j.emailRecipient || ''}"`,
      `"${j.status || ''}"`,
      `"${j.createdAt ? new Date(j.createdAt).toLocaleDateString() : ''}"`,
      `"${j.sentAt ? new Date(j.sentAt).toLocaleDateString() : ''}"`
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'job_pipeline.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    notify('Exported successfully');
  };

  return {
    token, logout,
    tab, setTab,
    sidebarOpen, setSidebarOpen,
    jobs, setJobs,
    loading, setLoading,
    search, setSearch,
    statusFilter, setStatusFilter,
    sourceFilter, setSourceFilter,
    experienceFilter, setExperienceFilter,
    locationFilter, setLocationFilter,
    selectedLocations, setSelectedLocations,
    toggleLocation, removeLocation, addCustomLocation,
    customLocation, setCustomLocation,
    fetchQuery, setFetchQuery,
    fetchQueries, setFetchQueries,
    fetching, setFetching,
    showAddForm, setShowAddForm,
    newJob, setNewJob,
    toast, setToast,
    testingEmail, setTestingEmail,
    selectedMail, setSelectedMail,
    selectedJobDetails, setSelectedJobDetails,
    profile, setProfile,
    savingProfile, setSavingProfile,
    syncingGithub,
    syncGithub,
    selectedJobs, setSelectedJobs,
    batchProgress, setBatchProgress,
    showTutorial,
    completeTutorial,
    batchState, setBatchState,
    activeJobs,
    paginatedJobs,
    currentPage, setCurrentPage,
    totalPages,
    itemsPerPage, setItemsPerPage,
    theme, setTheme,

    notify,
    apiFetch,
    hasProfileInfoChanges,
    hasAiSettingsChanges,
    originalProfile,
    loadJobs,
    loadProfile,
    toggleSelectJob,
    updateStatus,
    handleBatchSend,
    cancelBatch,
    handleProfileSave,
    handleResumeUpload,
    handleDelete,
    handleBatchDelete,
    handlePurgeSeniorJobs,
    getJobLevel,
    isSeniorJob,
    isJuniorJob,
    extractPackage,
    extractWorkMode,
    parseRoleDisplay,
    handleFetchJobs,
    handleStopFetchJobs,
    fetchingHR,
    setFetchingHR,
    handleScrapeHR,
    handleStopFetchHR,
    hrSearchMode, setHrSearchMode, hrSearchReport,
    addFetchQuery,
    removeFetchQuery,
    toggleFetchQuery,
    FRESHER_ROLE_PRESETS,
    exportToCSV,
    useApify,
    setUseApify,
    appliedViewType,
    setAppliedViewType,
    inboxReplies,
    inboxLoading,
    fetchInbox
  };
}


