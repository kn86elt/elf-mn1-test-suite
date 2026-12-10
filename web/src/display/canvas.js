// Canvas whose backing store tracks the device-pixel size of its CSS box.
//
// devicePixelContentBoxSize (when supported) gives the exact device-pixel size;
// otherwise CSS size x devicePixelRatio is rounded. Neither guarantees a 1:1
// mapping to physical panel pixels (browser zoom, OS scaling, compositor), so the
// actual numbers are exposed for display and recording.

export class PixelCanvas {
  constructor(canvas, onResize) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.onResize = onResize;
    this.info = { width: 0, height: 0, cssWidth: 0, cssHeight: 0, dpr: 1, exact: false };
    this.ro = observeDevicePixels(canvas, (info) => this.apply(info));
  }

  measure(entry) {
    this.apply(measureDevicePixels(entry));
  }

  apply(info) {
    const { width, height, cssWidth, cssHeight, dpr, exact } = info;
    if (width < 1 || height < 1) return;
    const changed = width !== this.canvas.width || height !== this.canvas.height;
    this.info = info;
    if (changed) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.ctx.imageSmoothingEnabled = false;
    }
    this.onResize?.(this.info, changed);
  }

  get width() { return this.canvas.width; }
  get height() { return this.canvas.height; }

  /** Draw an Img (patterns.js) 1:1 at the origin. */
  put(img) {
    this.ctx.putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
  }

  dispose() {
    this.ro.disconnect();
  }
}

/** Shared device-pixel measurement for the 2D and WebGL canvases. */
export function measureDevicePixels(entry) {
  const dpr = globalThis.devicePixelRatio || 1;
  const css = entry.contentBoxSize?.[0];
  const cssWidth = css ? css.inlineSize : entry.contentRect.width;
  const cssHeight = css ? css.blockSize : entry.contentRect.height;
  let width, height, exact;
  const dev = entry.devicePixelContentBoxSize?.[0];
  // Trust the device-pixel box only when it agrees with CSS size x DPR (to within
  // one CSS pixel); some emulated/zoomed environments report CSS pixels here.
  const plausible = dev && Math.abs(dev.inlineSize - cssWidth * dpr) <= dpr && Math.abs(dev.blockSize - cssHeight * dpr) <= dpr;
  if (plausible) {
    width = dev.inlineSize; height = dev.blockSize; exact = true;
  } else {
    width = Math.round(cssWidth * dpr); height = Math.round(cssHeight * dpr);
    exact = Number.isInteger(dpr) && Number.isInteger(cssWidth) && Number.isInteger(cssHeight);
  }
  return { width, height, cssWidth, cssHeight, dpr, exact };
}

export function observeDevicePixels(canvas, onMeasure) {
  const observer = new ResizeObserver((entries) => {
    const entry = entries[entries.length - 1];
    onMeasure(measureDevicePixels(entry));
  });
  try {
    observer.observe(canvas, { box: 'device-pixel-content-box' });
  } catch {
    observer.observe(canvas);
  }
  return observer;
}
