// 火箭發射與回收的時間軸：給情境和秒數，算出各部位該在哪裡。純計算，不碰畫面，檢查腳本也用它。
// 高度、距離、速度都大幅壓縮，是示意不是模擬。座標是建模座標（前, 上），單位公尺，角度是度。

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (t, a, b) => { const u = clamp((t - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
// 折線
function ramp(t, keys) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [a, x] = keys[i - 1], [b, y] = keys[i];
    if (t <= b) return x + (y - x) * (t - a) / (b - a);
  }
  return keys.at(-1)[1];
}
// 平滑曲線，經過每個點、不會衝過頭（單調三次插值）
function curve(t, keys) {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  const slope = keys.slice(1).map(([b, y], i) => (y - keys[i][1]) / (b - keys[i][0]));
  const tangent = keys.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return 0; // 最後一定停下來
    const p = slope[i - 1], q = slope[i];
    return p * q <= 0 ? 0 : (2 * p * q) / (p + q);
  });
  const i = keys.findIndex(([b]) => t < b) - 1, [a, x] = keys[i], [b, y] = keys[i + 1], h = b - a, u = (t - a) / h;
  return (1 + 2 * u) * (1 - u) ** 2 * x + u * (1 - u) ** 2 * h * tangent[i] + u * u * (3 - 2 * u) * y + u * u * (u - 1) * h * tangent[i + 1];
}

export const DURATION = { takeoff: 8.5, staging: 10, 'booster-catch': 10, 'ship-catch': 10 };
export const CARD = 1.8; // 完整飛行裡「約 22 小時後」那張字卡的秒數
const ORDER = ['takeoff', 'staging', 'booster-catch', null, 'ship-catch'];
export const FULL = ORDER.reduce((s, id) => s + (id ? DURATION[id] : CARD), 0);
export const FADE = 0.45; // 換場淡出、淡入各幾秒

// 完整飛行的第 t 秒落在哪一段
export function locate(mode, t) {
  if (mode !== 'full') return { scene: mode, t: clamp(t, 0, DURATION[mode]), start: 0 };
  let start = 0;
  for (const scene of ORDER) {
    const length = scene ? DURATION[scene] : CARD;
    if (t < start + length || scene === 'ship-catch') return { scene, t: Math.min(t - start, length), start };
    start += length;
  }
}

// rig：{ split 兩段交界高度, booster: { ref 旋轉中心高度, hold 夾取點底面高度 }, ship: {...}, tower: { rail 塔臂承接面高度, raise 夾回時塔臂升高, open 張開角度 } }
export function makeTimeline(rig) {
  const { split, booster, ship, tower } = rig;
  const caught = (body) => body.ref + tower.rail + tower.raise - body.hold; // 掛在塔臂上時，旋轉中心的高度

  const scenes = {
    takeoff(t) {
      const h = 4.5 * Math.max(0, t - 3.4) ** 2;
      return {
        view: [0.8, 0.6, 0.02], focus: [0, 53 + h * 0.86], zoom: 0.92 - 0.12 * smooth(t, 3.6, 7),
        booster: { f: 0, z: booster.ref + h, pitch: 0 }, ship: { f: 0, z: ship.ref + h, pitch: 0 },
        lit: { booster: ramp(t, [[1.7, 0], [2.7, 33]]), ship: 0 },
        ground: true, space: 0, raise: 0, arms: tower.open * smooth(t, 0.3, 1.6), qd: smooth(t, 0.3, 1.6),
        smoke: { age: t - 1.9, strength: 1 }, trench: ramp(t, [[1.8, 0], [2.7, 1]]) * (1 - smooth(h, 12, 75)),
      };
    },
    staging(t) {
      const lean = 55, a = lean * Math.PI / 180, along = [Math.sin(a), Math.cos(a)];
      const gap = 5 * Math.max(0, t - 3.1) ** 2;
      const back = -4 * Math.max(0, t - 6.2) ** 2, slow = -5 * smooth(t, 3.1, 5);
      const place = (d) => ({ f: along[0] * d, z: split + along[1] * d });
      const b = place(booster.ref - split + slow);
      const zoom = curve(t, [[0, 0.95], [2.6, 1.25], [3.6, 1.2], [6, 0.8], [10, 0.72]]);
      const follow = smooth(t, 3.4, 6.5);
      return {
        view: [0.3, 0.95, 0.08],
        focus: [along[0] * 6 * (1 - follow) + (b.f + 8 + back * 0.8) * follow, split + 4 * (1 - follow) + (b.z + 14 - split) * follow], zoom,
        ship: { ...place(ship.ref - split + gap), pitch: lean }, booster: { f: b.f + back, z: b.z, pitch: lean - 145 * smooth(t, 3.9, 7.2) },
        lit: { booster: ramp(t, [[1.3, 33], [1.7, 5], [4.8, 5], [5.4, 13]]), ship: ramp(t, [[2.1, 0], [2.6, 6]]) },
        gap, ground: false, space: 1, raise: 0, arms: 0, qd: 0, smoke: null,
      };
    },
    'booster-catch'(t) {
      const y = curve(t, [[0, 165], [2.5, 82], [4.5, 30], [6.2, 6], [7.6, 0]]);
      const f = curve(t, [[0, 60], [3, 22], [5.4, 0]]);
      return {
        view: [0.62, 0.78, 0.05], focus: [f * 0.55 - 3, 70 + y * 0.8], zoom: curve(t, [[0, 0.85], [4.5, 0.95], [7.6, 1.2]]),
        booster: { f, z: caught(booster) + y, pitch: curve(t, [[0, 9], [3, -5], [5.4, 0]]) }, ship: null,
        lit: { booster: ramp(t, [[0.8, 0], [1.3, 13], [3.1, 13], [3.4, 5], [4.5, 5], [4.7, 3], [7.6, 3], [7.9, 0]]), ship: 0 },
        ground: true, space: 0, raise: tower.raise, arms: tower.open * (1 - smooth(t, 5.5, 7.2)), qd: 1,
        smoke: { age: t - 3.2, strength: 0.4 },
      };
    },
    'ship-catch'(t) {
      const y = curve(t, [[0, 185], [3.2, 98], [4.8, 54], [5.9, 24], [6.9, 6], [7.7, 0]]);
      const f = curve(t, [[0, 98], [3.2, 62], [4.8, 16], [5.8, 0]]);
      return {
        view: [0.36, 0.93, 0.05], focus: [f * 0.6 - 3, 76 + y * 0.82], zoom: curve(t, [[0, 0.95], [4.5, 0.95], [7.7, 1.35]]),
        ship: { f, z: caught(ship) + y, pitch: curve(t, [[0, 88], [3.3, 90], [4.7, -5], [5.8, 0]]) }, booster: null,
        lit: { booster: 0, ship: ramp(t, [[3, 0], [3.3, 3], [5.7, 3], [5.9, 2], [6.8, 2], [7, 1], [7.7, 1], [8, 0]]) },
        ground: true, space: 0, raise: tower.raise, qd: 1,
        arms: tower.open + (tower.grip - tower.open) * smooth(t, 6.1, 7.5),
        flaps: 0.45 + 0.12 * Math.sin(t * 2.3) * (1 - smooth(t, 2.6, 3.3)) + 0.55 * smooth(t, 3.3, 3.9) - 1 * smooth(t, 8, 9.2),
        smoke: { age: t - 5.6, strength: 0.25 },
      };
    },
  };

  // cover：畫面蓋掉多少（換場用），0 完全看得到
  function state(mode, time) {
    const { scene, t } = locate(mode, time);
    if (!scene) return { ...scenes['booster-catch'](DURATION['booster-catch']), scene, cover: 1 };
    const out = mode === 'full' && scene !== 'ship-catch' ? smooth(t, DURATION[scene] - FADE, DURATION[scene]) : 0;
    const into = mode === 'full' && scene !== 'takeoff' ? 1 - smooth(t, 0, FADE) : 0;
    return { gap: 0, flaps: 0, trench: 0, ...scenes[scene](t), scene, cover: Math.max(into, out) };
  }
  return { state, duration: (mode) => (mode === 'full' ? FULL : DURATION[mode]) };
}
