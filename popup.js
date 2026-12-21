const toggle = document.getElementById('auto');

chrome.storage.local.get({ auto: true }, (stored) => {
  toggle.checked = stored.auto;
});

toggle.addEventListener('change', () => {
  chrome.storage.local.set({ auto: toggle.checked });
});

const collectButton = document.getElementById('collect');
const collectStatus = document.getElementById('collect-status');

collectButton.addEventListener('click', async () => {
  collectButton.disabled = true;
  collectStatus.textContent = 'Coletando…';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  chrome.tabs.sendMessage(tab.id, { type: 'ghd-collect' }, (response) => {
    collectButton.disabled = false;
    if (chrome.runtime.lastError) {
      collectStatus.textContent = 'Não consegui falar com a página. Recarregue a aba do Bitbucket e tente de novo.';
      return;
    }
    if (!response?.ok) {
      collectStatus.textContent = response?.error ?? 'A página não respondeu.';
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([response.json], { type: 'application/json' }));
    link.download = response.file;
    document.body.append(link);
    link.click();
    link.remove();
    collectStatus.textContent = `${response.file} baixado (${response.summary}).`;
  });
});
