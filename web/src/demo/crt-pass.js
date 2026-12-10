import {
  damperWireDepth, damperWireRows, maskLayout, scanlineLayout, sceneRowHeight,
} from './crt.js';

const vertexShader = `#version 300 es
precision highp float;
out vec2 uv;
void main() {
  vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = position;
  gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}`;

const fragmentShader = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D source;
uniform vec2 sourceSize;
uniform vec2 outputSize;
uniform float scanlinePeriod;
uniform float sourceRowHeight;
uniform float scanlineStrength;
uniform float beamWidth;
uniform int maskMode;
uniform float maskStrength;
uniform ivec2 damperWireRows;
uniform float damperWireDepth;
uniform float maskGroupCount;
uniform float horizontalBleed;
uniform float horizontalBleedWidth;
uniform float colorBleed;
uniform float blurSourceWidth;
out vec4 outputColor;

float opCrtScanline(float pixelY, float period, float strength, float luminance, float beamWidthScale) {
  float line = floor(pixelY / period);
  float distanceToBeam = 1.0e9;
  for (int offset = -1; offset <= 1; offset += 1) {
    float beamCenter = floor((line + float(offset) + 0.5) * period) + 0.5;
    distanceToBeam = min(distanceToBeam, abs(pixelY - beamCenter) / period);
  }
  float width = (0.18 + 0.12 * clamp(luminance, 0.0, 1.0)) * beamWidthScale;
  float beam = exp(-0.5 * pow(distanceToBeam / width, 2.0));
  return 1.0 - strength * (1.0 - beam);
}

float opCrtDamperWireGain(int row, ivec2 wireRows, float depth) {
  return depth > 0.0 && (row == wireRows.x || row == wireRows.y) ? 1.0 - depth : 1.0;
}

vec3 opCrtMaskGain(float pixelX, float pixelY, float strength, float period, bool stagger) {
  float slotWidth = period / 3.0;
  float xPhase = floor(mod(mod(pixelX, period) + period, period) / slotWidth);
  float rowPhase = stagger ? mod(floor(pixelY), 2.0) : 0.0;
  float selected = mod(xPhase + rowPhase, 3.0);
  vec3 primary = selected < 0.5 ? vec3(1.0, 0.0, 0.0)
    : selected < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
  float baseGain = 1.0 - 0.22 * strength;
  return vec3(baseGain) + primary * (0.66 * strength);
}

vec3 opCrtMaskGainByGroupCount(float pixelX, float pixelY, float strength, float screenWidth, float groupCount, int maskMode) {
  float period = screenWidth / groupCount;
  float elementWidth = period / 3.0;
  float baseGain = 1.0 - 0.22 * strength;
  if (period < 6.0) {
    float slot = floor(mod(mod(pixelX, period) + period, period) / elementWidth);
    float rowPitch = max(1.0, elementWidth);
    float rowPhase = maskMode == 1 ? mod(floor(pixelY / rowPitch), 2.0) : 0.0;
    float selected = mod(slot + rowPhase, 3.0);
    vec3 primary = selected < 0.5 ? vec3(1.0, 0.0, 0.0)
      : selected < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
    return vec3(baseGain) + primary * (0.66 * strength);
  }
  float rowPitch = elementWidth * 0.8660254037844386;
  float row = floor(pixelY / rowPitch);
  float rowOffset = maskMode == 1 ? mod(row, 2.0) * elementWidth * 0.5 : 0.0;
  float phase = mod(mod(pixelX + rowOffset, period) + period, period);
  float slot = min(2.0, floor(phase / elementWidth));
  float channelPhase = mod(phase, elementWidth);
  float coverage;
  float coverageRatio;
  if (maskMode == 1) {
    float localX = channelPhase - elementWidth * 0.5;
    float localY = mod(pixelY, rowPitch) - rowPitch * 0.5;
    float radius = elementWidth * 0.34;
    float distanceToDot = length(vec2(localX, localY));
    float edge = max(fwidth(distanceToDot), 0.0001);
    coverage = 1.0 - smoothstep(radius - edge * 0.5, radius + edge * 0.5, distanceToDot);
    coverageRatio = 0.4193967724279643;
  } else {
    float distanceToBand = abs(channelPhase / elementWidth - 0.5);
    float edge = max(fwidth(distanceToBand), 0.0001);
    coverage = 1.0 - smoothstep(0.36 - edge * 0.5, 0.36 + edge * 0.5, distanceToBand);
    coverageRatio = 0.72;
  }
  vec3 primary = slot < 0.5 ? vec3(1.0, 0.0, 0.0)
    : slot < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
  return vec3(baseGain) + primary * (0.66 * strength * coverage / coverageRatio);
}

vec3 opCrtHorizontalBlur(sampler2D source, vec2 uv, float sourceWidth, float strength) {
  vec2 stepX = vec2(1.0 / sourceWidth, 0.0);
  vec3 center = texture(source, uv).rgb;
  vec3 blurred = texture(source, uv - 2.0 * stepX).rgb * (1.0 / 16.0)
    + texture(source, uv - stepX).rgb * (4.0 / 16.0)
    + center * (6.0 / 16.0)
    + texture(source, uv + stepX).rgb * (4.0 / 16.0)
    + texture(source, uv + 2.0 * stepX).rgb * (1.0 / 16.0);
  return mix(center, blurred, strength);
}

vec3 opCrtHorizontalBlurSized(sampler2D source, vec2 uv, float sourceWidth, float strength, float blurWidth) {
  if (abs(blurWidth - 2.0) < 0.000001) {
    return opCrtHorizontalBlur(source, uv, sourceWidth, strength);
  }
  vec3 center = texture(source, uv).rgb;
  float sigma = max(blurWidth / 3.0, 0.0001);
  vec2 stepX = vec2(blurWidth / (4.0 * sourceWidth), 0.0);
  vec3 weighted = vec3(0.0);
  float totalWeight = 0.0;
  for (int tap = -4; tap <= 4; tap += 1) {
    float offset = float(tap);
    float distanceX = offset * blurWidth / 4.0;
    float weight = exp(-0.5 * pow(distanceX / sigma, 2.0));
    vec3 sampleColor = tap == 0 ? center : texture(source, uv + offset * stepX).rgb;
    weighted += sampleColor * weight;
    totalWeight += weight;
  }
  return mix(center, weighted / totalWeight, strength);
}

vec3 opCrtColorBleed(sampler2D source, vec2 uv, vec3 center, float sourceWidth, float amount) {
  vec2 stepX = vec2(5.0 * amount / sourceWidth, 0.0);
  vec3 c1 = texture(source, uv - 2.0 * stepX).rgb;
  vec3 c2 = texture(source, uv - stepX).rgb;
  vec3 c4 = texture(source, uv + stepX).rgb;
  vec3 c5 = texture(source, uv + 2.0 * stepX).rgb;
  vec3 yiq1 = vec3(dot(c1, vec3(0.299, 0.587, 0.114)), dot(c1, vec3(0.596, -0.274, -0.322)), dot(c1, vec3(0.211, -0.523, 0.312)));
  vec3 yiq2 = vec3(dot(c2, vec3(0.299, 0.587, 0.114)), dot(c2, vec3(0.596, -0.274, -0.322)), dot(c2, vec3(0.211, -0.523, 0.312)));
  vec3 yiq3 = vec3(dot(center, vec3(0.299, 0.587, 0.114)), dot(center, vec3(0.596, -0.274, -0.322)), dot(center, vec3(0.211, -0.523, 0.312)));
  vec3 yiq4 = vec3(dot(c4, vec3(0.299, 0.587, 0.114)), dot(c4, vec3(0.596, -0.274, -0.322)), dot(c4, vec3(0.211, -0.523, 0.312)));
  vec3 yiq5 = vec3(dot(c5, vec3(0.299, 0.587, 0.114)), dot(c5, vec3(0.596, -0.274, -0.322)), dot(c5, vec3(0.211, -0.523, 0.312)));
  vec2 chroma = (yiq1.yz + yiq5.yz) * (1.0 / 16.0)
    + (yiq2.yz + yiq4.yz) * (4.0 / 16.0) + yiq3.yz * (6.0 / 16.0);
  vec2 mixedChroma = mix(yiq3.yz, chroma, amount);
  vec3 rgb = vec3(yiq3.x + 0.956 * mixedChroma.x + 0.621 * mixedChroma.y,
    yiq3.x - 0.272 * mixedChroma.x - 0.647 * mixedChroma.y,
    yiq3.x - 1.106 * mixedChroma.x + 1.703 * mixedChroma.y);
  float luminanceCorrection = yiq3.x - dot(rgb, vec3(0.299, 0.587, 0.114));
  return rgb + vec3(luminanceCorrection);
}

void main() {
  float pixelY = outputSize.y - gl_FragCoord.y;
  vec2 sourceUv = uv;
  if (scanlinePeriod > 0.0 && sourceRowHeight > 0.0) {
    float row = floor(pixelY / sourceRowHeight);
    float rowCenter = (row + 0.5) / sourceSize.y;
    sourceUv.y = 1.0 - rowCenter;
  }
  vec4 basePixel = texture(source, sourceUv);
  float basePixelWidth = blurSourceWidth > 0.0 ? blurSourceWidth : sourceSize.x;
  vec3 base = horizontalBleed > 0.0 ? opCrtHorizontalBlurSized(source, sourceUv, basePixelWidth, horizontalBleed, horizontalBleedWidth) : basePixel.rgb;
  if (colorBleed > 0.0) base = opCrtColorBleed(source, sourceUv, base, basePixelWidth, colorBleed);
  vec3 color = base * basePixel.a;
  if (scanlinePeriod > 0.0) {
    float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color *= opCrtScanline(pixelY, scanlinePeriod, scanlineStrength, luminance, beamWidth);
  }
  if (maskMode != 0) {
    color *= maskGroupCount > 0.0
      ? opCrtMaskGainByGroupCount(gl_FragCoord.x, pixelY, maskStrength, outputSize.x, maskGroupCount, maskMode)
      : opCrtMaskGain(gl_FragCoord.x, pixelY, maskStrength, 3.0, maskMode == 1);
    if (maskMode == 2) color *= opCrtDamperWireGain(int(floor(pixelY)), damperWireRows, damperWireDepth);
  }
  outputColor = vec4(color, 1.0);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || 'unknown CRT shader compilation error';
    gl.deleteShader(shader);
    throw new Error(`WebGL2 CRT shader compilation failed: ${message}`);
  }
  return shader;
}

export class CrtPass {
  constructor(gl) {
    this.gl = gl;
    this.initialize();
  }

  initialize() {
    const gl = this.gl;
    const vertex = compile(gl, gl.VERTEX_SHADER, vertexShader);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentShader);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program) || 'unknown CRT program link error';
      gl.deleteProgram(program);
      throw new Error(`WebGL2 CRT program link failed: ${message}`);
    }
    this.program = program;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const names = [
      'source', 'sourceSize', 'outputSize', 'scanlinePeriod', 'sourceRowHeight', 'scanlineStrength', 'beamWidth',
      'maskMode', 'maskStrength', 'damperWireRows', 'damperWireDepth', 'maskGroupCount',
      'horizontalBleed', 'horizontalBleedWidth', 'colorBleed', 'blurSourceWidth',
    ];
    this.uniforms = Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]));
    this.sourceTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.framebuffer = gl.createFramebuffer();
    this.sourceWidth = 0;
    this.sourceHeight = 0;
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
  }

  restore(gl) {
    this.gl = gl;
    this.program = null;
    this.vao = null;
    this.sourceTexture = null;
    this.framebuffer = null;
    this.sourceWidth = 0;
    this.sourceHeight = 0;
    this.initialize();
  }

  ensureSource(width, height) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    if (this.sourceWidth !== width || this.sourceHeight !== height) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.sourceWidth = width;
      this.sourceHeight = height;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.sourceTexture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('WebGL2 CRT source framebuffer is incomplete');
    }
  }

  draw(drawScene, sourceWidth, sourceHeight, outputWidth, outputHeight, settings, resolutionScale = 1) {
    const gl = this.gl;
    this.ensureSource(sourceWidth, sourceHeight);
    drawScene(sourceWidth, sourceHeight, this.framebuffer);

    const layout = maskLayout(outputWidth, settings.maskGroups);
    const wireRows = settings.mask === 'aperture' && settings.maskStrength > 0
      ? damperWireRows(outputHeight, settings.damperWires) : [];
    const wireDepth = wireRows.length > 0
      ? damperWireDepth(outputHeight, settings.mask, settings.maskStrength) : 0;
    const blurSourceWidth = Number.isFinite(sourceWidth) && sourceWidth > 0 ? sourceWidth : 0;
    const { spacingPx } = scanlineLayout(outputHeight, settings.monitor);
    const sourceRowHeight = sceneRowHeight(spacingPx, resolutionScale);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, outputWidth, outputHeight);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    gl.uniform1i(this.uniforms.source, 0);
    gl.uniform2f(this.uniforms.sourceSize, sourceWidth, sourceHeight);
    gl.uniform2f(this.uniforms.outputSize, outputWidth, outputHeight);
    gl.uniform1f(this.uniforms.scanlinePeriod, spacingPx);
    gl.uniform1f(this.uniforms.sourceRowHeight, sourceRowHeight);
    gl.uniform1f(this.uniforms.scanlineStrength, settings.scanlineStrength);
    gl.uniform1f(this.uniforms.beamWidth, settings.beamWidth);
    gl.uniform1i(this.uniforms.maskMode, settings.mask === 'shadow' ? 1 : settings.mask === 'aperture' ? 2 : 0);
    gl.uniform1f(this.uniforms.maskStrength, settings.maskStrength);
    gl.uniform2i(this.uniforms.damperWireRows, wireRows[0] ?? -1, wireRows[1] ?? -1);
    gl.uniform1f(this.uniforms.damperWireDepth, wireDepth);
    gl.uniform1f(this.uniforms.maskGroupCount, layout.actualGroupCount);
    gl.uniform1f(this.uniforms.horizontalBleed, settings.horizontalBleed);
    gl.uniform1f(this.uniforms.horizontalBleedWidth, settings.horizontalBleedWidth);
    gl.uniform1f(this.uniforms.colorBleed, settings.colorBleed);
    gl.uniform1f(this.uniforms.blurSourceWidth, blurSourceWidth);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    if (!this.gl || this.gl.isContextLost()) return;
    this.gl.deleteFramebuffer(this.framebuffer);
    this.gl.deleteTexture(this.sourceTexture);
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteProgram(this.program);
  }
}
