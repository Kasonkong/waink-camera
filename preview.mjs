import { createVehicleOutline } from './vehicle-outline.mjs';

const video = document.querySelector('#viewfinder');
const identify = document.querySelector('#identify');
const retry = document.querySelector('#camera-retry');
const state = document.querySelector('#camera-state');
const hint = document.querySelector('#hint');
const result = document.querySelector('#recognition-result');
const outline = createVehicleOutline(video, document.querySelector('#vehicle-outline'), showTarget);
const categories = { car: '私家車', bus: '巴士' };
let stream;
let request;
let modelReady = false;

function showTarget(detected) {
  identify.disabled = !detected;
  if (!modelReady) return;
  const message = detected ? '已偵測到車身，撳「識別」睇車輛類別。' : '將車輛放喺取景框中央。';
  if (hint.textContent !== message) hint.textContent = message;
}

function setLive(live) {
  state.dataset.live = String(live);
  state.textContent = live ? '即時取景' : '相機未開';
}

function stopCamera(message) {
  request = undefined;
  modelReady = false;
  outline.stop();
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  video.srcObject = null;
  identify.disabled = true;
  result.hidden = true;
  setLive(false);
  if (message) {
    hint.textContent = message;
    retry.hidden = false;
  }
}

async function startCamera() {
  if (request || stream) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    hint.textContent = '請用 Safari 或 Chrome 直接開啟網頁，並容許相機權限。';
    return;
  }

  const pending = {};
  request = pending;
  retry.hidden = true;
  hint.textContent = '正在開啟相機，請容許相機權限。';
  try {
    const current = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    if (request !== pending) {
      current.getTracks().forEach(track => track.stop());
      return;
    }

    stream = current;
    video.srcObject = current;
    current.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (stream === current) stopCamera('相機已停用，可以重試。');
    });
    await video.play();
    if (request !== pending) return;

    request = undefined;
    setLive(true);
    hint.textContent = '正在載入車身輪廓…';
    const ready = await outline.start();
    if (stream === current) {
      modelReady = Boolean(ready);
      if (modelReady) showTarget(!identify.disabled);
      else hint.textContent = '暫時載入唔到車身偵測，可以重新載入網頁再試。';
    }
  } catch (error) {
    if (request !== pending) return;
    const message = error.name === 'NotAllowedError'
      ? '請喺瀏覽器容許相機權限，再撳「重試相機」。'
      : '暫時開唔到相機，請確認相機可用再試。';
    stopCamera(message);
  }
}

identify.addEventListener('click', () => {
  if (identify.disabled) return;
  const category = categories[outline.recognizeVehicle()];
  result.textContent = category ? `車輛類別：${category}` : '冇識別到車輛。';
  result.hidden = false;
});
retry.addEventListener('click', startCamera);
window.addEventListener('pagehide', () => stopCamera());
window.addEventListener('pageshow', ({ persisted }) => { if (persisted) void startCamera(); });
void startCamera();
