// Image Studio worker: runs libvips (wasm-vips, the engine sharp is built on) off the
// main thread so the page stays responsive while large images are processed.
import Vips from './lib/vips-es6.js';

const base = new URL('./lib/', import.meta.url).href;
const ready = Vips({
  // JPEG XL, HEIF/AVIF and SVG support live in optional modules.
  dynamicLibraries: ['vips-jxl.wasm', 'vips-heif.wasm', 'vips-resvg.wasm'],
  locateFile: (f) => base + f,
}).then((v) => {
  v.Cache.max(0); // every job is a new image: don't hold memory between jobs
  return v;
});

const SAVE_EXT = { jpeg: '.jpg', png: '.png', webp: '.webp', avif: '.avif', jxl: '.jxl', gif: '.gif', tiff: '.tiff' };
const QUALITY_FORMATS = new Set(['jpeg', 'webp', 'avif', 'jxl', 'tiff']);

function loaderFormat(img) {
  let l = '';
  try { l = img.getString('vips-loader'); } catch { /* no loader recorded */ }
  const m = l.match(/^(jpeg|png|webp|heif|jxl|gif|tiff|svg|pdf|magick|matrix|csv|ppm|rad|fits|vips)/);
  if (!m) return 'png';
  if (m[1] === 'heif') return 'avif';
  return ['svg', 'pdf', 'magick', 'matrix', 'csv', 'ppm', 'rad', 'fits', 'vips'].includes(m[1]) ? 'png' : m[1];
}

function hexToRgb(hex) {
  const n = parseInt((hex || '#ffffff').slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function build(vips, bytes, o, keep) {
  let img = keep(vips.Image.newFromBuffer(bytes));
  const input = { width: img.width, height: img.height, format: loaderFormat(img), hasAlpha: img.hasAlpha() };
  const bg = hexToRgb(o.background);

  if (o.autorotate) img = keep(img.autorot());

  // Crop to an aspect ratio first (sharp's "cover" with a position or attention strategy).
  if (o.aspect && o.aspect !== 'none') {
    const [aw, ah] = o.aspect.split(':').map(Number);
    if (aw > 0 && ah > 0) {
      let w = img.width, h = Math.round(img.width * ah / aw);
      if (h > img.height) { h = img.height; w = Math.round(img.height * aw / ah); }
      if (w !== img.width || h !== img.height) img = keep(img.smartcrop(w, h, { interesting: o.cropStrategy || 'centre' }));
    }
  }

  // Resize.
  const kernel = o.kernel || 'lanczos3';
  if (o.resizeMode === 'percent' && o.percent && o.percent !== 100) {
    img = keep(img.resize(o.percent / 100, { kernel }));
  } else if (o.resizeMode === 'box' && (o.width || o.height)) {
    const W = o.width || 0, H = o.height || 0;
    const sx = W ? W / img.width : Infinity, sy = H ? H / img.height : Infinity;
    const fit = (W && H) ? o.fit : 'inside';
    if (fit === 'fill') {
      img = keep(img.resize(W / img.width, { vscale: H / img.height, kernel }));
    } else {
      let s = fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
      if (o.noEnlarge) s = Math.min(s, 1);
      if (Math.abs(s - 1) > 1e-6) img = keep(img.resize(s, { kernel }));
      if (fit === 'cover' && (img.width > W || img.height > H)) {
        img = keep(img.smartcrop(Math.min(W, img.width), Math.min(H, img.height), { interesting: o.cropStrategy || 'centre' }));
      }
      if (fit === 'contain' && (img.width < W || img.height < H)) {
        const background = img.hasAlpha() && o.format !== 'jpeg' ? [...bg, 0] : bg;
        img = keep(img.gravity('centre', Math.max(W, img.width), Math.max(H, img.height), { extend: 'background', background }));
      }
    }
  }

  // Rotate and mirror.
  if (o.rotate === 90) img = keep(img.rot('d90'));
  else if (o.rotate === 180) img = keep(img.rot('d180'));
  else if (o.rotate === 270) img = keep(img.rot('d270'));
  if (o.flipH) img = keep(img.flip('horizontal'));
  if (o.flipV) img = keep(img.flip('vertical'));

  // Colour adjustments (on the colour bands; alpha is kept aside).
  const tone = (o.brightness && o.brightness !== 1) || (o.saturation && o.saturation !== 1);
  if (tone || o.grayscale) {
    let alpha = null;
    if (img.hasAlpha()) {
      alpha = keep(img.extractBand(img.bands - 1));
      img = keep(img.extractBand(0, { n: img.bands - 1 }));
    }
    if (tone) {
      let lch = keep(img.colourspace('lch'));
      lch = keep(lch.linear([o.brightness || 1, o.grayscale ? 1 : (o.saturation || 1), 1], [0, 0, 0]));
      img = keep(keep(lch.colourspace('srgb')).cast('uchar'));
    }
    if (o.grayscale) img = keep(img.colourspace('b-w'));
    if (alpha) img = keep(img.bandjoin(alpha));
  }
  if (o.sharpen > 0) img = keep(img.sharpen({ sigma: o.sharpen }));
  if (o.blur > 0) img = keep(img.gaussblur(o.blur));

  const fmt = o.format === 'same' ? input.format : o.format;
  if (img.hasAlpha() && (fmt === 'jpeg' || o.flatten)) img = keep(img.flatten({ background: bg }));
  return { img, input, fmt };
}

function saveOptions(fmt, o, Q) {
  const keepMeta = o.metadata || 'none';
  switch (fmt) {
    case 'jpeg': return {
      Q, keep: keepMeta, interlace: !!o.progressive, optimize_coding: !!o.optimizeCoding,
      trellis_quant: !!o.trellis, overshoot_deringing: !!o.deringing, optimize_scans: !!o.optimizeScans,
      quant_table: o.quantTable ?? 0, subsample_mode: o.subsample || 'auto',
    };
    case 'png': return {
      keep: keepMeta, compression: o.pngCompression ?? 6, interlace: !!o.progressive, effort: o.effort ?? 7,
      ...(o.palette ? { palette: true, Q, dither: o.dither ?? 1, bitdepth: o.bitdepth || 8 } : {}),
    };
    case 'webp': return {
      Q, keep: keepMeta, lossless: !!o.lossless, near_lossless: !!o.nearLossless, smart_subsample: !!o.smartSubsample,
      alpha_q: o.alphaQ ?? 100, effort: o.effort ?? 4, preset: o.webpPreset || 'default',
    };
    case 'avif': return {
      Q, keep: keepMeta, lossless: !!o.lossless, effort: o.effort ?? 4, compression: 'av1',
      bitdepth: o.bitdepthHdr || 8, subsample_mode: o.subsample || 'auto',
    };
    case 'jxl': return { Q, keep: keepMeta, lossless: !!o.lossless, effort: o.effort ?? 7 };
    case 'gif': return { keep: keepMeta, effort: o.effort ?? 7, dither: o.dither ?? 1, bitdepth: o.bitdepth || 8 };
    case 'tiff': return { Q, keep: keepMeta, compression: o.tiffCompression || 'lzw' };
    default: return { keep: keepMeta };
  }
}

function encode(img, fmt, o, Q) {
  return img.writeToBuffer(SAVE_EXT[fmt], saveOptions(fmt, o, Q));
}

self.onmessage = async ({ data }) => {
  const { id, bytes, opts } = data;
  const made = [];
  const keep = (x) => { made.push(x); return x; };
  try {
    const vips = await ready;
    const { img, input, fmt } = build(vips, new Uint8Array(bytes), opts, keep);
    let Q = opts.quality ?? 80;
    let out = encode(img, fmt, opts, Q);
    // Target file size: binary search the quality setting.
    const target = (opts.targetKB || 0) * 1024;
    let note = '';
    if (target && QUALITY_FORMATS.has(fmt) && !opts.lossless) {
      let lo = 2, hi = 95, best = null;
      for (let i = 0; i < 8 && lo <= hi; i++) {
        const mid = (lo + hi) >> 1;
        const buf = encode(img, fmt, opts, mid);
        if (buf.byteLength <= target) { best = { buf, Q: mid }; lo = mid + 1; } else hi = mid - 1;
      }
      if (best) { out = best.buf; Q = best.Q; note = `quality ${Q} to fit ${opts.targetKB} KB`; }
      else { out = encode(img, fmt, opts, 2); Q = 2; note = `can't reach ${opts.targetKB} KB at this size; try resizing`; }
    }
    const result = { id, ok: true, bytes: out.buffer, width: img.width, height: img.height, format: fmt, quality: Q, input, note };
    self.postMessage(result, [out.buffer]);
  } catch (e) {
    self.postMessage({ id, ok: false, error: String((e && e.message) || e).split('\n')[0] });
  } finally {
    for (const x of made.reverse()) { try { x.delete(); } catch { /* already freed */ } }
  }
};

ready.then(() => self.postMessage({ ready: true }), (e) => self.postMessage({ ready: false, error: String(e) }));
