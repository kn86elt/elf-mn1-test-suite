// GLSL ES 3.00 shaders. Scene and material values are emitted from scene.js.

import { SCENE, srgbByteToLinear } from './scene.js';

const glslFloat = (value) => {
  const text = Number(value).toPrecision(9).replace(/(?:\.0+|(?:(\.\d*?)0+))(e|$)/, '$1$2');
  return /[.e]/i.test(text) ? text : text + '.0';
};
const glslVec3 = (values) => 'vec3(' + values.map(glslFloat).join(', ') + ')';
const linearColor = (bytes) => glslVec3(bytes.map(srgbByteToLinear));

function sceneConstants() {
  const { camera, lighting, floor, panel, ball, reflection, color, sky, surface, angles, checker, materials, materialOrder, colors } = SCENE;
  const definitions = [
    'const float PI = ' + glslFloat(angles.pi) + ';',
    'const float TAU = ' + glslFloat(angles.tau) + ';',
    'const float FAR_DISTANCE = ' + glslFloat(SCENE.far) + ';',
    'const float DIRECTION_EPSILON = ' + glslFloat(SCENE.directionEpsilon) + ';',
    'const float CAMERA_FOV_DEGREES = ' + glslFloat(camera.fovDegrees) + ';',
    'const float CAMERA_PORTRAIT_HALF_FOV_DEGREES = ' + glslFloat(camera.portraitHalfFovDegrees) + ';',
    'const float AMBIENT_LIGHT = ' + glslFloat(lighting.ambient) + ';',
    'const float DIRECT_LIGHT = ' + glslFloat(lighting.direct) + ';',
    'const float FLOOR_SIZE = ' + glslFloat(floor.size) + ';',
    'const float PANEL_Z = ' + glslFloat(panel.z) + ';',
    'const float PANEL_X_MIN = ' + glslFloat(panel.xMin) + ';',
    'const float PANEL_X_MAX = ' + glslFloat(panel.xMax) + ';',
    'const float PANEL_Y_MIN = ' + glslFloat(panel.yMin) + ';',
    'const float PANEL_Y_MAX = ' + glslFloat(panel.yMax) + ';',
    'const float BALL_RADIUS = ' + glslFloat(ball.radius) + ';',
    'const float BALL_RESTING_HEIGHT = ' + glslFloat(ball.restingHeight) + ';',
    'const float BALL_CHECKER_PERIOD = ' + glslFloat(ball.checkerPeriod) + ';',
    'const vec3 CHECKER_AXIS_RAW = ' + glslVec3(ball.checkerAxis) + ';',
    'const float SCENE_RAY_OFFSET = ' + glslFloat(reflection.offset) + ';',
    'const float SRGB_LINEAR_CUTOFF = ' + glslFloat(color.linearCutoff) + ';',
    'const float SRGB_LINEAR_SCALE = ' + glslFloat(color.linearScale) + ';',
    'const float SRGB_SCALE = ' + glslFloat(color.srgbScale) + ';',
    'const float SRGB_OFFSET = ' + glslFloat(color.srgbOffset) + ';',
    'const float SRGB_GAMMA = ' + glslFloat(color.linearGamma) + ';',
    'const float FRESNEL_EXPONENT = ' + glslFloat(reflection.fresnelExponent) + ';',
    'const float SKY_GRADIENT_START = ' + glslFloat(sky.gradientStart) + ';',
    'const float SKY_GRADIENT_END = ' + glslFloat(sky.gradientEnd) + ';',
    'const float BALL_DIFFUSE_AMBIENT = ' + glslFloat(surface.ballDiffuseAmbient) + ';',
    'const float BALL_DIFFUSE_DIRECT = ' + glslFloat(surface.ballDiffuseDirect) + ';',
    'const int CHECKER_LONGITUDE_CELLS = ' + checker.longitudeCells + ';',
    'const int CHECKER_LATITUDE_CELLS = ' + checker.latitudeCells + ';',
    'const vec2 AA_OFFSETS[4] = vec2[4](' + SCENE.aaOffsets.slice(1).map(([x, y]) => 'vec2(' + glslFloat(x) + ', ' + glslFloat(y) + ')').join(', ') + ');',
    'const vec3 FLOOR_LIGHT = ' + linearColor(colors.floorLight) + ';',
    'const vec3 FLOOR_DARK = ' + linearColor(colors.floorDark) + ';',
    'const vec3 WALL_LIGHT = ' + linearColor(colors.wallLight) + ';',
    'const vec3 WALL_DARK = ' + linearColor(colors.wallDark) + ';',
    'const vec3 PANEL_COLOR = ' + linearColor(colors.panel) + ';',
    'const vec3 SKY_TOP = ' + linearColor(colors.skyTop) + ';',
    'const vec3 SKY_HORIZON = ' + linearColor(colors.skyHorizon) + ';',
    'const vec3 SKY_DOWN = ' + linearColor(colors.skyDown) + ';',
    'const vec3 BALL_RED = ' + linearColor(colors.ballRed) + ';',
    'const vec3 BALL_WHITE = ' + linearColor(colors.ballWhite) + ';',
    'const vec3 GLOSSY_ALBEDO = ' + linearColor(colors.glossy) + ';',
    'const vec3 MATTE_ALBEDO = ' + linearColor(colors.matte) + ';',
  ];
  materialOrder.forEach((name, index) => {
    const material = materials[name];
    const key = name.toUpperCase();
    definitions.push('const int MATERIAL_' + key + ' = ' + index + ';');
    if (name === 'glass') {
      definitions.push('const float GLASS_IOR = ' + glslFloat(material.ior) + ';');
      definitions.push('const float GLASS_FRESNEL_F0 = ' + glslFloat(material.fresnelF0) + ';');
      definitions.push('const vec3 GLASS_TRANSMISSION_TINT = ' + glslVec3(material.transmissionTint) + ';');
      definitions.push('const float GLASS_HIGHLIGHT_POWER = ' + glslFloat(material.highlightPower) + ';');
      definitions.push('const float GLASS_HIGHLIGHT_STRENGTH = ' + glslFloat(material.highlightStrength) + ';');
      definitions.push('const float GLASS_SHADOW_VISIBILITY = ' + glslFloat(material.shadowVisibility) + ';');
    } else if (name === 'gold') {
      const [wide, sharp] = material.highlightLayers;
      definitions.push('const vec3 F0_GOLD = ' + glslVec3(material.f0) + ';');
      definitions.push('const float GOLD_REFLECTION_STRENGTH = ' + glslFloat(material.reflectionStrength) + ';');
      definitions.push('const float GOLD_BASE_STRENGTH = ' + glslFloat(material.baseStrength) + ';');
      definitions.push('const float GOLD_BASE_AMBIENT = ' + glslFloat(material.baseAmbient) + ';');
      definitions.push('const float GOLD_BASE_DIRECT = ' + glslFloat(material.baseDirect) + ';');
      definitions.push('const float GOLD_WIDE_HIGHLIGHT_STRENGTH = ' + glslFloat(wide[0]) + ';');
      definitions.push('const float GOLD_WIDE_HIGHLIGHT_POWER = ' + glslFloat(wide[1]) + ';');
      definitions.push('const float GOLD_SHARP_HIGHLIGHT_STRENGTH = ' + glslFloat(sharp[0]) + ';');
      definitions.push('const float GOLD_SHARP_HIGHLIGHT_POWER = ' + glslFloat(sharp[1]) + ';');
    } else {
      definitions.push('const vec3 F0_' + key + ' = ' + glslVec3(material.f0) + ';');
      definitions.push('const float HIGHLIGHT_POWER_' + key + ' = ' + glslFloat(material.highlightPower) + ';');
      definitions.push('const float HIGHLIGHT_STRENGTH_' + key + ' = ' + glslFloat(material.highlightStrength) + ';');
    }
  });
  return definitions.join('\n');
}

const constants = sceneConstants();

export const vertexShader = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p * 0.5;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 u_size;
uniform float u_time;
uniform vec3 u_balls[${SCENE.ball.maxBalls}];
uniform int u_ball_count;
uniform float u_checker_phase;
uniform int u_material;
uniform int u_floor_cells;
uniform bool u_shadows;
uniform int u_aa;
uniform vec3 u_eye;
uniform vec3 u_fwd;
uniform vec3 u_right;
uniform vec3 u_up;
uniform vec3 u_light;
uniform float u_wr;
uniform float u_bw;
uniform float u_back_z;
uniform float u_wall_height;
uniform float u_floor_y;
uniform vec2 u_floor_x;
uniform vec2 u_floor_z;
uniform float u_grid_origin_x;
uniform float u_grid_origin_z;
uniform bool u_side_walls;
out vec4 out_color;

${constants}

const int SURFACE_SKY = 0;
const int SURFACE_FLOOR = 1;
const int SURFACE_BACK = 2;
const int SURFACE_LEFT = 3;
const int SURFACE_RIGHT = 4;
const int SURFACE_PANEL = 5;
struct SurfaceHit { float t; int kind; vec3 point; vec3 normal; };
vec3 lightDirection() { return u_light; }
vec3 checkerAxis() { return normalize(CHECKER_AXIS_RAW); }
SurfaceHit emptyHit() { return SurfaceHit(FAR_DISTANCE, SURFACE_SKY, vec3(0.0), vec3(0.0)); }
void consider(inout SurfaceHit best, SurfaceHit candidate) { if (candidate.t < best.t) best = candidate; }

float sphereDistance(vec3 origin, vec3 direction, vec3 center) {
  vec3 q = origin - center;
  float b = dot(q, direction);
  float disc = b * b - (dot(q, q) - BALL_RADIUS * BALL_RADIUS);
  if (disc < 0.0) return FAR_DISTANCE;
  float root = sqrt(disc);
  float near_t = -b - root;
  float far_t = -b + root;
  if (near_t > 0.0) return near_t;
  if (far_t > 0.0) return far_t;
  return FAR_DISTANCE;
}

float nearestBallDistance(vec3 origin, vec3 direction, int ignoreIndex, out int hitIndex) {
  float best = FAR_DISTANCE;
  hitIndex = -1;
  for (int i = 0; i < ${SCENE.ball.maxBalls}; i++) {
    if (i >= u_ball_count) break;
    if (i == ignoreIndex) continue;
    float distance = sphereDistance(origin, direction, u_balls[i]);
    if (distance < best) { best = distance; hitIndex = i; }
  }
  return best;
}

SurfaceHit floorCandidate(vec3 origin, vec3 direction) {
  if (abs(direction.y) <= DIRECTION_EPSILON) return emptyHit();
  float t = (u_floor_y - origin.y) / direction.y;
  if (t <= 0.0) return emptyHit();
  vec3 p = origin + direction * t;
  if (p.x < u_floor_x.x || p.x > u_floor_x.y || p.z < u_floor_z.x || p.z > u_floor_z.y) return emptyHit();
  return SurfaceHit(t, SURFACE_FLOOR, p, vec3(0.0, 1.0, 0.0));
}

SurfaceHit backCandidate(vec3 origin, vec3 direction) {
  if (direction.z >= 0.0) return emptyHit();
  float t = (u_back_z - origin.z) / direction.z;
  if (t <= 0.0) return emptyHit();
  vec3 p = origin + direction * t;
  if (p.x < -u_bw || p.x > u_bw || p.y < u_floor_y || p.y > u_wall_height) return emptyHit();
  return SurfaceHit(t, SURFACE_BACK, p, vec3(0.0, 0.0, 1.0));
}

SurfaceHit leftCandidate(vec3 origin, vec3 direction) {
  if (!u_side_walls || direction.x >= 0.0) return emptyHit();
  float t = (-u_wr - origin.x) / direction.x;
  if (t <= 0.0) return emptyHit();
  vec3 p = origin + direction * t;
  if (p.y < u_floor_y || p.y > u_wall_height || p.z < u_floor_z.x || p.z > u_floor_z.y) return emptyHit();
  return SurfaceHit(t, SURFACE_LEFT, p, vec3(1.0, 0.0, 0.0));
}

SurfaceHit rightCandidate(vec3 origin, vec3 direction) {
  if (!u_side_walls || direction.x <= 0.0) return emptyHit();
  float t = (u_wr - origin.x) / direction.x;
  if (t <= 0.0) return emptyHit();
  vec3 p = origin + direction * t;
  if (p.y < u_floor_y || p.y > u_wall_height || p.z < u_floor_z.x || p.z > u_floor_z.y) return emptyHit();
  return SurfaceHit(t, SURFACE_RIGHT, p, vec3(-1.0, 0.0, 0.0));
}

SurfaceHit panelCandidate(vec3 origin, vec3 direction) {
  if (direction.z <= 0.0) return emptyHit();
  float t = (PANEL_Z - origin.z) / direction.z;
  if (t <= 0.0) return emptyHit();
  vec3 p = origin + direction * t;
  if (p.x < PANEL_X_MIN || p.x > PANEL_X_MAX || p.y < PANEL_Y_MIN || p.y > PANEL_Y_MAX) return emptyHit();
  return SurfaceHit(t, SURFACE_PANEL, p, vec3(0.0, 0.0, -1.0));
}

SurfaceHit environmentHit(vec3 origin, vec3 direction) {
  SurfaceHit best = emptyHit();
  consider(best, floorCandidate(origin, direction));
  consider(best, backCandidate(origin, direction));
  consider(best, leftCandidate(origin, direction));
  consider(best, rightCandidate(origin, direction));
  consider(best, panelCandidate(origin, direction));
  return best;
}

bool ballOccludes(vec3 point, vec3 normal) {
  if (!u_shadows) return false;
  vec3 origin = point + normal * SCENE_RAY_OFFSET;
  for (int i = 0; i < ${SCENE.ball.maxBalls}; i++) {
    if (i >= u_ball_count) break;
    if (sphereDistance(origin, lightDirection(), u_balls[i]) < FAR_DISTANCE) return true;
  }
  return false;
}

vec3 skyColor(vec3 direction) {
  if (direction.y >= SKY_GRADIENT_START) return mix(SKY_TOP, SKY_HORIZON, smoothstep(SKY_GRADIENT_START, SKY_GRADIENT_END, direction.y));
  return SKY_DOWN;
}

float visibilityAt(vec3 point, vec3 normal) {
  if (!ballOccludes(point, normal)) return 1.0;
  return u_material == MATERIAL_GLASS ? GLASS_SHADOW_VISIBILITY : 0.0;
}

vec3 floorColor(SurfaceHit hit) {
  float cell = FLOOR_SIZE / float(u_floor_cells);
  float parity = mod(floor((hit.point.x - u_grid_origin_x) / cell) + floor((hit.point.z - u_grid_origin_z) / cell), 2.0);
  vec3 albedo = parity < 1.0 ? FLOOR_LIGHT : FLOOR_DARK;
  float intensity = AMBIENT_LIGHT + DIRECT_LIGHT * max(0.0, dot(vec3(0.0, 1.0, 0.0), lightDirection())) * visibilityAt(hit.point, hit.normal);
  return albedo * intensity;
}

vec3 wallColor(SurfaceHit hit) {
  float cell = FLOOR_SIZE / float(u_floor_cells);
  float along = hit.kind == SURFACE_BACK ? hit.point.x - u_grid_origin_x : hit.point.z - u_grid_origin_z;
  float parity = mod(floor(along / cell) + floor(hit.point.y / cell), 2.0);
  vec3 albedo = parity < 1.0 ? WALL_LIGHT : WALL_DARK;
  float intensity = AMBIENT_LIGHT + DIRECT_LIGHT * max(0.0, dot(hit.normal, lightDirection())) * visibilityAt(hit.point, hit.normal);
  return albedo * intensity;
}

vec3 environmentColor(vec3 origin, vec3 direction) {
  SurfaceHit hit = environmentHit(origin, direction);
  if (hit.kind == SURFACE_FLOOR) return floorColor(hit);
  if (hit.kind == SURFACE_BACK || hit.kind == SURFACE_LEFT || hit.kind == SURFACE_RIGHT) return wallColor(hit);
  if (hit.kind == SURFACE_PANEL) return PANEL_COLOR;
  return skyColor(direction);
}

vec3 checkerColor(vec3 point, vec3 center) {
  vec3 q = (point - center) / BALL_RADIUS;
  vec3 axis = checkerAxis();
  float c = cos(-u_checker_phase), s = sin(-u_checker_phase);
  vec3 rotated = q * c + cross(axis, q) * s + axis * (dot(axis, q) * (1.0 - c));
  float lon = atan(rotated.z, rotated.x);
  float lat = asin(clamp(rotated.y, -1.0, 1.0));
  float i = floor((lon + PI) / TAU * float(CHECKER_LONGITUDE_CELLS));
  float j = floor((lat + PI * 0.5) / PI * float(CHECKER_LATITUDE_CELLS));
  return mod(i + j, 2.0) < 1.0 ? BALL_RED : BALL_WHITE;
}

vec3 refractDirection(vec3 direction, vec3 normal, float eta) {
  float cosi = -dot(direction, normal);
  float k = 1.0 - eta * eta * (1.0 - cosi * cosi);
  if (k < 0.0) return reflect(direction, normal);
  return normalize(eta * direction + (eta * cosi - sqrt(k)) * normal);
}

void glassPath(vec3 point, vec3 normal, vec3 incoming, vec3 center, out vec3 exitPoint, out vec3 exiting) {
  vec3 entering = refractDirection(incoming, normal, 1.0 / GLASS_IOR);
  float distance = -2.0 * dot(point - center, entering);
  exitPoint = point + entering * distance;
  vec3 exitNormal = (exitPoint - center) / BALL_RADIUS;
  exiting = refractDirection(entering, -exitNormal, GLASS_IOR);
}

vec3 shadeBall(vec3 point, vec3 normal, vec3 incoming, vec3 center, vec3 reflectedColor, vec3 transmittedColor) {
  vec3 reflected = reflect(incoming, normal);
  float cosTheta = max(0.0, -dot(incoming, normal));
  float fresnelPower = pow(1.0 - cosTheta, FRESNEL_EXPONENT);
  float diffuse = max(0.0, dot(normal, lightDirection()));
  if (u_material == MATERIAL_GLASS) {
    float fresnel = GLASS_FRESNEL_F0 + (1.0 - GLASS_FRESNEL_F0) * fresnelPower;
    float highlight = pow(max(0.0, dot(reflected, lightDirection())), GLASS_HIGHLIGHT_POWER) * GLASS_HIGHLIGHT_STRENGTH;
    return fresnel * reflectedColor + (1.0 - fresnel) * transmittedColor * GLASS_TRANSMISSION_TINT + vec3(highlight);
  }
  if (u_material == MATERIAL_GOLD) {
    vec3 fresnel = F0_GOLD + (vec3(1.0) - F0_GOLD) * fresnelPower;
    float wide = GOLD_WIDE_HIGHLIGHT_STRENGTH * pow(max(0.0, dot(reflected, lightDirection())), GOLD_WIDE_HIGHLIGHT_POWER);
    float sharp = GOLD_SHARP_HIGHLIGHT_STRENGTH * pow(max(0.0, dot(reflected, lightDirection())), GOLD_SHARP_HIGHLIGHT_POWER);
    return GOLD_REFLECTION_STRENGTH * fresnel * reflectedColor
      + GOLD_BASE_STRENGTH * F0_GOLD * (GOLD_BASE_AMBIENT + GOLD_BASE_DIRECT * diffuse)
      + F0_GOLD * (wide + sharp);
  }
  vec3 f0 = F0_MIRROR;
  float highlightPower = HIGHLIGHT_POWER_MIRROR;
  float highlightStrength = HIGHLIGHT_STRENGTH_MIRROR;
  if (u_material == MATERIAL_CHECKER) {
    f0 = F0_CHECKER; highlightPower = HIGHLIGHT_POWER_CHECKER; highlightStrength = HIGHLIGHT_STRENGTH_CHECKER;
  } else if (u_material == MATERIAL_GLOSSY) {
    f0 = F0_GLOSSY; highlightPower = HIGHLIGHT_POWER_GLOSSY; highlightStrength = HIGHLIGHT_STRENGTH_GLOSSY;
  } else if (u_material == MATERIAL_MATTE) {
    f0 = F0_MATTE; highlightPower = HIGHLIGHT_POWER_MATTE; highlightStrength = HIGHLIGHT_STRENGTH_MATTE;
  }
  vec3 fresnel = f0 + (vec3(1.0) - f0) * fresnelPower;
  vec3 result = vec3(0.0);
  if (u_material == MATERIAL_CHECKER) result += checkerColor(point, center) * (BALL_DIFFUSE_AMBIENT + BALL_DIFFUSE_DIRECT * diffuse);
  if (u_material == MATERIAL_GLOSSY) result += GLOSSY_ALBEDO * (BALL_DIFFUSE_AMBIENT + BALL_DIFFUSE_DIRECT * diffuse);
  if (u_material == MATERIAL_MATTE) result += MATTE_ALBEDO * (BALL_DIFFUSE_AMBIENT + BALL_DIFFUSE_DIRECT * diffuse);
  if (u_material != MATERIAL_MATTE) result += fresnel * reflectedColor;
  if (highlightPower > 0.0) {
    float highlight = pow(max(0.0, dot(reflected, lightDirection())), highlightPower) * highlightStrength;
    result += vec3(highlight);
  }
  return result;
}

vec3 shadeBallSecond(vec3 point, vec3 normal, vec3 incoming, vec3 center) {
  vec3 reflected = reflect(incoming, normal);
  vec3 reflectedColor = environmentColor(point + normal * SCENE_RAY_OFFSET, reflected);
  vec3 transmittedColor = vec3(0.0);
  if (u_material == MATERIAL_GLASS) {
    vec3 exitPoint, exiting;
    glassPath(point, normal, incoming, center, exitPoint, exiting);
    transmittedColor = environmentColor(exitPoint + exiting * SCENE_RAY_OFFSET, exiting);
  }
  return shadeBall(point, normal, incoming, center, reflectedColor, transmittedColor);
}

vec3 traceSecondary(vec3 origin, vec3 direction, int ignoreIndex) {
  SurfaceHit environment = environmentHit(origin, direction);
  int ballIndex;
  float ballT = nearestBallDistance(origin, direction, ignoreIndex, ballIndex);
  if (ballT < environment.t) {
    vec3 point = origin + direction * ballT;
    vec3 normal = normalize(point - u_balls[ballIndex]);
    return shadeBallSecond(point, normal, direction, u_balls[ballIndex]);
  }
  if (environment.kind == SURFACE_FLOOR) return floorColor(environment);
  if (environment.kind == SURFACE_BACK || environment.kind == SURFACE_LEFT || environment.kind == SURFACE_RIGHT) return wallColor(environment);
  if (environment.kind == SURFACE_PANEL) return PANEL_COLOR;
  return skyColor(direction);
}

vec3 shadeBallFirst(vec3 point, vec3 normal, vec3 incoming, int ballIndex) {
  vec3 center = u_balls[ballIndex];
  vec3 reflected = reflect(incoming, normal);
  vec3 reflectedColor = traceSecondary(point + normal * SCENE_RAY_OFFSET, reflected, ballIndex);
  vec3 transmittedColor = vec3(0.0);
  if (u_material == MATERIAL_GLASS) {
    vec3 exitPoint, exiting;
    glassPath(point, normal, incoming, center, exitPoint, exiting);
    transmittedColor = traceSecondary(exitPoint + exiting * SCENE_RAY_OFFSET, exiting, ballIndex);
  }
  return shadeBall(point, normal, incoming, center, reflectedColor, transmittedColor);
}

vec3 traceRay(vec3 origin, vec3 direction) {
  SurfaceHit environment = environmentHit(origin, direction);
  int ballIndex;
  float ballT = nearestBallDistance(origin, direction, -1, ballIndex);
  if (ballT < environment.t) {
    vec3 point = origin + direction * ballT;
    vec3 normal = normalize(point - u_balls[ballIndex]);
    return shadeBallFirst(point, normal, direction, ballIndex);
  }
  if (environment.kind == SURFACE_FLOOR) return floorColor(environment);
  if (environment.kind == SURFACE_BACK || environment.kind == SURFACE_LEFT || environment.kind == SURFACE_RIGHT) return wallColor(environment);
  if (environment.kind == SURFACE_PANEL) return PANEL_COLOR;
  return skyColor(direction);
}

vec3 linearToSrgb(vec3 color) {
  vec3 c = clamp(color, 0.0, 1.0);
  bvec3 low = lessThanEqual(c, vec3(SRGB_LINEAR_CUTOFF));
  vec3 linearPart = SRGB_LINEAR_SCALE * c;
  vec3 gammaPart = SRGB_SCALE * pow(c, vec3(SRGB_GAMMA)) - vec3(SRGB_OFFSET);
  return mix(gammaPart, linearPart, low);
}

vec3 cameraRay(vec2 pixel) {
  float aspect = u_size.x / u_size.y;
  float h = aspect >= 1.0
    ? tan(radians(CAMERA_FOV_DEGREES) * 0.5)
    : tan(radians(CAMERA_PORTRAIT_HALF_FOV_DEGREES)) / aspect;
  float u = pixel.x;
  float v = u_size.y - pixel.y;
  float sx = (2.0 * u / u_size.x - 1.0) * aspect * h;
  float sy = (1.0 - 2.0 * v / u_size.y) * h;
  return normalize(u_fwd + sx * u_right + sy * u_up);
}

void main() {
  vec3 average = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    if (u_aa == 1 && i > 0) break;
    vec2 offset = u_aa == 1 ? vec2(0.0) : AA_OFFSETS[i];
    vec3 direction = cameraRay(gl_FragCoord.xy + vec2(offset.x, -offset.y));
    average += traceRay(u_eye, direction) / float(u_aa);
  }
  out_color = vec4(linearToSrgb(average), 1.0);
}`;

export const fragmentShader = fragmentSource;
