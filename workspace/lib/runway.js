// 起降時機身留在原處，地面依高度與滑跑距離移動。
import * as THREE from 'three';

export function makeRunway({ rotate, approach }, span) {
  const unit = span / 18;
  const duration = { takeoff: 9, landing: 11 };
  function state(mode, t) {
    const smooth = (a, b) => THREE.MathUtils.smoothstep(t, a, b);
    if (mode === 'takeoff') {
      const u = Math.max(0, t - 0.8);
      return {
        height: 6 * Math.max(0, t - 5.2) ** 3 * unit,
        pitch: rotate * (smooth(4.2, 5.4) - smooth(7.2, 9)),
        travel: 80 * (u < 4.2 ? u * u / 8.4 : u - 2.1) * unit,
        stow: smooth(5.9, 7.5),
        flaps: smooth(0, 0.8) - smooth(6.8, 8.2),
        brake: 0, burner: smooth(0.4, 1) - smooth(8, 8.8),
        ground: 1 - smooth(7, 8.7), fade: smooth(0, 0.8),
        zoom: 1 - 0.2 * (smooth(0, 0.8) - smooth(7, 9)),
      };
    }
    const u = Math.min(4.3, t - 5.5);
    return {
      height: 2 * Math.max(0, 5.5 - t) ** 3 * unit,
      pitch: approach * (smooth(1.6, 3.4) - smooth(7.6, 8.8)),
      travel: (300 + 70 * (u - Math.max(0, u) ** 2 / 8.6)) * unit,
      stow: 1 - smooth(1, 2.8),
      flaps: smooth(1.4, 2.8) - smooth(9.2, 10),
      brake: smooth(2.4, 3.6) - smooth(9.2, 10), burner: 0,
      ground: smooth(0.6, 2.4), fade: 1 - smooth(10.1, 11),
      zoom: 1 - 0.2 * (smooth(1, 2.6) - smooth(10, 11)),
    };
  }
  return { duration, state };
}

// 停放時從正上方拍一次輪廓，貼圖上方對應世界的 -Z。
function silhouette(renderer, scene, centre, span) {
  const r = span * 0.55;
  const camera = new THREE.OrthographicCamera(-r, r, r, -r, 0, 2 * span);
  camera.position.copy(centre);
  camera.position.y += span;
  camera.up.set(0, 0, -1);
  camera.lookAt(centre);
  const target = new THREE.WebGLRenderTarget(256, 256, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const previous = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), material = scene.overrideMaterial;
  const mask = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  try {
    scene.overrideMaterial = mask;
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
  } finally {
    renderer.setRenderTarget(previous);
    renderer.setClearAlpha(alpha);
    scene.overrideMaterial = material;
    mask.dispose();
  }
  return target.texture;
}

export function makeGround(renderer, scene, centre, span, paper) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(span * 80, span * 80).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      unit: { value: span / 18 }, travel: { value: 0 }, height: { value: 0 }, ground: { value: 0 },
      fade: { value: 1 }, paper: { value: paper }, centre: { value: centre },
      mask: { value: silhouette(renderer, scene, centre, span) },
    },
    vertexShader: 'varying vec3 world; void main(){ world = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0); }',
    fragmentShader: `uniform float unit, travel, height, ground, fade;
      uniform vec3 centre, paper;
      uniform sampler2D mask;
      varying vec3 world;
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float band(float x, float r, float w) {
        return clamp((r - abs(x)) / w + 0.5, 0.0, 1.0) * min(1.0, 2.0 * r / w);
      }
      float shadow(vec2 p) {
        float h = height / unit;
        if (h >= 40.0 || max(abs(p.x), abs(p.y)) > 9.9) return 0.0;
        vec2 uv = p * vec2(1.0, -1.0) / 19.8 + 0.5;
        float blur = 0.005 + h * 0.0015;
        float level = log2(blur * 384.0);
        float sum = 0.0;
        for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
          sum += textureLod(mask, uv + vec2(float(i), float(j)) * blur, level).a;
        }
        return sum / 9.0 * (1.0 - smoothstep(0.0, 40.0, h));
      }
      void main() {
        vec2 local = (world.xz - centre.xz) / unit;
        vec2 p = local + vec2(0.0, travel / unit);
        vec2 w = max(fwidth(p), vec2(0.001));
        float x = abs(p.x), z = p.y;
        float grass = noise(p * 0.044) * 0.15 + noise(p * 0.73) * 0.075;
        vec3 c = vec3(0.32, 0.35, 0.22) + grass;
        float road = band(x, 22.5, w.x) * band(z - 1200.0, 1200.0, w.y);
        float grain = (noise(p * 9.0) - 0.5) * (1.0 - smoothstep(0.04, 0.3, length(w)));
        vec3 asphalt = vec3(0.32, 0.33, 0.34) + grain * 0.09 + noise(p * 0.32) * 0.04;
        // 邊線、中線、跑道頭條紋與著地區標線
        float lines = band(x - 22.0, 0.24, w.x);
        float dash = band(mod(z, 50.0) - 25.0, 15.0, w.y);
        lines = max(lines, band(x, 0.24, w.x) * dash * step(50.0, z));
        float bars = band(mod(x, 3.2) - 1.6, 0.9, w.x) * band(x - 11.2, 8.0, w.x);
        lines = max(lines, bars * band(z - 21.0, 15.0, w.y));
        float zone = band(mod(z + 75.0, 150.0) - 75.0, 11.25, w.y) * band(z - 525.0, 400.0, w.y);
        lines = max(lines, zone * (band(x - 10.0, 0.9, w.x) + band(x - 13.0, 0.9, w.x)));
        lines = max(lines, band(x - 11.5, 3.0, w.x) * band(z - 300.0, 22.5, w.y));
        asphalt = mix(asphalt, vec3(0.92, 0.92, 0.89), min(lines, 1.0));
        float rubber = noise(vec2(x * 7.0, z * 0.07)) * (1.0 - smoothstep(0.1, 2.6, abs(x - 1.5)));
        asphalt *= 1.0 - rubber * (0.18 + 0.36 * band(z - 370.0, 110.0, 180.0));
        c = mix(c, asphalt, road) * (1.0 - shadow(local) * 0.53);
        float dist = length(cameraPosition - world) / unit;
        c = mix(c, vec3(0.72, 0.83, 0.92), smoothstep(90.0, 610.0, dist));
        gl_FragColor = vec4(mix(paper, c, fade), ground * (1.0 - smoothstep(620.0, 720.0, dist)));
      }`,
  }));
  mesh.renderOrder = -5;
  mesh.visible = false;
  return mesh;
}
