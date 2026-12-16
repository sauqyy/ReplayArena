// The launch animation, in its own see-through window while the app loads hidden. Click to skip.
(() => {
const splash = document.getElementById('splash');
const canvas = splash.querySelector('canvas');
const gl = canvas.getContext('webgl', { antialias: true, premultipliedAlpha: false });
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Glossy sheets stacked along an infinity-shaped path, twisting as they flow. All of it is computed here.
const vertex = `
attribute vec3 a; // x: along the loop 0..1, y: across the sheet 0..1, z: which sheet 0..1
uniform float time, aspect;
varying vec3 pos, info;
const float TAU = 6.28318530718;
vec3 path(float u) { return vec3(2.25 * sin(u), 1.05 * sin(2.0 * u) * .9 + .12 * sin(u * 3.0), .85 * cos(u)); }
vec3 surface(float s, float v, float k) {
  float u = s * TAU;
  vec3 t = normalize(path(u + .01) - path(u - .01));
  vec3 side = normalize(cross(t, vec3(0.0, 0.0, 1.0)));
  vec3 up = cross(side, t);
  float twist = u * 1.0 + k * 1.5 + sin(time * .7 + u * 2.0) * .35 - time * .25;
  vec3 wide = side * cos(twist) + up * sin(twist);
  vec3 lift = -side * sin(twist) + up * cos(twist);
  float width = .72 + .3 * sin(u * 2.0 + k * 2.4 + time * .5);
  float cup = (v - .5) * (v - .5) * 1.3;                        // each sheet curls a little
  float ripple = .07 * sin(u * 5.0 + k * 7.0 - time * 1.6) * (v - .5) * 2.0;
  return path(u) + wide * (v - .5) * width * 1.45 + lift * ((k - .5) * .95 + cup + ripple);
}
vec3 turn(vec3 p) {
  float y = sin(time * .22) * .22 - .1, x = .3 + sin(time * .31) * .06, z = -.13;
  p.xy = mat2(cos(z), sin(z), -sin(z), cos(z)) * p.xy;
  p.xz = mat2(cos(y), sin(y), -sin(y), cos(y)) * p.xz;
  p.yz = mat2(cos(x), sin(x), -sin(x), cos(x)) * p.yz;
  return p;
}
void main() {
  vec3 p = turn(surface(a.x, a.y, a.z));
  vec3 du = turn(surface(a.x + .002, a.y, a.z)) - p;
  vec3 dv = turn(surface(a.x, a.y + .02, a.z)) - p;
  pos = vec3(normalize(cross(du, dv)));
  info = a;
  float depth = 6.0 - p.z;
  float fit = min(1.0, aspect / 1.45);
  gl_Position = vec4(p.x * 2.25 * fit / aspect, (p.y * 2.25 * fit) - .05 * depth, -p.z * .25 * depth, depth);
}`;
const fragment = `
precision mediump float;
uniform float reveal;
varying vec3 pos, info;
void main() {
  float start = info.z * .35;
  float shown = clamp((reveal - start) / .65, 0.0, 1.0);
  if (fract(info.x + .12) > shown) discard;        // the sheets draw themselves in, one after another
  vec3 n = normalize(pos);
  if (n.z < 0.0) n = -n;
  vec3 light = normalize(vec3(-.45, .7, .55));
  float d = dot(n, light) * .5 + .5;
  vec3 deep = vec3(0.0, .05, .36), mid = vec3(.0, .27, .93), sky = vec3(.16, .66, 1.0);
  vec3 c = mix(deep, mid, smoothstep(.12, .72, d));
  c = mix(c, sky, smoothstep(.7, 1.0, d));
  c *= .62 + .38 * smoothstep(0.0, .8, info.y) + .1 * info.z;   // shadow in the fold, light at the lip
  float edge = smoothstep(.955, 1.0, info.y) + smoothstep(.025, 0.0, info.y) * .4;
  c = mix(c, vec3(.55, .84, 1.0), edge * (.35 + .5 * d));
  c += vec3(.5, .72, 1.0) * pow(max(dot(reflect(-light, n), vec3(0, 0, 1)), 0.0), 24.0) * .35;
  gl_FragColor = vec4(c, 1.0);
}`;

let draw = () => {};
if (gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program); gl.useProgram(program);
  const SHEETS = 11, ALONG = 300, ACROSS = 14, data = [];
  for (let k = 0; k < SHEETS; k++) for (let i = 0; i < ALONG; i++) for (let j = 0; j < ACROSS; j++) {
    const at = (di, dj) => data.push((i + di) / ALONG, (j + dj) / ACROSS, k / (SHEETS - 1));
    at(0, 0); at(1, 0); at(0, 1); at(0, 1); at(1, 0); at(1, 1);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(program, 'a');
  gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 0, 0);
  const uniform = (n) => gl.getUniformLocation(program, n);
  const time = uniform('time'), aspect = uniform('aspect'), reveal = uniform('reveal');
  gl.enable(gl.DEPTH_TEST);
  draw = (s) => {
    const d = Math.min(devicePixelRatio || 1, 2), w = canvas.clientWidth * d, h = canvas.clientHeight * d;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(time, still ? 2 : s);
    gl.uniform1f(aspect, w / h);
    gl.uniform1f(reveal, still ? 1.2 : 1 - Math.pow(1 - Math.min(s / 1.7, 1), 3));
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 3);
  };
}

let frame = 0;
let done = false;
function finish() {
  if (done) return;
  done = true;
  splash.classList.add('gone');
  // closing this window is what brings the app up (see main.rs)
  setTimeout(() => window.__TAURI_INTERNALS__?.invoke('plugin:window|close', { label: 'splash' }), 600);
}
splash.classList.add('play');
let from = 0;
const tick = (now) => {
  from ||= now;
  const s = (now - from) / 1000;
  draw(s);
  if (s > (still ? 1.2 : 3.4)) finish();
  frame = requestAnimationFrame(tick);
};
frame = requestAnimationFrame(tick);
splash.addEventListener('click', finish);
addEventListener('keydown', finish, { once: true });
setTimeout(finish, 6000); // even if nothing gets drawn
})();
