async function openWorkspace() {
  // Use exactly the same modules and ordering as an in-page sidebar.
  for (const file of chrome.runtime.getManifest().content_scripts[0].js) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load JobFinder. Reload the extension and try again.'));
      script.src = chrome.runtime.getURL(file);
      document.head.appendChild(script);
    });
  }
  window.openSidebar('profile');
  document.getElementById('workspace-status').hidden = true;
  document.getElementById('ai-sb-close-btn').addEventListener('click', async () => {
    const tab = await chrome.tabs.getCurrent();
    if (tab) await chrome.tabs.remove(tab.id);
  });
}

openWorkspace().catch(error => {
  document.getElementById('workspace-status').textContent = error.message;
});
