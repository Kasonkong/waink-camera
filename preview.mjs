import { createVehicleOutline } from './vehicle-outline.mjs';

const video = document.querySelector('#viewfinder');
const button = document.querySelector('#camera-toggle');
const state = document.querySelector('#camera-state');
const hint = document.querySelector('#hint');
const outline = createVehicleOutline(video, document.querySelector('#vehicle-outline'));
const readyMessage = '將車輛放喺取景框中央。車款辨識暫未開放。';
let stream;
let request;

function setLive(live, message) {
  state.dataset.live = String(live);
  state.textContent = live ? '即時取景' : '相機未開';
  button.textContent = live ? '關閉相機' : '開啟相機';
  button.disabled = false;
  hint.textContent = message;
}

function stopCamera(message = readyMessage) {
  request = undefined;
  outline.stop();
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  video.srcObject = null;
  setLive(false, message);
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    hint.textContent = '請用 Safari 或 Chrome 開啟 HTTPS 網頁，再試開相機。';
    return;
  }

  const pending = {};
  request = pending;
  button.disabled = true;
  button.textContent = '開啟緊相機…';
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
      if (stream === current) stopCamera('相機已停用，撳掣可以再開。');
    });
    await video.play();
    if (request !== pending) return;

    request = undefined;
    setLive(true, '正在載入車身輪廓…');
    const ready = await outline.start();
    if (stream === current) {
      hint.textContent = ready ? readyMessage : '暫時載入唔到白線偵測。相機可以繼續用。';
    }
  } catch (error) {
    if (request !== pending) return;
    const message = error.name === 'NotAllowedError'
      ? '請喺瀏覽器容許相機權限，再撳掣開啟。'
      : '暫時開唔到相機，請確認相機可用再試。';
    stopCamera(message);
  }
}

button.addEventListener('click', () => {
  if (stream) stopCamera();
  else if (!request) void startCamera();
});
window.addEventListener('pagehide', () => stopCamera());
