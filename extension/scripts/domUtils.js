// DOM Utilities, Platform Detection, Messaging & Shared State
// Part of AI Job Copilot Chrome Extension

(() => {
  'use strict';

  console.log('[AI Job Copilot] domUtils.js v1.0.1 initialized (location bug resolved)');

  // ── Global Shared State & Accessors ──────────────────────────────────────────
  window.AiCopilotState = window.AiCopilotState || {
    cachedProfile: null,
    cachedBrainRules: [],
    sidebarOpen: false,
    isFormFillingActive: false,
    currentActiveStep: null,
    currentAtsScoreData: null
  };

  // Provide seamless global accessors for state variables
  if (!('cachedProfile' in window)) {
    Object.defineProperty(window, 'cachedProfile', {
      get: () => window.AiCopilotState.cachedProfile,
      set: (v) => { window.AiCopilotState.cachedProfile = v; },
      configurable: true
    });
  }
  if (!('cachedBrainRules' in window)) {
    Object.defineProperty(window, 'cachedBrainRules', {
      get: () => window.AiCopilotState.cachedBrainRules,
      set: (v) => { window.AiCopilotState.cachedBrainRules = v; },
      configurable: true
    });
  }
  if (!('sidebarOpen' in window)) {
    Object.defineProperty(window, 'sidebarOpen', {
      get: () => window.AiCopilotState.sidebarOpen,
      set: (v) => { window.AiCopilotState.sidebarOpen = v; },
      configurable: true
    });
  }
  if (!('isFormFillingActive' in window)) {
    Object.defineProperty(window, 'isFormFillingActive', {
      get: () => window.AiCopilotState.isFormFillingActive,
      set: (v) => { window.AiCopilotState.isFormFillingActive = v; },
      configurable: true
    });
  }
  if (!('currentActiveStep' in window)) {
    Object.defineProperty(window, 'currentActiveStep', {
      get: () => window.AiCopilotState.currentActiveStep,
      set: (v) => { window.AiCopilotState.currentActiveStep = v; },
      configurable: true
    });
  }
  if (!('currentAtsScoreData' in window)) {
    Object.defineProperty(window, 'currentAtsScoreData', {
      get: () => window.AiCopilotState.currentAtsScoreData,
      set: (v) => { window.AiCopilotState.currentAtsScoreData = v; },
      configurable: true
    });
  }

  // Restore saved sidebar width preference
  try {
    chrome.storage?.local?.get?.(['copilot_sidebar_width'], (res) => {
      if (res?.copilot_sidebar_width) {
        document.documentElement.style.setProperty('--ai-copilot-sidebar-width', `${res.copilot_sidebar_width}px`);
      }
    });
  } catch (_) {}


  // ── Safe Chrome Messaging ────────────────────────────────────────────────────────────────────────────
  function isExtensionValid() {
    try {
      return Boolean(typeof chrome !== 'undefined' && chrome?.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  // Wraps chrome.runtime.sendMessage so that if the extension is reloaded / invalidated
  // while the content script is still alive, calls degrade gracefully to null instead of
  // throwing "Uncaught Error: Extension context invalidated".
  function safeMsg(msg) {
    const epoch = window.__copilotAccountEpoch || 0;
    return new Promise((resolve) => {
      try {
        if (!isExtensionValid()) {
          resolve(null);
          return;
        }
        chrome.runtime.sendMessage(msg, (response) => {
          try {
            if (epoch !== (window.__copilotAccountEpoch || 0) || chrome?.runtime?.lastError) {
              // Swallow: context invalidated, message channel closed, etc.
              resolve(null);
            } else {
              resolve(response);
            }
          } catch (_) {
            resolve(null);
          }
        });
      } catch (e) {
        // sendMessage itself throws if context is already gone
        resolve(null);
      }
    });
  }

  // Cached profile and brain rules
  let cachedProfile = null;
  let cachedBrainRules = [];
  let sidebarOpen = false;

  // Restore saved sidebar width preference
  try {
    if (isExtensionValid()) {
      chrome.storage?.local?.get?.(['copilot_sidebar_width'], (res) => {
        try {
          if (res?.copilot_sidebar_width) {
            document.documentElement.style.setProperty('--ai-copilot-sidebar-width', `${res.copilot_sidebar_width}px`);
          }
        } catch (_) { }
      });
    }
  } catch (_) { }

  // Pre-load candidate profile immediately so checklists and autofill have data from frame 1
  try {
    safeMsg({ action: 'GET_PROFILE' }).then(res => {
      if (res?.success && res.profile) {
        cachedProfile = res.profile;
        if (typeof scheduleAudit === 'function') scheduleAudit(50, true);
        else if (window.scheduleAudit) window.scheduleAudit(50, true);
      }
    });
  } catch (_) { }

  // Helper: detect if current page is a Google Form
  function isGoogleForm() {
    const host = window.location.hostname.toLowerCase();
    const path = window.location.pathname.toLowerCase();
    return (host === 'docs.google.com' && path.includes('/forms/')) || host === 'forms.gle';
  }

  // Helper: compute the next nearest Monday (skip if today is Fri/Sat/Sun → use Monday after next)
  function getNextMondayDateObj() {
    const now = new Date();
    const day = now.getDay(); // 0=Sun,1=Mon,...6=Sat
    let daysUntilMonday = (8 - day) % 7;
    if (daysUntilMonday === 0) daysUntilMonday = 7; // if today is Monday, next Monday
    // If today is Friday(5), Saturday(6), or Sunday(0) → too soon, skip to Monday after next
    if (day === 0 || day === 5 || day === 6) {
      daysUntilMonday += 7;
    }
    return new Date(now.getTime() + daysUntilMonday * 24 * 60 * 60 * 1000);
  }

  function getNextMonday() {
    const target = getNextMondayDateObj();
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return `${months[target.getMonth()]} ${target.getDate()}, ${target.getFullYear()}`;
  }

  // Format next Monday matching the input field's expected format (MM/DD/YYYY, YYYY-MM-DD, DD/MM/YYYY)
  function getFormattedNextMonday(input) {
    const target = getNextMondayDateObj();
    const mm = String(target.getMonth() + 1).padStart(2, '0');
    const dd = String(target.getDate()).padStart(2, '0');
    const yyyy = String(target.getFullYear());

    if (!input) return `${mm}/${dd}/${yyyy}`;

    if (input.type === 'date') {
      return `${yyyy}-${mm}-${dd}`;
    }

    const placeholder = (input.placeholder || '').toLowerCase();
    const ariaLabel = (input.getAttribute('aria-label') || '').toLowerCase();
    const label = (getLabelText(input) || '').toLowerCase();
    const hints = `${placeholder} ${ariaLabel} ${label} ${(input.name || '')} ${(input.id || '')}`.toLowerCase();

    if (hints.includes('dd/mm/yyyy') || hints.includes('dd-mm-yyyy') || hints.includes('dd.mm.yyyy')) {
      return `${dd}/${mm}/${yyyy}`;
    }
    if (hints.includes('yyyy-mm-dd') || hints.includes('yyyy/mm/dd')) {
      return `${yyyy}-${mm}-${dd}`;
    }
    if (hints.includes('month') || hints.includes('mmmm')) {
      const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      return `${months[target.getMonth()]} ${target.getDate()}, ${target.getFullYear()}`;
    }

    // Default standard ATS date format (MM/DD/YYYY as seen on SuccessFactors)
    return `${mm}/${dd}/${yyyy}`;
  }

  // Helper: check if an element is a non-application modal (cookie banner, chat widget, search bar, etc.)
  function isNonApplicationModal(el) {
    if (!el) return true;
    if (el.closest('#ai-copilot-sidebar') || el.closest('#ai-copilot-dock-tab')) return true;

    // Check ID, class, role, and ARIA label for known non-application widgets
    const sig = `${el.id} ${el.className} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('role') || ''}`.toLowerCase();
    const badKeywords = [
      'cookie', 'consent', 'gdpr', 'privacy', 'onetrust', 'cc-window', 'c-bns', 'optanon',
      'intercom', 'crisp', 'drift', 'zendesk', 'messenger', 'chat-widget', 'hubspot',
      'search-modal', 'search-dialog', 'nav-modal', 'menu-modal', 'newsletter', 'subscribe',
      'feedback-modal', 'rollbar', 'sentry', 'survey', 'announcement', 'alert-dialog', 'toast'
    ];
    if (badKeywords.some(k => sig.includes(k))) return true;

    // Check innerText: if it is exclusively about cookies or privacy settings without application/resume signals
    const text = (el.innerText || '').slice(0, 300).toLowerCase();
    if ((text.includes('cookie') || text.includes('we use cookies')) && !text.includes('resume') && !text.includes('apply')) {
      return true;
    }

    return false;
  }

  // Helper: check if a container contains candidate application form signals
  function hasApplicationFormSignals(container) {
    if (!container) return false;
    // 1. File upload for resume / CV
    if (container.querySelector('input[type="file"], [data-automation-id*="upload" i], [class*="upload" i]')) return true;

    // 2. Candidate inputs
    const inputs = Array.from(container.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]), textarea, select'));
    if (inputs.length === 0) return false;

    return inputs.some(inp => {
      const ident = `${inp.name} ${inp.id} ${inp.placeholder} ${inp.getAttribute('aria-label')} ${getLabelText(inp)}`.toLowerCase();
      return ['first_name', 'firstname', 'last_name', 'lastname', 'full_name', 'email', 'phone', 'resume', 'cv', 'cover_letter', 'experience', 'salary', 'notice period', 'work authorization', 'legal right to work'].some(k => ident.includes(k));
    });
  }

  // 1. Detect active overlay application modal (LinkedIn Easy Apply, YC Reach Out, Greenhouse modal, etc.)
  function getActiveApplicationModal() {
    function isModalVisible(m) {
      if (!m) return false;
      const rect = m.getBoundingClientRect?.();
      if (rect && rect.width > 50 && rect.height > 50) return true;
      return isElementVisible(m);
    }

    // 1. LinkedIn Easy Apply Modal
    const linkedinModal = document.querySelector(
      '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], .jobs-easy-apply-content, .artdeco-modal:has(.jobs-easy-apply-content), .artdeco-modal:has([data-test-modal-id="easy-apply-modal"]), .artdeco-modal:has(.jobs-easy-apply-modal), .artdeco-modal:has(h2[id*="apply" i]), .artdeco-modal:has(h3[id*="apply" i]), .artdeco-modal[role="dialog"]'
    );
    if (linkedinModal && isModalVisible(linkedinModal) && hasApplicationFormSignals(linkedinModal)) return linkedinModal;

    // 2. YC / Work at a Startup Modal
    const ycModal = document.querySelector('[role="dialog"]:has(textarea), .modal:has(textarea), .modal-dialog:has(textarea)');
    if (ycModal && isModalVisible(ycModal) && !isNonApplicationModal(ycModal)) return ycModal;

    // 3. Generic ATS Application Modal (Strictly validated for candidate inputs, never cookie/chat popups)
    const generalModal = Array.from(document.querySelectorAll('[role="dialog"], .modal, .portal-modal, .dialog, .popup-modal'))
      .find(m => {
        if (isNonApplicationModal(m)) return false;
        if (!isModalVisible(m)) return false;
        return hasApplicationFormSignals(m);
      });
    if (generalModal) return generalModal;

    return null;
  }

  // 1. Universal ATS & Job Application Page Detector (Semantic Full-Page Understanding)
  function isJobPortal() {
    if (window.__ai_copilot_force_enabled) return true;
    if (window.__ai_copilot_is_job_portal !== undefined) return window.__ai_copilot_is_job_portal;

    const host = window.location.hostname.toLowerCase();
    const path = window.location.pathname.toLowerCase();
    const url = window.location.href.toLowerCase();
    const title = (document.title || '').toLowerCase();

    // 1. Explicit Blocklist for generic consumer, social, video, and webmail platforms
    const blockedHosts = [
      'youtube.com', 'youtu.be',
      'facebook.com', 'instagram.com', 'tiktok.com',
      'twitter.com', 'x.com',
      'reddit.com', 'netflix.com', 'twitch.tv', 'spotify.com', 'discord.com',
      'wikipedia.org', 'stackoverflow.com',
      'mail.google.com', 'outlook.live.com', 'outlook.office.com', 'web.whatsapp.com'
    ];
    if (blockedHosts.some(b => host === b || host.endsWith('.' + b))) {
      return false;
    }

    // Exclude our own dashboard web app so it does not clutter the user experience
    if (host.includes('ai-job-finder-alpha.vercel.app') || host.includes('aijobfinder')) {
      return false;
    }

    // Google Forms: activate if form content contains job/hiring keywords
    if (isGoogleForm()) {
      const bodyText = (document.body?.innerText || '').toLowerCase();
      const jobFormKeywords = [
        'full-stack', 'fullstack', 'engineer', 'developer', 'hiring', 'application',
        'resume', 'résumé', 'cv', 'linkedin', 'github', 'experience', 'compensation',
        'start date', 'full-time', 'full time', 'internship', 'role', 'position',
        'notice period', 'portfolio', 'salary', 'work', 'frontend', 'backend'
      ];
      const isJob = jobFormKeywords.some(kw => bodyText.includes(kw));
      if (isJob) window.__ai_copilot_is_job_portal = true;
      return isJob;
    }

    // For localhost / 127.0.0.1: only activate on test ATS beds (e.g. /test-ats.html or contains .wd-stepper)
    if (host === 'localhost' || host === '127.0.0.1') {
      return path.includes('test-ats') || url.includes('ats') || !!document.querySelector('.wd-stepper, #step-1-page');
    }

    // For major tech domains: only activate on their designated career portals
    if (host === 'google.com' || host.endsWith('.google.com')) {
      return host.startsWith('careers.') || path.includes('/careers') || path.includes('/about/careers');
    }
    if (host === 'amazon.com' || host.endsWith('.amazon.com')) {
      return host === 'amazon.jobs' || host.startsWith('jobs.') || path.includes('/jobs');
    }
    if (host === 'apple.com' || host.endsWith('.apple.com')) {
      return host.startsWith('jobs.') || path.includes('/careers');
    }
    if (host === 'microsoft.com' || host.endsWith('.microsoft.com')) {
      return host.startsWith('careers.') || path.includes('/careers');
    }
    if (host === 'github.com' || host.endsWith('.github.com')) {
      return path.includes('/about/careers');
    }

    // Y Combinator & Work at a Startup (Comprehensive support for all YC hiring properties)
    if (host === 'workatastartup.com' || host.endsWith('.workatastartup.com')) {
      window.__ai_copilot_is_job_portal = true;
      return true;
    }
    if (host === 'ycombinator.com' || host.endsWith('.ycombinator.com')) {
      if (host === 'news.ycombinator.com') {
        return path.includes('/jobs') || path.includes('/item') || /hiring/i.test(title);
      }
      const isYc = path.includes('/jobs') || path.includes('/companies') || path.includes('/apply') || path.includes('/cofounder') || host.startsWith('account.') || host.startsWith('bookface.');
      if (isYc) window.__ai_copilot_is_job_portal = true;
      return isYc;
    }

    // 2. Known Enterprise ATS & Job Application Platforms (Always match)
    const knownAtsDomains = [
      'workatastartup.com',
      'ycombinator.com',
      'workday', 'myworkdayjobs', 'myworkday',
      'greenhouse.io', 'grnh.se',
      'lever.co',
      'ashbyhq.com',
      'smartrecruiters.com',
      'bamboohr.com',
      'workable.com',
      'taleo.net',
      'oraclecloud.com',
      'icims.com',
      'jobvite.com',
      'successfactors',
      'applytojob.com',
      'breezy.hr',
      'recruitee.com',
      'ripplematch.com',
      'joinhandshake.com',
      'handshake.com',
      'otta.com',
      'wellfound.com',
      'remoteok.com',
      'weworkremotely.com',
      'ziprecruiter.com',
      'pinpointhq.com',
      'teamtailor.com',
      'phenom.com',
      'eightfold.ai',
      'personio',
      'rippling',
      'cornerstoneondemand',
      'jobylon',
      'careerplug'
    ];
    if (knownAtsDomains.some(d => host.includes(d))) {
      window.__ai_copilot_is_job_portal = true;
      return true;
    }

    // 2.5. Universal DOM ATS Footprints (Catches custom domains & white-labeled portals)
    const atsFootprints = [
      '[data-automation-id]', // Workday
      '#application_form', // Greenhouse
      'form.application-form', // Lever
      '.ashby-application-form', // Ashby
      '[data-test="job-application"]', // SmartRecruiters
      '#tluForm', // Taleo
      '.iCIMS_App', // iCIMS
      '.bamboo-form', // BambooHR
      '#apply-form', // Generic
      'form[action*="apply" i]' // Generic apply action
    ];
    if (atsFootprints.some(selector => document.querySelector(selector))) {
      window.__ai_copilot_is_job_portal = true;
      return true;
    }

    // Job boards: Match when on job view, search, feeds, or application pages
    if (host.includes('linkedin.com')) {
      return path.includes('/jobs') || path.includes('/job-apply') ||
        !!document.querySelector('.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], .jobs-easy-apply-content, button.jobs-apply-button, .jobs-search-results-list');
    }
    if (host.includes('indeed.com')) {
      return path.includes('/jobs') || path.includes('/viewjob') || path.includes('/apply') || path.includes('/m/');
    }
    if (host.includes('naukri.com')) {
      return true; // Naukri is dedicated exclusively to job discovery and applications
    }
    if (host.includes('glassdoor.com')) {
      return path.includes('/job') || path.includes('/apply');
    }

    // 3. Career Subdomains (Any company domain)
    if (/^(careers?|jobs?|talent|recruiting|apply|hire|work|join|vacancies)\./i.test(host)) {
      window.__ai_copilot_is_job_portal = true;
      return true;
    }

    // 4. Career URL Path Patterns (Supports standard and custom company portals)
    const jobKeywords = [
      'careers', 'career', 'jobs', 'job', 'openings', 'opening', 'positions', 'position',
      'postings', 'posting', 'apply', 'application', 'job-apply', 'candidate-portal',
      'applicant-portal', 'join-us', 'work-with-us', 'vacancies', 'vacancy', 'opportunities',
      'requisition', 'hire', 'p/'
    ];
    if (jobKeywords.some(kw => path.includes('/' + kw + '/') || path.endsWith('/' + kw) || path.includes('/' + kw))) {
      window.__ai_copilot_is_job_portal = true;
      return true;
    }

    // 5. Query Parameter Indicators
    if (/([?&])(gh_jid|jobid|job_id|lever-origin|ashby_jid|posting_id|postingid|requisition_id|job_posting_id)=/i.test(url)) {
      window.__ai_copilot_is_job_portal = true;
      return true;
    }

    // 6. Page Title Job Indicators
    if (/\b(job application|job opening|apply for|career opportunity|submit application|candidate application|careers?|jobs?|openings?|position|we are hiring|join our team)\b/i.test(title)) {
      window.__ai_copilot_is_job_portal = true;
      return true;
    }

    // 7. Universal Candidate Form Controls Detection in DOM (Works on ANY site)
    // Ignore our own profile editor when classifying an ordinary page after a manual open.
    const pageHas = selector => Array.from(document.querySelectorAll(selector)).some(el => !el.closest('#ai-copilot-sidebar'));
    const hasCvUpload = pageHas('input[type="file"][name*="resume" i], input[type="file"][id*="resume" i], input[type="file"][data-automation-id*="resume" i], input[type="file"][accept*="pdf" i], input[type="file"][name*="cv" i], input[type="file"][id*="cv" i]');
    const hasNameField = pageHas('input[name*="firstname" i], input[id*="firstname" i], input[name*="first_name" i], input[id*="first_name" i], input[data-automation-id*="firstname" i], input[name*="name" i], input[id*="name" i], input[autocomplete*="name" i]');
    const hasEmailField = pageHas('input[type="email"], input[name*="email" i], input[id*="email" i]');
    const hasPhoneField = pageHas('input[type="tel"], input[name*="phone" i], input[id*="phone" i]');

    if ((hasNameField && (hasEmailField || hasPhoneField)) || (hasCvUpload && (hasEmailField || hasNameField))) {
      window.__ai_copilot_is_job_portal = true;
      return true;
    }

    // 8. Universal Semantic Full-Page Reading (Read text across the entire page)
    try {
      const pageText = (document.body?.innerText || '').slice(0, 15000).toLowerCase();

      // Signals for role / job opening details
      const roleSignals = [
        'job description', 'about the role', 'responsibilities', 'qualifications',
        'requirements', "what you'll do", "who you are", 'what you bring',
        'benefits & perks', 'equal opportunity employer', 'employment type', 'salary range'
      ];
      const hasRoleContext = roleSignals.some(s => pageText.includes(s));

      // Signals for candidate application actions
      const applySignals = [
        'apply now', 'apply for this job', 'submit application', 'apply with linkedin',
        'apply with indeed', 'attach resume', 'upload resume', 'upload cv', 'personal details',
        'contact information', 'screening questions', 'work authorization', 'notice period',
        'salary expectations', 'cover letter', 'how did you hear about this role'
      ];
      const hasApplyAction = applySignals.some(s => pageText.includes(s));

      if (hasRoleContext && hasApplyAction) {
        window.__ai_copilot_is_job_portal = true;
        return true;
      }
    } catch (_) { }

    return false;
  }

  // 2. React / Vue / Workday Canvas Native Value Setter
  function setNativeValue(element, value) {
    if (!element) return;
    try {
      element.focus();
      const prototype = Object.getPrototypeOf(element);
      const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      if (prototypeValueSetter) {
        prototypeValueSetter.call(element, value);
      } else {
        element.value = value;
      }
    } catch (_) {
      element.value = value;
    }

    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));
    element.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    element.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  // 3. Helper to format phone for Workday / Indian ATS (Workday expects 10 digits without country code)
  function formatPhoneForWorkday(rawPhone) {
    if (!rawPhone) return '';
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) {
      return digits.slice(2);
    }
    if (digits.length === 11 && digits.startsWith('1')) {
      return digits.slice(1);
    }
    if (digits.length === 10) {
      return digits;
    }
    return digits || rawPhone;
  }

  // 4. Floating Toast Banner
  function showToast(message, type = 'success', duration = 4000) {
    const existing = document.querySelector('.ai-copilot-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = `ai-copilot-toast ${type}`;
    toast.innerHTML = `<span>⚡</span><span>${message}</span>`;
    document.body.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }

  // 5. Job Details Extractor from Page (Intelligent Multi-Strategy Detection)
  const JOB_PORTAL_BLACKLIST = [
    'firstoffer', 'first offer', 'firstoffer.online',
    'wellfound', 'angellist', 'angel list',
    'y combinator', 'work at a startup', 'yc',
    'linkedin', 'indeed', 'glassdoor',
    'naukri', 'naukri.com', 'foundit', 'monster',
    'cutshort', 'instahyre', 'hirist', 'shine', 'freshersworld',
    'hiringcafe', 'otta', 'built in', 'builtin',
    'internshala', 'unstop', 'cuvette', 'techfetch', 'dice',
    'ziprecruiter', 'google jobs', 'remoteok', 'weworkremotely',
    'jobicy', 'simplyhired', 'careerbuilder', 'join.com',
    'breezy', 'greenhouse', 'lever', 'workday', 'ashby',
    'smartrecruiters', 'workable', 'recruitee', 'jobvite', 'bamboohr',
    'applytojob', 'taleo', 'icims', 'myworkdayjobs'
  ];

  function extractDescriptionAndSkills() {
    let description = '';
    const skills = [];

    // 1. Collect skills from pills / badges / tags
    const skillPills = Array.from(document.querySelectorAll('.pill, .tag, .badge, [class*="pill" i], [class*="tag" i], [class*="badge" i], [class*="skill" i]'))
      .filter(p => !p.closest('#ai-copilot-sidebar') && !p.closest('#ai-copilot-dock-tab'))
      .map(p => p.textContent.trim())
      .filter(t => t.length >= 2 && t.length < 35 && !t.includes('\n') && !/apply|applied|save|share|report|login|sign/i.test(t));
    if (skillPills.length > 0) {
      skills.push(...Array.from(new Set(skillPills)));
    }

    // 2. Look for specialized JD containers
    const jdContainers = Array.from(document.querySelectorAll(
      '.job-details, .job-description, .post-body, .company-overview, ' +
      '[class*="job-details" i], [class*="jobDescription" i], [class*="job-description" i], ' +
      '[class*="description" i], [class*="opportunity" i], [class*="prose" i], article, main'
    )).filter(c => !c.closest('#ai-copilot-sidebar') && !c.closest('#ai-copilot-dock-tab'));

    if (jdContainers.length > 0) {
      const sorted = jdContainers.sort((a, b) => (b.innerText?.length || 0) - (a.innerText?.length || 0));
      description = sorted[0].innerText || '';
    }

    // 3. Look for explicit headings ("ABOUT THE OPPORTUNITY", "REQUIRED SKILLS", etc.)
    const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, [class*="heading" i], [class*="title" i]'))
      .filter(h => !h.closest('#ai-copilot-sidebar') && !h.closest('#ai-copilot-dock-tab'));

    const structuredSections = [];
    for (const h of headings) {
      const hText = h.textContent?.trim();
      if (!hText) continue;
      if (/about the opportunity|required skills|skills required|key skills|requirements|responsibilities|qualifications|about the role|what you'll do|what you will do|about the company/i.test(hText)) {
        let sibling = h.nextElementSibling;
        let secContent = '';
        while (sibling && !/^H[1-4]$/i.test(sibling.tagName) && !sibling.querySelector('h1, h2, h3, h4')) {
          secContent += (sibling.innerText || sibling.textContent || '') + '\n';
          sibling = sibling.nextElementSibling;
        }
        if (secContent.trim()) {
          structuredSections.push(`${hText.toUpperCase()}:\n${secContent.trim()}`);
        }
      }
    }

    if (structuredSections.length > 0) {
      description = structuredSections.join('\n\n') + '\n\n' + (description.length > 2500 ? description.slice(0, 2500) : description);
    }

    if (!description || description.length < 50) {
      const page = document.body?.cloneNode(true);
      page?.querySelectorAll('#ai-copilot-sidebar, #ai-copilot-dock-tab, script, style, noscript').forEach(el => el.remove());
      description = (page?.innerText || page?.textContent || '').slice(0, 2500);
    }

    if (skills.length > 0) {
      description += '\n\nKey Skills & Technologies: ' + Array.from(new Set(skills)).slice(0, 20).join(', ');
    }

    return { description: description.trim(), skills };
  }


  const normalizeJobText = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  function validJobName(value, company = false) {
    const text = normalizeJobText(value);
    if (text.length < 2 || text.length > (company ? 120 : 180)) return false;
    if (/^(?:apply(?: now| here| for this job)?|application(?: form)?|jobs?(?: search| details| openings?| opportunities)?|careers?(?: home| page)?|open (?:roles|positions)|current openings|opportunities|welcome|home|company|unknown(?: company)?|target (?:role|company)|job title|role|hiring company|join (?:us|our team)|sign in|log in|contact us|about us|logo|search(?: jobs)?|submit application|personal (?:information|details)|work experience|education|resume|cover letter)$/i.test(text)) return false;
    return !company || !JOB_PORTAL_BLACKLIST.some(portal => text.toLowerCase() === portal.toLowerCase());
  }

  // Resolve a posting from employer metadata or posting-specific fields, never a hostname or arbitrary header.
  function detectJobIdentity() {
    const outsideUi = el => !el.closest('#ai-copilot-sidebar, #ai-copilot-dock-tab');
    const available = el => outsideUi(el) && !el.closest('[hidden], [aria-hidden="true"]')
      && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
    const read = (root, selectors, company = false) => {
      const values = Array.from(root.querySelectorAll(selectors)).filter(available)
        .map(el => normalizeJobText(el.getAttribute('content') || el.getAttribute('data-company') || el.textContent))
        .filter(value => validJobName(value, company));
      const unique = [...new Set(values)];
      return unique.length === 1 ? unique[0] : '';
    };
    const roleSelectors = '[itemprop="title"], [data-automation-id="jobPostingHeader"], h2[data-automation-id="jobTitle"], .posting-headline h2, .app-title, .job-title, .job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, .top-card-layout__title, .jobsearch-JobInfoHeader-title, .jd-header-title, [class*="jd-header-title"], .ashby-job-posting-heading h1';
    const companySelectors = '[itemprop="hiringOrganization"] [itemprop="name"], [data-company], [data-company-name="true"], [data-automation-id="companyName"], .company-name, .job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, .jobsearch-JobInfoHeader-companyName, [class*="jd-header-comp-name"]';
    // LinkedIn's selected detail pane must take precedence over cards in the search list.
    const pane = document.querySelector('.jobs-search__job-details--container, .jobs-search__job-details, .job-view-layout, .jobs-details');
    const root = pane || document;
    let domRole = read(root, roleSelectors);
    let domCompany = read(root, companySelectors, true);
    const postingRoot = document.querySelector('.posting-headline, #header, .ashby-job-posting-heading, [data-automation-id="jobPostingHeader"]');
    if (!domCompany && postingRoot) {
      const logos = Array.from(postingRoot.querySelectorAll('img[alt]')).map(el => normalizeJobText(el.alt).replace(/\s+logo$/i, '')).filter(name => validJobName(name, true));
      if (new Set(logos).size === 1) domCompany = logos[0];
    }
    if (!domRole && domCompany) domRole = read(root, 'main h1, #header h1, .ashby-job-posting-heading h1');
    // Explicit framework job records carry the same employer/title association as JobPosting metadata.
    try {
      const props = JSON.parse(document.getElementById('__NEXT_DATA__')?.textContent || '{}').props?.pageProps;
      const data = props?.job || props?.jobData || props?.opening;
      const company = normalizeJobText(data?.company_name || (typeof data?.company === 'string' ? data.company : data?.company?.name));
      const role = normalizeJobText(data?.title || data?.role);
      if (!domCompany && !domRole && validJobName(company, true) && validJobName(role)) {
        return { company, role, node: data, source: 'Job posting data' };
      }
    } catch { /* Invalid framework data is ignored. */ }
    const postings = [];
    const visit = node => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(visit); return; }
      const types = [].concat(node['@type'] || []);
      if (types.some(type => /(?:^|\/)JobPosting$/.test(type))) {
        const org = node.hiringOrganization;
        const company = normalizeJobText(typeof org === 'string' ? org : org?.name || org?.legalName);
        const role = normalizeJobText(node.title);
        if (validJobName(company, true) && validJobName(role)) postings.push({ company, role, node });
      }
      Object.values(node).forEach(value => { if (value && typeof value === 'object') visit(value); });
    };
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try { visit(JSON.parse(script.textContent)); } catch { /* Ignore malformed publisher metadata. */ }
    }
    const canonicalUrl = value => {
      try {
        const url = new URL(value, location.href);
        return url.origin + url.pathname.replace(/\/$/, '') + (url.searchParams.get('currentJobId') || url.searchParams.get('gh_jid') || url.searchParams.get('jobId') || '');
      } catch { return ''; }
    };
    let candidates = postings;
    if (domRole) candidates = candidates.filter(post => post.role.toLowerCase() === domRole.toLowerCase());
    if (domCompany) candidates = candidates.filter(post => post.company.toLowerCase() === domCompany.toLowerCase());
    const linked = candidates.filter(post => typeof post.node.url === 'string' && canonicalUrl(post.node.url) === canonicalUrl(location.href));
    if (linked.length) candidates = linked;
    const pairs = new Map(candidates.map(post => [post.company.toLowerCase() + '|' + post.role.toLowerCase(), post]));
    if (pairs.size === 1 && (postings.length === 1 || domRole || linked.length)) {
      return { ...pairs.values().next().value, source: 'Job posting metadata' };
    }
    if (domRole || domCompany) return { company: domCompany, role: domRole, source: 'Job posting fields' };
    // A title must explicitly associate the role and employer. "Jobs | Brand" is insufficient.
    const title = normalizeJobText(document.title).replace(/\s+[|–—]\s+.*$/, '');
    const explicit = title.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
    if (explicit && validJobName(explicit[1]) && validJobName(explicit[2], true)) {
      return { role: explicit[1], company: explicit[2], source: 'Role and employer in page title' };
    }
    return { company: '', role: '', source: postings.length > 1 ? 'Several postings found. Open a specific job.' : 'Company or role could not be identified.' };
  }

  let lastIdentityKey = '';
  let jobCorrections = { key: '', company: '', role: '' };
  function extractJobDetails() {
    const detected = detectJobIdentity();
    const key = location.href + '|' + detected.company + '|' + detected.role;
    if (jobCorrections.key !== key) jobCorrections = { key, company: '', role: '' };
    const company = jobCorrections.company || detected.company || '';
    const role = jobCorrections.role || detected.role || '';
    const node = detected.node;
    const content = document.createElement('div');
    content.innerHTML = typeof node?.description === 'string' ? node.description : '';
    let description = content.textContent.trim();
    const postingDescription = document.querySelector('[itemprop="description"], [data-automation-id="jobPostingDescription"], #jobDescriptionText, #job-details, .jobs-description__content, .job-description, #content');
    if (!description && postingDescription) description = postingDescription.textContent.trim();
    if (!description) description = extractDescriptionAndSkills().description;
    const contact = normalizeJobText(node?.hiringOrganization?.email || node?.apply_email);
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) ? contact : '';
    const complete = validJobName(company, true) && validJobName(role);
    const result = { company, role, description, location: normalizeJobText(node?.jobLocation?.address?.addressLocality),
      email, identityKey: key + '|' + company + '|' + role, identityComplete: complete,
      source: jobCorrections.company || jobCorrections.role ? 'Your corrections for this job' : detected.source };
    if (lastIdentityKey && lastIdentityKey !== result.identityKey) {
      queueMicrotask(() => window.dispatchEvent(new Event('copilot-job-changed')));
    }
    lastIdentityKey = result.identityKey;
    const status = document.getElementById('ai-job-identity-status');
    if (status) {
      for (const field of ['company', 'role']) {
        const input = document.getElementById('ai-job-' + field);
        if (input && document.activeElement !== input) input.value = result[field];
      }
      status.textContent = complete ? result.source : result.source + ' Enter the missing details before generating.';
    }
    return result;
  }
  window.correctJobIdentity = (field, value) => {
    if (!['company', 'role'].includes(field)) return;
    extractJobDetails();
    jobCorrections[field] = normalizeJobText(value);
    window.dispatchEvent(new Event('copilot-job-changed'));
  };
  window.requireJobIdentity = job => {
    if (job.identityComplete !== false && validJobName(job.company, true) && validJobName(job.role)) return true;
    showToast('Confirm the company and role in Job details before generating or sending.', 'error');
    document.getElementById(!validJobName(job.company, true) ? 'ai-job-company' : 'ai-job-role')?.focus();
    return false;
  };

  function matches(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.some(kw => lower.includes(kw.toLowerCase()));
  }

  function matchesExactWord(text, word) {
    const regex = new RegExp(`\b${word}\b`, 'i');
    return regex.test(text);
  }

  function getRadioQuestionContainer(radio) {
    if (!radio) return null;
    let curr = radio.parentElement;
    while (curr && curr !== document.body) {
      if (curr.classList && (curr.classList.contains('wd-radio-label') || curr.classList.contains('wd-radio-group') || curr.classList.contains('radio-group') || curr.classList.contains('options') || curr.classList.contains('choices'))) {
        curr = curr.parentElement;
        continue;
      }
      const hasQuestionLabel = curr.querySelector('legend, .wd-label, label:not(.wd-radio-label):not([class*="radio"]), [data-automation-id*="label" i], [class*="label"]:not([class*="radio"]), [class*="title" i], [class*="question" i]');
      const isFieldGroup = curr.matches('fieldset, [role="radiogroup"], .wd-form-group, .form-group, [class*="form-group" i], [data-automation-id*="formField" i], [data-automation-id*="group" i]');
      if (isFieldGroup || hasQuestionLabel) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return radio.closest('fieldset, [role="radiogroup"], .wd-form-group, .form-group, [class*="form-group" i]') || radio.parentElement?.parentElement || radio.parentElement;
  }

  function getLabelText(element) {
    try {
      if (!element) return '';

      // 1. Google Forms & modern card-based forms: inspect question card header first
      const gfBlock = element.closest('.Qr7Oae, [role="listitem"], .freebirdFormviewerComponentsQuestionBaseRoot, .freebirdFormviewerViewNumberedItemContainer');
      if (gfBlock) {
        const heading = gfBlock.querySelector('.M7eMe, [role="heading"], .freebirdFormviewerComponentsQuestionBaseTitle, .c2gUWb, .HoL3Ez');
        if (heading && heading.textContent.trim()) {
          return heading.textContent.replace(/\s*\*+\s*$/, '').trim();
        }
      }

      // 1.5 Explicit ID-based label for React portals
      if (element.id) {
        try {
          const explicitLabel = document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
          if (explicitLabel) {
            const inner = explicitLabel.querySelector('.application-label, [class*="label" i], .text, legend');
            const target = inner && inner !== element && !inner.contains(element) ? inner : explicitLabel;
            const clone = target.cloneNode(true);
            clone.querySelectorAll('input, select, textarea, button, script, style, [class*="dropdown" i]').forEach(n => n.remove());
            const txt = clone.textContent.trim();
            if (txt) {
              const res = txt.replace(/[\s\*\:\?✱•★]+$/, '').trim();
              if (res) return res;
            }
          }
        } catch (_) {}
      }

      // 2. Explicit HTML labels
      if (element.labels && element.labels.length > 0) {
        const lbl = element.labels[0];
        const inner = lbl.querySelector('.application-label, [class*="label" i], .text, legend');
        if (inner && inner !== element && !inner.contains(element)) {
          const txt = inner.textContent.trim();
          if (txt) return txt.replace(/[\s\*\:\?✱•★]+$/, '').trim();
        }
        const clone = lbl.cloneNode(true);
        clone.querySelectorAll('input, select, textarea, button, script, style, [class*="dropdown" i]').forEach(n => n.remove());
        const txt = clone.textContent.trim();
        if (txt) {
          const res = txt.replace(/[\s\*\:\?✱•★]+$/, '').trim();
          if (res) return res;
        }
      }
      const parentLabel = element.closest('label');
      if (parentLabel) {
        const inner = parentLabel.querySelector('.application-label, [class*="label" i], .text, legend');
        if (inner && inner !== element && !inner.contains(element)) {
          const txt = inner.textContent.trim();
          if (txt) return txt.replace(/[\s\*\:\?✱•★]+$/, '').trim();
        }
        const clone = parentLabel.cloneNode(true);
        clone.querySelectorAll('input, select, textarea, button, script, style, [class*="dropdown" i]').forEach(n => n.remove());
        const txt = clone.textContent.trim();
        if (txt) {
          const res = txt.replace(/[\s\*\:\?✱•★]+$/, '').trim();
          if (res) return res;
        }
      }

      // 3. ARIA labelledby reference lookup
      const labelledBy = element.getAttribute('aria-labelledby');
      if (labelledBy) {
        const labelEl = document.getElementById(labelledBy.split(' ')[0]);
        if (labelEl && labelEl.textContent.trim()) {
          return labelEl.textContent.replace(/[\s\*\:\?✱•★]+$/, '').trim();
        }
      }

      // 4. aria-label fallback (if it's not generic)
      const ariaLabel = element.getAttribute('aria-label');
      if (ariaLabel && !['your answer', 'answer', 'text', 'input', 'textarea'].includes(ariaLabel.toLowerCase().trim())) {
        return ariaLabel.replace(/[\s\*\:\?✱•★]+$/, '').trim();
      }

      // 5. Preceding sibling element (skipping our injected buttons or wrappers)
      let prev = element.previousElementSibling;
      while (prev && (prev.classList?.contains('ai-copilot-field-btn') || prev.id?.startsWith('ai-copilot') || prev.tagName === 'BUTTON')) {
        prev = prev.previousElementSibling;
      }
      if (prev) {
        const txt = prev.textContent.trim();
        if (txt.length > 1 && txt.length < 600 && !prev.querySelector('input, select, textarea')) {
          return txt.replace(/[\s\*\:\?✱•★]+$/, '').trim();
        }
      }

      // 6. Check table row structures (SAP SuccessFactors, Taleo, Oracle ATS)
      const tr = element.closest('tr');
      if (tr) {
        const th = tr.querySelector('th, td.label, td[class*="label" i], td[class*="title" i], td:first-child');
        if (th && th !== element.closest('td')) {
          const txt = th.textContent.trim();
          if (txt.length > 1 && txt.length < 600) return txt.replace(/[\s\*\:\?✱•★]+$/, '').trim();
        }
      }

      // 7. Robust Container & Ancestor Lookup (Workday, Greenhouse, Lever, Ashby, Pinpoint, custom company portals)
      let curr = element.parentElement;
      while (curr && curr !== document.body && curr !== document.documentElement) {
        const candidateLabel = curr.querySelector(
          '.application-label, label, .label, [class*="label" i], [class*="title" i], [class*="question" i], [class*="prompt" i], [data-automation-id*="label"], dt, th, h1, h2, h3, h4, h5, h6, legend, p.font-semibold, p.font-bold'
        );
        if (candidateLabel && candidateLabel !== element && !candidateLabel.contains(element)) {
          const txt = candidateLabel.textContent.trim();
          if (txt.length > 1 && txt.length < 600) {
            return txt.replace(/[\s\*\:\?✱•★]+$/, '').trim();
          }
        }
        curr = curr.parentElement;
      }

      // 8. Card text line scan: look for question sentence ending with '?' or prompt phrases
      const card = element.closest('.Qr7Oae, [role="listitem"], fieldset, [class*="card" i], [class*="group" i], [class*="question" i]') || element.parentElement?.parentElement;
      if (card) {
        const lines = (card.innerText || '').split('\n').map(l => l.trim()).filter(Boolean);
        const qLine = lines.find(l => 
          (l.includes('?') || /^(what|which|describe|explain|how|why|do you|tell us|give one)\b/i.test(l)) &&
          !l.toLowerCase().includes('words minimum') &&
          !l.toLowerCase().includes('characters minimum') &&
          l.length > 5 && l.length < 600
        );
        if (qLine) return qLine.replace(/\s*\*+\s*$/, '').trim();
      }
    } catch (_) { }
    return '';
  }

  // Check if form element is currently visible on active page / step
  function isElementVisible(el) {
    if (!el) return false;
    if (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.style.opacity === '0')) {
      const parent = el.parentElement;
      if (parent && (parent.offsetParent !== null || parent.offsetWidth > 0)) {
        return true;
      }
    }
    if (el.closest('[style*="display: none"], [style*="display:none"]')) {
      if (el.tagName === 'SELECT') {
        const wrapper = el.closest('.sapMSelect, .ui-selectmenu, .custom-select, .form-group, td, tr, div');
        if (wrapper && (wrapper.offsetParent !== null || wrapper.offsetWidth > 0)) {
          return true;
        }
      }
      return false;
    }
    const rect = el.getBoundingClientRect?.();
    if (rect && (rect.width > 0 || rect.height > 0)) {
      return true;
    }
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
    }
    if (el.type === 'file') {
      const p = el.parentElement;
      return !p || p.offsetParent !== null || p.offsetWidth > 0;
    }
    return el.offsetParent !== null || el.offsetWidth > 0;
  }

  // Deep query selector that penetrates shadow DOMs (Useful for Web Components)
  window.querySelectorAllDeep = function(selector, root = document) {
    const elements = Array.from(root.querySelectorAll(selector));
    const shadowHosts = Array.from(root.querySelectorAll('*')).filter(el => el.shadowRoot);
    shadowHosts.forEach(host => {
      elements.push(...window.querySelectorAllDeep(selector, host.shadowRoot));
    });
    return elements;
  };

  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  window.sleep = sleep;

  function setNativeChar(element, value) {
    if (!element) return;
    try {
      const prototype = Object.getPrototypeOf(element);
      const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      if (prototypeValueSetter) {
        prototypeValueSetter.call(element, value);
      } else {
        element.value = value;
      }
    } catch (_) {
      element.value = value;
    }
    element.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  }

  // Set full native value on input or textarea with proper framework events and error clearing
  function setNativeValue(element, value) {
    if (!element) return;
    const str = String(value ?? '');
    try {
      const prototype = Object.getPrototypeOf(element);
      const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      if (prototypeValueSetter) {
        prototypeValueSetter.call(element, str);
      } else {
        element.value = str;
      }
    } catch (_) {
      element.value = str;
    }
    element.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    element.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    element.dispatchEvent(new Event('blur', { bubbles: true }));

    // Clear validation error if present (Google Forms, Workday, Greenhouse)
    try {
      const container = element.closest('.Qr7Oae, [role="listitem"], .form-group, .field');
      if (container) {
        const errorEl = container.querySelector('[role="alert"], .dDABCe, .RHiLvd, .error, .invalid-feedback');
        if (errorEl) errorEl.style.display = 'none';
      }
    } catch (_) { }
  }

  // 8. Detect Validation Errors on Page
  function detectPageErrors() {
    const errorSelectors = [
      '[data-automation-id="errorMessage"]',
      '.error',
      '.alert-danger',
      '[role="alert"]',
      '[class*="error-message" i]',
      '[class*="inputError" i]',
      '[aria-invalid="true"]'
    ];

    const errors = [];
    document.querySelectorAll(errorSelectors.join(',')).forEach(el => {
      if (el.closest('#ai-copilot-sidebar') || el.closest('#ai-copilot-dock-tab')) return;
      const text = el.textContent.trim();
      if (!text || text.length < 4 || errors.includes(text)) return;

      const lower = text.toLowerCase();
      // Ignore positive / progress notifications (e.g. file upload success alerts)
      if (
        lower.includes('successfully') ||
        lower.includes('uploading') ||
        lower.includes('in progress') ||
        lower.includes('saved') ||
        lower.includes('complete') ||
        lower.includes('success')
      ) {
        return;
      }

      errors.push(text);
    });

    return errors;
  }

  function getCleanFieldLabel(inp, fullText = false) {
    // 0. YC Work at a Startup & Startup Outreach Textarea
    if (inp.tagName === 'TEXTAREA') {
      const ph = (inp.placeholder || '').toLowerCase();
      const parentCard = inp.closest('.modal, [role="dialog"], [class*="modal" i], div:has(> textarea)') || inp.parentElement;
      const cardText = (parentCard?.textContent || '').toLowerCase();
      if (
        ph.includes('hi! my name is') ||
        ph.includes('what i\'m looking for') ||
        ph.includes('what im looking for') ||
        ph.includes('little bit about me') ||
        cardText.includes('reach out to the team') ||
        cardText.includes('start a conversation') ||
        cardText.includes('share something about you') ||
        cardText.includes('notes to founders') ||
        cardText.includes('note to founders') ||
        cardText.includes('why are you a good fit')
      ) {
        return 'Founder Outreach Note';
      }
    }

    if (inp.type === 'checkbox') {
      const container = inp.closest('.form-group, fieldset, [data-automation-id*="group" i], [class*="group" i], label, div');
      const text = ((getLabelText(inp) || '') + ' ' + (container?.textContent || '') + ' ' + (inp.name || '') + ' ' + (inp.id || '')).toLowerCase();
      if (text.includes('relocat') || text.includes('location preference') || text.includes('open to relocating') || text.includes('update your profile so companies')) {
        return 'Willing to Relocate (Update Profile)';
      }
      if (text.includes('term') || text.includes('condition') || text.includes('privacy') || text.includes('policy')) {
        return 'Terms & Conditions (Consent)';
      }
      if (text.includes('certif') || text.includes('accura') || text.includes('truthful') || text.includes('declaration')) {
        return 'Certification of Accuracy';
      }
      if (text.includes('acknowledg') || text.includes('consent') || text.includes('agree')) {
        return 'Acknowledgment & Consent';
      }
      if (text.includes('process') && (text.includes('personal') || text.includes('information') || text.includes('future') || text.includes('opportunities'))) {
        return 'Data Processing & Opportunities Consent';
      }
    }

    if (inp.type === 'file') {
      return (inp.files && inp.files.length > 0) ? `Resume / CV (${inp.files[0].name})` : 'Resume / CV Attachment';
    }

    if (inp.type === 'radio') {
      const container = getRadioQuestionContainer(inp);
      const qText = container?.querySelector('legend, .wd-label, label:not(.wd-radio-label), .label, [data-automation-id*="label" i], h3, h4, h5, p, span')?.textContent || container?.textContent || '';
      const lower = qText.toLowerCase();
      if (lower.includes('authorized to work') || lower.includes('authorization') || lower.includes('legal right')) return 'Work Authorization';
      if (lower.includes('sponsorship') || lower.includes('require visa')) return 'Visa Sponsorship';
      if (lower.includes('previously worked') || lower.includes('former employee') || lower.includes('have you worked') || lower.includes('currently employed')) return 'Previous Employment';
      if (lower.includes('relative') || lower.includes('family')) return 'Relatives at Company';
      if (lower.includes('conflict of interest')) return 'Conflict of Interest';
      if (lower.includes('government') || lower.includes('public official')) return 'Government Official';
      if (lower.includes('18 year') || lower.includes('legal age') || lower.includes('at least 18')) return 'Age Requirement (18+)';
      if (lower.includes('background check') || lower.includes('drug screen')) return 'Background Check Consent';
      if (lower.includes('relocate') || lower.includes('relocation')) return 'Willing to Relocate';

      // Fallback for radio questions (never return bare "Yes" or "No")
      let cleanedQ = qText.replace(/[\*\:\?]/g, '').replace(/\(required[^\)]*\)/gi, '').trim();
      cleanedQ = cleanedQ.replace(/\b(yes|no)\b/gi, '').trim();
      if (cleanedQ.length > 3) {
        return fullText ? cleanedQ : cleanedQ.slice(0, 32);
      }
      return 'Questionnaire Option';
    }

    // In-Person / Location Custom Question Input
    if (inp.tagName === 'INPUT' && inp.type !== 'checkbox' && inp.type !== 'radio' && inp.type !== 'file') {
      const qContext = ((getLabelText(inp) || '') + ' ' + (inp.previousElementSibling?.textContent || '') + ' ' + (inp.parentElement?.textContent || '')).toLowerCase();
      if (qContext.includes('join us in person') || qContext.includes('in person in') || qContext.includes('work from office') || qContext.includes('able to join us')) {
        return 'In-Person / Office Availability';
      }
    }

    let raw = getLabelText(inp) || inp.placeholder || inp.name || inp.getAttribute('data-automation-id') || inp.id;
    if (!raw) return 'Application Field';

    // Strip bracket notation e.g. application[first_name] -> first_name, and nested application_form[application][first_name] -> first_name
    raw = raw.replace(/^(?:application_form|application|candidate|job_application|applicant)(?:\[[^\]]+\])*\[([^\]]+)\]$/i, '$1');
    // Strip prefixes like application_form_application_
    raw = raw.replace(/^(?:application_form_application_|application_|candidate_|job_application_|applicant_)/i, '');

    let cleaned = raw
      .replace(/[\*\:\?✱•★]/g, '')
      .replace(/\(required[^\)]*\)/gi, '')
      .replace(/\(optional\)/gi, '')
      .replace(/\bsection\b/gi, '')
      .replace(/legalnamesection_/gi, '')
      .replace(/addresssection_/gi, '')
      .replace(/phone-device-type/gi, 'Phone Device Type')
      .replace(/phone-number/gi, 'Phone Number')
      .replace(/fathername/gi, "Father's Name")
      .replace(/firstname/gi, "First Name")
      .replace(/lastname/gi, "Last Name")
      .replace(/^(?:town)$/i, 'City')
      .replace(/^(?:postcode|postalcode|post_code)$/i, 'Postal Code')
      .replace(/^(?:summary|personal_summary|professional_summary)$/i, 'Professional Summary')
      .replace(/education_school|eduschool/gi, 'School / University')
      .replace(/education_degree|edudegree/gi, 'Degree')
      .replace(/education_fieldOfStudy|edufield/gi, 'Field of Study / Major')
      .replace(/education_endYear|eduendyear/gi, 'Graduation Year')
      .replace(/skills-pill-input|skill_entry/gi, 'Key Technical Skills')
      .replace(/applicantSkills/gi, 'Key Technical Skills')
      .replace(/workhistory_company/gi, 'Company / Employer')
      .replace(/workhistory_title/gi, 'Job Title')
      .replace(/workhistory_location/gi, 'Job Location')
      .replace(/workhistory_startDate/gi, 'Job Start Date')
      .replace(/workhistory_endDate/gi, 'Job End Date')
      .replace(/workhistory_description/gi, 'Job Description')
      .replace(/termsconsent|termsandconditions/gi, 'Terms & Privacy Consent')
      .replace(/certifyaccuracy/gi, 'Certify Accuracy')
      .replace(/workhistory_iscurrent|currentlyemployed/gi, 'Currently Employed in Role')
      .replace(/totalexperience/gi, 'Total Years of Experience')
      .replace(/desiredsalary/gi, 'Desired Salary')
      .replace(/willingtorelocate/gi, 'Willing to Relocate')
      .replace(/eeo_gender/gi, 'Gender (EEO)')
      .replace(/eeo_veteran/gi, 'Veteran Status (EEO)')
      .replace(/eeo_disability/gi, 'Disability Status (EEO)')
      .replace(/eeo_race/gi, 'Race / Ethnicity (EEO)')
      .replace(/smsconsent/gi, 'SMS Alerts Consent')
      .replace(/electronicsignature/gi, 'Electronic Signature')
      .replace(/signaturedate/gi, 'Date of Signature')
      .replace(/single-line-text-form-component-formElement-urn-li-jobs-applyformcommon-easyApplyFormElement-[^\s]+-phoneNumber-country-code/gi, 'Phone Country Code')
      .replace(/single-line-text-form-component-formElement-urn-li-jobs-applyformcommon-easyApplyFormElement-[^\s]+-phoneNumber/gi, 'Mobile Phone Number')
      .replace(/single-line-text-form-component-formElement-urn-li-jobs-applyformcommon-easyApplyFormElement-[^\s]+-city/gi, 'City')
      .replace(/single-line-text-form-component-formElement-urn-li-jobs-applyformcommon-easyApplyFormElement-[^\s]+-emailAddress/gi, 'Email Address')
      .replace(/single-line-text-form-component-formElement-urn-li-jobs-applyformcommon-easyApplyFormElement-[^\s]+-firstName/gi, 'First Name')
      .replace(/single-line-text-form-component-formElement-urn-li-jobs-applyformcommon-easyApplyFormElement-[^\s]+-lastName/gi, 'Last Name')
      .replace(/phoneNumber-country-code|country-code|countrycode/gi, 'Phone Country Code')
      .replace(/phoneNumber|phonenumber/gi, 'Mobile Phone Number')
      .replace(/emailAddress|emailaddress/gi, 'Email Address')
      .replace(/_/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .trim();

    const expMatch = cleaned.match(/how many years of(?: work)? experience do you have with\s+([^?]+)/i);
    if (expMatch) {
      return `Years of Experience (${expMatch[1].trim()})`;
    }

    if (cleaned.length > 40) return fullText ? cleaned : cleaned.slice(0, 40).trim();

    // Capitalize words nicely
    return cleaned.replace(/\b\w/g, c => c.toUpperCase());
  }


  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function getElementFieldConstraints(el) {
    const res = { maxLength: null, minWords: null, minChars: null };
    if (!el) return res;

    // 1. Max Length from attributes
    const attrMax = el.getAttribute('maxlength') || el.getAttribute('data-max-length') || el.getAttribute('data-limit') || el.getAttribute('max-length');
    if (attrMax) {
      const parsed = parseInt(attrMax, 10);
      if (!isNaN(parsed) && parsed > 0 && parsed < 50000) res.maxLength = parsed;
    }
    if (!res.maxLength && el.maxLength && typeof el.maxLength === 'number' && el.maxLength > 0 && el.maxLength < 50000) {
      res.maxLength = el.maxLength;
    }

    // 2. Min Length / Words from attributes
    const attrMin = el.getAttribute('minlength') || el.getAttribute('data-min-length') || el.getAttribute('data-min-words');
    if (attrMin) {
      const parsed = parseInt(attrMin, 10);
      if (!isNaN(parsed) && parsed > 0 && parsed < 5000) {
        if (el.getAttribute('data-min-words') || attrMin.toLowerCase().includes('word')) {
          res.minWords = parsed;
        } else {
          res.minChars = parsed;
        }
      }
    }

    // 3. Scan container & surrounding label text for limits
    try {
      const container = el.closest('.Qr7Oae, [role="listitem"], .form-group, .field, [class*="question" i], [class*="form-item" i], [class*="card" i], [class*="row" i], fieldset, form') || el.parentElement?.parentElement || el.parentElement;
      if (container) {
        const text = container.textContent || '';

        // Max limit pattern in text
        if (!res.maxLength) {
          const matchMax = text.match(/(?:max|maximum|limit(?:\s+of)?)\s*[:]?\s*(\d{2,4})\s*(?:char|character|word)/i);
          if (matchMax && matchMax[1]) {
            const num = parseInt(matchMax[1], 10);
            if (!isNaN(num) && num > 20 && num < 5000) {
              res.maxLength = text.toLowerCase().includes('word') ? num * 6 : num;
            }
          }
        }

        // Min word/char patterns in text
        // E.g. "43 / 50 words minimum", "50 words minimum", "at least 50 words", "must be at least 50 words", "minimum of 50 words"
        const minPatterns = [
          /\b(\d{1,4})\s*\/\s*(\d{1,4})\s*(?:words?|chars?|characters?)\s*minimum/i,
          /\b(\d{2,4})\s*(?:words?|chars?|characters?)\s*minimum/i,
          /minimum\s*(?:of\s*)?(\d{2,4})\s*(?:words?|chars?|characters?)/i,
          /(?:at\s*least|min)\s*(\d{2,4})\s*(?:words?|chars?|characters?)/i,
          /must\s*be\s*at\s*least\s*(\d{2,4})\s*(?:words?|chars?|characters?)/i
        ];

        for (const pattern of minPatterns) {
          const m = text.match(pattern);
          if (m) {
            const valStr = m[2] || m[1];
            const val = parseInt(valStr, 10);
            if (!isNaN(val) && val >= 5 && val < 2000) {
              const isWord = m[0].toLowerCase().includes('word');
              if (isWord) {
                res.minWords = Math.max(res.minWords || 0, val);
              } else {
                res.minChars = Math.max(res.minChars || 0, val);
              }
              break;
            }
          }
        }
      }
    } catch (_) { }

    return res;
  }

  function getElementMaxLength(el) {
    return getElementFieldConstraints(el).maxLength;
  }



  // Export to window and window.AiCopilot
  window.getActiveApplicationModal = getActiveApplicationModal;
  window.isExtensionValid = isExtensionValid;
  window.safeMsg = safeMsg;
  window.isGoogleForm = isGoogleForm;
  window.getNextMondayDateObj = getNextMondayDateObj;
  window.getNextMonday = getNextMonday;
  window.getFormattedNextMonday = getFormattedNextMonday;
  window.isJobPortal = isJobPortal;
  window.setNativeValue = setNativeValue;
  window.formatPhoneForWorkday = formatPhoneForWorkday;
  window.showToast = showToast;
  window.extractJobDetails = extractJobDetails;
  window.matches = matches;
  window.matchesExactWord = matchesExactWord;
  window.getRadioQuestionContainer = getRadioQuestionContainer;
  window.getLabelText = getLabelText;
  window.isElementVisible = isElementVisible;
  window.setNativeChar = setNativeChar;
  window.detectPageErrors = detectPageErrors;
  window.getCleanFieldLabel = getCleanFieldLabel;
  window.escapeHtml = escapeHtml;
  window.getElementFieldConstraints = getElementFieldConstraints;
  window.getElementMaxLength = getElementMaxLength;
  window.sleep = sleep;

  window.AiCopilot = window.AiCopilot || {};
  Object.assign(window.AiCopilot, {
    getActiveApplicationModal,
    isExtensionValid,
    safeMsg,
    isGoogleForm,
    getNextMondayDateObj,
    getNextMonday,
    getFormattedNextMonday,
    isJobPortal,
    setNativeValue,
    formatPhoneForWorkday,
    showToast,
    extractJobDetails,
    matches,
    matchesExactWord,
    getRadioQuestionContainer,
    getLabelText,
    isElementVisible,
    setNativeChar,
    detectPageErrors,
    getCleanFieldLabel,
    escapeHtml,
    getElementFieldConstraints,
    getElementMaxLength,
    sleep
  });
})();
