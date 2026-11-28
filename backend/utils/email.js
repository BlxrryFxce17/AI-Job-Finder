const { google } = require('googleapis');
const MailComposer = require('nodemailer/lib/mail-composer');
const nodemailer = require('nodemailer');
const axios = require('axios');
const dns = require('dns');
if (dns.setDefaultResultOrder) {
  try {
    dns.setDefaultResultOrder('ipv4first');
  } catch (e) { }
}
const { verifyEmail, checkMxRecords, validateEmailSyntax, verifyWithHunter, isGenericEmail, isNonRecipientEmail, isRecruitingEmail } = require('./verifier');
const { 
  getLearnedMemory, 
  learnFromVerifiedEmail, 
  learnDeadDomain, 
  learnFromOpen,
  learnFromBounce,
  generateEmailWithPattern 
} = require('./learningEngine');

// In-Memory Domain Resolution Cache (1-hour TTL)
const domainResolutionCache = new Map(); // companyKey -> { timestamp, domain }
let serperCreditsExhaustedUntil = 0;

/**
 * Checks if a domain belongs to a job aggregator, job board, ATS platform, corporate intelligence registry,
 * financial filing directory, or social network.
 * These domains must NEVER be treated as the employer's official email domain.
 */
function isJobBoardOrAtsDomain(host, company = '') {
  if (!host || typeof host !== 'string') return false;
  const clean = host.toLowerCase().trim().replace(/^www\./, '');
  const jobBoardPattern = /\b(adzuna|indeed|naukri|linkedin|glassdoor|internshala|foundit|monster|shine|timesjobs|hirist|instahyre|cuvette|unstop|wellfound|angel\.co|ziprecruiter|simplyhired|careerbuilder|dice|apify|google|facebook|twitter|instagram|youtube|wikipedia|github|medium|zaubacorp|tofler|ambitionbox|zoominfo|greenhouse|lever|workday|myworkdayjobs|smartrecruiters|ashbyhq|breezy|recruitee|jobvite|bamboohr|workable|tracxn|leadiq|rocketreach|tradekey|textranch|firestormirc|nnedv|crunchbase|pitchbook|apollo|lusha|signalhire|contactout|clearbit|hunter|owler|dnb|kompass|indiamart|justdial|yellowpages|bloomberg|reuters|craft\.co|upwork|fiverr|freelancer|instafinancials|quickcompany|thecompanycheck|company360|connect2india|tradeindia|fundoodata|startupindia|kredx|ventureintelligence|screener|economictimes|moneycontrol|livemint|business-standard|f6s|builtin|topstartups|chicagomarathon|marathon|runsignup)\b/i;
  if (jobBoardPattern.test(clean)) return true;

  // Block .edu / .ac.in / .edu.in unless company is an academic institution
  if (/\.(edu|ac\.in|edu\.in)$/i.test(clean)) {
    const compLower = (company || '').toLowerCase();
    const isAcademic = /\b(university|college|school|institute|academy|campus|polytechnic)\b/i.test(compLower);
    if (!isAcademic) return true;
  }

  // Block .org unless company is a non-profit/foundation/trust
  if (/\.org$/i.test(clean)) {
    const compLower = (company || '').toLowerCase();
    const isNonProfit = /\b(foundation|trust|society|association|charity|council|federation|nonprofit|ngo)\b/i.test(compLower);
    if (!isNonProfit) return true;
  }

  return false;
}

/**
 * Validates that a candidate domain actually belongs to the given employer.
 * Prevents third-party registries or unrelated companies from being misidentified as the official domain.
 */
function isDomainLexicallyMatchingCompany(companyName, domain) {
  if (!companyName || !domain) return false;
  const rawComp = companyName.trim().toLowerCase();
  const domainRoot = domain.toLowerCase().split('.')[0].replace(/[^a-z0-9]/g, '');

  if (!domainRoot) return false;

  const explicitAlias = rawComp.match(/\(([a-z0-9]{2,8})\)/)?.[1];
  if (explicitAlias && (domainRoot === explicitAlias || domainRoot === `${explicitAlias}in` || domainRoot === `${explicitAlias}global`)) return true;

  // Known corporate aliases and brands
  if (/bank of america/i.test(rawComp) && (domainRoot.includes('bankofamerica') || domainRoot.includes('bofa'))) return true;
  if (/nippon data/i.test(rawComp) && domainRoot.includes('nippondata')) return true;
  if (/orange business/i.test(rawComp) && (domainRoot.includes('orange') || domainRoot.includes('orange-business'))) return true;
  if (/wolters kluwer/i.test(rawComp) && (domainRoot.includes('wolterskluwer') || domainRoot.includes('wk'))) return true;

  const cleanComp = rawComp
    .replace(/\b(pvt|ltd|limited|private|llc|inc|corp|corporation|technologies|technology|tech|solutions|services|consulting|consultancy|systems|group|holdings|enterprises|ventures|global|india|international|digital)\b/gi, '')
    .replace(/[^a-z0-9]/g, ' ')
    .trim();

  const tokens = cleanComp.split(/\s+/).filter(t => t.length >= 3);

  // A name prefix alone is not evidence of ownership (Renew != Renewed Vision).
  // Permit exact stems and common corporate suffixes, rather than arbitrary substrings.
  const origCompact = cleanComp.replace(/[^a-z0-9]/g, '');
  const corporateSuffix = /^(?:(?:tech|technology|technologies|solution|solutions|service|services|system|systems|group|global|india|industry|industries|energy|power|software|digital|consulting|consultancy|corp|corporation|inc|ltd|limited|holdings|enterprises|careers))+$/;
  const matchesStem = stem => stem && (domainRoot === stem || (stem.length >= 4 && domainRoot.startsWith(stem) && corporateSuffix.test(domainRoot.slice(stem.length))));
  if (matchesStem(origCompact)) return true;
  if (tokens.some(token => token.length >= 4 && matchesStem(token))) return true;
  // Multiword brands can omit a local subsidiary qualifier such as GCC.
  const meaningful = tokens.filter(token => !['gcc', 'industries', 'industry'].includes(token));
  if (meaningful.length > 1 && matchesStem(meaningful.join(''))) return true;

  // Acronym match (e.g. 'TSS Consultancy' -> 'tss')
  const words = companyName.trim().split(/\s+/);
  if (words.length >= 2) {
    const acronym = words.map(w => w[0]).join('').toLowerCase();
    if (acronym.length >= 3 && domainRoot.startsWith(acronym)) {
      return true;
    }
    if (acronym.length >= 2 && (domainRoot === acronym || domainRoot === `${acronym}consultancy` || domainRoot === `${acronym}tech`)) {
      return true;
    }
  }

  return false;
}

async function resolveCompanyDomain(company, applyLink = null) {
  if (!company || typeof company !== 'string') return null;

  const saved = await require('./companyDomains').savedDomain(company);
  if (saved && (await checkMxRecords(saved.domain)).valid) return saved.domain;

  const rawComp = company.trim();
  const lowerComp = rawComp.toLowerCase();

  // Check cache first (strictly verify cached domain still lexically matches)
  const cacheKey = `${lowerComp}|${applyLink || ''}`;
  const cached = domainResolutionCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < 60 * 60 * 1000) && !isJobBoardOrAtsDomain(cached.domain) && isDomainLexicallyMatchingCompany(rawComp, cached.domain)) {
    return cached.domain;
  }

  const finalizeDomain = (dom) => {
    if (dom && (isJobBoardOrAtsDomain(dom) || !isDomainLexicallyMatchingCompany(rawComp, dom))) dom = null;
    if (domainResolutionCache.size > 2000) domainResolutionCache.clear();
    domainResolutionCache.set(cacheKey, { timestamp: Date.now(), domain: dom });
    return dom;
  };

  // Filter out generic placeholder phrases
  const genericPlaceholders = [
    'direct recruiter', 'recruiter / agency', 'agency', 'confidential', 
    'hiring company', 'leading mnc', 'stealth startup', 'unknown company',
    'sourcing strategist', 'technical recruiter', 'talent acquisition'
  ];
  if (genericPlaceholders.some(p => lowerComp.includes(p))) {
    return finalizeDomain(null);
  }

  // 1. Scrambled URL in company name (e.g. httpswwwicloudemscomvlog or company.com)
  const urlMatch = rawComp.match(/(?:https?:\/\/)?(?:www\.)?([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)/i);
  if (urlMatch) {
    const host = urlMatch[1].toLowerCase();
    if (!isJobBoardOrAtsDomain(host, rawComp) && isDomainLexicallyMatchingCompany(rawComp, host)) {
      const mx = await checkMxRecords(host);
      if (mx.valid) return finalizeDomain(host);
    }
  }

  // 2. Direct company website from applyLink (strictly filter out job boards & ATS platforms)
  if (applyLink) {
    try {
      const parsed = new URL(applyLink);
      const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
      if (!isJobBoardOrAtsDomain(host, rawComp) && isDomainLexicallyMatchingCompany(rawComp, host)) {
        const mx = await checkMxRecords(host);
        if (mx.valid) return finalizeDomain(host);
      }
    } catch(e) {}
  }

  // Clean company name: strip prefix fluff like "Jobs at", "Hiring for", legal suffixes
  let cleanName = rawComp
    .replace(/^(?:jobs|careers?|hiring|openings?|opportunity)\s+(?:at|for|in|with)\s+/i, '')
    .replace(/\b(pvt|ltd|limited|private|llc|inc|corp|corporation)\b/gi, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanName || cleanName.length < 2) {
    cleanName = rawComp.replace(/[^a-zA-Z0-9]/g, '');
  }

  const pageDomain = await require('./companyDomains').domainFromJobPage(rawComp, applyLink, isDomainLexicallyMatchingCompany, isJobBoardOrAtsDomain, checkMxRecords);
  if (pageDomain) return pageDomain;

  // 3. Clearbit Autocomplete (Free company domain lookup with strict lexical verification)
  try {
    const clearbitRes = await axios.get(`https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(cleanName || rawComp)}`, { timeout: 3500 });
    if (clearbitRes.data && clearbitRes.data.length > 0) {
      for (const entry of clearbitRes.data) {
        if (entry && entry.domain) {
          const cbDomain = entry.domain.toLowerCase().trim();
          if (!isJobBoardOrAtsDomain(cbDomain, cleanName) && isDomainLexicallyMatchingCompany(rawComp, cbDomain)) {
            const mx = await checkMxRecords(cbDomain);
            if (mx.valid) return finalizeDomain(cbDomain);
          }
        }
      }
    }
  } catch (err) { }

  // 4. Tavily search for Company Official Website (High precision, strictly filtered)
  if (process.env.TAVILY_API_KEY) {
    try {
      const tavilyRes = await axios.post('https://api.tavily.com/search', {
        api_key: process.env.TAVILY_API_KEY,
        query: `"${cleanName}" official website`,
        max_results: 6
      }, { timeout: 3500 });
      const results = tavilyRes.data?.results || [];
      for (const o of results) {
        try {
          const u = new URL(o.url);
          const host = u.hostname.replace(/^www\./, '').toLowerCase();
          if (!isJobBoardOrAtsDomain(host, cleanName) && isDomainLexicallyMatchingCompany(rawComp, host)) {
            const mx = await checkMxRecords(host);
            if (mx.valid) return finalizeDomain(host);
          }
        } catch(e) {}
      }
    } catch(err) { }
  }

  // 5. Serper Google Search fallback (if credits available)
  if (process.env.SERPER_API_KEY && Date.now() > serperCreditsExhaustedUntil) {
    try {
      const serperRes = await axios.post('https://google.serper.dev/search', {
        q: `"${cleanName}" official website`,
        num: 5
      }, {
        headers: { 'X-API-KEY': process.env.SERPER_API_KEY, 'Content-Type': 'application/json' },
        timeout: 3000
      });
      const organic = serperRes.data?.organic || [];
      for (const o of organic) {
        try {
          const u = new URL(o.link);
          const host = u.hostname.replace(/^www\./, '').toLowerCase();
          if (!isJobBoardOrAtsDomain(host, cleanName) && isDomainLexicallyMatchingCompany(rawComp, host)) {
            const mx = await checkMxRecords(host);
            if (mx.valid) return finalizeDomain(host);
          }
        } catch(e) {}
      }
    } catch(err) {
      if (err.response?.status === 400 || err.response?.data?.message?.includes('credit')) {
        serperCreditsExhaustedUntil = Date.now() + 30 * 60 * 1000;
      }
    }
  }

  // 6. Candidate domain generation with legal suffix stripping - strictly require MX validation
  const compactName = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const fullCompact = rawComp.toLowerCase().replace(/[^a-z0-9]/g, '');

  const candidates = [
    compactName ? `${compactName}.com` : null,
    compactName ? `${compactName}.in` : null,
    compactName ? `${compactName}.co.in` : null,
    compactName ? `${compactName}.io` : null,
    (fullCompact && fullCompact !== compactName) ? `${fullCompact}.com` : null,
    (fullCompact && fullCompact !== compactName) ? `${fullCompact}.in` : null
  ].filter(Boolean);

  for (const dom of candidates) {
    if (!isJobBoardOrAtsDomain(dom, cleanName) && isDomainLexicallyMatchingCompany(rawComp, dom)) {
      const mx = await checkMxRecords(dom);
      if (mx.valid) return finalizeDomain(dom);
    }
  }

  // NEVER return an unverified synthetic domain to prevent bounces
  return finalizeDomain(null);
}

const managedDispatch = require('./dispatchService').createDispatcher();
async function sendEmailViaAPI(user, mailOptions, sendOptions = {}) {
  const onState = async (pipelineStage, pipelineError = '') => {
    if (!sendOptions.jobId) return;
    await require('../models/Job').updateOne({ userId: user._id || user.id, id: sendOptions.jobId }, { $set: { pipelineStage, pipelineError } }).catch(() => {});
  };
  try {
    require('./directLinks').removeEmailTracking(mailOptions);
    await require('./resumeAttachment').normalizeResumeAttachments(mailOptions);
    const result = await managedDispatch(user, mailOptions, { ...sendOptions, onState }, deliverEmail);
    await onState('sent');
    return result;
  } catch (err) {
    await onState('failed', err.message);
    throw err;
  }
}

async function deliverEmail(user, mailOptions, sendOptions = {}) {
  const recipient = typeof mailOptions.to === 'string' ? mailOptions.to.trim() : '';
  if (!user || !(user._id || user.id)) throw new Error('An authenticated sender is required.');
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient) || mailOptions.cc || mailOptions.bcc) {
    throw new Error('Send exactly one recipient per email without CC or BCC.');
  }
  if (/^re:/i.test(mailOptions.subject || '') && (!mailOptions.threadId || !mailOptions.inReplyTo || !mailOptions.references)) {
    throw new Error('Replies require the original thread and RFC message headers.');
  }
  if (!recipient) {
    console.warn('❌ [Send Guard] Aborted: Recipient address is empty');
    throw new Error('Email send aborted: Recipient email address is empty.');
  }

  console.log(`\n======================================================`);
  console.log(`📤 [Outbound Outreach] Preparing email to: ${recipient}`);

  await require('./blocklistGuard').enforceBlocklist(user._id || user.id, recipient);

  if (!sendOptions.skipVerification) {
    console.log(`🛡️ [Deliverability Guard] Pre-send reputation check initiated...`);
    // Strict Deliverability Guard: Protect sender domain reputation from bounces (>5% bounce rate causes blacklisting)
    const verification = await verifyEmail(recipient);
    if (!verification.isValid || (verification.deliverabilityScore != null && verification.deliverabilityScore < 40) || verification.status === 'undeliverable') {
      console.error(`🛑 [Deliverability Guard] BLOCKED: "${recipient}"`);
      console.error(`   Status: ${verification.status} | Score: ${verification.deliverabilityScore}%`);
      console.error(`   Reason: ${verification.reason || 'High bounce risk'}`);
      console.error(`   Protection: Send aborted to shield domain from ESP blacklisting.`);
      console.log(`======================================================\n`);
      throw new Error(`Email send blocked by Deliverability Guard: "${recipient}" failed verification (Status: ${verification.status}, Score: ${verification.deliverabilityScore}%, Reason: ${verification.reason || 'High bounce risk'}). Sending aborted to protect domain reputation.`);
    }

    const domain = recipient.split('@')[1];
    if (domain) {
      const mxCheck = await checkMxRecords(domain);
      if (!mxCheck.valid) {
        console.error(`🛑 [Deliverability Guard] Domain @${domain} has no active MX servers.`);
        console.log(`======================================================\n`);
        throw new Error(`Email send aborted: Domain @${domain} has no active mail servers (MX records).`);
      }
    }

    console.log(`✅ [Deliverability Guard] APPROVED for dispatch! (Score: ${verification.deliverabilityScore}%, Status: ${verification.status})`);
  } else {
    console.log(`⚠️ [Deliverability Guard] Bypassed check for manual dispatch`);
  }
  if (mailOptions.attachments && mailOptions.attachments.length > 0) {
    console.log(`📎 [Email Dispatch] Including ${mailOptions.attachments.length} attachment(s): ${mailOptions.attachments.map(a => a.filename).join(', ')}`);
  } else {
    console.log(`ℹ️ [Email Dispatch] No attachments included for this dispatch.`);
  }
  console.log(`======================================================\n`);

  const userEmail = user.email || process.env.EMAIL_USER;

  if (user.googleRefreshToken) {
    try {
      const oauth2Client = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET
      );
      oauth2Client.setCredentials({ refresh_token: user.googleRefreshToken });
      const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

      const mail = new MailComposer(mailOptions);
      const messageBuffer = await mail.compile().build();

      const encodedMessage = messageBuffer
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

      await sendOptions.beforeSubmit?.();
      const res = await gmail.users.messages.send({
        userId: 'me',
        requestBody: {
          raw: encodedMessage,
          threadId: mailOptions.threadId || undefined
        },
      });
      return { messageId: res.data.id, threadId: res.data.threadId, rfcMessageId: mailOptions.messageId };
    } catch (apiErr) {
      // Gmail may have accepted a request before a timeout. Do not retry another transport.
      throw apiErr;
    }
  }

  /**
   * Helper: Dispatches email via Gmail SMTP with strict direct IPv4 resolution.
   * This completely bypasses nodemailer's internal random IPv6 DNS selection which triggers ENETUNREACH / timeouts.
   * Seamlessly tries Port 465 (SSL) first, and falls back to Port 587 (STARTTLS) if port 465 fails.
   */
  async function sendViaGmailSmtp(credentials, mailOpts) {
    const cleanPass = (credentials.pass || '').replace(/\s+/g, '');

    // Resolve Gmail SMTP server IPv4 directly to bypass nodemailer's internal random IPv6 selector
    let smtpHost = 'smtp.gmail.com';
    try {
      const lookupRes = await dns.promises.lookup('smtp.gmail.com', { family: 4 });
      if (lookupRes && lookupRes.address) {
        smtpHost = lookupRes.address;
      }
    } catch (e) {
      console.warn('DNS lookup for smtp.gmail.com IPv4 failed, using default hostname:', e.message);
    }

    try {
      const transporter465 = nodemailer.createTransport({
        host: smtpHost,
        port: 465,
        secure: true,
        auth: { user: credentials.user, pass: cleanPass },
        tls: { servername: 'smtp.gmail.com' },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
      });
      await sendOptions.beforeSubmit?.();
      return await transporter465.sendMail(mailOpts);
    } catch (err465) {
      if (!['CONN', 'AUTH', 'EHLO', 'STARTTLS'].includes(err465.command)) throw err465;
      const transporter587 = nodemailer.createTransport({
        host: smtpHost,
        port: 587,
        secure: false,
        auth: { user: credentials.user, pass: cleanPass },
        tls: { servername: 'smtp.gmail.com' },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
      });
      await sendOptions.beforeSubmit?.();
      return await transporter587.sendMail(mailOpts);
    }
  }

  // Multi-Tenant Dispatch Protocol:
  // 1. If user provided their own Gmail App Password, send directly from their personal inbox
  if (user.gmailAppPassword) {
    return await sendViaGmailSmtp({ user: user.email, pass: user.gmailAppPassword }, mailOptions);
  }

  // 2. If user is the primary admin/configured user, send with system EMAIL_PASS
  if (process.env.EMAIL_USER && user.email && user.email.toLowerCase() === process.env.EMAIL_USER.toLowerCase() && process.env.EMAIL_PASS) {
    return await sendViaGmailSmtp({ user: user.email, pass: process.env.EMAIL_PASS }, mailOptions);
  }

  // 3. Fallback for new users: Send via verified platform sender with candidate display name & Reply-To
  const platformUser = process.env.EMAIL_USER;
  const platformPass = (process.env.EMAIL_PASS || '').replace(/\s+/g, '');
  if (platformUser && platformPass) {
    console.log(`📨 [Email Dispatch] Delivering via verified platform relay for ${userEmail} (Reply-To: ${userEmail})`);
    const systemMailOptions = {
      ...mailOptions,
      from: `"${user.name || 'Candidate'} via AI Job Finder" <${platformUser}>`,
      replyTo: user.email || platformUser
    };
    return await sendViaGmailSmtp({ user: platformUser, pass: platformPass }, systemMailOptions);
  }

  throw new Error('Email dispatch failed: No valid Gmail API token, user App Password, or platform sender credentials configured.');
}

async function checkGmailForReply(user, recipientEmail) {
  if (!user.googleRefreshToken) return false;

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );
  oauth2Client.setCredentials({ refresh_token: user.googleRefreshToken });
  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

  try {
    const res = await gmail.users.messages.list({
      userId: 'me',
      q: `from:${recipientEmail} to:me`,
      maxResults: 1
    });

    return res.data.messages && res.data.messages.length > 0;
  } catch (err) {
    console.error('Error checking Gmail for reply:', err.message);
    throw new Error('Could not check recruiter replies. Follow-up stopped until Gmail is available.');
  }
}

async function findThreadForRecipient(user, recipientEmail, options = {}) {
  if (!user?.googleRefreshToken || !recipientEmail) return null;

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );
  oauth2Client.setCredentials({ refresh_token: user.googleRefreshToken });
  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

  try {
    let q = `to:${recipientEmail}`;
    if (options.role) {
      q += ` "Application for ${options.role}"`;
    }

    let res = await gmail.users.messages.list({
      userId: 'me',
      q,
      maxResults: 10
    });

    if (!res.data.messages || res.data.messages.length === 0) {
      res = await gmail.users.messages.list({
        userId: 'me',
        q: `to:${recipientEmail}`,
        maxResults: 10
      });
    }

    if (res.data.messages && res.data.messages.length > 0) {
      const messages = res.data.messages;
      let rootCandidate = null;
      let oldestCandidate = null;

      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        try {
          const fullMsg = await gmail.users.messages.get({
            userId: 'me',
            id: m.id,
            format: 'metadata',
            metadataHeaders: ['Message-ID', 'Message-Id', 'Subject']
          });
          const headers = fullMsg.data.payload?.headers || [];
          const subject = headers.find(h => h.name.toLowerCase() === 'subject')?.value || '';
          const rfcId = headers.find(h => h.name.toLowerCase() === 'message-id')?.value || '';

          const candidate = {
            messageId: m.id,
            threadId: m.threadId,
            rfcMessageId: rfcId,
            subject
          };

          if (!oldestCandidate) oldestCandidate = candidate;

          // Found the authentic original application email (not a "Re:" follow-up)
          if (subject && !subject.trim().toLowerCase().startsWith('re:')) {
            rootCandidate = candidate;
            break;
          }
        } catch (_) {}
      }

      const target = rootCandidate || oldestCandidate;
      if (target) {
        return target;
      }
    }
  } catch (err) {
    console.warn('[findThreadForRecipient] Unable to fetch thread for', recipientEmail, err.message);
  }
  return null;
}

async function autoBlockBouncedEmail(userId, email, company = '') {
  if (!userId || !email) return;
  try {
    const Blocklist = require('../models/Blocklist');
    const cleanEmail = email.trim().toLowerCase();
    const cleanUserId = userId.toString();
    const existing = await Blocklist.findOne({
      userId: cleanUserId,
      type: 'email',
      value: cleanEmail
    });
    if (!existing) {
      await Blocklist.create({
        userId: cleanUserId,
        value: cleanEmail,
        type: 'email',
        source: 'bounce',
        reason: company ? `Automatic: Email bounced for ${company}` : 'Automatic: Email bounced'
      });
      console.log(`🛑 [Blocklist] Automatically added bounced email "${cleanEmail}" to Blocklist for user ${cleanUserId}`);
    }
  } catch (err) {
    console.warn(`[Blocklist] Failed to auto-block bounced email ${email}:`, err.message);
  }
}

async function processBounces(user) {
  const access = require('./gmailReadAccess');
  if (!user.googleRefreshToken || access.currentIssue(user)) return access.currentIssue(user);

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );
  oauth2Client.setCredentials({ refresh_token: user.googleRefreshToken });
  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

  try {
    const res = await gmail.users.messages.list({
      userId: 'me',
      q: 'from:mailer-daemon OR from:postmaster subject:"Delivery Status Notification" OR subject:"Undeliverable" newer_than:1d',
      maxResults: 20
    });

    if (!res.data.messages || res.data.messages.length === 0) return;
    
    // Require Job dynamically to avoid circular dependencies if any
    const Job = require('../models/Job');

    for (const msg of res.data.messages) {
      const msgData = await gmail.users.messages.get({
        userId: 'me',
        id: msg.id,
        format: 'full'
      });
      
      const snippet = msgData.data.snippet || '';
      const emailMatch = snippet.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      if (emailMatch) {
        const bouncedEmail = emailMatch[0].toLowerCase();
        
        await autoBlockBouncedEmail(user._id, bouncedEmail);

        const jobs = await Job.find({ emailRecipient: bouncedEmail, userId: user._id, status: { $ne: 'Bounced' } });
        for (const job of jobs) {
           job.status = 'Bounced';
           await job.save();
           await learnFromBounce(job.company, bouncedEmail);
           console.log(`[Deliverability] Processed bounce for ${bouncedEmail} and blacklisted for company ${job.company}`);
        }
      }
    }
  } catch (err) {
    const issue = await access.recordIssue(user, err);
    if (issue) return issue;
    throw err;
  }
}

function stripQuotedEmailText(text) {
  if (!text) return { clean: '', quoted: '' };
  
  // Collapse excessive empty lines (more than 2 consecutive newlines)
  const normalized = text.replace(/(\r?\n\s*){3,}/g, '\n\n');
  const lines = normalized.split(/\r?\n/);
  const cleanLines = [];
  const quotedLines = [];
  let inQuote = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const stripped = trimmed.replace(/^[-=_—\s]+|[-=_—\s]+$/g, '').trim();

    if (!inQuote) {
      // 1. Check for Zoho (---- On ... wrote ----), Gmail, Outlook, Thunderbird headers
      if (/^On\s+.+wrote\b/i.test(stripped) ||
          /^On\s+.+wrote\b/i.test(trimmed) ||
          /^(original message|forwarded message)/i.test(stripped) ||
          /^-+\s*Original Message\s*-+/i.test(trimmed) ||
          /^-+\s*Forwarded message\s*-+/i.test(trimmed) ||
          /^_{10,}$/.test(trimmed) ||
          /^-{10,}$/.test(trimmed) ||
          trimmed.startsWith('>') ||
          trimmed.startsWith('&gt;')) {
        inQuote = true;
      }
      // 2. Multi-line "On ... \n ... wrote" or "---- On ... \n ... wrote ----"
      else if (/^(On\s+|[-=_—]+\s*On\s+)/i.test(trimmed)) {
        for (let j = 1; j <= 3 && (i + j) < lines.length; j++) {
          const nextTrimmed = lines[i + j].trim();
          const nextStripped = nextTrimmed.replace(/^[-=_—\s]+|[-=_—\s]+$/g, '').trim();
          if (/wrote\b/i.test(nextStripped) || /wrote\b/i.test(nextTrimmed)) {
            inQuote = true;
            break;
          }
        }
      }
      // 3. Outlook style header: "From: ... \n Sent: ... \n To: ... \n Subject: ..."
      else if (/^From:\s*.+@.+/i.test(trimmed) && i + 1 < lines.length && /^(Sent|Date):\s*/i.test(lines[i + 1].trim())) {
        inQuote = true;
      }
    }

    if (inQuote) {
      quotedLines.push(line);
    } else {
      cleanLines.push(line);
    }
  }

  while (cleanLines.length > 0 && cleanLines[cleanLines.length - 1].trim() === '') {
    cleanLines.pop();
  }

  return {
    clean: cleanLines.join('\n').trim(),
    quoted: quotedLines.join('\n').trim()
  };
}

function extractBodyFromPayload(payload) {
  if (!payload) return '';

  function findPart(p, mimeType) {
    if (p.mimeType === mimeType && p.body && p.body.data) {
      return Buffer.from(p.body.data, 'base64').toString('utf8');
    }
    if (p.parts && p.parts.length > 0) {
      for (const sub of p.parts) {
        const found = findPart(sub, mimeType);
        if (found) return found;
      }
    }
    return null;
  }

  // 1. Try to find text/plain anywhere in the multipart tree
  const plainText = findPart(payload, 'text/plain');
  if (plainText) return plainText;

  // 2. Try to find text/html anywhere in the multipart tree
  const htmlText = findPart(payload, 'text/html');
  if (htmlText) {
    return htmlText
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<br\s*[\/]?>/gi, '\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\n\s*\n\s*\n/g, '\n\n')
      .trim();
  }

  // 3. Direct body data
  if (payload.body && payload.body.data) {
    return Buffer.from(payload.body.data, 'base64').toString('utf8');
  }

  return '';
}

async function getInboxReplies(user, options = {}) {
  if (!user.googleRefreshToken) return [];

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );
  oauth2Client.setCredentials({ refresh_token: user.googleRefreshToken });
  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

  try {
    // Support legacy array signature or options object
    let hrEmails = [];
    let searchQuery = '';
    let companyDomains = [];

    if (Array.isArray(options)) {
      hrEmails = options;
    } else if (typeof options === 'object' && options !== null) {
      hrEmails = options.hrEmails || [];
      searchQuery = (options.searchQuery || '').trim();
      companyDomains = options.companyDomains || [];
    }

    const validHrEmails = (hrEmails || []).filter(Boolean);
    let allMessageSummaries = [];

    // Query Collection
    const queryList = [];

    // 1. If explicit user search query is provided
    if (searchQuery) {
      queryList.push(`to:me (${searchQuery}) newer_than:180d -from:postmaster -from:mailer-daemon`);
    }

    // 2. Direct replies to outreach sent by AI Job Finder or recruitment updates
    queryList.push('to:me ("Re: Application for" OR "RE: Application for" OR "Application for" OR subject:Application) newer_than:90d -from:postmaster -from:mailer-daemon');

    // 3. Chunked known HR emails (top 60, in chunks of 15)
    const chunkSize = 15;
    const topHrEmails = validHrEmails.slice(0, 60);
    for (let i = 0; i < topHrEmails.length; i += chunkSize) {
      const chunk = topHrEmails.slice(i, i + chunkSize);
      const fromQuery = chunk.map(email => `from:${email.trim()}`).join(' OR ');
      queryList.push(`to:me (${fromQuery}) newer_than:90d`);
    }

    // 4. Top applied company domains (top 40 domains, in chunks of 10)
    const validDomains = (companyDomains || []).filter(d => d && !['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com'].includes(d)).slice(0, 40);
    for (let i = 0; i < validDomains.length; i += 10) {
      const dChunk = validDomains.slice(i, i + 10);
      const domQuery = dChunk.map(d => `from:${d.trim()}`).join(' OR ');
      queryList.push(`to:me (${domQuery}) newer_than:90d`);
    }

    // Execute list queries in parallel
    const listPromises = queryList.map(q => 
      gmail.users.messages.list({ userId: 'me', q, maxResults: 60 })
        .then(res => res.data.messages || [])
        .catch(err => {
          console.warn('[Gmail Search Query Warning]', err.message);
          return [];
        })
    );

    const queryResults = await Promise.all(listPromises);
    for (const msgs of queryResults) {
      if (msgs && msgs.length > 0) {
        allMessageSummaries.push(...msgs);
      }
    }

    if (allMessageSummaries.length === 0) return [];

    // Deduplicate immediately by unique threadId for quota-safe batch fetching
    const uniqueThreadIds = [...new Set(allMessageSummaries.map(m => m.threadId).filter(Boolean))].slice(0, 40);
    const myEmail = (user.email || '').toLowerCase().trim();

    // Concurrently fetch thread details in gentle batches of 6 with 150ms pause to stay well below Google's quota
    const threadBatchSize = 6;
    const replies = [];

    for (let i = 0; i < uniqueThreadIds.length; i += threadBatchSize) {
      if (i > 0) {
        await new Promise(res => setTimeout(res, 150));
      }
      const batchIds = uniqueThreadIds.slice(i, i + threadBatchSize);
      const batchResults = await Promise.all(
        batchIds.map(async (threadId) => {
          try {
            const getThreadWithRetry = async (attempt = 1) => {
              try {
                return await gmail.users.threads.get({
                  userId: 'me',
                  id: threadId,
                  format: 'full'
                });
              } catch (apiErr) {
                if (attempt < 2 && (apiErr.message || '').includes('Quota exceeded')) {
                  await new Promise(r => setTimeout(r, 1200));
                  return await gmail.users.threads.get({
                    userId: 'me',
                    id: threadId,
                    format: 'full'
                  });
                }
                throw apiErr;
              }
            };

            const threadData = await getThreadWithRetry();
            const msgs = threadData.data?.messages || [];
            if (msgs.length === 0) return null;

            const multiMessages = [];
            for (const tMsg of msgs) {
              const tPayload = tMsg.payload || {};
              const tHeaders = tPayload.headers || [];
              const tFrom = tHeaders.find(h => h.name.toLowerCase() === 'from')?.value || '';
              const tDate = tHeaders.find(h => h.name.toLowerCase() === 'date')?.value || '';
              const tInternalDate = parseInt(tMsg.internalDate || '0', 10);
              const tParsedDate = tDate ? new Date(tDate).getTime() : 0;

              const extractedBody = extractBodyFromPayload(tPayload);
              const rawBody = extractedBody || tMsg.snippet || '';
              const { clean, quoted } = stripQuotedEmailText(rawBody);
              const isMe = myEmail && tFrom.toLowerCase().includes(myEmail);

              multiMessages.push({
                id: tMsg.id,
                rfcMessageId: tHeaders.find(h => h.name.toLowerCase() === 'message-id')?.value || '',
                from: tFrom,
                date: tDate,
                timestamp: tParsedDate || tInternalDate || 0,
                body: clean || rawBody,
                quotedText: quoted,
                isMe
              });
            }

            multiMessages.sort((a, b) => a.timestamp - b.timestamp);

            // Skip unreplied outbound applications (threads that only contain 1 message sent by the user)
            if (multiMessages.length === 1 && multiMessages[0].isMe) {
              return null;
            }

            // Extract subject
            let subject = 'No Subject';
            for (const m of msgs) {
              const s = (m.payload?.headers || []).find(h => h.name.toLowerCase() === 'subject')?.value;
              if (s) { subject = s; break; }
            }

            const latestMsg = multiMessages[multiMessages.length - 1];

            // If candidate replied last, find the recruiter counterparty to display
            let displayFrom = latestMsg.from;
            let displayFromFull = latestMsg.from;
            let recruiterSnippet = (latestMsg.body || '').slice(0, 200);
            let recruiterBody = latestMsg.body;

            if (latestMsg.isMe && multiMessages.length > 1) {
              for (let idx = multiMessages.length - 1; idx >= 0; idx--) {
                const tm = multiMessages[idx];
                if (!tm.isMe) {
                  displayFromFull = tm.from;
                  const match = tm.from.match(/<([^>]+)>/);
                  displayFrom = (match ? match[1] : tm.from).toLowerCase().trim();
                  recruiterSnippet = (tm.body || '').slice(0, 200);
                  recruiterBody = tm.body;
                  break;
                }
              }
            }

            const rawFromEmail = (displayFrom.match(/<([^>]+)>/)?.[1] || displayFrom).toLowerCase().trim();

            // Intercept delivery failure notices and mark bounced jobs
            const isDeliveryFailure = /mailer-daemon|postmaster|daemon@|bounce@/i.test(rawFromEmail) ||
              /Delivery Status Notification \(Failure\)|Undelivered Mail Returned to Sender|Mail delivery failed/i.test(subject);

            if (isDeliveryFailure) {
              const bounceContent = `${subject} ${recruiterSnippet} ${recruiterBody || ''} ${latestMsg.quotedText || ''}`;
              const emailRegex = /\b([a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,6})\b/g;
              const matches = bounceContent.match(emailRegex) || [];
              const bouncedEmails = [...new Set(matches.map(m => m.toLowerCase().trim()))]
                .filter(m => !m.includes('googlemail') && !m.includes('google.com') && !m.includes('postmaster') && !m.includes('mailer-daemon') && m !== myEmail);

              if (bouncedEmails.length > 0) {
                try {
                  const Job = require('../models/Job');
                  for (const bEmail of bouncedEmails) {
                    const matchedJob = await Job.findOne({
                      userId: user._id || user.id,
                      $or: [{ emailRecipient: bEmail }, { recruiterEmail: bEmail }]
                    });
                    await autoBlockBouncedEmail(user._id || user.id, bEmail, matchedJob?.company);
                    if (matchedJob) {
                      matchedJob.status = 'Bounced';
                      matchedJob.deliverabilityStatus = 'bounced';
                      matchedJob.deliverabilityReason = '550 Mailbox Not Found / Recipient does not exist';
                      await matchedJob.save();
                      console.log(`🚨 [Bounce Interceptor] Job for "${matchedJob.company}" marked as Bounced (${bEmail})`);
                      await learnFromBounce(matchedJob.company, bEmail);
                    }
                  }
                } catch (bErr) {
                  console.warn('[Bounce Interceptor Warning]', bErr.message);
                }
              }
              return null;
            }

            // Filter no-reply ONLY IF it lacks recruitment or job context
            const isNoReply = /no-?reply|donotreply/i.test(rawFromEmail);
            const hasRecruitingKeywords = /interview|assessment|coding|test|application|shortlist|candidate|hiring|recruiter|invitation|offer|discussion|screening|schedule/i.test(subject + ' ' + recruiterSnippet);
            if (isNoReply && !hasRecruitingKeywords) {
              return null;
            }

            return {
              messageId: latestMsg.id,
              rfcMessageId: latestMsg.rfcMessageId,
              threadId: threadId,
              from: rawFromEmail,
              fromFull: displayFromFull,
              subject,
              date: latestMsg.date,
              timestamp: latestMsg.timestamp,
              snippet: recruiterSnippet || (latestMsg.body || '').slice(0, 200),
              body: recruiterBody || latestMsg.body,
              threadMessages: multiMessages
            };
          } catch (threadErr) {
            console.warn('[Gmail Thread Detail Warning]', threadErr.message);
            return null;
          }
        })
      );

      for (const item of batchResults) {
        if (item) replies.push(item);
      }
    }

    // Sort strictly newest-first (latest timestamp at index 0)
    replies.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    return replies;
  } catch (err) {
    console.error('Error fetching inbox replies:', err);
    return [];
  }
}

async function discoverEmailForJob(company, domain, jd, failedEmails = [], callAIWithRetry, hrName = null, hrLinkedInUrl = null, applyLink = null) {
  let discoveredEmail = null;
  let source = '';
  let verificationInfo = null;

  const savedEmployer = await require('./companyDomains').savedDomain(company);
  let cleanDomain = (savedEmployer?.domain || domain || '').toLowerCase().trim();
  if (!cleanDomain || cleanDomain.includes('unknown') || isJobBoardOrAtsDomain(cleanDomain) || cleanDomain.startsWith('http') || cleanDomain.includes('recruiter') || cleanDomain.includes('agency') || (!savedEmployer && !isDomainLexicallyMatchingCompany(company, cleanDomain))) {
    cleanDomain = await resolveCompanyDomain(company, applyLink);
  }

  if (!cleanDomain) {
    console.log(`[Email Discovery] ${company} -> NONE (No verified domain resolved)`);
    return { email: null, allRecipients: [], source: 'No verified domain resolved', deliverabilityStatus: 'unknown', deliverabilityScore: 0, deliverabilityReason: 'Could not resolve the employer email domain. Check the company name and official application URL.', verification: null };
  }

  // Dynamic Learning Engine: Check learned company memory first
  const learnedMemory = await getLearnedMemory(company);
  if (learnedMemory) {
    if (learnedMemory.verifiedDomain && (!cleanDomain || cleanDomain.includes('unknown') || isJobBoardOrAtsDomain(cleanDomain))) {
      if (isDomainLexicallyMatchingCompany(company, learnedMemory.verifiedDomain) && !isJobBoardOrAtsDomain(learnedMemory.verifiedDomain, company)) {
        cleanDomain = learnedMemory.verifiedDomain;
      }
    }
    // If domain is already known dead, abort early
    if (learnedMemory.deadDomains && learnedMemory.deadDomains.includes(cleanDomain)) {
      console.log(`[Email Discovery] ${company} (${cleanDomain}) -> NONE (Known Dead Domain from Memory)`);
      return { email: null, source: 'Blacklisted Dead Domain (Memory)', verification: null };
    }
  }

  let domainMx = await checkMxRecords(cleanDomain);
  if (!domainMx.valid) {
    const alternativeDomain = await resolveCompanyDomain(company, applyLink);
    if (alternativeDomain && alternativeDomain !== cleanDomain) {
      const altMx = await checkMxRecords(alternativeDomain);
      if (altMx.valid) {
        cleanDomain = alternativeDomain;
        domainMx = altMx;
      } else {
        await learnDeadDomain(company, cleanDomain);
        return { email: null, source: 'Invalid MX domain', verification: null };
      }
    } else {
      await learnDeadDomain(company, cleanDomain);
      return { email: null, source: 'Invalid MX domain', verification: null };
    }
  }

  const isGenericOrgName = !hrName || /\b(talent|acquisition|recruitment|recruiter|hiring|team|lead|manager|human resources|resources|staffing|agency)\b/i.test(hrName) || hrName.toLowerCase().includes(company.toLowerCase());

  const allDiscoveredRecipients = [];
  const seenEmails = new Set();
  const rejectedReasons = new Set();

  function addDiscoveredRecipient(email, recipientHrName, type, deliverabilityScore, reason) {
    const cleanEmail = email.toLowerCase().trim();
    if (!cleanEmail || seenEmails.has(cleanEmail)) return;
    seenEmails.add(cleanEmail);
    allDiscoveredRecipients.push({
      email: cleanEmail,
      hrName: recipientHrName || '',
      type: type || 'inbox',
      deliverabilityScore: deliverabilityScore || 65,
      status: 'pending',
      reason: reason || 'Verified corporate mailbox'
    });
  }

  // Helper to test and accept candidate email
  async function testCandidate(candidate, sourceName, isExplicitJd = false, allowDomainMismatch = false, inboxType = 'recruiter') {
    if (!candidate) return false;
    const cleanCand = candidate.toLowerCase().trim();
    if (failedEmails.includes(cleanCand) || seenEmails.has(cleanCand)) return false;
    
    // Strict Filter: Block system non-recipient inboxes (noreply@, mailer-daemon@, support@, etc.)
    if (isNonRecipientEmail(cleanCand)) {
      console.log(`[Email Rejected] Discarded non-recipient address "${cleanCand}"`);
      return false;
    }

    // Strict Domain Match: Prevent cross-company contamination
    const candidateDomain = (cleanCand.split('@')[1] || '').toLowerCase().trim();
    if (!allowDomainMismatch && cleanDomain && candidateDomain) {
      const cleanRoot = cleanDomain.split('.')[0];
      const candidateRoot = candidateDomain.split('.')[0];
      const isDomainMatch = candidateDomain === cleanDomain ||
        candidateDomain.endsWith('.' + cleanDomain) ||
        cleanDomain.endsWith('.' + candidateDomain) ||
        (cleanRoot.length >= 4 && candidateRoot.includes(cleanRoot)) ||
        isDomainLexicallyMatchingCompany(company, candidateDomain);
      
      const isPersonalMail = ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com'].includes(candidateDomain);
      if (isPersonalMail) {
        if (!hrName) return false;
        const hrFirstName = hrName.toLowerCase().split(' ')[0];
        if (!cleanCand.toLowerCase().includes(hrFirstName)) {
          console.log(`[Email Rejected] Personal email ${cleanCand} does not match recruiter name ${hrName}`);
          return false;
        }
      } else if (!isDomainMatch) {
        console.log(`[Email Rejected] Domain mismatch for "${cleanCand}" (expected "${cleanDomain}", got "${candidateDomain}")`);
        return false;
      }
    }

    // Strict Recruiter / Employee Name Match:
    // When testing an individual recruiter mailbox (not department mailboxes like careers@, hr@, etc.),
    // ensure the mailbox name contains tokens of the target recruiter.
    const localPart = cleanCand.split('@')[0].replace(/[^a-z0-9]/g, '');
    const isDeptInbox = /^(careers|hr|talent|recruitment|recruiting|jobs|people|sourcing|hiring|work|info|contact|office|admin|enquiry|support|team|developer|engineering)$/i.test(cleanCand.split('@')[0]);

    if (!isDeptInbox && hrName && !isGenericOrgName && inboxType === 'recruiter') {
      const nameTokens = hrName.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(t => t.length >= 3);
      if (nameTokens.length > 0) {
        const matchesRecruiter = nameTokens.some(tok => localPart.includes(tok));
        if (!matchesRecruiter) {
          console.log(`[Email Rejected] Candidate employee mailbox "${cleanCand}" does not match assigned recruiter "${hrName}"`);
          return false;
        }
      }
    }

    const result = await verifyEmail(cleanCand, { isFromJd: isExplicitJd, hrName: isGenericOrgName ? null : hrName });
    // Require strict deliverability confirmation to prevent bounces:
    // Explicit JD emails allowed if isValid === true and deliverabilityScore >= 60.
    // Inferred/scraped emails require deliverabilityScore >= 65 and isValid === true.
    const threshold = isExplicitJd ? 60 : 65;
    if (result.isValid && result.deliverabilityScore >= threshold && result.status !== 'undeliverable') {
      const recHrName = inboxType === 'recruiter' && !isGenericOrgName ? hrName : '';
      addDiscoveredRecipient(cleanCand, recHrName, inboxType, result.deliverabilityScore, result.reason);

      if (!discoveredEmail) {
        discoveredEmail = cleanCand;
        source = `${sourceName} [Verified ${result.deliverabilityScore}%]`;
        verificationInfo = result;
      }
      return true;
    }
    if (result.reason) rejectedReasons.add(result.reason);
    console.log(`[Email Rejected] Candidate ${cleanCand} failed deliverability check (Status: ${result.status}, Score: ${result.deliverabilityScore}%, Reason: ${result.reason})`);
    return false;
  }

  // Tier 0: Dynamic Learned Pattern (Instant High-Confidence Hit on Real HR Name)
  if (!discoveredEmail && hrName && domainMx.valid && learnedMemory?.learnedPattern && learnedMemory?.patternConfidence >= 50) {
    const memoryEmail = generateEmailWithPattern(hrName, cleanDomain, learnedMemory.learnedPattern);
    if (memoryEmail) {
      await testCandidate(memoryEmail, `Tier 0 (Learned Memory: ${learnedMemory.learnedPattern})`, false, false);
    }
  }

  // Tier 1: JD Scraper (Authentic Direct Recruiter or Official Hiring Inboxes in Job Description)
  if (!discoveredEmail && jd && jd.length > 0) {
    const emailRegex = /[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,6}/g;
    const foundEmails = jd.match(emailRegex);
    if (foundEmails && foundEmails.length > 0) {
      const validFound = foundEmails.filter(e => !isNonRecipientEmail(e) && !failedEmails.includes(e.toLowerCase().trim()));
      if (validFound.length > 0) {
        // 1. First priority: Real named personal recruiter contact in JD
        const personalEmails = validFound.filter(e => !isGenericEmail(e));
        for (const pEmail of personalEmails) {
          if (await testCandidate(pEmail, 'Tier 1 (JD Named Contact)', true, true)) {
            break;
          }
        }
        // 2. Second priority: Official hiring inboxes explicitly published in the JD
        if (!discoveredEmail) {
          for (const cEmail of validFound) {
            if (await testCandidate(cEmail, 'Tier 1 (JD Official Hiring Inbox)', true, true)) {
              break;
            }
          }
        }
      }
    }
  }

  // Tier 1.2: Advanced Deep Web Search (OSINT & LinkedIn Contact Info with STRICT Domain Matching)
  if (!discoveredEmail && hrName && !isGenericOrgName && process.env.SERPER_API_KEY && domainMx.valid && Date.now() > serperCreditsExhaustedUntil) {
    try {
      const linkedInSlug = hrLinkedInUrl ? hrLinkedInUrl.split('/in/')[1]?.split('/')[0]?.split('?')[0] : '';
      const queries = [
        `"${hrName}" "${company}" ("@${cleanDomain}" OR "email")`,
        `"${hrName}" "HR" OR "Recruiter" "email" "@${cleanDomain}"`,
        linkedInSlug ? `"${linkedInSlug}" "@${cleanDomain}"` : null
      ].filter(Boolean);
      
      let allSnippets = '';
      
      const searchPromises = queries.map(q => 
        axios.post('https://google.serper.dev/search', { q, num: 3 }, {
          headers: { 'X-API-KEY': process.env.SERPER_API_KEY, 'Content-Type': 'application/json' },
          timeout: 3000
        }).catch((err) => {
          if (err.response?.status === 400 || err.response?.data?.message?.includes('credit')) {
            serperCreditsExhaustedUntil = Date.now() + 30 * 60 * 1000;
          }
          return null;
        })
      );
      
      const results = await Promise.all(searchPromises);
      
      results.forEach(sRes => {
        if (sRes && sRes.data && sRes.data.organic) {
          allSnippets += sRes.data.organic.map(r => r.snippet).join(' ') + ' ';
        }
      });

      const emailRegex = /[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,6}/g;
      const foundEmails = allSnippets.match(emailRegex);
      if (foundEmails && foundEmails.length > 0) {
        const validEmails = foundEmails.filter(e => !isNonRecipientEmail(e) && !failedEmails.includes(e.toLowerCase().trim()));
        if (validEmails.length > 0) {
          for (const em of validEmails) {
            if (await testCandidate(em, 'Tier 1.2 (LinkedIn Recruiter OSINT)', false, false)) {
              break;
            }
          }
        }
      }
    } catch(err) {}
  }

  // Tier 2: Hunter.io API (When credits are available)
  if (!discoveredEmail && process.env.HUNTER_API_KEY && domainMx.valid) {
    try {
      const hRes = await axios.get(`https://api.hunter.io/v2/domain-search?domain=${cleanDomain}&api_key=${process.env.HUNTER_API_KEY}&department=hr`);
      const emails = hRes.data?.data?.emails;
      if (emails && emails.length > 0) {
        for (const em of emails) {
          if (!isNonRecipientEmail(em.value) && (em.confidence || 0) >= 50) {
            if (await testCandidate(em.value, 'Tier 2 (Hunter.io Verified)', false, false)) {
              break;
            }
          }
        }
      }
    } catch (err) { }
  }

  // Tier 1.5: HR Name Permutations (Corporate Email Patterns for genuine personal recruiter names)
  if (!discoveredEmail && hrName && !isGenericOrgName && domainMx.valid) {
    const parts = hrName.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter(Boolean);
    if (parts.length >= 2) {
      const first = parts[0];
      const last = parts[parts.length - 1];
      const guesses = [
        `${first}.${last}@${cleanDomain}`,
        `${first}.${last[0]}@${cleanDomain}`,
        `${first[0]}.${last}@${cleanDomain}`,
        `${first[0]}${last}@${cleanDomain}`,
        `${first}${last}@${cleanDomain}`,
        `${first}@${cleanDomain}`
      ];
      for (const guess of guesses) {
        if (!failedEmails.includes(guess.toLowerCase().trim()) && !isNonRecipientEmail(guess)) {
          if (await testCandidate(guess, 'Tier 1.5 (HR Name Permutation)', false, false)) {
            break;
          }
        }
      }
    }
  }

  // Tier 3: Google Dorking for Company Recruiter on Company Domain
  if (!discoveredEmail && process.env.SERPER_API_KEY && domainMx.valid && Date.now() > serperCreditsExhaustedUntil) {
    try {
      const sRes = await axios.post('https://google.serper.dev/search', {
        q: `"${company}" ("recruiter" OR "talent acquisition" OR "hiring") email "@${cleanDomain}"`
      }, {
        headers: { 'X-API-KEY': process.env.SERPER_API_KEY, 'Content-Type': 'application/json' },
        timeout: 3000
      });
      const snippets = sRes.data?.organic?.map(r => r.snippet).join(' ') || '';
      const emailRegex = /[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,6}/g;
      const foundEmails = snippets.match(emailRegex);
      if (foundEmails && foundEmails.length > 0) {
        const validEmails = foundEmails.filter(e => !isNonRecipientEmail(e) && !failedEmails.includes(e.toLowerCase().trim()));
        for (const em of validEmails) {
          if (await testCandidate(em, 'Tier 3 (Company Recruiter Dorking)', false, false)) {
            break;
          }
        }
      }
    } catch (err) {
      if (err.response?.status === 400 || err.response?.data?.message?.includes('credit')) {
        serperCreditsExhaustedUntil = Date.now() + 30 * 60 * 1000;
      }
    }
  }

  // Tier 4: Company Recruitment Inboxes (Standard corporate talent & recruitment inboxes)
  const isInvalidDomain = /\b(sourcingstrategist|technicalrecruiter|juniordeveloper|softwaredeveloper|softwareengineer|talentacquisition|directrecruiter|recruiteragency)\b/i.test(cleanDomain || '');
  if (domainMx.valid && cleanDomain && !isInvalidDomain) {
    const candidateInboxes = [
      { email: `careers@${cleanDomain}`, type: 'careers' },
      { email: `hr@${cleanDomain}`, type: 'hr' },
      { email: `talent@${cleanDomain}`, type: 'talent' },
      { email: `recruitment@${cleanDomain}`, type: 'recruitment' },
      { email: `jobs@${cleanDomain}`, type: 'jobs' }
    ];
    for (const item of candidateInboxes) {
      await testCandidate(item.email, `Tier 4 (${item.type})`, false, false, item.type);
    }
  }

  // Dynamic Learning: If emails are verified and accepted, learn primary
  if (allDiscoveredRecipients.length > 0 || discoveredEmail) {
    const primary = discoveredEmail || allDiscoveredRecipients[0]?.email;
    if (primary) {
      await learnFromVerifiedEmail(company, cleanDomain, primary, hrName);
    }
    console.log(`[Email Discovery] ${company} (${cleanDomain}) -> Found ${allDiscoveredRecipients.length} mailboxes: ${allDiscoveredRecipients.map(r => r.email).join(', ')}`);
    return { 
      email: primary, 
      allRecipients: allDiscoveredRecipients,
      source: source || `Discovered ${allDiscoveredRecipients.length} company inboxes`, 
      deliverabilityScore: verificationInfo?.deliverabilityScore || allDiscoveredRecipients[0]?.deliverabilityScore || 65,
      deliverabilityStatus: verificationInfo?.status || 'deliverable',
      deliverabilityReason: verificationInfo?.reason || `Verified ${allDiscoveredRecipients.length} company inboxes`,
      verification: verificationInfo 
    };
  }

  console.log(`[Email Discovery] ${company} (${cleanDomain}) -> NONE (Zero deliverable inboxes confirmed. Blocked guessing to prevent bounce)`);
  return { 
    email: null, 
    allRecipients: [],
    source: 'No deliverable mailbox discovered', 
    deliverabilityScore: 0,
    deliverabilityStatus: 'undeliverable',
    deliverabilityReason: rejectedReasons.size ? [...rejectedReasons].slice(0, 3).join('; ') : 'No company mailbox could be confirmed from the available sources. Use the official application link or add a published recruiter contact.',
    verification: null 
  };
}

function formatEmailTextToHtml(rawText, resumeLinkUrl = null) {
  if (!rawText) return '';
  
  let text = require('./directLinks').directText(String(rawText).trim());

  // 1. Separate P.S. into its own paragraph if squished (using word boundary so https:// is not matched)
  text = text.replace(/(^|[^\n])\s*(\b[Pp]\.?[Ss]\.?(?:\s*:|(?=\s)))/g, '$1\n\n$2');

  // 2. Format bullet points starting with - or * or •
  const lines = text.split(/\r?\n/);
  const formattedLines = lines.map(line => {
    const trimmed = line.trim();
    if (/^[-*•]\s+/.test(trimmed)) {
      return `&bull; ${trimmed.replace(/^[-*•]\s+/, '')}`;
    }
    return trimmed;
  });
  text = formattedLines.join('\n');

  // 3. Convert markdown bold **text** or __text__ to <b>text</b>
  text = text.replace(/\*\*(.*?)\*\*/g, '<b>$1</b>');
  text = text.replace(/__(.*?)__/g, '<b>$1</b>');

  // 4. Convert markdown italic *text* or _text_ to <i>text</i>
  text = text.replace(/(?<![\w*])\*([^*\n]+)\*(?![\w*])/g, '<i>$1</i>');
  text = text.replace(/(?<![\w_])_([^_\n]+)_(?![\w_])/g, '<i>$1</i>');

  // 5. Clean up any remaining unmatched double asterisks
  text = text.replace(/\*\*/g, '');

  // 6. Convert markdown links [text](url) to styled HTML links
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (match, label, url) => {
    let targetUrl = url.trim();
    return `<a href="${targetUrl}" target="_blank" style="color: #0284c7; text-decoration: underline; font-weight: 600;">${label}</a>`;
  });

  // 6b. Convert bare GitHub repository URLs (e.g. at https://github.com/user/repo) into clean styled links
  text = text.replace(/(at\s+|view\s+|on\s+)?(https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+))(?![^<]*<\/a>)/gi, (match, prefix, url, owner, repo) => {
    const cleanRepo = repo.replace(/[.,;!?)]+$/, '');
    const cleanUrl = url.replace(/[.,;!?)]+$/, '');
    const p = prefix || '';
    return `${p}<a href="${cleanUrl}" target="_blank" style="color: #0284c7; text-decoration: underline; font-weight: 600;">${cleanRepo} (GitHub)</a>`;
  });

  // 7. Clean up any remaining unmatched square brackets
  text = text.replace(/\[([A-Za-z0-9\s._-]+)\]/g, '$1');

  // 8. Handle CV / Resume link text
  if (resumeLinkUrl) {
    text = text.replace('You can view my CV here.', `<a href="${resumeLinkUrl}">You can view my CV here.</a>`);
  } else {
    text = text.replace('You can view my CV here.', 'I have attached my CV to this email for your reference.');
  }

  // 9. Convert newlines to HTML <br/>
  let html = text.replace(/\n/g, '<br/>');

  // Clean up excess consecutive <br/> tags
  html = html.replace(/(<br\s*[\/]?>\s*){3,}/gi, '<br/><br/>');

  return html;
}

function cleanDraftEmailText(text, profile = {}, company = '', role = '', options = {}) {
  if (!text) return '';
  let cleaned = require('./directLinks').directText(String(text));

  // 1. Remove markdown bold **text** or __text__
  cleaned = cleaned.replace(/\*\*(.*?)\*\*/g, '$1');
  cleaned = cleaned.replace(/__(.*?)__/g, '$1');

  // 2. Convert bullet points like '* ', '- ', '+ ' at start of line to standard bullet '• '
  cleaned = cleaned.replace(/^([ \t]*)[*+-][ \t]+/gm, '$1• ');

  // 3. Remove single italic asterisks or underscores around words
  cleaned = cleaned.replace(/(?<!\w)\*([^*\n]+)\*(?!\w)/g, '$1');
  cleaned = cleaned.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, '$1');

  // 4. Strip any rogue double asterisks or stray asterisks
  cleaned = cleaned.replace(/\*\*/g, '');
  cleaned = cleaned.replace(/(^|[^\w])\*(?=[^\w]|$)/g, '$1');

  // 5. Replace common placeholder brackets if profile data is available
  const loc = (profile && profile.location) || 'India';
  const github = (profile && profile.github) || '';
  const linkedin = (profile && profile.linkedin) || '';
  const portfolio = (profile && (profile.portfolio || profile.github || profile.linkedin)) || '';
  const candName = (profile && profile.name) || '';
  const phone = (profile && profile.phone) || '';
  const title = (profile && profile.title) || '';

  // Name placeholders
  cleaned = cleaned.replace(/\[(?:Your\s+|Candidate\s+|Applicant\s+|My\s+|Insert\s+)?(?:Full\s+|First\s+)?Name\]/gi, candName);
  cleaned = cleaned.replace(/\b\[Your\s+Name\]\b/gi, candName);

  // Location placeholders
  cleaned = cleaned.replace(/\[(?:Your\s+)?(?:City|Location)(?:,\s*Country)?\]/gi, loc);

  // Portfolio / Website placeholders
  if (portfolio) {
    cleaned = cleaned.replace(/\[(?:Link\s+to\s+)?(?:Portfolio|Website|Portfolio\s+Website)(?:\s+URL)?\]/gi, portfolio);
  } else {
    cleaned = cleaned.replace(/\[(?:Link\s+to\s+)?(?:Portfolio|Website|Portfolio\s+Website)(?:\s+URL)?\]/gi, '');
  }

  // GitHub placeholders
  if (github) {
    cleaned = cleaned.replace(/\[(?:Link\s+to\s+)?GitHub\]/gi, github);
  } else {
    cleaned = cleaned.replace(/\[(?:Link\s+to\s+)?GitHub\]/gi, '');
  }

  // LinkedIn placeholders
  if (linkedin) {
    cleaned = cleaned.replace(/\[(?:Link\s+to\s+)?LinkedIn\]/gi, linkedin);
  } else {
    cleaned = cleaned.replace(/\[(?:Link\s+to\s+)?LinkedIn\]/gi, '');
  }

  // Phone placeholders
  if (phone) {
    cleaned = cleaned.replace(/\[(?:Your\s+|My\s+)?Phone(?:\s+Number)?\]/gi, phone);
  } else {
    cleaned = cleaned.replace(/\[(?:Your\s+|My\s+)?Phone(?:\s+Number)?\]/gi, '');
  }

  // Title placeholders
  if (title) {
    cleaned = cleaned.replace(/\[(?:Your\s+|Current\s+)?(?:Job\s+Title|Title|Position)\]/gi, title);
  }

  // Company / Role placeholders
  if (company && typeof company === 'string' && company.toLowerCase() !== 'unknown company') {
    cleaned = cleaned.replace(/\[(?:Target\s+)?Company(?:\s+Name)?\]/gi, company);
  }
  if (role && typeof role === 'string' && role.toLowerCase() !== 'general position') {
    cleaned = cleaned.replace(/\[(?:Target\s+)?(?:Job\s+Title|Role|Position)\]/gi, role);
  }

  // Strip generic bracket placeholders
  cleaned = cleaned.replace(/\[(?:Insert|Link\s+to)\s+[^\]]+\]/gi, '');

  // 6. Handle markdown links
  if (options.preserveMarkdownLinks) {
    // Convert bare GitHub URLs to clean markdown links
    cleaned = cleaned.replace(/(?<!\]\()https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?![^)]*\))/gi, (match, owner, repo) => {
      const cleanRepo = repo.replace(/[.,;!?)]+$/, '');
      return `[${cleanRepo}](https://github.com/${owner}/${cleanRepo})`;
    });
  } else {
    // Convert markdown links [Label](URL) to plain text with clean github.com/owner/repo
    cleaned = cleaned.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (match, label, url) => {
      const trimmedLabel = label.trim();
      const cleanUrl = url.trim().replace(/\/$/, '');
      const ghRepoMatch = cleanUrl.match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/?$/i);
      if (ghRepoMatch) {
        return `${trimmedLabel} (github.com/${ghRepoMatch[1]}/${ghRepoMatch[2]})`;
      }
      return `${trimmedLabel} (${cleanUrl})`;
    });

    // Clean up any bare GitHub URLs for plain text
    cleaned = cleaned.replace(/https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/gi, (match, owner, repo) => {
      const cleanRepo = repo.replace(/[.,;!?)]+$/, '');
      return `${cleanRepo} (github.com/${owner}/${cleanRepo})`;
    });
  }

  // 7. Clean any stray brackets around words e.g. [AI Job Finder] -> AI Job Finder
  cleaned = cleaned.replace(/\[([A-Za-z0-9\s._-]+)\](?!\()/g, '$1');

  return cleaned.trim();
}

function stripSignOff(text, profile = {}) {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text.trim();

  // 1. Remove standard email closing valedictions (e.g. "Best regards,", "Sincerely,", "Thanks,")
  // and everything following them to the end of the text.
  cleaned = cleaned.replace(
    /(?:\r?\n\s*)+(?:Yours\s+(?:Sincerely|Faithfully|Truly)|Sincerely|Best\s+regards|Warm\s+regards|Kind\s+regards|With\s+(?:warm\s+|kind\s+)?regards|Regards|Best|Cheers|Warmly|Respectfully|Cordially|Many\s+thanks|With\s+thanks|Thank\s+you|Thanks|Talk\s+soon|Best\s+wishes)\b[,.\s!]*[\s\S]*$/i,
    ''
  ).trim();

  // 2. Remove trailing placeholder name lines like "\n\n[Your Name]" or "\n\nYour Name"
  cleaned = cleaned.replace(
    /(?:\r?\n\s*)+(?:\[(?:Your\s+|Candidate\s+|Applicant\s+|My\s+|Insert\s+)?(?:Full\s+|First\s+)?Name\]|(?:Your|Candidate|Applicant)\s+Name)[\s\S]*$/i,
    ''
  ).trim();

  // 3. Remove trailing candidate name if the model outputted the user's name on its own trailing line
  if (profile && profile.name && profile.name.trim().length >= 2) {
    const escapedName = profile.name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const trailingNameRegex = new RegExp(`(?:\\r?\\n\\s*)+(?:${escapedName})[,.\\s]*$`, 'i');
    cleaned = cleaned.replace(trailingNameRegex, '').trim();
  }

  return cleaned;
}

/**
 * Generates an intelligent, human, high-converting follow-up email draft (Day 3 or Day 6).
 * Strictly prevents placeholders, robotic clichés, and rogue sign-offs.
 */
async function generateFollowUpEmail({ job, targetDay, profile = {}, callAIWithRetry }) {
  const companyName = (job.company && !['unknown company', 'unknown', 'direct recruiter / agency'].includes(job.company.toLowerCase().trim()))
    ? job.company.trim()
    : '';
  const greeting = companyName ? `Dear Hiring Manager at ${companyName},` : `Dear Hiring Manager,`;
  const roleName = job.role || 'the open engineering role';
  const candidateName = profile.name || 'Candidate';
  const candidateTitle = profile.title || 'Software Developer';
  const candidateSkills = (profile.skills && profile.skills.length > 0)
    ? profile.skills.slice(0, 5).join(', ')
    : 'React, Node.js, TypeScript, Python, Distributed Systems';
  const candidatePortfolio = getEffectivePortfolio(profile);

  const dayGuidelines = targetDay >= 6
    ? `DAY 6 FINAL CHECK-IN RULES (CLOSING THE LOOP):
- Keep it ultra-concise: strictly 2 to 3 sentences (between 40 and 65 words).
- Graciously acknowledge that engineering hiring moves fast and inboxes get crowded.
- Reaffirm genuine excitement for ${companyName || 'the team'} and the ${roleName} position.
- State politely that this will be your final check-in so you don't clutter their inbox, but you'd welcome the chance to connect if priorities align now or in the future.
- Tone: Confident, respectful, zero desperation or passive aggression.`
    : `DAY 3 CHECK-IN RULES (CONCISE TOUCHPOINT):
- Keep it ultra-concise: strictly 2 to 3 sentences (between 45 and 75 words).
- Cordially float your previous outreach back to the top of their inbox with zero pressure.
- Briefly highlight your enthusiasm for ${companyName || 'the team'} and how your hands-on background in ${candidateSkills} connects to their technical challenges.
- End with a low-friction, open-ended question (e.g. asking if they'd be open to a brief 10-minute introductory conversation or if they'd like to see code samples/demo walkthroughs).
- Tone: Crisp, proactive, highly professional.`;

  const prompt = `You are ${candidateName}, a skilled ${candidateTitle}.
Candidate Portfolio: ${candidatePortfolio || 'Available upon request'}
Candidate GitHub: ${profile.github || ''}
Candidate Key Tech: ${candidateSkills}

You are writing a short, high-converting Day ${targetDay} follow-up email to the hiring team at ${companyName || 'the company'} for the "${roleName}" role.

ORIGINAL EMAIL CONTEXT:
"""
${job.emailDraft || 'Initial application sent for ' + roleName}
"""

${dayGuidelines}

CRITICAL RULES (ABSOLUTE COMPLIANCE REQUIRED):
1. VARY YOUR TEMPLATES: NEVER use a static format. Write highly personalized, distinct messages tailored to the specific context. Avoid aggressive follow-up syntax, excessive hyperlinks, or repeating generic catchphrases.
2. ZERO PLACEHOLDERS: NEVER output bracketed placeholders like [Your Name], [Name], [Candidate Name], [Company], [Link], [Phone], etc. Use real details or omit them entirely.
3. STRICTLY NO SIGN-OFF OR CLOSING: DO NOT include any sign-off whatsoever (NO "Best regards,", "Sincerely,", "Warm regards,", "Cheers,", "Thanks,", and DO NOT include your name or "[Your Name]" at the end). The backend dispatch system will automatically append your verified signature with contact links. End IMMEDIATELY on the last sentence of your email body.
4. ANTI-AI CLICHÉS (NO ROBOTIC CORPORATE FLUFF): NEVER write stiff phrases like:
   - "regarding my technical experience to assist in your decision-making process"
   - "I look forward to the possibility of discussing how my skills can benefit..."
   - "I am writing to follow up on my previous application"
   - "I hope this email finds you well"
   - "Please do not hesitate to contact me"
   Write in a genuine, confident, human developer voice.
5. STARTING LINE: Start immediately with:
${greeting}
6. OUTPUT FORMAT: Return strictly the plain-text email body. No markdown fences (\`\`\`), no subject line, and no intro/outro commentary.`;

  const response = await callAIWithRetry(prompt, 3, 2000, { userId: profile.userId, action: 'Follow-up draft' });
  let rawText = response.text.replace(/```(?:html|json|markdown)?\s*([\s\S]*?)```/g, '$1').trim();

  // Strip any accidental email headers like "Subject: ..." or "Here is the follow-up:"
  rawText = rawText.replace(/^(?:Subject:.*?[\r\n]+|Here(?:'s| is).*?:[\r\n]+)/i, '').trim();

  // Ensure greeting is present
  if (!rawText.toLowerCase().startsWith('dear')) {
    rawText = `${greeting}\n\n${rawText}`;
  }

  // Clean placeholders and strip any trailing sign-off or [Your Name]
  let cleaned = cleanDraftEmailText(rawText, profile, companyName, roleName);
  cleaned = stripSignOff(cleaned, profile);

  return cleaned.trim();
}

function extractPortfolioUrl(resumeText) {
  if (!resumeText || typeof resumeText !== 'string') return '';
  // 1. Explicit keyword with optional protocol: e.g. "portfolio: https://akash.dev" or "website: akash.vercel.app"
  const kwMatch = resumeText.match(/(?:portfolio|website|site|web|link|live)\s*[:\-–]\s*(?:https?:\/\/)?([a-zA-Z0-9][-a-zA-Z0-9]*\.[a-zA-Z0-9_.\/:-]+)/i);
  if (kwMatch) {
    let url = kwMatch[1].trim().replace(/[,;)\]]+$/, '');
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    if (!/@|linkedin\.com|twitter\.com|x\.com/i.test(url)) {
      return url;
    }
  }

  // 2. Common developer portfolio domain patterns with or without https://
  const domainMatch = resumeText.match(/(?<!@)\b(?:https?:\/\/)?((?:www\.)?[a-zA-Z0-9-]+\.(?:dev|me|io|app|site|vercel\.app|netlify\.app|pages\.dev|github\.io)(?:\/[^\s,;)]*)?)\b/i);
  if (domainMatch) {
    let url = domainMatch[1].trim().replace(/[,;)\]]+$/, '');
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    if (!/@|linkedin\.com|twitter\.com|x\.com/i.test(url)) {
      return url;
    }
  }

  return '';
}

function getEffectivePortfolio(profile) {
  if (!profile) return '';
  if (profile.portfolio && typeof profile.portfolio === 'string' && profile.portfolio.trim()) {
    let p = profile.portfolio.trim();
    if (!/^https?:\/\//i.test(p)) p = `https://${p}`;
    return p;
  }
  const extracted = extractPortfolioUrl(profile.resumeText);
  if (extracted) return extracted;

  // Derive GitHub Pages portfolio URL from username if available
  let ghUser = profile.githubInsights?.username || '';
  if (!ghUser && profile.github) {
    const m = profile.github.match(/github\.com\/([a-zA-Z0-9_-]+)/i);
    if (m && m[1] && !['settings', 'pulls', 'issues', 'notifications'].includes(m[1].toLowerCase())) {
      ghUser = m[1];
    }
  }
  if (ghUser) {
    return `https://${ghUser}.github.io`;
  }

  return profile.github || '';
}

function buildSignatureLinks(profile) {
  const trackClick = require('./directLinks').directUrl;
  const links = [];
  const portfolioUrl = getEffectivePortfolio(profile);
  
  if (profile && profile.linkedin) links.push(`🔗 <a href="${trackClick(profile.linkedin)}">LinkedIn</a>`);
  if (profile && profile.github) links.push(`💻 <a href="${trackClick(profile.github)}">GitHub</a>`);
  if (portfolioUrl) links.push(`🌐 <a href="${trackClick(portfolioUrl)}">Portfolio</a>`);
  
  if (links.length === 0) {
    if (profile && profile.linkedin) links.push(`🔗 <a href="${trackClick(profile.linkedin || '')}">LinkedIn</a>`);
    if (profile && profile.github) links.push(`💻 <a href="${trackClick(profile.github || '')}">GitHub</a>`);
    if (portfolioUrl) links.push(`🌐 <a href="${trackClick(portfolioUrl)}">Portfolio</a>`);
  }
  return links.join(' | ');
}

function buildPlainTextSignature(profile) {
  const trackClick = require('./directLinks').directUrl;
  const portfolioUrl = getEffectivePortfolio(profile);
  const links = [];
  if (profile && profile.linkedin) links.push(`[LinkedIn](${trackClick(profile.linkedin)})`);
  if (profile && profile.github) links.push(`[GitHub](${trackClick(profile.github)})`);
  if (portfolioUrl) links.push(`[Portfolio](${trackClick(portfolioUrl)})`);

  const name = profile?.name || '';
  const phone = profile?.phone ? `${profile.phone}\n` : '';
  const linksLine = links.length > 0 ? `${links.join(' | ')}` : '';
  const nameLine = name ? `${name}\n` : '';
  return `Best Regards,\n${nameLine}${phone}${linksLine}`.trim();
}

/**
 * Tailors an email draft with minor, personalized phrasing variations for a specific company recipient.
 * Ensures individualized, high-deliverability outreach when contacting multiple company mailboxes.
 */
function tailorDraftForRecipient(baseDraft, recipient, company, role, profile = {}) {
  if (!baseDraft) return '';
  let draft = baseDraft.trim();
  const recEmail = (recipient?.email || (typeof recipient === 'string' ? recipient : '')).toLowerCase().trim();
  const hrName = recipient?.hrName || null;
  const type = recipient?.type || (recEmail.startsWith('hr@') ? 'hr' : recEmail.startsWith('talent@') ? 'talent' : recEmail.startsWith('recruitment@') ? 'recruitment' : recEmail.startsWith('careers@') ? 'careers' : recEmail.startsWith('jobs@') ? 'jobs' : 'general');
  const comp = company && !['unknown company', 'unknown'].includes(company.toLowerCase()) ? company.trim() : 'the team';
  const targetRole = role && !/recruiter|talent|hr|human resources|sourcing|acquisition|headhunter/i.test(role) ? role : 'software engineering';

  // Deterministic personalized greeting per AGENTS.md Rule 4
  let tailoredGreeting = `Hi ${comp} Team,`;
  if (hrName) {
    const firstName = hrName.trim().split(' ')[0];
    tailoredGreeting = `Hi ${firstName},`;
  } else if (type === 'hr') {
    tailoredGreeting = `Hi HR Team at ${comp},`;
  } else if (type === 'talent') {
    tailoredGreeting = `Hi Talent Acquisition Team at ${comp},`;
  } else if (type === 'recruitment' || type === 'jobs') {
    tailoredGreeting = `Hi Recruiting Team at ${comp},`;
  } else if (type === 'careers') {
    tailoredGreeting = `Hi ${comp} Careers Team,`;
  }

  // Replace existing opening greeting line with the tailored greeting
  if (/^(?:Hi|Hello|Dear)\s+[^,\n]+,/i.test(draft)) {
    draft = draft.replace(/^(?:Hi|Hello|Dear)\s+[^,\n]+,/i, tailoredGreeting);
  } else {
    draft = `${tailoredGreeting}\n\n${draft}`;
  }

  // Personalized framing for HR/recruiter outreach: focus on fresh openings and referrals based on profile
  const isHrRecipient = hrName || type === 'hr' || type === 'talent' || type === 'recruitment';
  if (isHrRecipient) {
    const teamLabel = hrName ? 'you' : (type === 'talent' ? 'your Talent Acquisition team' : 'your HR team');

    if (/I saw you're hiring for (?:a |the )?|I saw the opening for (?:a |the )?|I saw your job posting for (?:a |the )?/i.test(draft)) {
      draft = draft.replace(
        /(?:I saw you're hiring for (?:a |the )?|I saw the opening for (?:a |the )?|I saw your job posting for (?:a |the )?)([^.,\n]+?)(?: and wanted to reach out directly| and wanted to reach out|, and wanted to reach out)/i,
        `I wanted to reach out to ${teamLabel} directly to inquire about fresh software engineering openings (or the $1 role), or to explore potential internal referrals for your engineering teams`
      );
    } else if (!draft.toLowerCase().includes('fresh openings') && !draft.toLowerCase().includes('referral')) {
      draft = draft.replace(
        /(I(?:'ve| have) been actively (?:building|developing|working))/i,
        `I wanted to reach out to ${teamLabel} regarding fresh engineering openings or referrals as I$1`
      );
    }

    // Adapt closing to politely ask for a referral or pointer to hiring team
    if (!draft.toLowerCase().includes('refer me') && !draft.toLowerCase().includes('referral') && /would love to chat if my background looks like a fit/i.test(draft)) {
      draft = draft.replace(
        /would love to chat if my background looks like a fit for what you're building/i,
        "if your team has active or upcoming fresh openings, or if you could kindly refer me or point me to the hiring manager, I'd welcome a brief conversation"
      );
    }
  } else if (type === 'careers' && !draft.includes('careers team')) {
    draft = draft.replace(
      /(I(?:'ve| have) been actively (?:building|developing|working))/i,
      'I wanted to reach out to the careers team regarding the open role as I$1'
    );
  }

  return draft.trim();
}

module.exports = {
  isDomainLexicallyMatchingCompany,
  sendEmailViaAPI,
  checkGmailForReply,
  findThreadForRecipient,
  processBounces,
  autoBlockBouncedEmail,
  getInboxReplies,
  discoverEmailForJob,
  resolveCompanyDomain,
  isJobBoardOrAtsDomain,
  verifyEmail,
  checkMxRecords,
  validateEmailSyntax,
  formatEmailTextToHtml,
  cleanDraftEmailText,
  stripSignOff,
  generateFollowUpEmail,
  getEffectivePortfolio,
  buildSignatureLinks,
  buildPlainTextSignature,
  extractPortfolioUrl,
  tailorDraftForRecipient
};



