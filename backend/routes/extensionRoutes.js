const express = require('express');
const router = express.Router();
const multer = require('multer');
const pdfParse = require('pdf-parse');
const requireAuth = require('../middleware/requireAuth');
const Profile = require('../models/Profile');
const User = require('../models/User');
const Job = require('../models/Job');
const { callAIWithRetry } = require('../utils/ai');
const {
  resolveCompanyDomain,
  discoverEmailForJob,
  sendEmailViaAPI,
  formatEmailTextToHtml,
  cleanDraftEmailText,
  stripSignOff,
  getEffectivePortfolio
} = require('../utils/email');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

// Every extension operation uses the authenticated tenant, including AI endpoints.
router.use(requireAuth);
router.use('/resume-versions', require('./resumeVersionRoutes'));
router.post('/capture-job', require('../utils/extensionCapture').createCaptureHandler());

// 1. Health / Status Check
router.get('/status', async (req, res) => {
  const authHeader = req.headers.authorization;
  let userEmail = null;
  let authenticated = false;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const jwt = require('jsonwebtoken');
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id).select('email');
      if (user) {
        userEmail = user.email;
        authenticated = true;
      }
    } catch (_) {}
  }

  res.json({
    success: true,
    server: 'AI Job Finder & Autofill Engine',
    version: '1.0.0',
    authenticated,
    userEmail
  });
});

// Config for Extension AI Fallbacks (Groq + Gemini API keys)
router.get('/ai-config', (req, res) => {
  res.json({
    success: true,
    groqConfigured: Boolean(process.env.GROQ_API_KEY),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY)
  });
});

// 2. Fetch Autofill Profile for Active User
router.get('/profile', async (req, res) => {
  try {
    let userId = null;
    let user = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const jwt = require('jsonwebtoken');
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        userId = decoded.id;
        user = await User.findById(userId).select('email');
      } catch (_) {}
    }

    let profile = userId ? await Profile.findOne({ userId }) : null;
    if (!profile) {
      profile = await Profile.findOne({ userId: req.user.id });
    }

    if (!profile) {
      return res.status(404).json({ error: 'Profile not found. Please configure your profile first.' });
    }

    if (!user && profile.userId) {
      try {
        user = await User.findById(profile.userId).select('email');
      } catch (_) {}
    }

    const fullName = (profile.name || '').trim();
    const nameParts = fullName.split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName = nameParts.slice(1).join(' ') || '';

    // Clean top repos and prioritize user's selectedRepoNames from web app profile tab
    const priorityNames = Array.isArray(profile.selectedRepoNames) ? profile.selectedRepoNames : [];
    const allInsightRepos = (profile.githubInsights?.repos || []).map(r => ({
      name: r.name,
      description: r.description || '',
      language: r.language || '',
      url: r.url || (profile.github ? `${profile.github.replace(/\/$/, '')}/${r.name}` : ''),
      stars: r.stars || 0,
      isPriority: priorityNames.includes(r.name)
    }));

    allInsightRepos.sort((a, b) => (b.isPriority ? 1 : 0) - (a.isPriority ? 1 : 0));
    const topRepos = allInsightRepos.slice(0, 10);

    const effectiveProjectUrl = profile.projectUrl || (topRepos.length > 0 ? topRepos[0].url : (profile.github || ''));

    res.json({
      success: true,
      profile: {
        fullName,
        firstName,
        lastName,
        fatherName: profile.fatherName || '',
        preferredName: profile.preferredName || '',
        email: user?.email || profile.emailUser || '',
        phone: profile.phone || '',
        addressLine1: profile.addressLine1 || '',
        city: profile.city || '',
        state: profile.state || '',
        postalCode: profile.postalCode || '',
        country: profile.country || 'India',
        authorizedToWork: profile.authorizedToWork !== false,
        requireSponsorship: !!profile.requireSponsorship,
        formerEmployee: !!profile.formerEmployee,
        linkedin: profile.linkedin || '',
        github: profile.github || '',
        portfolio: profile.portfolio || '',
        resumeUrl: profile.resumeUrl || profile.cvUrl || '',
        projectUrl: effectiveProjectUrl,
        title: profile.title || '',
        experienceLevel: profile.experienceLevel || 'Mid',
        skills: profile.skills || [],
        workExperience: profile.workExperience || [],
        education: profile.education || [],
        achievements: profile.achievements || [],
        hasResumePdf: !!(profile.resumePdf || profile.resumeDocxFilename),
        resumeFilename: profile.resumeDocxFilename || profile.resumeFilename || '',
        resumePdfBase64: profile.resumePdf ? profile.resumePdf.toString('base64') : null,
        selectedRepoNames: profile.selectedRepoNames || [],
        learnedRules: profile.learnedRules || [],
        repos: topRepos
      }
    });
  } catch (err) {
    console.error('[Extension API] Failed to fetch profile:', err);
    res.status(500).json({ error: 'Failed to retrieve profile data' });
  }
});

// 2b. Update Extended Profile from Extension Sidebar
router.put('/profile', requireAuth, async (req, res) => {
  try {
    let profile = await Profile.findOne({ userId: req.user.id });
    if (!profile) {
      profile = new Profile({ userId: req.user.id });
    }

    const {
      name,
      firstName,
      lastName,
      fatherName,
      preferredName,
      email,
      phone,
      addressLine1,
      city,
      state,
      postalCode,
      country,
      authorizedToWork,
      requireSponsorship,
      formerEmployee,
      linkedin,
      github,
      portfolio,
      resumeUrl,
      cvUrl,
      projectUrl,
      title,
      skills,
      workExperience,
      education
    } = req.body;

    const computedName = name || (firstName || lastName ? `${firstName || ''} ${lastName || ''}`.trim() : undefined);
    if (computedName !== undefined) profile.name = computedName;
    if (fatherName !== undefined) profile.fatherName = fatherName;
    if (preferredName !== undefined) profile.preferredName = preferredName;
    if (phone !== undefined) profile.phone = phone;
    if (addressLine1 !== undefined) profile.addressLine1 = addressLine1;
    if (city !== undefined) profile.city = city;
    if (state !== undefined) profile.state = state;
    if (postalCode !== undefined) profile.postalCode = postalCode;
    if (country !== undefined) profile.country = country;
    if (authorizedToWork !== undefined) profile.authorizedToWork = authorizedToWork;
    if (requireSponsorship !== undefined) profile.requireSponsorship = requireSponsorship;
    if (formerEmployee !== undefined) profile.formerEmployee = formerEmployee;
    if (linkedin !== undefined) profile.linkedin = linkedin;
    if (github !== undefined) profile.github = github;
    if (portfolio !== undefined) profile.portfolio = portfolio;
    if (resumeUrl !== undefined) profile.resumeUrl = resumeUrl;
    else if (cvUrl !== undefined) profile.resumeUrl = cvUrl;
    if (projectUrl !== undefined) profile.projectUrl = projectUrl;
    if (title !== undefined) profile.title = title;
    if (Array.isArray(skills)) profile.skills = skills;
    if (Array.isArray(workExperience)) profile.workExperience = workExperience;
    if (Array.isArray(education)) profile.education = education;

    await profile.save();
    res.json({ success: true, message: 'Profile updated successfully!', profile });
  } catch (err) {
    console.error('[Extension API] Failed to update profile:', err);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// 2c. Get Active Resume Data & Base64 Binary for 1-Click Attachment
router.get('/resume', requireAuth, async (req, res) => {
  try {
    const profile = await Profile.findOne({ userId: req.user.id }).select('+resumeDocx');
    if (!profile) return res.status(404).json({ error: 'Profile not found' });

    const wordSource = require('../utils/docxResume').fromProfile(profile);
    if (wordSource) {
      return res.json({ success: true, hasResumePdf: true, format: 'docx',
        resumeFilename: wordSource.filename, mimeType: require('../utils/docxResume').MIME,
        resumePdfBase64: wordSource.buffer.toString('base64') });
    }
    res.json({
      success: true,
      hasResumePdf: !!profile.resumePdf,
      resumeFilename: profile.resumeFilename || 'resume.pdf',
      skills: profile.skills || [],
      workExperience: profile.workExperience || [],
      education: profile.education || [],
      resumePdfBase64: profile.resumePdf ? profile.resumePdf.toString('base64') : null
    });
  } catch (err) {
    console.error('[Extension API] Failed to fetch resume:', err);
    res.status(500).json({ error: 'Failed to retrieve resume data' });
  }
});

// 2d. Direct Resume Upload from Extension Sidebar (PDF or JSON with base64)
router.post('/resume-upload', requireAuth, upload.single('resume'), async (req, res) => {
  try {
    const sourceFilename = req.file?.originalname || req.body?.filename || '';
    if (/\.docx$/i.test(sourceFilename)) return await require('../utils/resumeSource').uploadWordSource(req, res);
    let dataBuffer = null;
    let filename = 'resume.pdf';

    if (req.file) {
      dataBuffer = req.file.buffer;
      filename = req.file.originalname || 'resume.pdf';
    } else if (req.body?.base64) {
      const cleanBase64 = req.body.base64.includes('base64,') 
        ? req.body.base64.split('base64,')[1] 
        : req.body.base64;
      dataBuffer = Buffer.from(cleanBase64, 'base64');
      filename = req.body.filename || 'resume.pdf';
    }

    if (!dataBuffer || dataBuffer.length === 0) {
      return res.status(400).json({ error: 'No resume file provided' });
    }

    let rawText = '';
    try {
      if (filename.toLowerCase().endsWith('.pdf') || dataBuffer.slice(0, 4).toString() === '%PDF') {
        const parsedPdf = await pdfParse(dataBuffer);
        rawText = parsedPdf.text || '';
      } else {
        rawText = dataBuffer.toString('utf8');
      }
    } catch (pdfErr) {
      console.warn('[Extension API] pdf-parse warning:', pdfErr.message);
      rawText = dataBuffer.toString('utf8');
    }

    let profile = await Profile.findOne({ userId: req.user.id });
    if (!profile) {
      profile = new Profile({ userId: req.user.id });
    }

    profile.resumePdf = dataBuffer;
    profile.resumeFilename = filename;
    profile.resumeText = rawText;

    // AI Extraction of structured skills, work experience, education, titles
    try {
      const prompt = `Extract all relevant professional details from this resume text:
1. Core skills (array of strings, e.g. ["React", "Node.js", "Python", "Docker"])
2. Full name
3. Current professional title
4. Phone number
5. LinkedIn URL, GitHub URL, and personal portfolio URL
6. Work experience list: array of objects with { "company": "Company Name", "title": "Job Title", "location": "City, Country or Remote", "startDate": "e.g. Jan 2022", "endDate": "e.g. Present", "isCurrent": true/false, "description": "Responsibilities/achievements" }
7. Education list: array of objects with { "institution": "University Name", "degree": "Degree (e.g. B.Tech)", "fieldOfStudy": "Major", "startYear": "2018", "endYear": "2022", "grade": "" }

Return ONLY a valid JSON object matching this schema:
{
  "skills": ["skill1", "skill2"],
  "name": "Full Name",
  "title": "Title",
  "phone": "Phone",
  "linkedin": "url",
  "github": "url",
  "portfolio": "url",
  "workExperience": [
    {
      "company": "Company",
      "title": "Role",
      "location": "Location",
      "startDate": "Start",
      "endDate": "End",
      "isCurrent": false,
      "description": "Details"
    }
  ],
  "education": [
    {
      "institution": "School",
      "degree": "Degree",
      "fieldOfStudy": "Field",
      "startYear": "Year",
      "endYear": "Year",
      "grade": ""
    }
  ]
}

Resume text:
${rawText.substring(0, 5000)}
`;
      const aiRes = await callAIWithRetry(prompt, 3, 2000);
      let jsonStr = aiRes.text;
      const match = jsonStr.match(/```(?:json)?([\s\S]*?)```/);
      if (match) jsonStr = match[1].trim();
      const parsed = JSON.parse(jsonStr);

      if (Array.isArray(parsed.skills) && parsed.skills.length > 0) profile.skills = parsed.skills;
      if (Array.isArray(parsed.workExperience) && parsed.workExperience.length > 0) profile.workExperience = parsed.workExperience;
      if (Array.isArray(parsed.education) && parsed.education.length > 0) profile.education = parsed.education;

      if (parsed.name && !profile.name) profile.name = parsed.name;
      if (parsed.title) profile.title = parsed.title;
      if (parsed.phone && !profile.phone) profile.phone = parsed.phone;
      if (parsed.linkedin && !profile.linkedin) profile.linkedin = parsed.linkedin;
      if (parsed.github && !profile.github) profile.github = parsed.github;
      if (parsed.portfolio && !profile.portfolio) profile.portfolio = parsed.portfolio;
    } catch (aiErr) {
      console.warn('[Extension Resume Parse] AI extraction notice:', aiErr.message);
    }

    await profile.save();

    res.json({
      success: true,
      message: `✓ Successfully uploaded & parsed "${filename}"!`,
      profile: {
        hasResumePdf: true,
        resumeFilename: filename,
        skills: profile.skills || [],
        workExperience: profile.workExperience || [],
        education: profile.education || [],
        resumePdfBase64: dataBuffer.toString('base64'),
        name: profile.name,
        title: profile.title,
        phone: profile.phone,
        linkedin: profile.linkedin,
        github: profile.github,
        portfolio: profile.portfolio
      }
    });
  } catch (err) {
    console.error('[Extension API] Failed to upload resume:', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to process and parse resume file' });
  }
});

// 2c. Brain: Get & Save Learned Rules
router.get('/brain', requireAuth, async (req, res) => {
  try {
    const profile = await Profile.findOne({ userId: req.user.id });
    if (!profile) return res.json({ success: true, learnedRules: [] });

    // Auto-clean any legacy corrupted rules (e.g. sidebar profile fields like prof-* or ai-*)
    const initialLen = profile.learnedRules?.length || 0;
    profile.learnedRules = (profile.learnedRules || []).filter(r => {
      const key = (r.fieldKey || '').toLowerCase().trim();
      const val = (r.value || '').trim();
      const isEssay = val.length > 150 || /describe|explain|trace|webhook|schema|architecture|walkthrough|challenge|tell us|give one|built|coding assistant/i.test(key);
      return !key.startsWith('prof-') && !key.startsWith('ai-') && key.length > 1 && !isEssay;
    });

    if (profile.learnedRules.length !== initialLen) {
      await profile.save();
    }

    res.json({ success: true, learnedRules: profile.learnedRules });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve brain rules' });
  }
});

router.post('/brain', requireAuth, async (req, res) => {
  try {
    const { fieldKey, domain, value } = req.body;
    if (!fieldKey || !fieldKey.trim()) {
      return res.status(400).json({ error: 'fieldKey is required' });
    }

    const normKey = fieldKey.toLowerCase().trim();
    // NEVER save sidebar profile input IDs as brain rules
    if (normKey.startsWith('prof-') || normKey.startsWith('ai-') || normKey.length < 2) {
      return res.status(400).json({ error: 'Sidebar profile fields cannot be saved as brain rules' });
    }

    // Do not save malformed emails or incomplete phone numbers
    const valTrimmed = (value || '').trim();

    // DO NOT save dynamic screening questions or long essays as static brain rules
    if (valTrimmed.length > 150 || /describe|explain|trace|webhook|schema|architecture|walkthrough|challenge|tell us|give one|built|coding assistant/i.test(normKey)) {
      return res.status(400).json({ error: 'Dynamic screening questions and essays are tailored per job and cannot be saved as static brain rules' });
    }
    if ((normKey.includes('email') || normKey === 'e-mail') && (!valTrimmed.includes('@') || !valTrimmed.includes('.'))) {
      return res.status(400).json({ error: 'Incomplete email cannot be saved as brain rule' });
    }
    if ((normKey.includes('phone') || normKey.includes('mobile')) && valTrimmed.replace(/\D/g, '').length < 10) {
      return res.status(400).json({ error: 'Incomplete phone number cannot be saved as brain rule' });
    }

    const normDomain = (domain || '*').toLowerCase().trim();

    // 1. Atomically remove any existing rule for this fieldKey/domain and purge corrupted entries
    await Profile.updateOne(
      { userId: req.user.id },
      {
        $pull: {
          learnedRules: {
            $or: [
              { fieldKey: normKey, domain: normDomain },
              { fieldKey: /^prof-/i },
              { fieldKey: /^ai-/i }
            ]
          }
        }
      }
    );

    // 2. Atomically push updated rule (prevents Mongoose VersionError concurrency conflicts)
    const updatedProfile = await Profile.findOneAndUpdate(
      { userId: req.user.id },
      {
        $push: {
          learnedRules: {
            fieldKey: normKey,
            domain: normDomain,
            value: value || '',
            updatedAt: new Date()
          }
        }
      },
      { new: true, runValidators: true, select: 'learnedRules' }
    );

    if (!updatedProfile) return res.status(404).json({ error: 'Profile not found' });

    res.json({
      success: true,
      message: `Learned preference for "${fieldKey}"!`,
      learnedRules: updatedProfile.learnedRules || []
    });
  } catch (err) {
    console.error('[Extension API] Failed to save brain rule:', err);
    res.status(500).json({ error: 'Failed to save learned rule' });
  }
});

router.delete('/brain', requireAuth, async (req, res) => {
  try {
    const { fieldKey, domain, clearAll } = req.body || {};

    if (clearAll) {
      const updated = await Profile.findOneAndUpdate(
        { userId: req.user.id },
        { $set: { learnedRules: [] } },
        { new: true, select: 'learnedRules' }
      );
      return res.json({ success: true, message: 'All brain rules cleared', learnedRules: [] });
    }

    if (!fieldKey) {
      return res.status(400).json({ error: 'fieldKey is required' });
    }

    const normKey = fieldKey.toLowerCase().trim();
    const normDomain = (domain || '*').toLowerCase().trim();

    const pullCondition = normDomain === '*'
      ? { fieldKey: normKey }
      : { fieldKey: normKey, domain: normDomain };

    const updated = await Profile.findOneAndUpdate(
      { userId: req.user.id },
      { $pull: { learnedRules: pullCondition } },
      { new: true, select: 'learnedRules' }
    );

    res.json({
      success: true,
      message: `Deleted rule "${fieldKey}"`,
      learnedRules: updated?.learnedRules || []
    });
  } catch (err) {
    console.error('[Extension API] Failed to delete brain rule:', err);
    res.status(500).json({ error: 'Failed to delete brain rule' });
  }
});

// 3. AI Screening Question Generator
router.post('/generate-answer', async (req, res) => {
  try {
    const { question, jobDescription, role, company, profile: clientProfile, maxLength, minWords, minChars } = req.body;

    if (!question || !question.trim()) {
      return res.status(400).json({ error: 'Question text is required' });
    }

    let userId = null;
    let profile = null;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const jwt = require('jsonwebtoken');
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        userId = decoded.id;
        profile = await Profile.findOne({ userId });
      } catch (_) {}
    }

    if (!profile && clientProfile) {
      profile = clientProfile;
    }

    if (!profile) {
      profile = await Profile.findOne({ userId: req.user.id });
    }

    if (!profile) {
      return res.status(404).json({ error: 'Profile not found. Please sync your profile in the extension.' });
    }

    const qLower = (question || '').toLowerCase().trim();

    // 1. Repository / Project / Walkthrough link (e.g. "Link to one real full-stack product, repository, or sanitized walkthrough")
    if (
      qLower.includes('link to one real') ||
      qLower.includes('link to one') ||
      (qLower.includes('link') && (qLower.includes('repository') || qLower.includes('product') || qLower.includes('walkthrough') || qLower.includes('project') || qLower.includes('code'))) ||
      qLower.includes('repo url') ||
      qLower.includes('repository url') ||
      qLower.includes('github repo')
    ) {
      const priorityNames = Array.isArray(profile.selectedRepoNames) ? profile.selectedRepoNames : [];
      const allRepos = Array.isArray(profile.repos) ? profile.repos : (profile.githubInsights?.repos || []);
      const ghBase = (profile.github || '').replace(/\/$/, '');

      let repoUrl = profile.projectUrl || profile.repoUrl || null;

      if (!repoUrl && priorityNames.length > 0) {
        const priorityMatch = priorityNames.map(name => {
          const found = allRepos.find(r => (r.name || '').toLowerCase() === name.toLowerCase());
          return found ? (found.url || (ghBase ? `${ghBase}/${found.name}` : '')) : (ghBase ? `${ghBase}/${name}` : '');
        }).find(Boolean);
        if (priorityMatch) repoUrl = priorityMatch;
      }

      if (!repoUrl && allRepos.length > 0) {
        const candidate = allRepos[0];
        repoUrl = candidate.url || (ghBase ? `${ghBase}/${candidate.name}` : '');
      }

      if (!repoUrl) {
        repoUrl = profile.projectUrl || ghBase || profile.portfolio || '';
      }

      if (repoUrl && !repoUrl.startsWith('http')) repoUrl = 'https://' + repoUrl;
      return res.json({ success: true, answer: repoUrl });
    }

    // 2. Resume / CV URL (shareable link)
    if (
      qLower.includes('resume') ||
      qLower.includes('résumé') ||
      qLower.includes('cv url') ||
      qLower.includes('cv link') ||
      qLower.includes('drive link') ||
      (qLower.includes('shareable link') && !qLower.includes('project'))
    ) {
      let cvUrl = profile.resumeUrl || profile.cvUrl || profile.resumeDriveUrl || '';
      if (cvUrl && !cvUrl.startsWith('http')) cvUrl = 'https://' + cvUrl;
      return res.json({ success: true, answer: cvUrl });
    }

    // 3. LinkedIn URL
    if (qLower.includes('linkedin') && (qLower.includes('url') || qLower.includes('link') || qLower.includes('profile'))) {
      let liUrl = profile.linkedin || '';
      if (liUrl && !liUrl.startsWith('http')) liUrl = 'https://' + liUrl;
      return res.json({ success: true, answer: liUrl });
    }

    // 4. GitHub URL
    if (qLower.includes('github') && (qLower.includes('url') || qLower.includes('link') || qLower.includes('profile'))) {
      let ghUrl = profile.github || '';
      if (ghUrl && !ghUrl.startsWith('http')) ghUrl = 'https://' + ghUrl;
      return res.json({ success: true, answer: ghUrl });
    }

    // 5. Portfolio URL
    if (qLower.includes('portfolio') && (qLower.includes('url') || qLower.includes('link') || qLower.includes('site'))) {
      let pUrl = profile.portfolio || profile.github || '';
      if (pUrl && !pUrl.startsWith('http')) pUrl = 'https://' + pUrl;
      return res.json({ success: true, answer: pUrl });
    }

    const maxChars = maxLength && !isNaN(Number(maxLength)) && Number(maxLength) > 20 ? Number(maxLength) : null;
    const { location } = req.body;

    // 6. Visa Status / Work Authorization / Sponsorship / Citizenship
    const isVisaOrAuth =
      qLower.includes('visa') ||
      qLower.includes('authorized to work') ||
      qLower.includes('work authorization') ||
      qLower.includes('sponsorship') ||
      qLower.includes('citizenship') ||
      qLower.includes('citizen') ||
      qLower.includes('work permit') ||
      qLower.includes('right to work') ||
      qLower.includes('immigration');

    if (isVisaOrAuth) {
      const candidateCountry = (profile.country || 'India').trim();
      const isIndian = candidateCountry.toLowerCase() === 'india';

      const jobContext = `${location || ''} ${jobDescription || ''} ${company || ''} ${role || ''}`.toLowerCase();
      const isIndiaJob = jobContext.includes('india') || jobContext.includes('bengaluru') || jobContext.includes('bangalore') || jobContext.includes('chennai') || jobContext.includes('pune') || jobContext.includes('mumbai') || jobContext.includes('hyderabad') || jobContext.includes('gurgaon') || jobContext.includes('noida') || jobContext.includes('delhi');
      const isUSJob = jobContext.includes('united states') || jobContext.includes('usa') || jobContext.includes('us citizen') || jobContext.includes('us work');

      let visaAnswer = '';
      if (isIndian) {
        if (isIndiaJob || (!isUSJob && !location)) {
          visaAnswer = `I am a citizen of India with full legal authorization to work in India, and I do not require any visa sponsorship for positions located in India.`;
        } else {
          visaAnswer = `I am an Indian citizen currently located in India. For on-site positions in this country, I would require employment visa sponsorship, but I am also fully eligible and equipped to work remotely.`;
        }
      } else {
        visaAnswer = profile.authorizedToWork !== false
          ? `I am a citizen of ${candidateCountry} with full authorization to work, and do not require visa sponsorship.`
          : `I am currently based in ${candidateCountry} and will require work visa sponsorship for on-site employment.`;
      }

      if (maxChars && visaAnswer.length > maxChars) {
        visaAnswer = visaAnswer.slice(0, maxChars).trim();
      }
      return res.json({ success: true, answer: visaAnswer });
    }

    // 7. Salary / Compensation / CTC (Dynamic, realistic fresher guessing)
    const isSalaryOrComp =
      qLower.includes('salary') ||
      qLower.includes('compensation') ||
      qLower.includes('ctc') ||
      qLower.includes('pay expectation') ||
      qLower.includes('desired pay') ||
      qLower.includes('target pay') ||
      qLower.includes('desired salary') ||
      qLower.includes('expected salary');

    if (isSalaryOrComp) {
      if (profile.desiredSalary) {
        return res.json({ success: true, answer: String(profile.desiredSalary) });
      }

      return res.json({ success: false, needsInput: true, answer: '', error: 'Add your desired compensation in Profile Settings before autofilling this answer.' });
    }

    // 8. Notice Period / Availability / Start Date
    const isNoticeOrAvailability =
      qLower.includes('notice period') ||
      qLower.includes('start date') ||
      qLower.includes('available to start') ||
      qLower.includes('when are you available') ||
      qLower.includes('how soon can you start') ||
      qLower.includes('availability to start');

    if (isNoticeOrAvailability) {
      if (!profile.availability) return res.json({ success: false, needsInput: true, answer: '', error: 'Add your confirmed availability in Profile Settings.' });
      return res.json({ success: true, answer: profile.availability });
    }

    // Smart Question Intent Classification
    const isSkills = /\b(best skills|better than most|top qualities|top 3 qualities|what are you good at|technologies you are|core competencies|key strengths|what sets you apart|superpower|list down.*technologies)\b/i.test(qLower);
    const isComplex = /\b(complex|biggest product|biggest feature|scale of the product|scale|most challenging project|high volume|architecture|throughput)\b/i.test(qLower);
    const isTechChallenge = /\b(technological challenge|technical challenge|challenge where you|difficult bug|problem you solved|hardest bug|bottleneck|obstacle)\b/i.test(qLower);
    const isSocialImpact = /\b(vulnerable|society|social|real-world challenges|help people|humanitarian|underprivileged|community|ethics|impact on society|marginalized)\b/i.test(qLower);
    const isWhyCompany = /\b(why do you want to work|why this company|why join|why should we hire|what excites you|interest in (this|our))\b/i.test(qLower);
    const isTeamwork = /\b(conflict|disagree|disagreement|teamwork|working with others|pressure|tight deadline|difficult colleague)\b/i.test(qLower);

    const intentGuidance = 'Use only the saved skills, project descriptions, achievements, and work experience below. Do not assume a technology stack or invent accomplishments. If there is no relevant evidence, ask for the missing facts.';
    function getBenchmarkAnswer() { return require('../utils/candidateFacts').evidence(profile) || null; }

    function isQualityAnswer(text) {
      if (!text || typeof text !== 'string') return false;
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      const lower = text.toLowerCase();

      // 1. If the webpage explicitly requested a minimum word count (e.g. 50 words minimum)
      if (effectiveMinWords && words < effectiveMinWords) {
        return false; // AI response fell short of the page's required minimum
      }

      // 2. Must be a substantive response (at least 20 words)
      if (words < 20) return false;

      // 3. Reject canned repetitive project openers on general questions (skills, why company, social impact, teamwork)
      if (/^(i built|in my project|for my project|during my project|through my project)\b/i.test(lower.trim())) {
        if (!isComplex && !isTechChallenge && !qLower.includes('project')) {
          return false;
        }
      }

      return true;
    }

    const topSkills = (profile.skills || []).slice(0, 8).join(', ');

    // Smart length guidance: handles minWords (e.g. 50 words minimum) and enforces 65-85 words
    const effectiveMinWords = minWords && !isNaN(Number(minWords)) && Number(minWords) > 5 ? Number(minWords) : null;
    let lengthRule = '';
    if (effectiveMinWords) {
      const targetMin = Math.max(effectiveMinWords + 8, 65);
      const targetMax = Math.max(effectiveMinWords + 25, 85);
      lengthRule = `WORD COUNT REQUIREMENT: Must be AT LEAST ${effectiveMinWords + 2} words (NEVER fewer than ${effectiveMinWords} words; target ${targetMin} to ${targetMax} words total).`;
    } else if (maxChars && maxChars < 350) {
      lengthRule = `STRICT CHARACTER LIMIT: Total length MUST be under ${maxChars - 10} characters. Keep it brief, crisp, and finish all sentences completely.`;
    } else {
      lengthRule = `LENGTH: 65 to 85 words (around 420 to 550 characters). Never write fewer than 58 words so you safely exceed 50-word minimum application thresholds.`;
    }

    // Collect available portfolio repos dynamically from profile
    const allCandidateRepos = (
      (profile.githubInsights?.repos && profile.githubInsights.repos.length > 0)
        ? profile.githubInsights.repos
        : (profile.repos || profile.topRepos || [])
    );

    let reposPortfolioText = '';
    if (allCandidateRepos.length > 0) {
      reposPortfolioText = allCandidateRepos.slice(0, 8).map(r => 
        `- ${r.name} (${r.language || 'Full Stack'}): ${r.description || 'Description not provided'}`
      ).join('\n');
    } else if (profile.workExperience && profile.workExperience.length > 0) {
      reposPortfolioText = profile.workExperience.slice(0, 3).map(w =>
        `- ${w.title} at ${w.company}: ${w.description || 'Description not provided'}`
      ).join('\n');
    } else {
      reposPortfolioText = 'No verified projects or work experience provided. Do not invent any.';
    }

    const prompt = `You are an expert software engineer candidate answering an interview screening question directly on a job application form.
Write in first person ("I"). Write intelligently, authentically, and conversationally.

QUESTION TO ANSWER:
"${question}"

TARGET ROLE & COMPANY:
${role || 'Software Engineer'} at ${company || 'the hiring company'}

CANDIDATE TECHNICAL BACKGROUND:
- Primary Technologies: ${topSkills || 'Not provided'}
- Real Projects & Experience:
${reposPortfolioText}

${intentGuidance ? intentGuidance + '\n\n' : ''}CRITICAL RULES — READ CAREFULLY:
1. ANSWER THE QUESTION FIRST AND DIRECTLY:
   - Your very first sentence MUST answer the question directly.
   - NEVER begin your answer with "I built [Project name]" or "In my project [Project name]". That is a canned, spammy response and looks completely fake.
   - If asked about your best skills: State your core technical proficiencies and explain WHY you are exceptionally good at them.
   - If asked about your biggest/most complex product: Focus on architectural complexity, worker queues, and scale.
   - If asked about helping the vulnerable in society: Answer the humanitarian and ethical question directly with insight.
2. DIVERSIFY YOUR TECHNICAL REFERENCES:
   - Do NOT fixate on or repeat a single project for every question. Reference the most relevant technologies, architectural patterns, and systems from your background that directly answer the prompt.
3. ${lengthRule}
4. TONE & STYLE: Natural, confident, direct, and pragmatic. No robotic fluff (never say "passionate", "thrive", "testament", "seamlessly", "in conclusion"). Never start with "Certainly" or "Here is".
5. NO MARKDOWN: Zero asterisks, no hashes, no bullet symbols. Plain text only.
6. FINISH ALL SENTENCES: Every sentence must end with a period. Never cut off mid-thought.`;

    let finalAnswer = '';
    try {
      const answerObj = await callAIWithRetry(prompt, 3, 2000, {
        action: 'Extension Question Answer',
        userId: userId || req.user?.id || null
      });

      const rawAnswer = answerObj?.text || (typeof answerObj === 'string' ? answerObj : '');
      let cleanedAnswer = rawAnswer
        ? rawAnswer.replace(/^["']|["']$/g, '').replace(/[*#_`]/g, '').trim()
        : '';

      if (isQualityAnswer(cleanedAnswer)) {
        finalAnswer = cleanedAnswer;
      }
    } catch (err) {
      console.warn('[Extension API] AI generation error:', err.message);
    }

    if (!finalAnswer) {
      finalAnswer = getBenchmarkAnswer() || '';
      if (!finalAnswer) return res.json({ success: false, needsInput: true, answer: '', error: 'Add relevant confirmed experience to your profile before generating this answer.' });
    }

    // If maxChars constraint exists, strictly enforce safety clamp
    if (maxChars && finalAnswer.length > maxChars) {
      const sliced = finalAnswer.slice(0, maxChars);
      const lastSentenceEnd = Math.max(
        sliced.lastIndexOf('. '),
        sliced.lastIndexOf('.\n'),
        sliced.lastIndexOf('.'),
        sliced.lastIndexOf('!'),
        sliced.lastIndexOf('?')
      );
      if (lastSentenceEnd > 40) {
        finalAnswer = sliced.slice(0, lastSentenceEnd + 1).trim();
      } else {
        const lastSpace = sliced.lastIndexOf(' ');
        finalAnswer = (lastSpace > 0 ? sliced.slice(0, lastSpace) : sliced).trim();
        if (!/[.!?]$/.test(finalAnswer)) finalAnswer += '.';
      }
    }

    res.json({ success: true, answer: finalAnswer });
  } catch (err) {
    console.error('[Extension API] Failed to generate answer:', err);
    res.status(500).json({ error: err.message || 'Failed to generate answer' });
  }
});

// 4. Log Applied Job Directly to MongoDB
router.post('/log-job', requireAuth, async (req, res) => {
  try {
    const { company, role, url, status, notes } = req.body;
    if (!company || !company.trim()) {
      return res.status(400).json({ error: 'Company name is required' });
    }

    // Check if job already exists for user
    const existing = await Job.findOne({
      userId: req.user.id,
      company: new RegExp(`^${company.trim()}$`, 'i'),
      isDeleted: { $ne: true }
    });

    if (existing) {
      existing.status = status || 'Applied';
      if (url) existing.url = url;
      await existing.save();
      return res.json({ success: true, message: 'Job already existed; updated status to Applied', job: existing });
    }

    const newJob = new Job({
      userId: req.user.id,
      company: company.trim(),
      role: (role || 'Software Engineer').trim(),
      url: url || '',
      status: status || 'Applied',
      source: 'Browser Extension Autofill',
      notes: notes || 'Applied via Chrome Extension 1-Click Autofill',
      sentAt: new Date()
    });

    await newJob.save();
    res.json({ success: true, message: 'Job logged successfully to tracker!', job: newJob });
  } catch (err) {
    console.error('[Extension API] Failed to log job:', err);
    res.status(500).json({ error: 'Failed to log job' });
  }
});

// ── 5. ATS Resume Match & Keyword Gap Detector ─────────────────────────────
const TECH_KEYWORDS = [
  'javascript','typescript','python','java','go','golang','rust','ruby','php','swift',
  'kotlin','c++','c#','csharp','dart','scala','elixir','sql','nosql',
  'react','vue','angular','svelte','next','nextjs','next.js','nuxt','remix','tailwind','css','html',
  'node','nodejs','node.js','express','fastapi','flask','django','spring','nest','nestjs','graphql','rest','api','grpc',
  'postgres','postgresql','mysql','mongodb','mongo','redis','elasticsearch','dynamodb','supabase','firebase','prisma',
  'docker','kubernetes','k8s','aws','gcp','azure','terraform','ci/cd','cicd','github actions','jenkins','linux',
  'ai','ml','machine learning','deep learning','llm','gemini','openai','langchain','pytorch','tensorflow',
  'mobile','ios','android','react native','flutter',
  'microservices','monorepo','full-stack','fullstack','backend','frontend','distributed systems','system design',
  'automation','scraper','scraping','websocket','socket','queue','kafka','rabbitmq'
];

router.post('/match-score', async (req, res) => {
  try {
    const { role, company, jobDescription, profile: clientProfile, persona } = req.body;
    let userId = null;
    let profile = null;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const jwt = require('jsonwebtoken');
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        userId = decoded.id;
        profile = await Profile.findOne({ userId });
      } catch (_) {}
    }
    if (!profile && clientProfile) profile = clientProfile;
    if (!profile) profile = await Profile.findOne({ userId: req.user.id });

    const jdText = `${role || ''} ${company || ''} ${jobDescription || ''}`.toLowerCase();
    
    // Candidate's known skill inventory
    const candidateSkills = (profile?.skills || []).map(s => s.toLowerCase().trim());
    const candidateResumeText = (profile?.resumeText || '').toLowerCase();
    const candidateRepos = (profile?.githubInsights?.repos || profile?.repos || []).map(r => `${r.name || ''} ${r.language || ''} ${r.description || ''}`.toLowerCase()).join(' ');
    const candidateFullCorpus = `${candidateSkills.join(' ')} ${candidateResumeText} ${candidateRepos}`;

    // Extract JD technical keywords
    const jdFoundKeywords = [];
    for (const kw of TECH_KEYWORDS) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|[\\s,;/()\\-])${escaped}(?:[\\s,;/()\\-.]|$)`, 'i');
      if (regex.test(jdText)) {
        jdFoundKeywords.push(kw);
      }
    }

    // Categorize matched vs missing
    const matched = [];
    const missing = [];

    for (const kw of jdFoundKeywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|[\\s,;/()\\-])${escaped}(?:[\\s,;/()\\-.]|$)`, 'i');
      const isKnown = candidateSkills.some(cs => cs === kw || cs.includes(kw) || kw.includes(cs)) || regex.test(candidateFullCorpus);
      if (isKnown) {
        matched.push(kw);
      } else {
        missing.push(kw);
      }
    }

    // Calculate score
    const total = jdFoundKeywords.length;
    let score = 76; // Default healthy baseline
    if (total > 0) {
      const ratio = matched.length / total;
      score = Math.min(98, Math.max(35, Math.round(ratio * 100)));
      if (matched.includes('typescript') || matched.includes('node') || matched.includes('react') || matched.includes('javascript')) {
        score = Math.min(98, score + 6);
      }
    }

    // Tailored Recommendations
    const recommendations = [];
    if (missing.length > 0) {
      recommendations.push(`Mention experience or familiarity with ${missing.slice(0, 3).join(', ')} in your application answers to improve ATS keyword density.`);
    }
    if (score >= 80) {
      recommendations.push('High ATS alignment! Your core technical background matches the primary requirements for this opening.');
    } else {
      recommendations.push('Emphasize your type-safe architectures and scalable project implementations to offset missing specialized keywords.');
    }

    res.json({
      success: true,
      score,
      matched: Array.from(new Set(matched)),
      missing: Array.from(new Set(missing)),
      recommendations,
      role: role || 'Software Engineer',
      company: company || 'Company'
    });
  } catch (err) {
    console.error('[Extension API] Failed to calculate match score:', err);
    res.status(500).json({ error: err.message || 'Failed to calculate match score' });
  }
});

// ── 6. Discover Recruiter / Company Email ──────────────────────────────────
function isJobBoardOrAtsDomain(host) {
  if (!host || typeof host !== 'string') return false;
  const clean = host.toLowerCase().trim().replace(/^www\./, '');
  const jobBoardPattern = /\b(adzuna|indeed|naukri|linkedin|glassdoor|internshala|foundit|monster|shine|timesjobs|hirist|instahyre|cuvette|unstop|wellfound|angel\.co|ziprecruiter|simplyhired|careerbuilder|dice|apify|google|facebook|twitter|instagram|youtube|wikipedia|github|medium|zaubacorp|tofler|ambitionbox|zoominfo|greenhouse|lever|workday|myworkdayjobs|smartrecruiters|ashbyhq|breezy|recruitee|jobvite|bamboohr|workable)\b/i;
  return jobBoardPattern.test(clean);
}

router.post('/discover-email', async (req, res) => {
  try {
    const { company, role, jobDescription } = req.body;
    if (!company) return res.status(400).json({ error: 'Company name is required' });

    let domain = await resolveCompanyDomain(company);
    let emailResult = null;
    if (domain) {
      emailResult = await discoverEmailForJob(company, domain, null);
    }

    let finalEmail = emailResult?.email || null;
    let source = emailResult?.source || 'Domain Inferred';

    if (!finalEmail && jobDescription) {
      const emailMatch = jobDescription.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/);
      if (emailMatch && !isJobBoardOrAtsDomain(emailMatch[0].split('@')[1])) {
        finalEmail = emailMatch[0];
        source = 'Job Description Text';
      }
    }

    if (!finalEmail && domain) {
      finalEmail = `careers@${domain}`;
      source = 'Corporate Careers Address';
    }

    res.json({
      success: true,
      email: finalEmail,
      domain: domain || '',
      source: source || 'Discovered',
      deliverabilityScore: emailResult?.deliverabilityScore || (finalEmail ? 80 : 0)
    });
  } catch (err) {
    console.error('[Extension API] Failed to discover email:', err);
    res.status(500).json({ error: err.message || 'Failed to discover email' });
  }
});

// Job Portal Blacklist for backend sanitization across all extension endpoints
const BACKEND_PORTAL_BLACKLIST = [
  'firstoffer', 'firstoffer.online', 'first offer',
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
  'smartrecruiters', 'workable', 'recruitee', 'jobvite', 'bamboohr'
];

function isBackendPortalName(name) {
  if (!name || typeof name !== 'string') return true;
  const clean = name.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!clean || clean.length < 2 || clean === 'company' || clean === 'unknown') return true;
  for (const p of BACKEND_PORTAL_BLACKLIST) {
    const pClean = p.replace(/[^a-z0-9]/g, '');
    if (clean === pClean || (clean.length <= pClean.length + 3 && pClean.length <= clean.length + 3 && clean.includes(pClean))) return true;
  }
  return false;
}

// ── 7. Draft Cold Outreach Email (Using AI Webapp Engine) ──────────────────
router.post('/draft-email', async (req, res) => {
  try {
    if (typeof req.body.recipientEmail === 'string' && req.body.recipientEmail.trim()) await require('../utils/blocklistGuard').enforceBlocklist(req.user.id, req.body.recipientEmail);
    const { company, role, jobTitle, jobDescription, recipientEmail, persona } = req.body;
    const initialRole = role || jobTitle || 'Software Engineer';
    let userId = null;
    let profile = null;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const jwt = require('jsonwebtoken');
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        userId = decoded.id;
        profile = await Profile.findOne({ userId });
      } catch (_) {}
    }
    if (!profile && req.body.profile) profile = req.body.profile;
    if (!profile) profile = await Profile.findOne({ userId: req.user.id });
    if (!profile) profile = { name: req.body.candidateName || 'Candidate', skills: [] };

    function buildExtensionSignOff(p, candName) {
      const name = candName || p?.name || 'Candidate';
      const phone = (p?.phone || '').trim();
      const trackClick = (url) => {
        if (!url) return '';
        const clean = url.trim();
        return require('../utils/directLinks').directUrl(clean);
      };

      const links = [];
      if (p?.linkedin) {
        links.push(`[LinkedIn](${trackClick(p.linkedin)})`);
      }
      if (p?.github) {
        links.push(`[GitHub](${trackClick(p.github)})`);
      }
      const portfolioUrl = getEffectivePortfolio(p);
      if (portfolioUrl) {
        links.push(`[Portfolio](${trackClick(portfolioUrl)})`);
      }

      const lines = ['Best Regards,', name];
      if (phone) lines.push(phone);
      if (links.length > 0) lines.push(links.join(' | '));

      return lines.join('\n');
    }

    let targetCompany = (company || '').trim();
    if (isBackendPortalName(targetCompany)) {
      const jdMatch = (jobDescription || '').match(/(?:at|@)\s+([A-Z][A-Za-z0-9\s&.,'-]{1,35}?)(?:\s*[·•–—|-]|\s*[,.\n]|\s*$)/);
      if (jdMatch && !isBackendPortalName(jdMatch[1])) {
        targetCompany = jdMatch[1].trim();
      } else {
        targetCompany = 'the engineering team';
      }
    }

    const targetRole = initialRole.trim();
    const candidateName = profile.name || 'Candidate';
    const signOffBlock = buildExtensionSignOff(profile, candidateName);

    let personaEmphasis = '';
    const lowerRole = targetRole.toLowerCase();
    if (lowerRole.includes('devops') || lowerRole.includes('sre') || lowerRole.includes('cloud') || lowerRole.includes('infrastructure') || lowerRole.includes('platform') || lowerRole.includes('reliability')) {
      personaEmphasis = 'DevOps / Infrastructure Engineering: Focus on CI/CD pipelines, Docker containerization, cloud deployment automation (AWS/GCP/Linux), shell/Python scripting, and zero-downtime reliability.';
    } else if (persona === 'backend' || lowerRole.includes('backend')) {
      personaEmphasis = 'Backend Engineering: Focus on high-throughput REST APIs, database persistence/indexing (SQL/PostgreSQL/MongoDB), caching, and resilient error recovery.';
    } else if (persona === 'frontend' || lowerRole.includes('frontend') || lowerRole.includes('ui')) {
      personaEmphasis = 'Frontend Engineering: Focus on modern React, Next.js, responsive component architecture, client-side state optimization, and polished UX.';
    } else if (persona === 'mobile' || lowerRole.includes('mobile') || lowerRole.includes('flutter') || lowerRole.includes('android') || lowerRole.includes('ios')) {
      personaEmphasis = 'Mobile Engineering: Focus on cross-platform Flutter/Dart or native development, offline-first data caching, and clean mobile UX performance.';
    } else {
      personaEmphasis = 'Full-Stack Software Engineering: Focus on full-lifecycle development across React/TypeScript frontend, robust Node.js backend services, and reliable database persistence.';
    }

    let outreachProjectsList = '';
    if (profile.githubInsights?.repos && profile.githubInsights.repos.length > 0) {
      outreachProjectsList = profile.githubInsights.repos.slice(0, 3).map(r =>
        `  * ${r.name} (${r.language || 'Full Stack'}): ${r.description || 'Description not provided'}`
      ).join('\n');
    } else if (profile.workExperience && profile.workExperience.length > 0) {
      outreachProjectsList = profile.workExperience.slice(0, 2).map(w =>
        `  * ${w.title} at ${w.company}: ${w.description || 'Description not provided'}`
      ).join('\n');
    } else {
      outreachProjectsList = 'No verified projects provided. Discuss interest without claiming project accomplishments.';
    }

    const isHrTarget = Boolean(
      req.body.isHr ||
      hrName ||
      recipientType === 'hr' ||
      recipientType === 'talent' ||
      recipientType === 'recruitment' ||
      /recruiter|talent|hr|human resources|sourcing|acquisition|headhunter/i.test(targetRole || '') ||
      /^(hr|talent|recruitment|recruiting|careers|jobs|people|sourcing)@/i.test((recipientEmail || '').toLowerCase().trim()) ||
      targetCompany === 'Direct Recruiter / Agency'
    );
    const isGenericRole = !targetRole || /recruiter|talent|hr|human resources|sourcing|acquisition|headhunter/i.test(targetRole);
    const effectiveRole = isGenericRole ? 'fresh software engineering openings' : targetRole;
    const targetRecipient = hrName ? hrName : (isHrTarget ? `the HR & Talent Acquisition team at ${targetCompany}` : `the engineering team at ${targetCompany}`);
    const emailIntent = isHrTarget 
      ? `a direct, high-impact cold inquiry to ${targetRecipient} at ${targetCompany} inquiring about fresh software engineering openings, junior/entry-level developer opportunities, or potential internal referrals based on ${candidateName}'s technical background and verified projects`
      : `a direct, high-impact cold email to ${targetRecipient} for the "${effectiveRole}" opening`;

    const prompt = `You are a talented software engineer named ${candidateName} writing ${emailIntent}.
Discipline Focus: ${personaEmphasis}

Target Job Context:
${(jobDescription || '').slice(0, 1500)}

Candidate's Background & Projects:
- Top Skills: ${(profile.skills || []).slice(0, 8).join(', ')}
- Verified Projects/Experience:
${outreachProjectsList}

GUIDELINES FOR A REAL, COMPELLING HUMAN EMAIL (ZERO AI SLOP):
1. SOUND LIKE A SHARP, EAGER DEVELOPER:
   - Talk directly to the team with genuine energy, technical competence, and clarity.
   - NO stiff robotic phrases ("I am writing to express my interest", "which aligns well with the layers you are likely using", "my passion for your innovative company", "I am a perfect fit").
2. CONCISE & PUNCHY (80 to 120 words total):
${isHrTarget ? `   - Paragraph 1 (The Hook): State that you are reaching out to the Talent Acquisition team to explore fresh software engineering openings (or the ${effectiveRole} role) at ${targetCompany}, or to explore potential internal referrals for their engineering teams. Mention the 2-3 core technologies you actively build with.
   - Paragraph 2 (The Proof): Highlight a specific, tangible project or architecture you built (referencing your projects above). Explain in clear, technical terms what problem you solved (e.g. automated deployment pipelines, asynchronous data scraping, robust DB persistence, or reactive UI state).
   - Paragraph 3 (The Low-Friction Referral Ask): "I've attached my resume. If your team has active or upcoming fresh openings matching this background, or if you could kindly refer me or point me to the hiring manager, I'd welcome a brief conversation."` : `   - Paragraph 1 (The Hook): Say you noticed the ${effectiveRole} role at ${targetCompany} and wanted to reach out directly. State the 2-3 core technologies or tools you actively build with that directly tackle what this role demands.
   - Paragraph 2 (The Proof): Highlight a specific, tangible project or architecture you built (referencing your projects above). Explain in clear, technical terms what problem you solved (e.g. automated deployment pipelines, asynchronous data scraping, robust DB persistence, or reactive UI state).
   - Paragraph 3 (The Low-Friction Call-to-Action): "I've attached my resume and would welcome a quick 10-minute chat if my background looks like a match for what you're building."`}
3. STRICTLY NO BULLET POINTS: Write in 2-3 clean, readable paragraphs.
4. SIGN-OFF BLOCK:
${signOffBlock}

Output format:
SUBJECT: ${isHrTarget ? `Exploring Openings: ${effectiveRole} / Referral - ${candidateName}` : `Application for ${effectiveRole} - ${candidateName}`}
BODY:
${hrName ? `Hi ${hrName.split(' ')[0]},` : (isHrTarget ? `Hi ${targetCompany} Recruiting Team,` : `Hi ${targetCompany} Team,`)}

[Email body here]

${signOffBlock}`;

    let subject = isHrTarget ? `Exploring Openings: ${effectiveRole} / Referral - ${candidateName}` : `Application for ${effectiveRole} - ${candidateName}`;
    let body = '';

    try {
      const aiRes = await callAIWithRetry(prompt, 3, 2000, { action: 'Draft Outreach Email', userId });
      const rawText = aiRes?.text || '';
      const subjectMatch = rawText.match(/SUBJECT:\s*(.*)/i);
      const bodyMatch = rawText.match(/BODY:\s*([\s\S]*)/i);
      if (subjectMatch) subject = subjectMatch[1].trim();
      if (bodyMatch) body = bodyMatch[1].trim();
      else body = rawText.replace(/SUBJECT:.*?\n/i, '').trim();
    } catch (err) {
      console.warn('[Extension API] AI draft error:', err.message);
    }

    if (body) {
      const cleanBody = stripSignOff(cleanDraftEmailText(body, profile, targetCompany, targetRole, { preserveMarkdownLinks: true }), profile);
      body = `${cleanBody}\n\n${signOffBlock}`;
    } else {
      body = `${require('../utils/candidateFacts').factualOutreach(profile, targetCompany, targetRole, hrName)}\n\n${signOffBlock}`;
    }

    res.json({
      success: true,
      subject,
      body,
      recipientEmail: recipientEmail || '',
      company: targetCompany,
      role: targetRole
    });
  } catch (err) {
    console.error('[Extension API] Failed to draft email:', err);
    res.status(500).json({ error: err.message || 'Failed to draft email' });
  }
});

// ── 8. Send Outreach Email Directly (via Webapp Dispatcher) ───────────────
router.post('/send-outreach-email', async (req, res) => {
  try {
    const { to, subject, body, company, role, jd } = req.body;
    if (!to || !to.includes('@')) return res.status(400).json({ error: 'Valid recipient email is required' });
    if (!subject) return res.status(400).json({ error: 'Subject is required' });
    if (!body) return res.status(400).json({ error: 'Email body is required' });

    let userId = null;
    let user = null;
    let profile = null;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const jwt = require('jsonwebtoken');
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        userId = decoded.id;
        user = await User.findById(userId);
        profile = await Profile.findOne({ userId });
      } catch (_) {}
    }
    if (!user) user = await User.findById(req.user.id);
    if (!profile) profile = await Profile.findOne({ userId: req.user.id });

    if (!user) return res.status(404).json({ error: 'Account not found' });

    const crypto = require('crypto');
    const rfcMsgId = `<${crypto.randomUUID()}@${(user?.email || 'aijobfinder').split('@')[1] || 'aijobfinder.local'}>`;

    const mailOptions = {
      from: user?.email || process.env.EMAIL_USER,
      to: to.trim(),
      subject: subject.trim(),
      text: body.trim(),
      html: `<div style="font-family: Arial, sans-serif; font-size: 14px; line-height: 1.6; color: #1e293b;">
        ${formatEmailTextToHtml(body.trim())}
      </div>`,
      attachments: [],
      messageId: rfcMsgId
    };

    const versionId = req.body.resumeVersionId;
    if (versionId) {
      if (!require('mongoose').isValidObjectId(versionId)) return res.status(400).json({ error: 'Invalid resume selection.' });
      const version = await require('../models/ResumeVersion').findOne({ _id: versionId, userId: req.user.id }).select('+docx').lean();
      if (!version || version.jobKey !== require('../utils/resumeTailoring').jobKey(req.body.url) ||
          version.company !== company || version.role !== role) return res.status(409).json({ error: 'Choose a resume saved for this job before sending.' });
      if (version.format === 'docx') mailOptions.attachments.push(await require('../utils/docxResume').attachment(version));
      else mailOptions.attachments.push({ filename: version.filename, content: await require('../utils/resumeTailoring').pdf(version), contentType: 'application/pdf' });
    } else {
      const source = await Profile.findOne({ userId: req.user.id }).select('+resumeDocx');
      const wordSource = require('../utils/docxResume').fromProfile(source);
      if (wordSource) mailOptions.attachments.push({ filename: wordSource.filename,
        content: wordSource.buffer, contentType: require('../utils/docxResume').MIME });
      else if (profile?.resumePdf) mailOptions.attachments.push({ filename: profile.resumeFilename || 'Resume.pdf',
        content: profile.resumePdf, contentType: 'application/pdf' });
    }

    const info = await sendEmailViaAPI(user || {}, mailOptions);

    try {
      const newJob = new Job({
        id: crypto.randomUUID(),
        userId: user?._id || profile?.userId,
        company: (company || 'Company').trim(),
        role: (role || 'Software Engineer').trim(),
        status: 'Sent',
        source: 'Extension Direct Outreach',
        resumeVersionId: versionId || undefined,
        applyLink: req.body.url || '',
        emailRecipient: to.trim(),
        emailDraft: body.trim(),
        sentAt: new Date(),
        matchedThreadId: info?.threadId || '',
        rfcMessageId: info.rfcMessageId,
        emailSubject: subject.trim(),
        notes: `Direct email sent from Copilot sidebar to ${to.trim()}`
      });
      await newJob.save();
    } catch (_) {}

    res.json({
      success: true,
      message: `Email successfully sent to ${to.trim()} with CV attached!`
    });
  } catch (err) {
    console.error('[Extension API] Failed to send outreach email:', err);
    res.status(500).json({ error: err.message || 'Failed to send outreach email' });
  }
});

// ── 9. Tailored Cover Letter Generator ─────────────────────────────────────
router.post('/generate-cover-letter', async (req, res) => {
  try {
    const { company, role, jobTitle, jobDescription, persona } = req.body;
    let userId = null;
    let profile = null;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const jwt = require('jsonwebtoken');
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        userId = decoded.id;
        profile = await Profile.findOne({ userId });
      } catch (_) {}
    }
    if (!profile && req.body.profile) profile = req.body.profile;
    if (!profile) profile = await Profile.findOne({ userId: req.user.id });
    if (!profile) profile = { name: req.body.candidateName || 'Candidate', skills: [] };

    let targetCompany = (company || '').trim();
    if (isBackendPortalName(targetCompany)) {
      const jdMatch = (jobDescription || '').match(/(?:at|@)\s+([A-Z][A-Za-z0-9\s&.,'-]{1,35}?)(?:\s*[·•–—|-]|\s*[,.\n]|\s*$)/);
      if (jdMatch && !isBackendPortalName(jdMatch[1])) {
        targetCompany = jdMatch[1].trim();
      } else {
        targetCompany = 'the engineering team';
      }
    }
    const targetRole = role || jobTitle || 'Software Engineer';
    const candidateName = req.body.candidateName || profile?.name || 'Candidate';
    const candidateEmail = profile?.email || req.body.candidateEmail || '';
    const candidatePhone = profile?.phone || req.body.candidatePhone || '';

    // Analyze role specialization
    const roleLower = targetRole.toLowerCase();
    let roleFocus = 'Full-Stack';
    if (roleLower.includes('front') || roleLower.includes('react') || roleLower.includes('ui') || roleLower.includes('web dev')) {
      roleFocus = 'Frontend Engineering & Client Architecture';
    } else if (roleLower.includes('back') || roleLower.includes('node') || roleLower.includes('api') || roleLower.includes('platform') || roleLower.includes('system')) {
      roleFocus = 'Backend Systems & API Architecture';
    } else if (roleLower.includes('mobile') || roleLower.includes('flutter') || roleLower.includes('react native') || roleLower.includes('android') || roleLower.includes('ios')) {
      roleFocus = 'Mobile & Cross-Platform Architecture';
    } else if (roleLower.includes('ml') || roleLower.includes('ai') || roleLower.includes('machine learning')) {
      roleFocus = 'AI/ML & Vision Systems';
    }

    const jdSample = (jobDescription || '').slice(0, 2500);

    let signatureProjectsText = '';
    if (profile?.githubInsights?.repos && profile.githubInsights.repos.length > 0) {
      signatureProjectsText = profile.githubInsights.repos.slice(0, 2).map((r, idx) =>
        `- Signature Project ${idx + 1}: ${r.name} (${r.language || 'Full Stack'} - ${r.description || 'Description not provided'})`
      ).join('\n');
    } else if (profile?.workExperience && profile.workExperience.length > 0) {
      signatureProjectsText = profile.workExperience.slice(0, 2).map((w, idx) =>
        `- Experience Highlight ${idx + 1}: ${w.title} at ${w.company} (${w.description || 'Description not provided'})`
      ).join('\n');
    } else {
      signatureProjectsText = 'No verified projects or work experience provided. Do not invent any.';
    }

    const prompt = `You are an exceptional software engineer crafting a bespoke, persuasive, and highly tailored cover letter for an application.
Candidate Identity: ${candidateName}
Target Role: ${targetRole}
Target Company: ${targetCompany}
Specialization Focus: ${roleFocus} (Active Persona: ${persona || 'fullstack'})

Target Job Description & Company Context:
${jdSample || 'Focus on modern, high-reliability software architecture, performant user interfaces, scalable services, and clean engineering standards.'}

Candidate Profile & Technical Accomplishments:
- Full Name: ${candidateName}
- Core Stack: ${(profile?.skills || []).slice(0, 10).join(', ')}
${signatureProjectsText}
- Engineering Mindset: Rigorous defensive error handling, modular component architecture, atomic transactions, and user-centric software delivery.

MANDATORY INSTRUCTIONS FOR RELEVANCE & UNIQUENESS:
1. DEEPLY GROUND IN THE JD & COMPANY:
   - Identify what ${targetCompany} actually builds or the technical domain of this role (e.g. APIs, platforms, SaaS, fintech, developer tooling) from the JD text.
   - Specifically weave in 3-4 keywords and technical requirements from their JD (e.g. state management, modular component design, RESTful APIs, type-safe data models, UI performance).
2. ALIGN WITH ROLE (${roleFocus}):
   - If Frontend: Focus on responsive client-side architecture, state management, web vitals, accessible component design, and dynamic DOM interaction.
   - If Backend: Focus on high-throughput API endpoints, database transaction integrity, asynchronous queue workers, and system reliability.
   - If Full-Stack: Connect robust backend data pipelines with responsive, type-safe client interfaces.
3. STRUCTURE (3 distinct paragraphs):
   - Paragraph 1 (Direct Hook & Alignment): State the exact role (${targetRole}) at ${targetCompany}, specifically explain why their engineering challenges or product domain resonate with you, and summarize your matching technical identity.
   - Paragraph 2 (Deep Technical Evidence): Showcase your hands-on achievements from your actual projects and background, directly connecting the technical hurdles you solved (e.g. state synchronization, resilient API design, DOM heuristics) to the exact requirements in their JD.
   - Paragraph 3 (Team Culture, Delivery & Forward Momentum): Reiterate your proactive ownership and eagerness to contribute immediately to ${targetCompany}'s upcoming sprints. Express your enthusiasm to discuss technical alignment.
4. STRICT TONE & FORMAT RULES:
   - Target word count: 200 to 260 words. Punchy, authentic, engineering-first.
   - NO cliches or generic fluff ("I am writing to express my eager desire", "esteemed organization", "perfect fit", "thrive in fast-paced").
   - NO markdown asterisks, no bullet points, no headers.
   - Output ONLY the 3 body paragraphs. Do NOT include header lines, addresses, dates, salutations ("Dear..."), or sign-offs ("Sincerely...", name) as the PDF/HTML formatter attaches those.`;

    let coverLetter = '';
    try {
      const aiRes = await callAIWithRetry(prompt, 3, 2000, { action: 'Generate Cover Letter', userId });
      coverLetter = (aiRes?.text || '').replace(/[*#_`]/g, '').trim();
    } catch (err) {
      console.warn('[Extension API] Cover letter AI error:', err.message);
    }

    if (!coverLetter) {
      coverLetter = require('../utils/candidateFacts').factualOutreach(profile, targetCompany, targetRole, '').replace(/^Hi[^\n]*\n\n/, '');
    }

    const candidateLocation = [profile?.city, profile?.state, profile?.country].filter(Boolean).join(', ') || profile?.addressLine1 || profile?.location || '';
    const wordCount = coverLetter.split(/\s+/).filter(Boolean).length;
    res.json({
      success: true,
      coverLetter,
      wordCount,
      candidateName,
      candidateEmail,
      candidatePhone,
      candidateLocation,
      company: targetCompany,
      role: targetRole
    });
  } catch (err) {
    console.error('[Extension API] Failed to generate cover letter:', err);
    res.status(500).json({ error: err.message || 'Failed to generate cover letter' });
  }
});

module.exports = router;
