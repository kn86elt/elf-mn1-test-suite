import { goniometer } from '../audio/analysis.js';
import { beamExposure, decayFactor, flickerGain, SCOPE_PHOSPHOR, VECTOR_FONT, vectorTextStart, waveSampleAt } from './vfd.js';

const HALF_BEAM_WIDTH = 2.6;
const SCOPE_BOUNDS = Object.freeze({ left: 20, right: 180, top: 24, bottom: 184 });
const VECTOR_VERTEX_SHADER = `#version 300 es
layout(location=0) in vec2 aPosition;
layout(location=1) in float aAcross;
layout(location=2) in float aCap;
uniform vec2 uResolution;
out float vAcross;
out float vCap;
void main() {
  vec2 clip = vec2(aPosition.x / uResolution.x * 2.0 - 1.0, 1.0 - aPosition.y / uResolution.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  vAcross = aAcross;
  vCap = aCap;
}`;
const VECTOR_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in float vAcross;
in float vCap;
uniform float uExposure;
uniform vec3 uPhosphor;
out vec4 outColor;
void main() {
  float edge = min(vCap, 1.0 - vCap);
  float glow = exp(-2.7 * vAcross * vAcross) * (1.0 + 0.18 * exp(-18.0 * edge * edge));
  outColor = vec4(uPhosphor * glow * uExposure, 1.0);
}`;
const FULLSCREEN_VERTEX_SHADER = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = gl_VertexID == 0 ? vec2(-1.0, -1.0) : gl_VertexID == 1 ? vec2(3.0, -1.0) : vec2(-1.0, 3.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;
const DECAY_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uDecay;
out vec4 outColor;
void main() {
  outColor = texture(uSource, vUv) * uDecay;
}`;
const BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
out vec4 outColor;
void main() {
  vec4 sum = texture(uSource, vUv) * 0.24;
  sum += (texture(uSource, vUv + vec2( uTexel.x, 0.0)) + texture(uSource, vUv + vec2(-uTexel.x, 0.0)) + texture(uSource, vUv + vec2(0.0,  uTexel.y)) + texture(uSource, vUv + vec2(0.0, -uTexel.y))) * 0.13;
  sum += (texture(uSource, vUv + uTexel) + texture(uSource, vUv + vec2(-uTexel.x, uTexel.y)) + texture(uSource, vUv + vec2(uTexel.x, -uTexel.y)) + texture(uSource, vUv - uTexel)) * 0.06;
  outColor = sum;
}`;
const COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uBloom;
uniform float uBloomStrength;
uniform float uFlicker;
uniform vec3 uPhosphor;
out vec4 outColor;
void main() {
  vec3 s = texture(uSource, vUv).rgb + texture(uBloom, vUv).rgb * uBloomStrength;
  float v = max(max(s.r, s.g), s.b);
  float brightness = 1.0 - exp(-max(v, 0.0));
  outColor = vec4(uPhosphor * brightness * uFlicker, 1.0);
}`;

function makeCanvas() {
  return document.createElement('canvas');
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const error = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(error || 'Vector scope shader compilation failed');
  }
  return shader;
}

function makeProgram(gl, vertexSource, fragmentSource) {
  const program = gl.createProgram();
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const error = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(error || 'Vector scope shader linking failed');
  }
  return program;
}

function makeTarget(gl, width, height, internalFormat, type) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, gl.RGBA, type, null);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteFramebuffer(framebuffer);
    gl.deleteTexture(texture);
    throw new Error('RGBA16F framebuffer is unavailable');
  }
  return { texture, framebuffer, width, height };
}

function lineLength(line) {
  return Math.hypot(line[2] - line[0], line[3] - line[1]);
}

function clipCode(x, y, bounds) {
  return (x < bounds.left ? 1 : x > bounds.right ? 2 : 0)
    | (y < bounds.top ? 4 : y > bounds.bottom ? 8 : 0);
}

function clipLine(x1, y1, x2, y2, out, bounds = SCOPE_BOUNDS) {
  let a = clipCode(x1, y1, bounds), b = clipCode(x2, y2, bounds);
  while (true) {
    if (!(a | b)) {
      out[0] = x1; out[1] = y1; out[2] = x2; out[3] = y2;
      return true;
    }
    if (a & b) return false;
    const code = a || b;
    let x, y;
    if (code & 8) {
      x = x1 + (x2 - x1) * (bounds.bottom - y1) / (y2 - y1); y = bounds.bottom;
    } else if (code & 4) {
      x = x1 + (x2 - x1) * (bounds.top - y1) / (y2 - y1); y = bounds.top;
    } else if (code & 2) {
      y = y1 + (y2 - y1) * (bounds.right - x1) / (x2 - x1); x = bounds.right;
    } else {
      y = y1 + (y2 - y1) * (bounds.left - x1) / (x2 - x1); x = bounds.left;
    }
    if (code === a) { x1 = x; y1 = y; a = clipCode(x1, y1, bounds); }
    else { x2 = x; y2 = y; b = clipCode(x2, y2, bounds); }
  }
}

export class VectorScope {
  constructor({ force2d = false } = {}) {
    this.glCanvas = makeCanvas();
    this.fallbackCanvas = makeCanvas();
    this.accumCanvas = makeCanvas();
    this.fallbackCtx = this.fallbackCanvas.getContext('2d');
    this.accumCtx = this.accumCanvas.getContext('2d');
    this.gl = null;
    this.resources = null;
    this.mode = '2d';
    this.disposed = false;
    this.width = 0;
    this.height = 0;
    this.lastFrameTime = 0;
    this.elapsedMs = 0;
    this.lines = [];
    this.lineCount = 0;
    this.clipResult = new Float32Array(4);
    this.vertexData = new Float32Array(32768);
    this.vertexCount = 0;
    this.lineLength = 0;
    this.force2d = force2d;
    this.phosphor = SCOPE_PHOSPHOR.cyan; // the beam's light, 0-1
    this.contextLost = (event) => {
      event.preventDefault();
      this.mode = '2d';
      this.gl = null;
      this.resources = null;
    };

    if (!force2d) this.initializeWebGL();
  }

  get canvas() {
    return this.mode === 'webgl2' ? this.glCanvas : this.fallbackCanvas;
  }

  initializeWebGL() {
    try {
      const gl = this.glCanvas.getContext('webgl2', {
        alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true,
      });
      if (!gl) return;
      if (!gl.getExtension('EXT_color_buffer_float')) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return;
      }
      this.gl = gl;
      this.resources = {
        vector: makeProgram(gl, VECTOR_VERTEX_SHADER, VECTOR_FRAGMENT_SHADER),
        decay: makeProgram(gl, FULLSCREEN_VERTEX_SHADER, DECAY_FRAGMENT_SHADER),
        blur: makeProgram(gl, FULLSCREEN_VERTEX_SHADER, BLUR_FRAGMENT_SHADER),
        composite: makeProgram(gl, FULLSCREEN_VERTEX_SHADER, COMPOSITE_FRAGMENT_SHADER),
        vao: gl.createVertexArray(),
        buffer: gl.createBuffer(),
        fullscreenVao: gl.createVertexArray(),
        targets: [],
        readIndex: 0,
      };
      gl.bindVertexArray(this.resources.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.resources.buffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 8);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 16, 12);
      this.resources.vectorUniforms = {
        resolution: gl.getUniformLocation(this.resources.vector, 'uResolution'),
        exposure: gl.getUniformLocation(this.resources.vector, 'uExposure'),
        phosphor: gl.getUniformLocation(this.resources.vector, 'uPhosphor'),
      };
      this.resources.decayUniforms = {
        source: gl.getUniformLocation(this.resources.decay, 'uSource'),
        decay: gl.getUniformLocation(this.resources.decay, 'uDecay'),
      };
      this.resources.blurUniforms = {
        source: gl.getUniformLocation(this.resources.blur, 'uSource'),
        texel: gl.getUniformLocation(this.resources.blur, 'uTexel'),
      };
      this.resources.compositeUniforms = {
        source: gl.getUniformLocation(this.resources.composite, 'uSource'),
        bloom: gl.getUniformLocation(this.resources.composite, 'uBloom'),
        bloomStrength: gl.getUniformLocation(this.resources.composite, 'uBloomStrength'),
        flicker: gl.getUniformLocation(this.resources.composite, 'uFlicker'),
        phosphor: gl.getUniformLocation(this.resources.composite, 'uPhosphor'),
      };
      this.glCanvas.addEventListener('webglcontextlost', this.contextLost);
      this.mode = 'webgl2';
    } catch {
      this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
      this.mode = '2d';
      this.gl = null;
      this.resources = null;
    }
  }

  resize(width, height) {
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.fallbackCanvas.width = width;
    this.fallbackCanvas.height = height;
    this.accumCanvas.width = width;
    this.accumCanvas.height = height;
    if (this.mode === 'webgl2') {
      this.glCanvas.width = width;
      this.glCanvas.height = height;
      this.createTargets();
    }
  }

  deleteTargets() {
    const gl = this.gl;
    for (const target of this.resources?.targets ?? []) {
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.texture);
    }
    if (this.resources) this.resources.targets = [];
  }

  createTargets() {
    const gl = this.gl;
    this.deleteTargets();
    try {
      const halfWidth = Math.max(1, Math.ceil(this.width / 2));
      const halfHeight = Math.max(1, Math.ceil(this.height / 2));
      const targets = [
        makeTarget(gl, this.width, this.height, gl.RGBA16F, gl.HALF_FLOAT),
        makeTarget(gl, this.width, this.height, gl.RGBA16F, gl.HALF_FLOAT),
        makeTarget(gl, halfWidth, halfHeight, gl.RGBA16F, gl.HALF_FLOAT),
      ];
      this.resources.targets = targets;
      this.resources.readIndex = 0;
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0].framebuffer);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[1].framebuffer);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } catch {
      this.deleteTargets();
      this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
      this.mode = '2d';
      this.gl = null;
      this.resources = null;
    }
  }

  pushLine(x1, y1, x2, y2) {
    if (this.lineCount === this.lines.length) this.lines.push(new Float32Array(4));
    const line = this.lines[this.lineCount++];
    line[0] = x1; line[1] = y1; line[2] = x2; line[3] = y2;
  }

  pushText(text, x, y, scale = 1, align = 'left') {
    const start = vectorTextStart(text, x, scale, align);
    for (let i = 0; i < text.length; i++) {
      for (const [x1, y1, x2, y2] of VECTOR_FONT[text[i]] ?? []) {
        this.pushLine(start + i * 6 * scale + x1 * scale, y + y1 * scale,
          start + i * 6 * scale + x2 * scale, y + y2 * scale);
      }
    }
  }

  pushWave(samples, start, width, range, center, bounds) {
    if (!samples?.length || width <= 0) {
      this.pushLine(20, center, 180, center);
      return;
    }
    let previousX = 0, previousY = 0;
    for (let k = 0; k <= width; k++) {
      const x = 20 + k / width * 160;
      const y = center - waveSampleAt(samples, start + k) / range * 36;
      if (k && clipLine(previousX, previousY, x, y, this.clipResult, bounds)) {
        this.pushLine(this.clipResult[0], this.clipResult[1], this.clipResult[2], this.clipResult[3]);
      }
      previousX = x;
      previousY = y;
    }
  }

  buildLines({
    leftSamples, rightSamples, normalizationDb, correlationValue,
    mode = 'phase', waveDivision = '1MS/DIV', waveRangeDb = -18, windowSamples = 0, waveStart = 0,
  }) {
    this.lineCount = 0;
    if (mode === 'wave') {
      this.pushText('WAVE', 20, 12, 1.2);
      this.pushText(waveDivision, 180, 12, 1, 'right');
      this.pushText('L', 24, 28);
      this.pushText('R', 24, 108);
      this.pushText(`${waveRangeDb}DBFS`, 176, 28, 1, 'right');
      const range = 10 ** (waveRangeDb / 20);
      this.pushWave(leftSamples, waveStart, windowSamples, range, 64,
        { left: 20, right: 180, top: 24, bottom: 104 });
      this.pushWave(rightSamples, waveStart, windowSamples, range, 144,
        { left: 20, right: 180, top: 104, bottom: 184 });
    } else {
      this.pushText('PHASE', 20, 12, 1.2);
      this.pushText('M', 100, 28, 1, 'center');
      this.pushText('L', 24, 28);
      this.pushText('R', 176, 28, 1, 'right');
      this.pushText('S', 24, 90);
      const count = Math.min(2048, leftSamples?.length ?? 0, rightSamples?.length ?? 0);
      if (count) {
        const leftStart = leftSamples.length - count;
        const rightStart = rightSamples.length - count;
        const normalization = 10 ** (Math.max(-60, normalizationDb) / 20);
        const scale = 0.95 * 80 / Math.SQRT2 / normalization;
        let previousX = 0, previousY = 0;
        for (let i = 0, point = 0; i < count; i += 4, point++) {
          const { x, y } = goniometer(leftSamples[leftStart + i], rightSamples[rightStart + i]);
          const px = 100 + x * scale;
          const py = 104 - y * scale;
          if (point > 0 && clipLine(previousX, previousY, px, py, this.clipResult)) {
            this.pushLine(this.clipResult[0], this.clipResult[1], this.clipResult[2], this.clipResult[3]);
          }
          previousX = px;
          previousY = py;
        }
      }
    }
    this.pushText('CORR', 20, 196, 1.1);
    const corrText = correlationValue === null ? '--' : `${correlationValue >= 0 ? '+' : ''}${correlationValue.toFixed(2)}`;
    this.pushText(corrText, 180, 196, 1.1, 'right');
    this.pushLine(20, 214, 180, 214);
    for (const x of [20, 60, 100, 140, 180]) this.pushLine(x, 210, x, 218);
    if (correlationValue !== null) {
      const x = 20 + (correlationValue + 1) / 2 * 160;
      this.pushLine(x, 207, x, 221);
    }
    this.pushText('-1', 20, 226, 1, 'center');
    this.pushText('0', 100, 226, 1, 'center');
    this.pushText('+1', 180, 226, 1, 'right');
  }

  prepareVertices(pixelScale) {
    this.vertexCount = 0;
    this.lineLength = 0;
    const needed = this.lineCount * 24;
    if (needed > this.vertexData.length) this.vertexData = new Float32Array(2 ** Math.ceil(Math.log2(needed)));
    const halfWidth = HALF_BEAM_WIDTH;
    for (let i = 0; i < this.lineCount; i++) {
      const line = this.lines[i];
      const x1 = (line[0] - 10) * pixelScale, y1 = (line[1] - 10) * pixelScale;
      const x2 = (line[2] - 10) * pixelScale, y2 = (line[3] - 10) * pixelScale;
      const dx = x2 - x1, dy = y2 - y1;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      this.lineLength += length;
      const ox = -dy / length * halfWidth, oy = dx / length * halfWidth;
      this.addVertex(x1 + ox, y1 + oy, -halfWidth, 0);
      this.addVertex(x1 - ox, y1 - oy, halfWidth, 0);
      this.addVertex(x2 + ox, y2 + oy, -halfWidth, 1);
      this.addVertex(x2 + ox, y2 + oy, -halfWidth, 1);
      this.addVertex(x1 - ox, y1 - oy, halfWidth, 0);
      this.addVertex(x2 - ox, y2 - oy, halfWidth, 1);
    }
  }

  addVertex(x, y, across, cap) {
    const i = this.vertexCount;
    this.vertexData[i] = x;
    this.vertexData[i + 1] = y;
    this.vertexData[i + 2] = across;
    this.vertexData[i + 3] = cap;
    this.vertexCount += 4;
  }

  bindTexture(unit, texture) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }

  setupFullscreen(program, framebuffer, width, height) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.useProgram(program);
    gl.bindVertexArray(this.resources.fullscreenVao);
  }

  renderWebGL(dtMs, flicker) {
    const gl = this.gl;
    const r = this.resources;
    const [first, second, bloom] = r.targets;
    const source = r.readIndex === 0 ? first : second;
    const destination = r.readIndex === 0 ? second : first;

    this.setupFullscreen(r.decay, destination.framebuffer, this.width, this.height);
    this.bindTexture(0, source.texture);
    gl.uniform1i(r.decayUniforms.source, 0);
    gl.uniform1f(r.decayUniforms.decay, decayFactor(dtMs));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, destination.framebuffer);
    gl.viewport(0, 0, this.width, this.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(r.vector);
    gl.bindVertexArray(r.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, r.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.vertexData.subarray(0, this.vertexCount), gl.DYNAMIC_DRAW);
    gl.uniform2f(r.vectorUniforms.resolution, this.width, this.height);
    gl.uniform1f(r.vectorUniforms.exposure, beamExposure(dtMs));
    gl.uniform3fv(r.vectorUniforms.phosphor, this.phosphor);
    gl.drawArrays(gl.TRIANGLES, 0, this.vertexCount / 4);
    gl.disable(gl.BLEND);

    this.setupFullscreen(r.blur, bloom.framebuffer, bloom.width, bloom.height);
    this.bindTexture(0, destination.texture);
    gl.uniform1i(r.blurUniforms.source, 0);
    gl.uniform2f(r.blurUniforms.texel, 1 / bloom.width, 1 / bloom.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(r.composite);
    gl.bindVertexArray(r.fullscreenVao);
    this.bindTexture(0, destination.texture);
    this.bindTexture(1, bloom.texture);
    gl.uniform1i(r.compositeUniforms.source, 0);
    gl.uniform1i(r.compositeUniforms.bloom, 1);
    gl.uniform1f(r.compositeUniforms.bloomStrength, 0.20);
    gl.uniform1f(r.compositeUniforms.flicker, flicker);
    gl.uniform3fv(r.compositeUniforms.phosphor, this.phosphor);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    r.readIndex = r.readIndex === 0 ? 1 : 0;
  }

  renderFallback(dtMs, exposure, flicker) {
    const accum = this.accumCtx;
    accum.setTransform(1, 0, 0, 1, 0, 0);
    accum.globalCompositeOperation = 'source-over';
    accum.globalAlpha = 1;
    accum.fillStyle = `rgba(0,0,0,${1 - decayFactor(dtMs)})`;
    accum.fillRect(0, 0, this.width, this.height);
    accum.globalCompositeOperation = 'lighter';
    accum.globalAlpha = 1 - Math.exp(-exposure);
    accum.strokeStyle = `rgb(${this.phosphor.map((value) => Math.round(value * 255)).join(',')})`;
    accum.lineWidth = 1;
    accum.lineCap = 'butt';
    for (let i = 0; i < this.lineCount; i++) {
      const line = this.lines[i];
      accum.beginPath();
      accum.moveTo((line[0] - 10) * this.pixelScale, (line[1] - 10) * this.pixelScale);
      accum.lineTo((line[2] - 10) * this.pixelScale, (line[3] - 10) * this.pixelScale);
      accum.stroke();
    }

    const ctx = this.fallbackCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.globalAlpha = flicker;
    ctx.drawImage(this.accumCanvas, 0, 0);
    ctx.globalAlpha = 0.20 * flicker;
    ctx.filter = 'blur(2px)';
    ctx.drawImage(this.accumCanvas, 0, 0);
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
  }

  draw({ width, height, pixelScale, now, leftSamples, rightSamples, normalizationDb, correlationValue,
    mode, waveDivision, waveRangeDb, windowSamples, waveStart, phosphor = this.phosphor }) {
    if (this.disposed) return this.fallbackCanvas;
    this.phosphor = phosphor;
    this.resize(width, height);
    const rawDt = this.lastFrameTime ? Math.max(0, now - this.lastFrameTime) : 16.67;
    const dtMs = Math.min(100, rawDt);
    this.lastFrameTime = now;
    this.elapsedMs += dtMs;
    this.pixelScale = pixelScale ?? width / 180;
    this.buildLines({ leftSamples, rightSamples, normalizationDb, correlationValue,
      mode, waveDivision, waveRangeDb, windowSamples, waveStart });
    this.prepareVertices(this.pixelScale);
    const flicker = flickerGain(this.elapsedMs, this.lineLength);
    const exposure = beamExposure(dtMs);
    if (this.mode === 'webgl2' && this.resources?.targets.length) this.renderWebGL(dtMs, flicker);
    else this.renderFallback(dtMs, exposure, flicker);
    return this.canvas;
  }

  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.gl) {
      const gl = this.gl;
      this.deleteTargets();
      for (const program of [this.resources?.vector, this.resources?.decay, this.resources?.blur, this.resources?.composite]) {
        if (program) gl.deleteProgram(program);
      }
      for (const vao of [this.resources?.vao, this.resources?.fullscreenVao]) if (vao) gl.deleteVertexArray(vao);
      if (this.resources?.buffer) gl.deleteBuffer(this.resources.buffer);
      this.glCanvas.removeEventListener('webglcontextlost', this.contextLost);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.gl = null;
    this.resources = null;
    this.mode = '2d';
  }
}
