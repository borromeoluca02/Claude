/* view3d.js — vista tridimensionale di sola lettura.
 *
 * Non serve a disegnare: serve a far vedere il percorso a chi lo deve
 * approvare. Niente librerie esterne: la scena è costruita come un insieme di
 * facce piane proiettate a mano e ordinate dalla più lontana alla più vicina
 * (il "pittore"), così ogni componente mantiene il suo colore e si distingue
 * dalle altre — pista, vie di fuga, zone, rampe, barriere, gimkane, partenza
 * e arrivo.
 */

import * as G from './geometry.js';
import { edgePaths, frameAt, footprint, startGateGeometry, startRampGeometry, finishBandCells, bakeRunoff } from './track.js';
import { zoneKind, libraryItem } from './model.js';

const esc = (s) => String(s == null ? '' : s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const n1 = (v) => (Math.round(v * 10) / 10).toFixed(1).replace('.', ',');

/* ------------------------------------------------------------ proiezione */

/**
 * Telecamera: `yaw` gira attorno al campo, `pitch` è l'altezza dello sguardo
 * (0° = da terra, 90° = dall'alto), `zoom` i pixel per metro.
 */
export function makeCam(opts = {}) {
  return {
    yaw: opts.yaw ?? -32, pitch: opts.pitch ?? 34, zoom: opts.zoom ?? 9,
    cx: opts.cx ?? 0, cy: opts.cy ?? 0, labels: opts.labels !== false,
    // su un campo di novanta metri mezzo metro di rampa non si vedrebbe:
    // le altezze si possono esagerare, dichiarandolo
    zScale: opts.zScale ?? 2.5,
  };
}

export function projector(cam, W, H) {
  const zs = cam.zScale ?? 1;
  const ry = cam.yaw * Math.PI / 180, rp = Math.max(2, Math.min(89, cam.pitch)) * Math.PI / 180;
  const cyw = Math.cos(ry), syw = Math.sin(ry);
  const cp = Math.cos(rp), sp = Math.sin(rp);
  const k = cam.zoom;
  return (x, y, z0 = 0) => {
    const z = z0 * zs;
    const dx = x - cam.cx, dy = y - cam.cy;
    const ex = dx * cyw - dy * syw;          // destra sullo schermo
    const ey = dx * syw + dy * cyw;          // profondità nel campo
    return {
      x: W / 2 + ex * k,
      y: H / 2 - (z * cp + ey * sp) * k,
      d: z * sp - ey * cp,                   // più grande = più vicino
    };
  };
}

/* --------------------------------------------------------------- utilità */

/* Le superfici appoggiate a terra sono complanari: ordinarle per profondità
   le farebbe coprire a vicenda in modo casuale. Hanno quindi un piano fisso
   (`layer`), mentre i volumi veri — le strutture — restano ordinati fra loro
   dalla più lontana alla più vicina. */
const L = { TERRA: 0, ZONE: 1, FUGA: 2, PISTA: 3, SEGNI: 4, PARTENZA: 5, VOLUMI: 6, SCRITTE: 7 };

const face = (pts, fill, opts = {}) => ({
  pts, fill,
  stroke: opts.stroke || null,
  width: opts.width || 0.8,
  dash: opts.dash || null,
  opacity: opts.opacity ?? 1,
  layer: opts.layer ?? L.VOLUMI,
  d: pts.reduce((a, p) => a + p.d, 0) / pts.length + (opts.bias || 0),
  kind: 'face',
});
const line = (pts, stroke, opts = {}) => ({
  pts, stroke, width: opts.width || 1.4, dash: opts.dash || null, fill: null,
  opacity: opts.opacity ?? 1,
  layer: opts.layer ?? L.SEGNI,
  d: pts.reduce((a, p) => a + p.d, 0) / pts.length + (opts.bias || 0),
  kind: 'line',
});
const text = (p, txt, opts = {}) => ({
  p, txt, fill: opts.fill || '#0f1a28', size: opts.size || 12.5, weight: opts.weight || 600,
  layer: opts.layer ?? L.SCRITTE,
  d: p.d + (opts.bias || 0.4), kind: 'text', halo: opts.halo !== false,
});

/** scurisce un colore per le pareti verticali, così i volumi si leggono */
function shade(hex, f) {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(v.slice(0, 2), 16), g = parseInt(v.slice(2, 4), 16), b = parseInt(v.slice(4, 6), 16);
  const m = (x) => Math.max(0, Math.min(255, Math.round(x * f)));
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

/* colori per gruppo di struttura: restano distinguibili anche in volume */
const GRUPPO = {
  gimkane: '#2f8f5b',
  barriere: '#b7791f',
  rampe: '#1766d6',
  altro: '#7a4fd6',
};

/** prisma a facce verticali con il coperchio piano (o inclinato) */
function prism(P, base, hStart, hEnd, color, label) {
  const out = [];
  const n = base.length;
  const hAt = (i) => {
    if (hStart === hEnd) return hStart;
    // l'altezza varia lungo il lato lungo: primo e ultimo vertice
    const t = (i === 0 || i === n - 1) ? 0 : 1;
    return t ? hEnd : hStart;
  };
  // pareti
  for (let i = 0; i < n; i++) {
    const a = base[i], b = base[(i + 1) % n];
    const ha = hAt(i), hb = hAt((i + 1) % n);
    const q = [P(a.x, a.y, 0), P(b.x, b.y, 0), P(b.x, b.y, hb), P(a.x, a.y, ha)];
    out.push(face(q, shade(color, 0.72), { stroke: shade(color, 0.55), width: 0.6 }));
  }
  // coperchio
  const top = base.map((p, i) => P(p.x, p.y, hAt(i)));
  out.push(face(top, color, { stroke: shade(color, 0.6), width: 0.8, bias: 0.05 }));
  if (label) {
    const c = top.reduce((a, p) => ({ x: a.x + p.x / top.length, y: a.y + p.y / top.length, d: a.d + p.d / top.length }), { x: 0, y: 0, d: 0 });
    out.push(text(c, label.txt, { fill: '#fff', size: label.size || 11.5, bias: 0.2 }));
  }
  return out;
}

/* ------------------------------------------------------------ la scena */

export function render3d(state) {
  const { project, analysis, W, H } = state;
  const cam = state.cam3d;
  const P = projector(cam, W, H);
  const baked = analysis.baked;
  const items = [];

  /* 1. terreno e area di gara */
  const apts = project.area.points;
  if (apts.length >= 3) {
    items.push(face(apts.map((p) => P(p.x, p.y, -0.02)), '#eef2f0', { stroke: '#9aa8b6', width: 1.2, dash: '6 4', layer: L.TERRA }));
  }

  /* 2. zone funzionali: ciascuna con il suo colore */
  for (const z of project.zones || []) {
    const k = zoneKind(z.kind);
    items.push(face(z.points.map((p) => P(p.x, p.y, 0.01)), k.color, { opacity: 0.22, stroke: k.color, width: 1.4, dash: '7 5', layer: L.ZONE }));
    if (cam.labels) {
      const c = G.polygonCentroid(z.points);
      items.push(text(P(c.x, c.y, 0.02), z.name, { fill: shade(k.color, 0.8), size: 12.5, bias: 0.3 }));
    }
  }

  /* 3. vie di fuga: grigie, fuori gara */
  for (const r of project.runoffs || []) {
    const bk = bakeRunoff(r);
    if (!bk.elements.length) continue;
    const ep = edgePaths(bk);
    items.push(face([...ep.left, ...ep.right.slice().reverse()].map((p) => P(p.x, p.y, 0.02)), '#9aa6b4', { opacity: 0.55, layer: L.FUGA }));
    items.push(line(ep.left.map((p) => P(p.x, p.y, 0.03)), '#6b7886', { width: 1.2, dash: '7 5', layer: L.FUGA }));
    items.push(line(ep.right.map((p) => P(p.x, p.y, 0.03)), '#6b7886', { width: 1.2, dash: '7 5', layer: L.FUGA }));
    if (cam.labels) {
      const f = frameAt(bk, bk.totalLength / 2);
      items.push(text(P(f.point.x, f.point.y, 0.05), r.name, { fill: '#55626f', size: 11.5 }));
    }
  }

  /* 4. carreggiata di gara */
  if (baked.elements.length) {
    const { left, right } = edgePaths(baked);
    items.push(face([...left, ...right.slice().reverse()].map((p) => P(p.x, p.y, 0.04)), '#dfe7f1', { layer: L.PISTA }));
    // bordi colorati secondo la verifica, così i punti critici si vedono
    baked.elements.forEach((el, ei) => {
      const lvl = (analysis.status[el.id] && analysis.status[el.id].level) || 'ok';
      const col = lvl === 'bad' ? '#d64545' : lvl === 'warn' ? '#b7791f' : '#0f8a4d';
      const l = left.filter((p) => p.ei === ei), r = right.filter((p) => p.ei === ei);
      if (l.length > 1) items.push(line(l.map((p) => P(p.x, p.y, 0.06)), col, { width: 2, layer: L.SEGNI }));
      if (r.length > 1) items.push(line(r.map((p) => P(p.x, p.y, 0.06)), col, { width: 2, layer: L.SEGNI }));
    });
  }

  /* 5. griglia di partenza o rampa di partenza */
  const gate = startGateGeometry(project, baked);
  if (gate) {
    for (const bx of gate.boxes) {
      items.push(face(bx.corners.map((p) => P(p.x, p.y, 0.05)), '#f2e2a8', { stroke: '#8a7330', width: 0.8, layer: L.PARTENZA }));
      if (cam.labels) items.push(text(P(bx.center.x, bx.center.y, 0.07), String(bx.lane), { fill: '#6b5a20', size: 11.5 }));
    }
    const a = gate.startLine[0], b = gate.startLine[1];
    items.push(...prism(P, [a, b, { x: b.x - 0.25, y: b.y }, { x: a.x - 0.25, y: a.y }], 0.02, 0.02, '#1a1f26'));
    if (cam.labels) {
      const c = gate.center;
      items.push(text(P(c.x, c.y, 0.3), 'PARTENZA', { fill: '#6b5a20', size: 12.5, weight: 700 }));
    }
  }
  const ramp = startRampGeometry(project, baked);
  if (ramp) {
    items.push(...prism(P, ramp.corners, 0.05, ramp.struct.height, GRUPPO.rampe,
      cam.labels ? { txt: ramp.struct.name } : null));
  }

  /* 6. strutture: volumi colorati per gruppo */
  const strutture = [];
  for (const st of project.structures || []) {
    const fp = footprint(st, baked);
    const lib = libraryItem(st.key) || {};
    const gruppo = st.group || lib.group || 'altro';
    const col = GRUPPO[gruppo] || GRUPPO.altro;
    const h = Math.max(0.05, +st.height || 0.1);
    const bad = (analysis.status[st.id] || {}).level === 'bad';
    const colore = bad ? '#d64545' : col;
    const etichetta = cam.labels ? { txt: st.name } : null;
    if (gruppo === 'rampe' || /rampa|salita/i.test(st.key || '')) {
      // rampa: sale dal lato d'ingresso a quello d'uscita
      strutture.push(...prism(P, fp.corners, 0.05, h, colore, etichetta));
    } else if (h <= 0.12) {
      // gimkane e birilli: pedana bassa con i coni
      strutture.push(face(fp.corners.map((p) => P(p.x, p.y, 0.05)), colore, { opacity: 0.5, stroke: colore, width: 1 }));
      const c = fp.frame.center, d = G.dirOf(fp.frame.heading), nn = G.leftOf(fp.frame.heading);
      const nCon = Math.max(2, Math.round(st.length / 2));
      for (let i = 0; i < nCon; i++) {
        const t = (i + 0.5) / nCon - 0.5;
        const lato = i % 2 ? 0.25 : -0.25;
        const p = G.add(G.add(c, G.mul(d, t * st.length)), G.mul(nn, lato * st.width));
        const base = [
          { x: p.x - 0.18, y: p.y - 0.18 }, { x: p.x + 0.18, y: p.y - 0.18 },
          { x: p.x + 0.18, y: p.y + 0.18 }, { x: p.x - 0.18, y: p.y + 0.18 },
        ];
        strutture.push(...prism(P, base, 0.35, 0.35, '#e06a2b'));
      }
      if (cam.labels) strutture.push(text(P(c.x, c.y, 0.5), st.name, { fill: shade(colore, 0.8), size: 11.5 }));
    } else {
      strutture.push(...prism(P, fp.corners, h, h, colore, etichetta));
    }
  }
  items.push(...strutture);

  /* 7. linea di arrivo a scacchi */
  if (baked.elements.length) {
    const sts = analysis.stats;
    const band = finishBandCells(baked, Math.min(sts.finishStation || baked.totalLength, baked.totalLength));
    for (const c of band.cells) {
      items.push(face(c.corners.map((p) => P(p.x, p.y, 0.07)), c.dark ? '#15181c' : '#ffffff', { layer: L.PARTENZA }));
    }
    const f = band.frame;
    if (cam.labels) {
      const p = G.add(f.point, G.mul(G.leftOf(f.heading), -(f.width / 2 + 1.6)));
      items.push(text(P(p.x, p.y, 0.3), 'ARRIVO', { fill: '#15181c', size: 12.5, weight: 700 }));
    }
  }

  /* 8. rosa dei venti: senza riferimenti ci si perde girando */
  const b = G.polygonBounds(apts.length >= 3 ? apts : [G.vec(0, 0), G.vec(10, 10)]);
  const nx = b.maxX + 4, ny = b.maxY + 4;
  items.push(line([P(nx, ny - 3, 0), P(nx, ny + 3, 0)], '#5b6b7c', { width: 1.6, layer: L.SEGNI }));
  items.push(text(P(nx, ny + 4.4, 0), 'N', { fill: '#5b6b7c', size: 13.5, weight: 700 }));

  /* ------------------------------------------------ disegno ordinato */
  items.sort((a, b2) => (a.layer - b2.layer) || (a.d - b2.d));
  // le scritte si disegnano dalla più vicina alla più lontana e quelle che
  // finirebbero sopra a una già messa si saltano
  const prese = [];
  const libero = (p, txt, size) => {
    const w = Math.max(16, String(txt).length * size * 0.56), h = size * 1.25;
    const r = { x: p.x - w / 2 - 2, y: p.y - h / 2 - 2, w: w + 4, h: h + 4 };
    if (r.x < -40 || r.y < -20 || r.x > W + 40 || r.y > H + 20) return false;
    for (const q of prese) {
      if (r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y) return false;
    }
    prese.push(r);
    return true;
  };
  const scritte = items.filter((i) => i.kind === 'text').sort((a, b2) => b2.d - a.d);
  const ok = new Set();
  for (const t of scritte) if (libero(t.p, t.txt, t.size)) ok.add(t);

  let out = '<g class="scene3d">';
  for (const it of items) {
    if (it.kind === 'text') {
      if (!ok.has(it)) continue;
      out += `<text class="l3" x="${it.p.x.toFixed(1)}" y="${it.p.y.toFixed(1)}" text-anchor="middle"`
        + ` style="fill:${it.fill};font-size:${it.size}px;font-weight:${it.weight}"`
        + `${it.halo ? ' data-halo="1"' : ''}>${esc(it.txt)}</text>`;
      continue;
    }
    const d = it.pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('')
      + (it.kind === 'face' ? 'Z' : '');
    const st = [];
    st.push(`fill:${it.fill || 'none'}`);
    if (it.opacity !== 1) st.push(`fill-opacity:${it.opacity}`);
    if (it.stroke) st.push(`stroke:${it.stroke};stroke-width:${it.width}`);
    if (it.dash) st.push(`stroke-dasharray:${it.dash}`);
    out += `<path d="${d}" style="${st.join(';')}"/>`;
  }
  return out + '</g>';
}

/** inquadratura iniziale: tutto il campo dentro allo schermo */
export function fitCam(project, W, H, cam) {
  const pts = [...project.area.points];
  for (const z of project.zones || []) pts.push(...z.points);
  const b = G.polygonBounds(pts.length >= 3 ? pts : [G.vec(0, 0), G.vec(40, 40)]);
  const span = Math.max(b.w, b.h * 1.6, 10);
  return {
    ...cam,
    cx: (b.minX + b.maxX) / 2,
    cy: (b.minY + b.maxY) / 2,
    zoom: G.clamp(Math.min(W, H * 1.35) / span * 0.78, 1.5, 60),
  };
}
