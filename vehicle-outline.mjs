import { cameraCrop } from './scanner.mjs';

const visionFiles = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
const modelUrl = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/deeplab_v3/float32/1/deeplab_v3.tflite';
const sampleDelay = 300;

export function findVehicleOutline(mask, width, height, categories) {
  const visited = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const minSize = Math.max(4, Math.ceil(width * height * .006));
  let best;

  for (let pixel = 0; pixel < mask.length; pixel++) {
    const category = mask[pixel];
    if (visited[pixel] || !categories.has(category)) continue;

    let count = 0;
    const add = (next) => {
      if (visited[next] || mask[next] !== category) return;
      visited[next] = 1;
      queue[count++] = next;
    };
    add(pixel);
    let left = width;
    let right = 0;
    let top = height;
    let bottom = 0;

    for (let cursor = 0; cursor < count; cursor++) {
      const index = queue[cursor];
      const x = index % width;
      const y = Math.floor(index / width);
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
      if (x > 0) add(index - 1);
      if (x + 1 < width) add(index + 1);
      if (y > 0) add(index - width);
      if (y + 1 < height) add(index + width);
    }

    if (count < minSize || right - left < 3 || bottom - top < 3) continue;
    const offsetX = Math.max(left / width - .5, .5 - right / width, 0);
    const offsetY = Math.max(top / height - .5, .5 - bottom / height, 0);
    if (offsetX > .3 || offsetY > .26) continue;
    const distance = Math.hypot(offsetX, offsetY);
    if (best && (distance > best.distance || (distance === best.distance && count <= best.pixels.length))) continue;
    best = { bounds: { left, top, right, bottom }, category, distance, pixels: queue.slice(0, count) };
  }

  if (!best) return;
  const selected = new Uint8Array(mask.length);
  for (const index of best.pixels) selected[index] = 1;
  const edges = [];
  for (const index of best.pixels) {
    const x = index % width;
    const y = Math.floor(index / width);
    if (!selected[index - width]) edges.push([x, y, x + 1, y]);
    if (!selected[index + width]) edges.push([x, y + 1, x + 1, y + 1]);
    if (x === 0 || !selected[index - 1]) edges.push([x, y, x, y + 1]);
    if (x === width - 1 || !selected[index + 1]) edges.push([x + 1, y, x + 1, y + 1]);
  }
  return { bounds: best.bounds, category: best.category, edges };
}

export function outlineCrop(bounds, width, height, region) {
  const padX = (bounds.right - bounds.left) * .2;
  const padY = (bounds.bottom - bounds.top) * .2;
  const x = Math.round(region.x + region.width * Math.max(0, bounds.left - padX) / width);
  const y = Math.round(region.y + region.height * Math.max(0, bounds.top - padY) / height);
  const right = Math.round(region.x + region.width * Math.min(width, bounds.right + padX) / width);
  const bottom = Math.round(region.y + region.height * Math.min(height, bounds.bottom + padY) / height);
  return { x, y, width: right - x, height: bottom - y };
}

export function createVehicleOutline(video, canvas, onTargetChange = () => {}) {
  const input = document.createElement('canvas');
  const sample = input.getContext('2d');
  const drawing = canvas.getContext('2d');
  let session = 0;
  let timer;
  let segmenter;
  let target;
  let readFrame;

  function clear() {
    drawing?.clearRect(0, 0, canvas.width, canvas.height);
    canvas.hidden = true;
    target = undefined;
    onTargetChange(false);
  }

  function stop() {
    session++;
    clearTimeout(timer);
    segmenter?.close();
    segmenter = undefined;
    readFrame = undefined;
    clear();
  }

  function viewSize() {
    return [video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight];
  }

  return {
    async start() {
      stop();
      if (!sample || !drawing) return;
      const current = session;
      try {
        const { FilesetResolver, ImageSegmenter } = await import(`${visionFiles}/vision_bundle.mjs`);
        if (current !== session) return;
        const files = await FilesetResolver.forVisionTasks(`${visionFiles}/wasm`);
        if (current !== session) return;
        const model = await ImageSegmenter.createFromOptions(files, {
          baseOptions: { modelAssetPath: modelUrl }, runningMode: 'VIDEO',
          outputCategoryMask: true, outputConfidenceMasks: false,
        });
        if (current !== session) { model.close(); return; }
        segmenter = model;
        const categories = new Map(model.getLabels().flatMap((category, index) => {
          const label = category.trim().toLowerCase();
          return ['car', 'bus'].includes(label) ? [[index, label]] : [];
        }));
        if (!categories.size) { stop(); return; }

        readFrame = () => {
          const size = viewSize();
          if (document.hidden || video.readyState < 2 || !size.every(Boolean)) return;
          const [width, height, videoWidth, videoHeight] = size;
          const region = cameraCrop(videoWidth, videoHeight, width, height);
          const factor = 320 / Math.max(width, height);
          const sampleWidth = Math.max(1, Math.round(width * factor));
          const sampleHeight = Math.max(1, Math.round(height * factor));
          if (input.width !== sampleWidth || input.height !== sampleHeight) {
            input.width = sampleWidth;
            input.height = sampleHeight;
          }
          sample.drawImage(video, region.x, region.y, region.width, region.height, 0, 0, input.width, input.height);
          const time = performance.now();
          let frame;
          model.segmentForVideo(input, time, ({ categoryMask: mask }) => {
            if (!mask) return;
            const outlines = findVehicleOutline(mask.getAsUint8Array(), mask.width, mask.height, categories);
            if (!outlines) return;
            frame = {
              ...outlines, time, size, maskWidth: mask.width, maskHeight: mask.height,
              label: categories.get(outlines.category), crop: outlineCrop(outlines.bounds, mask.width, mask.height, region),
            };
          });
          return frame;
        };

        function detect() {
          if (current !== session) return;
          try {
            const frame = readFrame();
            if (frame) draw(frame);
            else clear();
          } catch {
            stop();
            return;
          }
          timer = setTimeout(detect, sampleDelay);
        }

        detect();
        return current === session;
      } catch {
        if (current === session) stop();
      }
    },
    stop,
    recognizeVehicle() {
      try { return readFrame?.()?.label; }
      catch { return undefined; }
    },
    getCrop() {
      if (target && performance.now() - target.time < 850 && viewSize().every((value, index) => value === target.size[index])) {
        return target.crop;
      }
    },
  };

  function draw(frame) {
    const [width, height] = frame.size;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    drawing.clearRect(0, 0, width, height);
    drawing.beginPath();
    const scaleX = width / frame.maskWidth;
    const scaleY = height / frame.maskHeight;
    for (const [x, y, nextX, nextY] of frame.edges) {
      drawing.moveTo(x * scaleX, y * scaleY);
      drawing.lineTo(nextX * scaleX, nextY * scaleY);
    }
    drawing.strokeStyle = '#fff';
    drawing.lineCap = 'round';
    drawing.lineWidth = 2;
    drawing.shadowColor = '#111827';
    drawing.shadowBlur = 3;
    drawing.stroke();
    canvas.hidden = false;
    target = frame;
    onTargetChange(true);
  }
}
