// The three buildings and every desk and office in them.
//
// For the proof of concept the layouts are generated. To use real floor plans later,
// create a file called layout.json next to this one with the same shape as the output
// of buildSpaces() (buildings + spaces). Each building can also have a "floorPlan"
// image (put it in public/floorplans/) that is drawn behind the desks.
'use strict';

const fs = require('fs');
const path = require('path');

const BUILDINGS = [
  { id: 'A', name: 'Building A', desks: 40, offices: 12 },
  { id: 'B', name: 'Building B', desks: 35, offices: 10 },
  { id: 'C', name: 'Building C', desks: 25, offices: 8 },
];

const MAP = { width: 1000, height: 620 };

// Equipment people can filter on. Edit the labels here; each space lists the keys it has.
const FEATURES = {
  'dual-monitor': 'Dual monitors',
  docking: 'Docking station',
  standing: 'Standing desk',
  window: 'Window seat',
  quiet: 'Quiet zone',
  video: 'Video conferencing',
  whiteboard: 'Whiteboard',
};

// Deterministic "random" so the demo layout is the same every time.
function pick(i, salt, chance) {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x) < chance;
}

function generate() {
  const buildings = [];
  const spaces = [];
  for (const b of BUILDINGS) {
    buildings.push({ id: b.id, name: b.name, width: MAP.width, height: MAP.height, floorPlan: null });

    // Offices: half along the top wall, half along the bottom wall.
    const topCount = Math.ceil(b.offices / 2);
    for (let i = 0; i < b.offices; i++) {
      const top = i < topCount;
      const col = top ? i : i - topCount;
      const n = String(i + 1).padStart(2, '0');
      spaces.push({
        id: `${b.id}-O${n}`, name: `Office ${b.id}-${n}`, type: 'office', buildingId: b.id,
        x: 30 + col * 120, y: top ? 20 : 500, w: 108, h: 100,
        capacity: i % 3 === 0 ? 4 : i % 3 === 1 ? 2 : 1,
        features: ['window', 'dual-monitor', ...(i % 2 === 0 ? ['video'] : []), ...(i % 3 === 0 ? ['whiteboard'] : [])],
      });
    }

    // Desks: pods of four in the open-plan area in the middle.
    for (let i = 0; i < b.desks; i++) {
      const pod = Math.floor(i / 4);
      const seat = i % 4;
      const podCol = pod % 5;
      const podRow = Math.floor(pod / 5);
      const n = String(i + 1).padStart(2, '0');
      spaces.push({
        id: `${b.id}-D${n}`, name: `Desk ${b.id}-${n}`, type: 'desk', buildingId: b.id,
        x: 60 + podCol * 170 + (seat % 2) * 56,
        y: 160 + podRow * 160 + Math.floor(seat / 2) * 52,
        w: 50, h: 44,
        features: [
          ...(pick(i, b.id.charCodeAt(0), 0.6) ? ['dual-monitor'] : []),
          ...(pick(i, 3, 0.75) ? ['docking'] : []),
          ...(pick(i, 5 + b.id.charCodeAt(0), 0.25) ? ['standing'] : []),
          ...(podRow === 0 ? ['window'] : []),
          ...(podCol === 4 ? ['quiet'] : []),
        ],
      });
    }
  }
  // Fixed features drawn on each map for orientation.
  const features = BUILDINGS.map((b) => [
    { buildingId: b.id, label: 'Entrance', x: 880, y: 270, w: 100, h: 80 },
    { buildingId: b.id, label: 'Kitchen', x: 880, y: 160, w: 100, h: 90 },
  ]).flat();
  return { buildings, spaces, features, equipment: FEATURES };
}

function buildSpaces() {
  const custom = path.join(__dirname, 'layout.json');
  if (fs.existsSync(custom)) {
    const data = JSON.parse(fs.readFileSync(custom, 'utf8'));
    data.features = data.features || [];
    data.equipment = data.equipment || FEATURES;
    data.spaces.forEach((sp) => { sp.features = sp.features || []; });
    return data;
  }
  return generate();
}

module.exports = { buildSpaces };
