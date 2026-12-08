// Original product illustrations. Units are relative and the meshes are for display.
const palette = {
  blue: '#386692', slate: '#505c70', teal: '#307e7d', green: '#698460',
  sand: '#c08855', orange: '#b65d38', purple: '#7c6496', red: '#a95055',
  cream: '#d9bf9c', dark: '#37434e', yellow: '#c49a3d',
};

function shade(hex, strength) {
  const channels = hex.slice(1).match(/../g).map((color) =>
    Math.min(255, Math.round(parseInt(color, 16) * strength)),
  );
  return channels;
}

function mesh(color) {
  const faces = [];
  const face = (points, tint = color) => faces.push({ points, tint });
  function prism(profile, z, height, tint = color, caps = true) {
    const bottom = profile.map(([x, y]) => [x, y, z]);
    const top = profile.map(([x, y]) => [x, y, z + height]);
    if (caps) {
      face(bottom.toReversed(), tint);
      face(top, tint);
    }
    profile.forEach((_, index) => {
      const next = (index + 1) % profile.length;
      face([bottom[index], bottom[next], top[next], top[index]], tint);
    });
  }
  function box(x, y, z, w, d, h, tint = color) {
    prism([[x, y], [x + w, y], [x + w, y + d], [x, y + d]], z, h, tint);
  }
  function round(x, y, radius, sides = 36, twist = 0) {
    return Array.from({ length: sides }, (_, index) => {
      const angle = index * Math.PI * 2 / sides + twist;
      return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
    });
  }
  function cylinder(x, y, z, r, h, tint = color, n = 36) {
    prism(round(x, y, r, n), z, h, tint);
  }
  function ring(x, y, z, r, hole, h, tint = color, n = 36, gap = 0, twist = 0) {
    const angle = (index) => twist + gap / 2 + (2 * Math.PI - gap) * index / n;
    const point = (index, radius, height) => [
      x + Math.cos(angle(index)) * radius, y + Math.sin(angle(index)) * radius, height,
    ];
    for (let i = 0; i < n; i++) {
      const o = point(i, r, z);
      const on = point(i + 1, r, z);
      const u = point(i, r, z + h);
      const un = point(i + 1, r, z + h);
      const v = point(i, hole, z + h);
      const vn = point(i + 1, hole, z + h);
      const b = point(i, hole, z);
      const bn = point(i + 1, hole, z);
      face([o, on, un, u], tint);
      face([u, un, vn, v], tint);
      face([v, vn, bn, b], tint);
      if (gap && i === 0) face([o, u, v, b], tint);
      if (gap && i === n - 1) face([on, bn, vn, un], tint);
    }
  }
  function tray(x, y, z, w, d, h, tint = color, wall = 4) {
    box(x, y, z, w, d, wall, tint);
    box(x, y, z + wall, wall, d, h, tint);
    box(x + w - wall, y, z + wall, wall, d, h, tint);
    box(x + wall, y, z + wall, w - 2 * wall, wall, h, tint);
    box(x + wall, y + d - wall, z + wall, w - 2 * wall, wall, h, tint);
  }
  function bar(a, b, width, tint = color) {
    const [x, y, z] = a;
    const [ex, ey, ez] = b;
    const length = Math.hypot(ex - x, ey - y) || 1;
    const dx = (ey - y) * width / (2 * length) || width / 2 * Number(ey === y && ex === x);
    const dy = -(ex - x) * width / (2 * length);
    const start = [[x - dx, y - dy - 0.3, z], [x + dx, y + dy + 0.3, z]];
    const end = [[ex - dx, ey - dy - 0.3, ez], [ex + dx, ey + dy + 0.3, ez]];
    const thick = (point) => [point[0], point[1], point[2] + width];
    face([start[0], end[0], end[1], start[1]], tint);
    face([start[0], thick(start[0]), thick(end[0]), end[0]], tint);
    face([start[1], end[1], thick(end[1]), thick(start[1])], tint);
    face([start[0], start[1], thick(start[1]), thick(start[0])], tint);
    face([end[0], thick(end[0]), thick(end[1]), end[1]], tint);
    face([thick(start[0]), thick(start[1]), thick(end[1]), thick(end[0])], tint);
  }
  function side(profile, y, depth, tint = color) {
    const first = profile.map(([x, z]) => [x, y, z]);
    const second = profile.map(([x, z]) => [x, y + depth, z]);
    face(first, tint);
    face(second.toReversed(), tint);
    profile.forEach((_, i) => {
      const n = (i + 1) % profile.length;
      face([first[i], second[i], second[n], first[n]], tint);
    });
  }
  function bowl(radius, sections, profile, tint = color, gap = 0) {
    const point = (i, [r, z, twist = 0]) => {
      const angle = (i / sections) * (2 * Math.PI - gap) + gap / 2 + twist;
      return [Math.cos(angle) * radius * r, Math.sin(angle) * radius * r, z];
    };
    for (let i = 0; i < sections; i++) {
      for (let j = 0; j < profile.length - 1; j++) {
        face([point(i, profile[j]), point(i + 1, profile[j]), point(i + 1, profile[j + 1]), point(i, profile[j + 1])], tint);
      }
    }
  }
  function gear(x, y, r, tooth, tint = color) {
    const outline = Array.from({ length: tooth * 4 }, (_, i) => {
      const theta = 2 * Math.PI * i / (tooth * 4);
      const distance = i % 4 < 2 ? r : r * 0.8;
      return [x + Math.cos(theta) * distance, y + Math.sin(theta) * distance];
    });
    prism(outline, 1, 8, tint);
    cylinder(x, y, 9, r * 0.29, 3, palette.dark);
  }
  return { faces, prism, box, round, cylinder, ring, tray, bar, side, bowl, gear };
}

const scenes = {
  'phone-cradle': ['slate', ({ box, bar }) => {
    box(-30, -25, 0, 60, 52, 5); box(-30, -25, 5, 22, 5, 9); box(8, -25, 5, 22, 5, 9);
    for (const x of [-27, -10, 8, 26]) bar([x, -10, 7], [x, 21, 61], 4);
    box(-30, 18, 59, 60, 6, 6);
  }],
  'pen-cup': ['teal', ({ cylinder, ring, bar }) => {
    cylinder(0, 0, 0, 24, 5); ring(0, 0, 64, 31, 26, 5);
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8;
      bar([21 * Math.cos(a), 21 * Math.sin(a), 5], [29 * Math.cos(a + 0.5), 29 * Math.sin(a + 0.5), 64], 3);
    }
  }],
  'card-easel': ['sand', ({ box, side }) => {
    box(-42, -18, 0, 84, 39, 5); box(-42, -18, 5, 84, 4, 10);
    side([[-42, 5], [42, 5], [42, 28], [-42, 28]], 12, 5);
    for (const x of [-39, 34]) box(x, -8, 5, 5, 23, 12);
  }],
  'coin-dispenser': ['red', ({ ring, box }) => {
    box(-39, -20, 0, 78, 39, 5);
    for (const x of [-25, 0, 25]) ring(x, 0, 5, 12, 9, 23, undefined, 24, 0.8, -1.6);
  }],
  'headphone-rest': ['dark', ({ cylinder, box, side }) => {
    cylinder(0, 0, 0, 30, 6); box(-6, -4, 6, 12, 10, 76);
    side([[-27, 75], [-18, 83], [0, 87], [18, 83], [27, 75], [22, 72], [0, 79], [-22, 72]], -10, 24);
  }],
  'cable-comb': ['purple', ({ box }) => {
    box(-47, -14, 0, 94, 28, 7);
    for (const x of [-45, -28, -11, 6, 23, 40]) {
      box(x, -13, 7, 6, 26, 12); box(x, -13, 17, 8, 26, 3);
    }
  }],
  'note-tray': ['green', ({ box }) => {
    box(-37, -33, 0, 74, 66, 5); box(-37, 29, 5, 74, 4, 24);
    for (const x of [-37, 33]) box(x, -33, 5, 4, 62, 24);
    for (const x of [-33, 17]) box(x, -33, 5, 16, 4, 12);
    box(-27, -26, 5, 54, 52, 6, palette.cream);
  }],
  'tablet-wedge': ['blue', ({ box, bar }) => {
    box(-39, -28, 0, 78, 56, 7); box(-39, -28, 7, 78, 7, 12);
    for (const x of [-36, 0, 36]) bar([x, -11, 6], [x, 21, 38], 5);
    box(-39, 19, 37, 78, 7, 7);
  }],
  'page-thumb': ['red', ({ ring, prism }) => {
    ring(0, 0, 0, 17, 10, 12);
    prism([[-48, -3], [-12, -12], [-12, 12]], 0, 8);
    prism([[48, 3], [12, 12], [12, -12]], 0, 8);
  }],
  'drawer-grid': ['slate', ({ box }) => {
    for (const y of [-18, 14]) box(-46, y, 0, 92, 3, 29);
    for (const x of [-25, 22]) box(x, -35, 0, 3, 70, 29);
  }],
  'stamp-rack': ['teal', ({ box }) => {
    box(-43, -18, 0, 86, 36, 5);
    for (const x of [-43, -23, -3, 17, 37]) box(x, -17, 5, 5, 34, 21);
    box(-43, 14, 5, 86, 4, 27);
  }],
  'paperclip-dish': ['orange', ({ bowl }) => {
    bowl(44, 8, [[0, 3], [0.63, 3], [1, 15], [0.9, 15], [0.6, 7], [0, 7]]);
  }],
  'cabinet-knob': ['dark', ({ cylinder }) => {
    cylinder(0, 0, 0, 14, 7); cylinder(0, 0, 7, 10, 17); cylinder(0, 0, 24, 25, 12, undefined, 12);
  }],
  'drawer-pull': ['slate', ({ side }) => {
    side([[-49, 0], [-35, 0], [-32, 20], [32, 20], [35, 0], [49, 0], [43, 30], [-43, 30]], -7, 14);
  }],
  'door-wedge': ['teal', ({ side, box }) => {
    side([[-50, 0], [49, 0], [49, 29], [-50, 3]], -17, 34);
    for (const x of [-35, -21, -7, 7, 21, 35]) box(x, -16, 16 + x * 0.26, 4, 32, 3);
  }],
  'curtain-glider': ['cream', ({ cylinder, ring, box }) => {
    cylinder(0, 0, 0, 15, 6); box(-4, -3, 5, 8, 13, 8);
    ring(0, 15, 11, 13, 7, 6);
  }],
  'chair-foot': ['dark', ({ cylinder, ring }) => {
    cylinder(0, 0, 0, 31, 6); ring(0, 0, 6, 27, 20, 32);
    ring(0, 0, 33, 29, 20, 4);
  }],
  'remote-pocket': ['blue', ({ tray, box }) => {
    tray(-26, -15, 0, 52, 30, 28);
    box(-26, 11, 32, 52, 4, 40);
    for (const x of [-15, 15]) box(x - 3, 10, 59, 6, 1, 8, palette.dark);
  }],
  'broom-clip': ['red', ({ ring, box }) => {
    box(-27, 22, 0, 54, 10, 12); ring(0, 0, 0, 26, 19, 17, undefined, 34, 0.95, -Math.PI / 2);
  }],
  'shelf-pin': ['slate', ({ cylinder, box }) => {
    cylinder(0, 0, 0, 8, 23); box(-15, -12, 23, 30, 33, 6); box(-15, 15, 29, 30, 6, 19);
  }],
  'bumper-pad': ['purple', ({ cylinder, ring }) => {
    cylinder(0, 0, 0, 27, 4); cylinder(0, 0, 4, 21, 6); cylinder(0, 0, 10, 13, 6);
    ring(0, 0, 4, 25, 24, 2);
  }],
  'picture-spacer': ['cream', ({ prism }) => {
    for (const x of [-42, 9]) prism([[x, -18], [x + 32, -18], [x + 32, -10], [x + 8, -10], [x + 8, 18], [x, 18]], 0, 11);
  }],
  'closet-divider': ['green', ({ ring, box }) => {
    ring(0, 8, 0, 31, 15, 4, undefined, 42, 0.45);
    box(-22, -44, 0, 44, 26, 4);
  }],
  'pi-case': ['dark', ({ tray, box }) => {
    tray(-43, -28, 0, 86, 56, 16);
    box(-40, -24, 4, 80, 49, 3, palette.green);
    for (const x of [-43, -27, -11, 5, 21, 37]) box(x, -25, 20, 6, 50, 4);
  }],
  'sensor-pod': ['cream', ({ tray, box }) => {
    tray(-28, -18, 0, 56, 36, 12);
    for (const x of [-24, -13, -2, 9, 20]) box(x, -18, 16, 5, 36, 4);
    box(-3, 17, 0, 11, 13, 4);
  }],
  'usb-rack': ['blue', ({ tray, box }) => {
    tray(-42, -18, 0, 84, 36, 10);
    for (const x of [-26, -9, 8, 25]) box(x, -13, 4, 3, 26, 9);
    box(-40, -2, 4, 80, 3, 9);
  }],
  'memory-wallet': ['purple', ({ tray, box }) => {
    tray(-42, -22, 0, 84, 44, 4);
    for (const x of [-26, -9, 8, 25]) box(x, -18, 4, 2, 36, 4);
    box(-42, 5, 8, 84, 25, 4);
  }],
  'router-mount': ['slate', ({ box }) => {
    box(-37, 9, 0, 74, 6, 46);
    for (const x of [-37, 28]) {
      box(x, -28, 0, 9, 37, 6); box(x, -28, 6, 9, 6, 17);
    }
    for (const x of [-22, 20]) box(x, 8, 31, 4, 1, 11, palette.dark);
  }],
  'wire-grommet': ['dark', ({ ring }) => {
    ring(0, 0, 0, 26, 19, 13); ring(0, 0, 13, 35, 19, 5);
    for (const x of [-7, 5]) ring(x, 0, 5, 29, 27, 1, undefined, 12, 1.8, x);
  }],
  'battery-caddy': ['yellow', ({ tray, box }) => {
    tray(-39, -31, 0, 78, 62, 8);
    for (const x of [-20, -2, 16]) box(x, -29, 4, 3, 58, 9);
  }],
  'board-feet': ['green', ({ box, ring }) => {
    box(-35, -25, 0, 70, 50, 4);
    for (const x of [-26, 26]) for (const y of [-17, 17]) ring(x, y, 4, 8, 3, 15);
  }],
  'earbud-spool': ['red', ({ cylinder, ring }) => {
    cylinder(0, 0, 0, 34, 4); cylinder(0, 0, 4, 18, 10);
    ring(0, 0, 14, 34, 5, 4, undefined, 28, 0.45, -1);
  }],
  'switch-tester': ['teal', ({ box }) => {
    box(-32, -23, 0, 64, 46, 5);
    for (const x of [-29, -8, 13]) for (const y of [-19, 2]) {
      box(x, y, 5, 15, 15, 8, palette.dark);
      box(x + 3, y + 3, 13, 9, 9, 5, palette.cream);
    }
  }],
  'display-bezel': ['dark', ({ box }) => {
    for (const x of [-36, 26]) box(x, -23, 0, 10, 46, 5);
    for (const y of [-23, 15]) box(-26, y, 0, 52, 8, 5);
    box(-23, -12, 1, 46, 24, 2, palette.blue);
  }],
  'spool-support': ['slate', ({ box, bar }) => {
    box(-35, -26, 0, 70, 52, 5); box(-35, -26, 5, 8, 52, 45);
    bar([-32, 0, 42], [27, 0, 42], 12);
  }],
  'bit-block': ['orange', ({ box, cylinder, ring }) => {
    box(-42, -23, 0, 84, 46, 3);
    for (const x of [-31, -11, 9, 29]) for (const y of [-12, 12]) {
      ring(x, y, 3, 10, 4, 18, undefined, 6); cylinder(x, y, 3, 4, 1, palette.dark);
    }
  }],
  'caliper-cradle': ['slate', ({ box }) => {
    box(-51, -16, 0, 102, 32, 4); box(-51, 11, 4, 102, 5, 10);
    box(-51, -16, 4, 29, 5, 10); box(13, -16, 4, 38, 5, 10);
    box(-51, -16, 4, 4, 27, 10);
  }],
  'sanding-block': ['cream', ({ box, side }) => {
    box(-44, -26, 0, 88, 52, 5, palette.dark);
    side([[-44, 5], [44, 5], [37, 18], [24, 20], [15, 29], [-15, 29], [-24, 20], [-37, 18]], -25, 50);
  }],
  'pinch-clamp': ['red', ({ side, cylinder }) => {
    side([[-40, 3], [33, 3], [41, 10], [12, 15], [-23, 13], [-40, 10]], -9, 18);
    side([[-42, 36], [-37, 42], [25, 21], [44, 16], [40, 13], [12, 15], [-36, 28]], -9, 18);
    cylinder(20, 0, 6, 8, 17, palette.dark);
  }],
  'drill-depth-collar': ['yellow', ({ ring, box }) => {
    ring(0, 0, 0, 22, 8, 17); box(12, -8, 2, 18, 16, 14);
    box(18, -5, 16, 8, 10, 3, palette.dark);
  }],
  'right-angle-jig': ['teal', ({ prism, box }) => {
    prism([[-39, -38], [39, -38], [39, -24], [-25, -24], [-25, 38], [-39, 38]], 0, 11);
    prism([[-28, -28], [14, -28], [-28, 13]], 0, 6);
    box(-37, -36, 11, 72, 4, 10); box(-37, -32, 11, 4, 67, 10);
  }],
  'parts-tray': ['slate', ({ tray, box }) => {
    tray(-44, -32, 0, 88, 64, 10);
    for (const x of [-18, 14]) box(x, -29, 4, 3, 58, 10);
    box(-40, -4, 4, 80, 3, 10);
  }],
  'pegboard-cup': ['blue', ({ tray, box }) => {
    tray(-29, -20, 0, 58, 40, 39); box(-29, 16, 43, 58, 4, 19);
    for (const x of [-18, 12]) box(x, 19, 57, 5, 12, 6);
  }],
  'glue-nozzle-cap': ['red', ({ ring, cylinder }) => {
    cylinder(0, 0, 29, 13, 5);
    ring(0, 0, 0, 24, 16, 8); ring(0, 0, 8, 16, 12, 22);
  }],
  'file-handle': ['orange', ({ cylinder, ring }) => {
    cylinder(0, 0, 0, 16, 55); ring(0, 0, 55, 16, 5, 9);
    for (let z = 8; z < 49; z += 6) ring(0, 0, z, 18, 15, 2);
  }],
  'self-draining-pot': ['green', ({ bowl, cylinder, ring }) => {
    cylinder(0, 0, 0, 36, 4); ring(0, 0, 4, 36, 31, 4);
    bowl(35, 10, [[0.68, 8], [1, 55], [0.89, 55], [0.57, 12], [0, 12]]);
  }],
  'plant-tag': ['cream', ({ prism, box }) => {
    prism([[-14, -39], [0, -53], [14, -39], [14, -7], [28, -7], [28, 23], [-28, 23], [-28, -7], [-14, -7]], 0, 4);
    for (const y of [3, 13]) box(-19, y, 4, 38, 1, 1, palette.green);
  }],
  'vine-loop': ['green', ({ ring, box }) => {
    ring(-12, 0, 0, 28, 23, 6, undefined, 32, 0.47, -1.1);
    ring(24, 0, 0, 13, 9, 6, undefined, 24, 0.52, 0.9);
    box(10, -4, 0, 7, 8, 6);
  }],
  'propagation-bridge': ['teal', ({ ring, box }) => {
    for (const x of [-27, 0, 27]) ring(x, 0, 0, 14, 8, 7);
    box(-49, -3, 0, 12, 6, 7); box(37, -3, 0, 12, 6, 7);
    box(-39, -12, 0, 78, 3, 7); box(-39, 9, 0, 78, 3, 7);
  }],
  'seed-spacer': ['yellow', ({ box, prism }) => {
    box(-50, -10, 0, 100, 15, 5);
    for (const x of [-42, -21, 0, 21, 42]) prism([[x - 4, -10], [x + 4, -10], [x, -26]], 0, 5);
  }],
  'watering-spout': ['blue', ({ ring, bar }) => {
    ring(0, 0, 0, 26, 20, 14);
    bar([0, 0, 13], [38, 2, 29], 12);
    bar([34, 2, 30], [55, 3, 39], 8);
  }],
  'trellis-panel': ['green', ({ side }) => {
    for (const x of [-37, -12, 12, 37]) side([[x - 2, 0], [x + 2, 0], [x + 2, 75], [x - 2, 75]], -2, 4);
    for (const z of [18, 39, 60, 75]) side([[-40, z - 2], [40, z - 2], [40, z + 2], [-40, z + 2]], -2, 4);
  }],
  'hose-guide': ['slate', ({ ring, prism }) => {
    prism([[-6, 0], [6, 0], [6, -35], [0, -48], [-6, -35]], 0, 7);
    ring(0, 15, 0, 19, 14, 7, undefined, 28, 0.85, 0.5);
  }],
  'pot-riser': ['green', ({ ring, cylinder, box }) => {
    ring(0, 0, 15, 38, 28, 5);
    for (const [x, y] of [[-28, -18], [28, -18], [0, 33]]) cylinder(x, y, 0, 6, 15);
    box(-28, -3, 15, 56, 6, 5);
  }],
  'seed-scoop': ['cream', ({ bowl, box }) => {
    bowl(19, 20, [[0, 0], [0.75, 0], [1, 17], [0.87, 17], [0.63, 4], [0, 4]], undefined, 0.7);
    box(-45, -5, 9, 28, 10, 6);
  }],
  'orchid-clip': ['purple', ({ ring, box }) => {
    ring(0, 0, 0, 24, 18, 11, undefined, 28, 0.83, -2);
    box(-35, -13, 0, 14, 7, 11); box(-39, 8, 0, 18, 7, 11);
    box(-29, -3, 0, 7, 10, 11);
  }],
  'sculpted-vase': ['orange', ({ bowl }) => {
    bowl(33, 14, [[0, 0], [0.6, 0], [1, 29, 0.15], [0.77, 53, 0.32], [0.51, 70, 0.5], [0.42, 70, 0.5], [0.65, 50, 0.32], [0.86, 27, 0.15], [0.49, 5], [0, 5]]);
  }],
  'led-lantern': ['purple', ({ cylinder, ring, bar }) => {
    cylinder(0, 0, 0, 31, 5); ring(0, 0, 58, 30, 25, 4);
    cylinder(0, 0, 5, 12, 6, palette.yellow);
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      bar([27 * Math.cos(a), 27 * Math.sin(a), 5], [27 * Math.cos(a + 0.6), 27 * Math.sin(a + 0.6), 58], 4);
    }
  }],
  'robot-keyring': ['teal', ({ box, ring }) => {
    box(-21, 8, 0, 42, 29, 8); box(-17, -18, 0, 34, 25, 6);
    for (const x of [-16, 5]) box(x, -30, 0, 11, 13, 6);
    for (const x of [-27, 20]) box(x, -12, 0, 7, 16, 6);
    for (const x of [-11, 5]) box(x, 23, 8, 6, 4, 1, palette.cream);
    ring(0, 41, 0, 9, 5, 5);
  }],
  'photo-arch': ['sand', ({ cylinder, side, box }) => {
    cylinder(0, 0, 0, 29, 4);
    const arch = [[-21, 4], [-21, 20], [-17, 33], [-8, 41], [8, 41], [17, 33], [21, 20], [21, 4]];
    side(arch, -9, 7); side(arch, 1, 7);
    box(-16, -2, 14, 32, 1, 39, palette.cream);
  }],
  'jewelry-tree': ['cream', ({ cylinder, box, bar }) => {
    cylinder(0, 0, 0, 32, 4);
    box(-4, -4, 4, 8, 8, 68);
    for (const [x, y, z] of [[-31, -5, 47], [24, 15, 43], [15, -21, 62], [-24, 14, 68]]) bar([0, 0, z - 20], [x, y, z], 6);
  }],
  'ring-cone': ['sand', ({ bowl }) => {
    bowl(33, 40, [[0, 0], [0.85, 0], [1, 8], [0.91, 8], [0.8, 4], [0.42, 4], [0.31, 15], [0.08, 48], [0, 50]]);
  }],
  'coaster': ['teal', ({ cylinder, ring }) => {
    cylinder(0, 0, 0, 42, 4, undefined, 8); ring(0, 0, 4, 42, 38, 3, undefined, 8);
    for (const [x, y] of [[0, 0], [13, 0], [-13, 0], [7, 12], [-7, 12], [7, -12], [-7, -12]]) ring(x, y, 4, 7, 5.5, 1, undefined, 6);
  }],
  'bookend': ['sand', ({ side, box }) => {
    box(-25, -17, 0, 58, 42, 5);
    side([[-25, 5], [-25, 47], [-20, 59], [-10, 65], [0, 65], [9, 59], [14, 45], [14, 5], [4, 5], [4, 42], [0, 50], [-8, 50], [-14, 42], [-14, 5]], 15, 9);
  }],
  'earring-stand': ['purple', ({ box }) => {
    box(-31, -16, 0, 62, 32, 5);
    for (const x of [-29, -10, 9, 25]) box(x, 8, 5, 4, 5, 62);
    for (const z of [15, 32, 49, 63]) box(-29, 8, z, 58, 5, 4);
  }],
  'hex-keepsake': ['green', ({ cylinder, ring }) => {
    cylinder(-8, 4, 0, 29, 5, undefined, 6); ring(-8, 4, 5, 29, 24, 21, undefined, 6);
    cylinder(32, -18, 0, 23, 8, undefined, 6);
    ring(32, -18, 8, 20, 17, 3, undefined, 6);
  }],
  'bookmark': ['red', ({ prism }) => {
    prism([[-5, -42], [5, -42], [5, 13], [24, 29], [9, 40], [-9, 35], [-15, 20], [-5, 13]], 0, 4);
    prism([[-3, 14], [1, 16], [14, 33], [12, 34]], 4, 1, palette.cream);
  }],
  'menger-cube': ['cream', ({ box }) => {
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++)
      if ([x, y, z].filter((v) => v === 1).length < 2) box(20 * x - 30, 20 * y - 30, 20 * z, 20, 20, 20);
  }],
  'penrose-triangle': ['red', ({ bar }) => {
    bar([-31, -10, 0], [32, -10, 0], 11);
    bar([29, -10, 0], [-1, 14, 47], 11);
    bar([-2, 14, 47], [-29, -15, 12], 11);
  }],
  'plant-cell': ['green', ({ tray, cylinder, box }) => {
    tray(-43, -28, 0, 86, 56, 5);
    cylinder(14, 1, 4, 18, 6, palette.teal); cylinder(-19, 1, 4, 10, 11, palette.purple);
    for (const [x, y] of [[-21, 16], [-23, -17], [17, 20]]) box(x, y, 4, 9, 5, 4, palette.yellow);
  }],
  'geometry-solids': ['blue', ({ box, cylinder, bowl }) => {
    box(-38, -19, 0, 24, 24, 24); cylinder(18, -13, 0, 13, 31, palette.red);
    bowl(20, 4, [[1, 0, Math.PI / 4], [0, 44]], palette.yellow);
  }],
  'terrain-relief': ['green', ({ box, prism }) => {
    box(-44, -35, 0, 88, 70, 4);
    for (let i = 0; i < 7; i++) {
      const w = 37 - i * 5;
      prism([[-w - 5, -w * 0.67], [w * 0.7, -w * 0.74], [w, 0], [w * 0.4, w * 0.56], [-w * 0.82, w * 0.59]], 4 + 3 * i, 3, i % 2 ? palette.green : '#89a182');
    }
  }],
  'moon-phases': ['dark', ({ cylinder, prism }) => {
    cylinder(0, 0, 0, 44, 5); cylinder(0, 0, 5, 9, 2, palette.yellow);
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      const x = Math.cos(angle) * 30; const y = Math.sin(angle) * 30;
      cylinder(x, y, 5, 7, 2, '#57667c');
      if (i > 0) {
        const part = Math.min(i, 8 - i) / 4;
        const outline = Array.from({ length: 15 }, (_, j) => [x + 7 * Math.cos(Math.PI * j / 14) * (i < 4 ? 1 : -1), y + 7 * Math.sin(Math.PI * j / 14)]);
        outline.push([x, y - (part === 1 ? 11 : 5 * part)]);
        prism(outline, 7, 1, palette.cream);
      }
    }
  }],
  'fraction-bars': ['orange', ({ box }) => {
    for (let divisions = 1; divisions <= 4; divisions++) {
      const width = 84 / divisions;
      for (let i = 0; i < divisions; i++) box(-42 + i * width, -26 + 15 * (divisions - 1), 0, width - 2, 11, 6, [palette.red, palette.yellow, palette.teal, palette.blue][divisions - 1]);
    }
  }],
  'braille-grid': ['blue', ({ box, cylinder }) => {
    box(-28, -35, 0, 56, 70, 4);
    for (const x of [-13, 13]) for (const y of [-22, 0, 22]) cylinder(x, y, 4, 5, 4, palette.cream);
  }],
  'arch-model': ['sand', ({ box, side }) => {
    box(-46, -15, 0, 92, 30, 4);
    for (const x of [-37, 22]) for (let z = 4; z < 28; z += 8) box(x, -8, z, 15, 16, 7.6);
    for (let i = 0; i < 9; i++) {
      const a = Math.PI * (i + 0.04) / 9; const b = Math.PI * (i + 0.96) / 9;
      side([[38 * Math.cos(a), 27 + 38 * Math.sin(a)], [38 * Math.cos(b), 27 + 38 * Math.sin(b)], [22 * Math.cos(b), 27 + 22 * Math.sin(b)], [22 * Math.cos(a), 27 + 22 * Math.sin(a)]], -8, 16, i === 4 ? palette.orange : undefined);
    }
  }],
  'crank-demo': ['teal', ({ box, cylinder, bar }) => {
    box(-47, -22, 0, 94, 44, 5); cylinder(-22, 0, 5, 17, 5);
    for (const y of [-9, 6]) box(4, y, 5, 40, 3, 6);
    box(25, -6, 5, 14, 12, 7, palette.orange);
    bar([-28, 7, 10], [32, 0, 10], 4, palette.cream);
  }],
  'pi-roller': ['orange', ({ cylinder, ring, box }) => {
    ring(0, 0, 0, 38, 29, 7); cylinder(0, 0, 0, 9, 9);
    box(-32, -3, 0, 64, 6, 6); box(-3, -32, 0, 6, 64, 6);
    for (const x of [-21, -12, 0, 12, 21]) box(x, Math.sqrt(38 ** 2 - x ** 2) - 6, 7, 2, 4, 1, palette.cream);
  }],
  'ball-holder': ['blue', ({ box, ring }) => {
    box(-42, -19, 0, 84, 38, 4);
    for (const x of [-27, 0, 27]) ring(x, 0, 4, 13, 10, 9);
  }],
  'dice-tower': ['slate', ({ tray, box, bar }) => {
    tray(-29, -34, 0, 58, 67, 5);
    for (const x of [-26, 21]) box(x, 3, 4, 5, 28, 64);
    box(-21, 26, 4, 42, 5, 64);
    for (const x of [-18, 0, 18]) bar([x, 4, 34], [x, 23, 42], 4, palette.teal);
    box(-7, -18, 4, 9, 9, 9, palette.cream);
  }],
  'tile-rack': ['sand', ({ box, bar }) => {
    box(-49, -14, 0, 98, 28, 5); box(-49, -14, 5, 98, 4, 5);
    for (let x = -46; x < 49; x += 6) bar([x, -2, 5], [x, 9, 26], 5);
  }],
  'pawn-set': ['red', ({ cylinder }) => {
    for (const x of [-24, 0, 24]) for (const y of [-13, 13]) {
      const tint = y < 0 ? palette.red : palette.blue;
      cylinder(x, y, 0, 10, 4, tint);
      cylinder(x, y, 4, 5, 15, tint);
      cylinder(x, y, 18, 7, 8, tint, 14);
    }
  }],
  'tangram': ['slate', ({ tray, prism }) => {
    tray(-46, -36, 0, 92, 72, 2);
    const pieces = [
      [[-40,-30],[-40,0],[-10,-30]], [[-34,5],[-4,5],[-4,-25]],
      [[5,-29],[26,-29],[5,-8]], [[28,-26],[42,-26],[42,-12]],
      [[6,11],[20,11],[6,25]], [[25,6],[39,6],[39,20],[25,20]],
      [[-39,14],[-21,14],[-11,26],[-29,26]],
    ];
    pieces.forEach((points, i) => prism(points, 4, 3,
      [palette.red, palette.blue, palette.teal, palette.sand, palette.cream, palette.yellow, palette.green][i]));
  }],
  'mini-paint-grip': ['blue', ({ cylinder }) => {
    for (const [z, r, h] of [[0,24,9],[9,20,9],[18,17,14],[32,15,15],[47,23,7],[54,25,4]])
      cylinder(0, 0, z, r, h, z >= 47 ? palette.dark : undefined, 18);
  }],
  'yarn-bowl': ['purple', ({ bowl }) => {
    bowl(39, 44, [[0,0],[0.62,0],[0.83,5],[0.96,18],[1,31],[0.91,31],[0.86,18],[0.66,6],[0,6]], undefined, 0.7);
  }],
  'embroidery-bobbin': ['cream', ({ prism, box }) => {
    prism([[-26,-36],[26,-36],[26,-17],[14,-12],[14,12],[26,17],[26,36],[-26,36],[-26,17],[-14,12],[-14,-12],[-26,-17]], 0, 4);
    for (let y = -12; y < 13; y += 3) box(-14, y, 4, 28, 1.5, 2, palette.red);
  }],
  'brush-rest': ['teal', ({ box, side }) => {
    box(-43, -12, 0, 86, 24, 4);
    const profile = [[-43,4], [43,4], [43,18]];
    for (const x of [31, 12, -7, -26]) profile.push([x+5,18],[x+3,11],[x-3,11],[x-5,18]);
    profile.push([-43,18]); side(profile, -6, 12);
  }],
  'knitting-gauge': ['sand', ({ ring, box }) => {
    for (const [x, r] of [[-35,3],[-21,4],[-5,5],[13,6],[34,8]]) ring(x, 0, 0, r + 4, r, 4);
    for (const y of [-12, 10]) box(-43, y, 0, 89, 3, 4);
  }],
  'figure-base': ['dark', ({ cylinder, ring, box }) => {
    cylinder(0, 0, 0, 40, 4); cylinder(0, 0, 4, 36, 5);
    ring(0, 0, 9, 35, 32, 2);
    for (const [x, y] of [[-15,2],[-5,16],[8,-12],[15,7]]) box(x, y, 9, 8, 4, 1, palette.slate);
  }],
  'planetary-demo': ['blue', ({ gear, ring }) => {
    ring(0, 0, 0, 45, 39, 12);
    gear(0, 0, 12, 12, palette.sand);
    for (const [x, y] of [[0,22],[-20,-11],[20,-11]]) gear(x, y, 13, 13, palette.teal);
  }],
  'belt-idler': ['slate', ({ ring }) => {
    ring(0, 0, 0, 30, 9, 4); ring(0, 0, 4, 23, 9, 16); ring(0, 0, 20, 30, 9, 4);
  }],
  'sleeve-bushing': ['yellow', ({ ring }) => {
    ring(0, 0, 0, 24, 13, 42); ring(0, 0, 0, 31, 13, 6);
  }],
  'shaft-coupler': ['dark', ({ ring, box }) => {
    ring(0, 0, 0, 21, 9, 23); ring(0, 0, 25, 21, 9, 23); ring(0, 0, 23, 18, 9, 2);
    for (const z of [13, 37]) box(-5, -24, z, 10, 4, 6, palette.slate);
  }],
  'hinge-leaf': ['slate', ({ box, cylinder }) => {
    box(-35, -18, 0, 34, 36, 4); box(1, -18, 0, 34, 36, 4);
    for (const y of [-12, 0, 12]) box(-5, y - 5, 3, 10, 10, 5);
    for (const x of [-22, 22]) for (const y of [-10, 10]) cylinder(x, y, 4, 4, 1, palette.dark);
  }],
  'snap-latch': ['orange', ({ side, box }) => {
    box(-42, -12, 0, 22, 24, 6);
    side([[-24,0],[31,0],[39,7],[34,15],[28,15],[29,6],[-24,6]], -8, 16);
  }],
  'linear-slider': ['blue', ({ side, box }) => {
    side([[-24,0],[24,0],[24,17],[9,17],[14,7],[-14,7],[-9,17],[-24,17]], -32, 64);
    side([[-13,8],[13,8],[7,18],[7,22],[-7,22],[-7,18]], -37, 48, palette.orange);
    box(-7, -33, 22, 14, 12, 4, palette.orange);
  }],
  'roller-wheel': ['dark', ({ ring, cylinder }) => {
    ring(0, 0, 0, 31, 10, 17, undefined, 20); ring(0, 0, 0, 32, 25, 3, undefined, 20);
    ring(0, 0, 15, 32, 23, 3, undefined, 20); ring(0, 0, 17, 14, 10, 4);
  }],
  'panel-plug': ['cream', ({ cylinder, ring }) => {
    cylinder(0, 0, 0, 21, 13); ring(0, 0, 3, 23, 19, 4);
    cylinder(0, 0, 13, 29, 5);
  }],
  'fan-guard': ['slate', ({ box, ring }) => {
    for (const x of [-32, 27]) box(x, -32, 0, 5, 64, 5);
    for (const y of [-32, 27]) box(-27, y, 0, 54, 5, 5);
    for (const r of [8, 17, 26]) ring(0, 0, 0, r, r - 2, 4);
    box(-29, -2, 0, 58, 4, 4); box(-2, -29, 0, 4, 58, 4);
  }],
  'handwheel': ['orange', ({ ring, cylinder, box }) => {
    ring(0, 0, 0, 35, 26, 6); ring(0, 0, 0, 10, 5, 10);
    box(-28,-3,0,56,6,6); box(-3,-28,0,6,56,6);
    cylinder(25, -12, 5, 6, 22);
  }],
};

function projection([x, y, z]) {
  return [0.84 * x + 0.54 * y, 0.33 * x - 0.52 * y - 0.79 * z];
}

function lighting([a, b, c]) {
  const [u, v, w] = b.map((value, axis) => value - a[axis]);
  const [x, y, z] = c.map((value, axis) => value - a[axis]);
  const normal = [v * z - w * y, w * x - u * z, u * y - v * x];
  const length = Math.hypot(...normal) || 1;
  const directional = Math.abs((normal[0] * -0.36 + normal[1] * 0.47 + normal[2] * 0.7) / length);
  return 0.68 + directional * 0.54;
}

export function renderProduct(key) {
  const [color, build] = scenes[key] ?? [];
  if (!build) throw new Error(`Missing artwork for ${key}`);
  const model = mesh(palette[color]);
  build(model);
  const all = model.faces.flatMap(({ points }) => points.map(projection));
  const minX = Math.min(...all.map(([x]) => x));
  const maxX = Math.max(...all.map(([x]) => x));
  const minY = Math.min(...all.map(([, y]) => y));
  const maxY = Math.max(...all.map(([, y]) => y));
  const scale = Math.min(420 / (maxX - minX), 338 / (maxY - minY));
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const width = 1280;
  const height = 960;
  const pixels = Buffer.alloc(width * height * 4);
  const depths = new Float32Array(width * height).fill(-Infinity);
  for (const { points, tint } of model.faces) {
    const face = points.map((point) => {
      const [x, y] = projection(point);
      const [a, b, c] = point;
      // Depth is the dot product with the viewing direction (the cross product
      // of the two projection axes). Sort individual pixels, including concave faces.
      const depth = 0.4266 * a - 0.6636 * b + 0.615 * c;
      return [(x - centerX) * scale * 2 + 640, (y - centerY) * scale * 2 + 448, depth];
    });
    rasterize(face, shade(tint, lighting(points)), width, pixels, depths);
  }
  const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">
  <defs><linearGradient id="bg" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#f7f4ec"/><stop offset="1" stop-color="#e6e4dd"/></linearGradient><radialGradient id="shadow"><stop stop-color="#29364a" stop-opacity=".23"/><stop offset="1" stop-color="#29364a" stop-opacity="0"/></radialGradient></defs>
  <rect width="640" height="480" fill="url(#bg)"/>
  <ellipse cx="320" cy="${Math.round((maxY - centerY) * scale + 229)}" rx="${Math.min(225, (maxX - minX) * scale * 0.54)}" ry="31" fill="url(#shadow)"/>
  </svg>`);
  return { background, pixels, width, height };
}

function rasterize(face, color, width, pixels, depths) {
  const top = Math.ceil(Math.min(...face.map(([, y]) => y)) - 0.5);
  const bottom = Math.ceil(Math.max(...face.map(([, y]) => y)) - 0.5);
  const edges = face.map((point, index) => [point, face[(index + 1) % face.length]])
    .map(([a, b]) => a[1] <= b[1] ? [a, b] : [b, a]);
  for (let y = top; y < bottom; y++) {
    const crossings = [];
    for (const [[ax, ay, az], [bx, by, bz]] of edges) {
      if (y + 0.5 < ay || y + 0.5 >= by) continue;
      const mix = (y + 0.5 - ay) / (by - ay);
      crossings.push([ax + mix * (bx - ax), az + mix * (bz - az)]);
    }
    crossings.sort(([a], [b]) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const [[ax, az], [bx, bz]] = crossings.slice(i, i + 2);
      for (let x = Math.ceil(ax - 0.5); x < Math.ceil(bx - 0.5); x++) {
        const offset = y * width + x;
        const z = az + (x + 0.5 - ax) * (bz - az) / (bx - ax);
        if (z <= depths[offset]) continue;
        depths[offset] = z;
        const index = offset * 4;
        pixels[index] = color[0];
        pixels[index + 1] = color[1];
        pixels[index + 2] = color[2];
        pixels[index + 3] = 255;
      }
    }
  }
}
