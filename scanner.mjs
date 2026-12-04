export function cameraCrop(videoWidth, videoHeight, viewWidth, viewHeight) {
  const scale = Math.max(viewWidth / videoWidth, viewHeight / videoHeight);
  const width = viewWidth / scale;
  const height = viewHeight / scale;
  return { x: (videoWidth - width) / 2, y: (videoHeight - height) / 2, width, height };
}

export function createScanController({ capture, recognize, render }) {
  let pending;
  async function scan(input) {
    if (pending) return;
    const current = new AbortController();
    pending = current;
    try {
      const captured = capture(input);
      render({ phase: 'scanning' });
      const frame = await captured;
      if (pending !== current) return;
      const card = await recognize(frame, current.signal);
      if (pending === current) render({ phase: 'result', card });
    } catch (error) {
      if (pending === current) render({ phase: 'error', message: error.message });
    } finally {
      if (pending === current) pending = undefined;
    }
  }
  scan.cancel = () => {
    pending?.abort();
    pending = undefined;
  };
  return scan;
}
