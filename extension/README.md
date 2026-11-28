# JobFinder application copilot

The extension uses the cream and forest-green palette from Rezifi's public reference, with a job-first application workspace and JobFinder branding. The signed-in Rezifi interface and its private implementation were not available for comparison.

## Install or update

1. Open `chrome://extensions` or `edge://extensions` and enable Developer mode.
2. Choose **Load unpacked** and select the project’s `extension` directory. This is the single source and installation folder.
3. Open your signed-in JobFinder dashboard and click the extension. The popup reads the saved profile from that dashboard’s backend and shows **Profile synced** when it loads. If it shows **Sync needed**, use **Sync profile from JobFinder** to retry.
4. Reload existing job tabs after installing or reloading the extension. Use **Open Copilot Sidebar** from the toolbar on any website. The dock also appears on job pages. On browser-managed pages, the toolbar opens your profile in a JobFinder tab.

The backend must include the new `/api/extension/resume-versions` and `/api/extension/capture-job` routes. Production needs those backend changes deployed before cloud tailoring works.

For a distributable ZIP, run `./package-extension.ps1` from PowerShell. It packages runtime files into `dist-extension`.

## Job details

The shared Job details fields show the employer, role, and source used for emails and cover letters. Detection uses structured job postings, posting-specific fields, and page titles that explicitly pair a role with an employer. Generic headings and ambiguous search results leave fields unresolved. Correct or enter those fields before generating. Corrections apply to the current posting and clear when the detected posting changes. Switching jobs clears the previous outreach draft and cover letter.

## Web app

Each desktop job row has a **CV** action and each mobile job card has **Tailor resume**. The editor uses the saved job description to suggest Word paragraph edits. Review the wording and choose **Save and use for this job**. The saved copy is attached to individual and batch job emails. If the description changes, save a refreshed copy before sending. A missing JD can be pasted and saved in the editor.

## Application workflow

- Capture a job from the panel or its page context menu. Captures save a job as `Found` and preserve existing contacted/replied history.
- Upload a master **.docx** resume (up to 6 MB) from Apply or Profile Settings. On a confirmed job, use **Tailor to this job** to edit paragraphs. **Suggest job-specific edits** fills proposed wording below each original paragraph. Review the text, restore any paragraph as needed, then **Use this resume** to save and select a separate Word copy. The extension attaches it immediately when it finds a supported resume field. Otherwise, **Fill application** attaches it when the form is available.
- Select a saved version, download it, or return to the original. The selected copy is remembered for the captured job and active account. Sidebar outreach converts that same saved version to PDF before sending, after the server checks its owner, company, role and job URL. The backend needs the PDF converter described in `backend/PDF-RESUMES.md`.
- Autofill uses saved profile facts and remembered answers. Unknown dropdown choices remain unanswered. Salary, availability and similar answers are scoped to their application. Passwords and sensitive identifiers are excluded from learning.
- The progress list shows actual filled controls. Complete required fields before continuing. Final submission stays on the employer's page, and clicking Submit alone is never reported as confirmed delivery.
- In **You**, use **Sync from Web** to refresh profile fields and check separately for a resume. A saved profile works with or without an uploaded resume.

## Validation and current limits

Run `npm test` in this directory for DOM and account-cache tests, and `npm test` in `backend` for API, tenant-isolation and resume tests. Tests use synthetic forms and mocked account/model boundaries and do not submit real applications.

Word editing preserves the document package, tables, links and page settings while replacing paragraph text. Longer text can change pagination. Fields, tracked changes, and paragraphs containing tabs or line breaks stay read-only. Download the saved Word file to inspect its final layout. AI suggestions require a configured provider and review against your actual experience. Legacy PDF selection remains available for accounts without a Word source. Google Docs import is outside this workflow. Outgoing email attachments are converted to PDF; form uploads still use the selected Word document. PDF-only employer upload fields require exporting the Word copy to PDF. Site-specific custom widgets, cross-origin frames, CAPTCHA and identity verification may still require manual input. Broad site coverage requires testing real applications on each platform; the local fixtures do not establish parity with every Rezifi-supported site.
