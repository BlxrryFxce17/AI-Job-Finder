# PDF resume attachments

Word remains the editable master. All outgoing email attachments are converted to real PDFs immediately before dispatch. Existing PDFs pass through unchanged. Conversion errors stop the send rather than silently attaching Word or renaming its bytes.

## Hosting

Use the `backend/Dockerfile` with build context `backend`. It includes LibreOffice Writer and Calibri/Cambria-compatible fonts. For Render, deploy the backend using the Docker runtime with Root Directory `backend` and Dockerfile Path `./Dockerfile`. Preserve the existing environment variables and MongoDB connection. A native Node deployment without LibreOffice cannot convert Word files.

Alternatively, install LibreOffice on the server and set `LIBREOFFICE_PATH` to the executable if it is not on PATH. On a Windows development machine, an installed Microsoft Word is used when that variable is unset. Conversion uses a separate temporary directory and LibreOffice profile for each request, a timeout and cleanup. It never uploads resumes to an outside conversion service.

## Pagination

PDF conversion preserves a fixed layout instead of relying on Gmail's Word preview. If a two-page export ends with at most 300 characters on page two, export retries with paragraph spacing reduced to 80%, then 60%. No fonts are shrunk, content deleted or pages cropped. A candidate is accepted only if it is one page and all extracted text matches. Otherwise the complete original PDF is retained. The saved master and job Word copies are unchanged. Genuinely longer resumes remain multiple pages.

Inspect downloaded PDFs after significant edits. Installed fonts and longer tailored paragraphs can affect pagination. Run `node --test tests/resume-pdf.test.js tests/resume-delivery.test.js` for conversion policy and MIME tests.
