import { SCENE, ballCenters, camera, layout } from './scene.js';
import { fragmentShader, vertexShader } from './shader.js';
import { CrtPass } from './crt-pass.js';

let cachedRenderer = null;
let supported = null;

/** Whether the 3D demo can run here. Tried once, on a canvas that is thrown away. */
export function webgl2Supported() {
  if (supported === null) {
    let gl = null;
    try { gl = document.createElement('canvas').getContext('webgl2'); } catch { /* not available */ }
    supported = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return supported;
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || 'unknown shader compilation error';
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compilation failed: ${message}`);
  }
  return shader;
}

export class DemoGL {
  constructor(canvas) {
    this.canvas = canvas;
    this.onContextLost = null;
    this.onContextRestored = null;
    this.lost = false;
    this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
    this.supported = !!this.gl;
    this.crtPass = null;
    this.contextLostListener = (event) => {
      event.preventDefault();
      this.lost = true;
      this.onContextLost?.();
    };
    this.contextRestoredListener = () => {
      this.lost = false;
      this.gl = this.canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
      try {
        this.initialize();
        this.onContextRestored?.();
      } catch (error) {
        this.restoreError = error;
        this.onContextRestored?.(error);
      }
    };
    canvas.addEventListener('webglcontextlost', this.contextLostListener);
    canvas.addEventListener('webglcontextrestored', this.contextRestoredListener);
    if (this.supported) this.initialize();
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
      const message = gl.getProgramInfoLog(program) || 'unknown program link error';
      gl.deleteProgram(program);
      throw new Error(`WebGL2 program link failed: ${message}`);
    }
    if (this.program) gl.deleteProgram(this.program);
    this.program = program;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const names = [
      'u_size', 'u_time', 'u_balls[0]', 'u_ball_count', 'u_ball_radius', 'u_checker_phase', 'u_material',
      'u_floor_cells', 'u_shadows', 'u_aa', 'u_eye', 'u_fwd', 'u_right', 'u_up',
      'u_light', 'u_wr', 'u_bw', 'u_back_z', 'u_wall_height', 'u_floor_y',
      'u_floor_x', 'u_floor_z', 'u_grid_origin_x', 'u_grid_origin_z', 'u_side_walls',
    ];
    this.uniforms = Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]));
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    this.crtPass?.restore(gl);
    this.restoreError = null;
  }

  setSize(width, height) {
    if (!this.supported || width < 1 || height < 1) return false;
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    return true;
  }

  drawWithCrt(t, outputWidth, outputHeight, sourceWidth, sourceHeight, params, crtSettings) {
    if (!this.supported || this.lost || this.restoreError || outputWidth < 1 || outputHeight < 1) return false;
    this.setSize(outputWidth, outputHeight);
    this.crtPass ??= new CrtPass(this.gl);
    this.crtPass.draw(
      (width, height, framebuffer) => this.draw(t, width, height, params, framebuffer),
      sourceWidth, sourceHeight, outputWidth, outputHeight, crtSettings, params.resolutionScale,
    );
    return true;
  }

  disposeCrtPass() {
    this.crtPass?.dispose();
    this.crtPass = null;
  }

  draw(t, width = this.canvas.width, height = this.canvas.height, params = SCENE.defaults, framebuffer = null) {
    if (!this.supported || this.lost || this.restoreError || width < 1 || height < 1) return false;
    const gl = this.gl;
    if (!framebuffer) this.setSize(width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(this.uniforms.u_size, width, height);
    gl.uniform1f(this.uniforms.u_time, t);
    const aspect = width / height;
    const view = camera(width, height, params.background);
    const scene = layout(params.background, aspect, params.floorCells, params.ballSize);
    const centers = ballCenters(t, params.background, aspect, params.floorCells, params.balls, params.ballSize, params.motionStart);
    const packedCenters = new Float32Array(SCENE.ball.maxBalls * 3);
    centers.forEach((center, index) => packedCenters.set(center, index * 3));
    gl.uniform3fv(this.uniforms['u_balls[0]'], packedCenters);
    gl.uniform1i(this.uniforms.u_ball_count, centers.length);
    gl.uniform1f(this.uniforms.u_ball_radius, scene.ballRadius);
    gl.uniform1f(this.uniforms.u_checker_phase, SCENE.angles.tau * t / SCENE.ball.checkerPeriod);
    gl.uniform1i(this.uniforms.u_material, SCENE.materialOrder.indexOf(params.material));
    gl.uniform1i(this.uniforms.u_floor_cells, params.floorCells);
    gl.uniform1i(this.uniforms.u_shadows, params.shadows ? 1 : 0);
    gl.uniform1i(this.uniforms.u_aa, params.aa);
    gl.uniform3fv(this.uniforms.u_eye, view.eye);
    gl.uniform3fv(this.uniforms.u_fwd, view.fwd);
    gl.uniform3fv(this.uniforms.u_right, view.right);
    gl.uniform3fv(this.uniforms.u_up, view.up);
    gl.uniform3fv(this.uniforms.u_light, scene.light);
    gl.uniform1f(this.uniforms.u_wr, scene.Wr ?? 0);
    gl.uniform1f(this.uniforms.u_bw, scene.Bw);
    gl.uniform1f(this.uniforms.u_back_z, scene.backZ);
    gl.uniform1f(this.uniforms.u_wall_height, scene.wallHeight);
    gl.uniform1f(this.uniforms.u_floor_y, scene.floorY);
    gl.uniform2fv(this.uniforms.u_floor_x, scene.floorX);
    gl.uniform2fv(this.uniforms.u_floor_z, scene.floorZ);
    gl.uniform1f(this.uniforms.u_grid_origin_x, scene.gridOriginX);
    gl.uniform1f(this.uniforms.u_grid_origin_z, scene.gridOriginZ);
    gl.uniform1i(this.uniforms.u_side_walls, scene.sideWalls ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }

  snapshot(t, width, height, params = SCENE.defaults) {
    if (!this.supported || this.lost || this.restoreError) throw new Error('WebGL2 is not available for snapshot');
    const gl = this.gl;
    const framebuffer = gl.createFramebuffer();
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    try {
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('WebGL2 snapshot framebuffer is incomplete');
      this.draw(t, width, height, params, framebuffer);
      const rgba = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      const rgb = new Uint8Array(width * height * 3);
      for (let y = 0; y < height; y++) {
        const sourceY = height - 1 - y;
        for (let x = 0; x < width; x++) {
          const source = (sourceY * width + x) * 4;
          const target = (y * width + x) * 3;
          rgb[target] = rgba[source];
          rgb[target + 1] = rgba[source + 1];
          rgb[target + 2] = rgba[source + 2];
        }
      }
      return rgb;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
    }
  }

  rendererName() {
    if (!this.supported || this.lost) return null;
    return this.gl.getParameter(this.gl.RENDERER);
  }
}

/** Keep one WebGL context per canvas and reuse it across demo opens. */
export function getDemoGL(canvas) {
  if (!cachedRenderer || cachedRenderer.canvas !== canvas) cachedRenderer = new DemoGL(canvas);
  return cachedRenderer;
}
