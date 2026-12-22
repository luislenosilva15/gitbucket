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

const recordButton = document.getElementById('record');
const recordStatus = document.getElementById('record-status');
let recording = false;

async function sendToPage(type) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tab.id, { type }, (response) => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: 'Abra uma página do Bitbucket (recarregue a aba se acabou de instalar a extensão).' });
      else resolve(response ?? { ok: false, error: 'A página não respondeu.' });
    });
  });
}

function showRecording(response) {
  recording = Boolean(response.on);
  recordButton.disabled = false;
  recordButton.textContent = recording ? `Parar e baixar (${response.count} requisições)` : 'Gravar upload de anexo';
  recordButton.classList.toggle('recording', recording);
  if (recording) recordStatus.textContent = 'Gravando… Faça o upload no Bitbucket, salve a descrição e reabra este popup para parar.';
}

sendToPage('ghd-record-status').then((response) => {
  if (response.ok) showRecording(response);
  else recordStatus.textContent = response.error;
});

recordButton.addEventListener('click', async () => {
  recordButton.disabled = true;
  if (!recording) {
    const response = await sendToPage('ghd-record-start');
    if (!response.ok) {
      recordButton.disabled = false;
      recordStatus.textContent = response.error;
      return;
    }
    showRecording(response);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    chrome.tabs.reload(tab.id);
    recordStatus.textContent = 'Gravando… A aba foi recarregada. Espere carregar, faça o upload no Bitbucket e reabra este popup para parar.';
    return;
  }
  recordStatus.textContent = 'Gerando o arquivo…';
  const response = await sendToPage('ghd-record-stop');
  if (!response.ok) {
    recordButton.disabled = false;
    recordStatus.textContent = response.error;
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([response.json], { type: 'application/json' }));
  link.download = response.file;
  document.body.append(link);
  link.click();
  link.remove();
  showRecording({ on: false });
  recordStatus.textContent = `${response.file} baixado (${response.summary}). Confira o arquivo antes de compartilhar.`;
});
