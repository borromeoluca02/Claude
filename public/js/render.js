/* render.js — disegno 2D del progetto in SVG (coordinate in metri → pixel).
   Tutto il disegno avviene in spazio schermo: le etichette restano quindi
   sempre leggibili e non vengono specchiate dall'asse Y rivolto in alto. */

import * as G from './geometry.js';
import { edgePaths, centerPaths, frameAt, footprint, startGateGeometry, startRampGeometry, finishBandCells, bakeRunoff } from './track.js';
import { zoneKind } from './model.js';
import { tileLayer } from './basemap.js';

const { leftOf, dirOf, add, mul, sub } = G;

/* -------------------------------------------------------------- formati */

export const fmt = (v, d = 2) => {
  const s = (Math.abs(v) < 0.005 ? 0 : v).toFixed(d).replace(/\.?0+$/, (m) => (d ? m.replace(/0+$/, '').replace(/\.$/, '') : m));
  return s.replace('.', ',');
};
export const fmtM = (v, d = 2) => fmt(v, d) + ' m';
const esc = (s) => String(s == null ? '' : s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

/* ---------------------------------------------------------------- vista */

export function makeView(scale = 10, cx = 0, cy = 0) { return { scale, cx, cy }; }

/**
 * Inquadra l'area lasciando libero lo spazio occupato dalla barra strumenti a
 * sinistra e dalla barra di stato in basso: così il disegno non finisce mai
 * sotto ai comandi.
 */
export function fitView(project, W, H, pad = 60) {
  const base = Math.min(pad, Math.max(16, Math.min(W, H) * 0.06));
  const ins = {
    left: Math.min(W * 0.22, base + (W > 520 ? 58 : 46)),
    right: base,
    top: base,
    bottom: base + (H > 420 ? 34 : 18),
  };
  const pts = [...project.area.points];
  const b = G.polygonBounds(pts.length >= 3 ? pts : [G.vec(0, 0), G.vec(50, 50)]);
  const availW = Math.max(60, W - ins.left - ins.right);
  const availH = Math.max(60, H - ins.top - ins.bottom);
  const scale = G.clamp(Math.min(availW / Math.max(1, b.w), availH / Math.max(1, b.h)), 0.5, 200);
  // il centro dell'area va al centro dello spazio utile, non a quello del foglio
  const cx = (b.minX + b.maxX) / 2 - ((ins.left - ins.right) / 2) / scale;
  const cy = (b.minY + b.maxY) / 2 - ((ins.bottom - ins.top) / 2) / scale;
  return { scale, cx, cy };
}

export function toScreen(view, W, H, p) {
  return { x: (p.x - view.cx) * view.scale + W / 2, y: H / 2 - (p.y - view.cy) * view.scale };
}
export function toWorld(view, W, H, p) {
  return { x: (p.x - W / 2) / view.scale + view.cx, y: (H / 2 - p.y) / view.scale + view.cy };
}

/* --------------------------------------------------------------- helper */

function pathOf(S, pts, close = false) {
  if (!pts.length) return '';
  let d = `M${S(pts[0]).x.toFixed(1)},${S(pts[0]).y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const q = S(pts[i]);
    d += `L${q.x.toFixed(1)},${q.y.toFixed(1)}`;
  }
  return d + (close ? 'Z' : '');
}

function label(x, y, text, cls = '', angle = 0, extra = '', color = null) {
  const t = angle ? ` transform="rotate(${angle.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})"` : '';
  const col = color ? ` style="fill:${esc(color)}"` : '';
  return `<text class="lbl ${cls}" x="${x.toFixed(1)}" y="${y.toFixed(1)}"${t}${extra}${col}>${esc(text)}</text>`;
}

/** angolo schermo (gradi) di una direzione world, tenuto leggibile */
function screenAngle(headingRad) {
  let a = -headingRad * G.RAD;
  while (a > 90) a -= 180;
  while (a < -90) a += 180;
  return a;
}

/* ---------------------------------------------------------- disegno main */

/* rettangoli già occupati da etichette importanti (partenza, arrivo…):
   le quote di dettaglio che vi finiscono dentro non si disegnano, così non
   si sovrappongono. Si azzera a ogni disegno. */
let reserved = [];
/** ingombro approssimato di un'etichetta centrata in (x,y) e ruotata di `ang` */
function labelRect(x, y, text, ang = 0, chw = 7.4, lh = 17) {
  const w = Math.max(18, String(text).length * chw);
  // ingombro reale del testo ruotato: in diagonale occupa più spazio di
  // quanto farebbe pensare la sola larghezza
  const a = ang * Math.PI / 180;
  const ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
  const W = w * ca + lh * sa, H = w * sa + lh * ca;
  return { x: x - W / 2 - 2, y: y - H / 2 - 2, w: W + 4, h: H + 4 };
}
const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const reserve = (x, y, text, ang = 0) => { reserved.push(labelRect(x, y, text, ang)); };
const isReserved = (rect) => reserved.some((b) => overlap(rect, b));

export function render(state) {
  reserved = [];
  const { project, analysis, view, W, H } = state;
  const S = (p) => toScreen(view, W, H, p);
  const k = view.scale;
  const out = [];
  const quota = state.mode === 'quota';
  const showLabels = state.showLabels !== false;
  const detail = k > 6;   // sotto questa scala le quote di dettaglio sono illeggibili

  out.push(basemapLayer(state));
  out.push(grid(state, S));
  out.push(area(state, S));
  out.push(zones(state, S));
  out.push(runoffs(state, S));
  out.push(corridor(state, S));
  out.push(startZone(state, S));
  out.push(structures(state, S));
  out.push(ghost(state, S));
  out.push(connectHint(state, S));
  if (showLabels && !quota) out.push(trackLabels(state, S, detail));
  if (quota) out.push(quotaLabels(state, S));
  if (!quota) out.push(handles(state, S));
  out.push(measureOverlay(state, S));
  out.push(scaleBar(state));
  return out.join('');
}

/* griglia metrica */
/* sfondo fotografico: tessere ruotate attorno all'origine del disegno */
function basemapLayer(state) {
  const bm = state.project.basemap;
  if (!bm || !bm.on) return '';
  const L = tileLayer(bm, state.view, state.W, state.H, {
    apiKey: state.mapsKey, customUrl: bm.customUrl, maxTiles: 300, onUpdate: state.onMapUpdate,
  });
  if (!L || !L.tiles.length) return '';
  const a = toScreen(state.view, state.W, state.H, { x: 0, y: 0 });
  // molto oltre il dettaglio delle foto l'interpolazione impasta tutto:
  // meglio il pixel netto, che almeno tiene i riferimenti al loro posto
  const ingrandimento = L.mpp * state.view.scale;
  const cls = 'basemap' + (ingrandimento > 6 ? ' sgranata' : '');
  // la rotazione del disegno (y in su) è oraria sullo schermo: segno invertito
  let s = `<g class="${cls}" opacity="${(bm.opacity || 0.9).toFixed(2)}" transform="rotate(${(-L.rotation).toFixed(3)} ${a.x.toFixed(1)} ${a.y.toFixed(1)})">`;
  for (const t of L.tiles) {
    s += `<image href="${esc(t.url)}" xlink:href="${esc(t.url)}" crossorigin="anonymous" preserveAspectRatio="none" data-z="${L.zoom}"`
      + ` x="${t.x.toFixed(2)}" y="${t.y.toFixed(2)}" width="${t.w.toFixed(2)}" height="${t.h.toFixed(2)}"/>`;
  }
  return s + '</g>';
}

/** credito dell'immagine: va mostrato quando lo sfondo è acceso */
export function basemapCredit(state) {
  const bm = state.project && state.project.basemap;
  if (!bm || !bm.on) return '';
  const L = tileLayer(bm, state.view, state.W, state.H, { apiKey: state.mapsKey, customUrl: bm.customUrl, maxTiles: 300, probe: false });
  return L ? L.credit : '';
}

function grid(state, S) {
  const { view, W, H } = state;
  const k = view.scale;
  const step = k >= 14 ? 1 : k >= 7 ? 2 : k >= 3 ? 5 : k >= 1.2 ? 10 : 25;
  const tl = toWorld(view, W, H, { x: 0, y: 0 });
  const br = toWorld(view, W, H, { x: W, y: H });
  const x0 = Math.floor(tl.x / step) * step, x1 = Math.ceil(br.x / step) * step;
  const y0 = Math.floor(br.y / step) * step, y1 = Math.ceil(tl.y / step) * step;
  if ((x1 - x0) / step > 400 || (y1 - y0) / step > 400) return '';
  const onMap = state.project.basemap && state.project.basemap.on;
  let s = `<g class="grid${onMap ? ' overMap' : ''}">`;
  for (let x = x0; x <= x1; x += step) {
    const a = S({ x, y: y0 }), b = S({ x, y: y1 });
    const major = Math.abs(x % (step * 5)) < 1e-6;
    s += `<line class="${major ? 'g5' : 'g1'}" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
  }
  for (let y = y0; y <= y1; y += step) {
    const a = S({ x: x0, y }), b = S({ x: x1, y });
    const major = Math.abs(y % (step * 5)) < 1e-6;
    s += `<line class="${major ? 'g5' : 'g1'}" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
  }
  return s + '</g>';
}

/* area di lavoro + quote dei lati */
function area(state, S) {
  const { project, view, mode } = state;
  const pts = project.area.points;
  if (pts.length < 3) return '';
  const overMap = state.project.basemap && state.project.basemap.on;
  let s = `<g class="area"><path class="areaFill${overMap ? ' seeThrough' : ''}" d="${pathOf(S, pts, true)}"/>`;
  // quote dei lati
  if (view.scale > 3) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const m = G.lerpP(a, b, 0.5);
      const dir = G.norm(sub(b, a));
      const nrm = { x: -dir.y, y: dir.x };
      const c = G.polygonCentroid(pts);
      const outward = G.dot(sub(m, c), nrm) > 0 ? 1 : -1;
      const p = S(add(m, mul(nrm, outward * 1.1)));
      const adTxt = fmtM(G.dist(a, b), 2), adAng = screenAngle(Math.atan2(dir.y, dir.x));
      s += label(p.x, p.y, adTxt, 'areaDim', adAng, ' text-anchor="middle"');
      reserve(p.x, p.y, adTxt, adAng);
    }
  }
  if (mode === 'area') {
    pts.forEach((p, i) => {
      const q = S(p);
      s += `<circle class="vtx" data-pick="vertex" data-index="${i}" cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" r="9"/>`;
      s += label(q.x + 12, q.y - 10, `V${i + 1} (${fmt(p.x, 1)}; ${fmt(p.y, 1)})`, 'vtxLbl');
    });
  }
  return s + '</g>';
}

/* zone funzionali: atleti, giudici, pubblico... possono uscire dall'area */
function zones(state, S) {
  const list = state.project.zones || [];
  if (!list.length) return '';
  const { selection, view } = state;
  let s = '<g class="zones">';
  for (const z of list) {
    const k = zoneKind(z.kind);
    const sel = selection && selection.kind === 'zone' && selection.id === z.id;
    s += `<path class="zone${sel ? ' sel' : ''}" data-pick="zone" data-id="${z.id}" style="--zc:${k.color}"`
      + ` d="${pathOf(S, z.points, true)}"/>`;
    const c = S(G.polygonCentroid(z.points));
    if (view.scale > 2.5) {
      s += label(c.x, c.y + 4, z.name, 'zoneLbl', 0, ' text-anchor="middle"', k.color);
      reserve(c.x, c.y + 4, z.name, 0);
    }
    if (sel) z.points.forEach((p, i) => {
      const q = S(p);
      s += `<circle class="zvtx" data-pick="zonevtx" data-id="${z.id}" data-index="${i}" cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" r="7"/>`;
    });
  }
  return s + '</g>';
}

/* vie di fuga: pezzi di pista fuori dal tracciato di gara */
function runoffs(state, S) {
  const list = state.project.runoffs || [];
  if (!list.length) return '';
  const { selection, view } = state;
  let s = '<g class="runoffs">';
  for (const r of list) {
    const bk = bakeRunoff(r);
    if (!bk.elements.length) continue;
    const { left, right } = edgePaths(bk);
    const sel = selection && selection.kind === 'runoff' && selection.id === r.id;
    s += `<path class="runoff${sel ? ' sel' : ''}" data-pick="runoff" data-id="${r.id}"`
      + ` d="${pathOf(S, [...left, ...right.slice().reverse()], true)}"/>`;
    s += `<path class="runoffEdge" d="${pathOf(S, left)}"/>`;
    s += `<path class="runoffEdge" d="${pathOf(S, right)}"/>`;
    if (view.scale > 3) {
      const f = frameAt(bk, bk.totalLength / 2);
      const p = S(f.point);
      const txt = `${r.name} · ${fmtM(bk.totalLength, 1)}`;
      if (!isReserved(labelRect(p.x, p.y, txt, 0))) {
        s += label(p.x, p.y + 4, txt, 'runoffLbl', 0, ' text-anchor="middle"');
        reserve(p.x, p.y + 4, txt, 0);
      }
    }
    if (sel) {
      const q = S(bk.endPoint);
      s += `<circle class="h roEnd" data-pick="runoffend" data-id="${r.id}" cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" r="6"/>`;
    }
  }
  return s + '</g>';
}

/* corridoio di gara */
function corridor(state, S) {
  const { project, analysis, view, selection } = state;
  const baked = analysis.baked;
  if (!baked.elements.length) return '';
  const { left, right } = edgePaths(baked);
  const band = [...left, ...right.slice().reverse()];
  let s = '<g class="corridor">';
  s += `<path class="lane${state.project.basemap && state.project.basemap.on ? ' seeThrough' : ''}" data-pick="lane" d="${pathOf(S, band, true)}"/>`;
  // ogni tratto ha la sua superficie sensibile: si seleziona cliccando dentro,
  // non solo sul bordo
  baked.elements.forEach((el, ei) => {
    const l = left.filter((p) => p.ei === ei);
    const rg = right.filter((p) => p.ei === ei);
    if (l.length < 2) return;
    s += `<path class="laneHit" data-pick="element" data-id="${el.id}" d="${pathOf(S, [...l, ...rg.slice().reverse()], true)}"/>`;
  });

  // tratti fuori area evidenziati
  for (const run of analysis.outside || []) {
    const seg = [];
    for (let t = run.from; t <= run.to; t += 0.4) {
      const f = frameAt(baked, t); seg.push(f.point);
    }
    if (seg.length > 1) s += `<path class="laneOut" d="${pathOf(S, seg)}"/>`;
  }

  // bordi, un path per elemento così da colorarli secondo lo stato
  const lastOf = (arr, ei) => { let q = null; for (const p of arr) if (p.ei === ei) q = p; return q; };
  const firstOf = (arr, ei) => arr.find((p) => p.ei === ei) || null;
  baked.elements.forEach((el, ei) => {
    const lvl = (analysis.status[el.id] && analysis.status[el.id].level) || 'ok';
    const l = left.filter((p) => p.ei === ei);
    const r = right.filter((p) => p.ei === ei);
    const selCls = selection && selection.kind === 'element' && selection.id === el.id ? ' sel' : '';
    s += `<path class="edge ${lvl}${selCls}" data-pick="element" data-id="${el.id}" d="${pathOf(S, l)}"/>`;
    s += `<path class="edge ${lvl}${selCls}" data-pick="element" data-id="${el.id}" d="${pathOf(S, r)}"/>`;
    // allargamento netto fra un tratto e il successivo: il gradino si chiude
    // con un segmento, altrimenti il bordo sembrerebbe interrotto
    const next = baked.elements[ei + 1];
    if (!next) return;
    for (const arr of [left, right]) {
      const a = lastOf(arr, ei), b = firstOf(arr, ei + 1);
      if (!a || !b) continue;
      if (G.dist(a, b) < 0.02) continue;
      s += `<path class="edge ${lvl} step" d="${pathOf(S, [a, b])}"/>`;
    }
  });

  // mezzeria della carreggiata: con i lati diversi non coincide con l'asse di
  // costruzione, e la linea tratteggiata deve seguire il centro vero
  if (state.mode !== 'quota') s += `<path class="axis" d="${pathOf(S, centerPaths(baked))}"/>`;
  // linea d'arrivo, posata dove finisce la gara
  if (baked.elements.length) s += finishBand(state, S);
  // rientro già fatto: si segna il punto in cui il giro si richiude
  const sts = analysis.stats;
  if (sts.joined && sts.rejoinAt !== null && sts.rejoinAt > 0.5 && view.scale > 3) {
    const f = frameAt(baked, sts.rejoinAt);
    const n = leftOf(f.heading);
    const a = S(add(f.point, mul(n, f.width / 2)));
    const b = S(sub(f.point, mul(n, f.width / 2)));
    s += `<line class="rejoin" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
    const p = S(add(f.point, mul(n, -(f.width / 2 + 1.4))));
    s += label(p.x, p.y, 'RIENTRO', 'rejoinLbl', screenAngle(f.heading), ' text-anchor="middle"');
  }
  return s + '</g>';
}

/** testo dello sviluppo di gara: passaggi interi + la parte dell'ultimo */
export function raceSummary(s) {
  if (s.laps > 1) {
    // il secondo passaggio parte dal rientro, non per forza dalla partenza
    const secondo = Math.max(0, s.finishStation - (s.rejoinAt || 0));
    const whole = s.laps === 2 ? fmtM(s.totalLength, 2) : `${fmtM(s.totalLength, 2)} × ${s.laps - 1}`;
    return `${s.laps} passaggi · ${whole} + ${fmtM(secondo, 2)} = ${fmtM(s.raceLength, 2)}`;
  }
  return s.finishAt !== null
    ? `Gara ${fmtM(s.raceLength, 2)} · giro ${fmtM(s.totalLength, 2)}`
    : `Sviluppo asse ${fmtM(s.totalLength, 2)}`;
}

/* linea di arrivo a scacchi, sulla progressiva dove finisce la gara */
function finishBand(state, S) {
  const { analysis, view } = state;
  const baked = analysis.baked;
  const sts = analysis.stats;
  const fs = Math.min(sts.finishStation != null ? sts.finishStation : baked.totalLength, baked.totalLength);
  const band = finishBandCells(baked, fs);
  const poly = (pts) => pts.map(S).map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('') + 'Z';
  let s = '<g class="finishBand">';
  for (const c of band.cells) s += `<path class="fq ${c.dark ? 'dark' : 'light'}" d="${poly(c.corners)}"/>`;
  s += `<path class="finishEdge" d="${poly(band.outline)}"/>`;
  if (view.scale > 3) {
    const f = band.frame;
    const p = S(add(f.point, mul(leftOf(f.heading), -(f.width / 2 + 2.2))));
    const ftxt = sts.laps > 1 ? `ARRIVO · ${sts.laps}° passaggio` : 'ARRIVO';
    s += label(p.x, p.y, ftxt, 'finishLbl', screenAngle(f.heading), ' text-anchor="middle"');
    reserve(p.x, p.y, ftxt, screenAngle(f.heading));
  }
  return s + '</g>';
}

/* quote della modalità quota: solo i raggi delle curve */
function quotaLabels(state, S) {
  const { analysis, view } = state;
  const baked = analysis.baked;
  if (!baked.elements.length || view.scale < 2.5) return '';
  let s = '<g class="quotaLbl">';
  for (const el of baked.elements) {
    if (el.type !== 'arc') continue;
    const f = frameAt(baked, (el.startStation + el.endStation) / 2);
    const nn = leftOf(f.heading);
    const p = S(add(f.point, mul(nn, f.width / 2 + 1.4)));
    const lvl = (analysis.status[el.id] && analysis.status[el.id].level) || 'ok';
    s += label(p.x, p.y, `R ${fmt(el.radius, 2)}`, `elLbl ${lvl}`, screenAngle(f.heading), ' text-anchor="middle"');
  }
  return s + '</g>';
}

/**
 * Pulsante «Connetti»: compare quando la fine del tracciato passa vicino a un
 * punto della pista. Un clic costruisce il raccordo e chiude il giro, anche
 * se il rientro non è in partenza.
 */
function connectHint(state, S) {
  const { analysis, view, mode } = state;
  if (mode === 'quota' || mode === 'area' || mode === 'map') return '';
  const c = analysis.stats.connect;
  if (!c || view.scale < 2) return '';
  const baked = analysis.baked;
  const a = S(baked.endPoint), b = S(c.point);
  let s = '<g class="connectHint">';
  s += `<line class="cGuide" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
  s += `<circle class="cDot" cx="${b.x.toFixed(1)}" cy="${b.y.toFixed(1)}" r="5"/>`;
  // il pulsante sta a metà strada: fra le posizioni libere si prende la prima
  const w = 124, h = 32;
  const cx0 = (a.x + b.x) / 2, cy0 = (a.y + b.y) / 2;
  let mx = cx0, my = cy0 - 30;
  for (const [ox, oy] of [[0, -30], [0, 34], [-(w / 2 + 24), 0], [w / 2 + 24, 0], [0, -62], [0, 66]]) {
    const q = { x: cx0 + ox - w / 2 - 4, y: cy0 + oy - h / 2 - 4, w: w + 8, h: h + 8 };
    if (q.x > 6 && q.y > 6 && q.x + q.w < state.W - 6 && q.y + q.h < state.H - 50 && !isReserved(q)) {
      mx = cx0 + ox; my = cy0 + oy; break;
    }
  }
  s += `<g class="cBtn" data-act="track.connectHere" data-pick="ui" role="button" tabindex="0">`;
  s += `<rect x="${(mx - w / 2).toFixed(1)}" y="${(my - h / 2).toFixed(1)}" width="${w}" height="${h}" rx="16"/>`;
  s += label(mx, my + 5, `Connetti · ${fmtM(c.dist, 1)}`, 'cBtnTxt', 0, ' text-anchor="middle"');
  reserved.push({ x: mx - w / 2 - 4, y: my - h / 2 - 4, w: w + 8, h: h + 8 });
  s += '</g></g>';
  return s;
}

/* lettura delle misure in modalità quota */
function measureOverlay(state, S) {
  const m = state.measure;
  if (!m || !m.at) return '';
  const baked = state.analysis.baked;
  let s = '<g class="measure">';
  const here = S(m.at.point);

  // crocetta sul punto misurato
  s += `<line class="mCross" x1="${(here.x - 7).toFixed(1)}" y1="${here.y.toFixed(1)}" x2="${(here.x + 7).toFixed(1)}" y2="${here.y.toFixed(1)}"/>`;
  s += `<line class="mCross" x1="${here.x.toFixed(1)}" y1="${(here.y - 7).toFixed(1)}" x2="${here.x.toFixed(1)}" y2="${(here.y + 7).toFixed(1)}"/>`;

  const rows = [];
  const num = (v) => fmtM(v, 2);
  if (m.from) {
    // segmento fra i due punti: è la misura principale
    const a = S(m.from.point);
    s += `<line class="mLine" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${here.x.toFixed(1)}" y2="${here.y.toFixed(1)}"/>`;
    s += `<circle class="mDot" cx="${a.x.toFixed(1)}" cy="${a.y.toFixed(1)}" r="4"/>`;
    rows.push(['in linea d\'aria', num(G.dist(m.from.point, m.at.point))]);
    // se entrambi i punti sono in carreggiata vale anche la misura sull'asse
    if (m.from.onTrack && m.at.onTrack && baked.elements.length) {
      const s0 = Math.min(m.from.station, m.at.station), s1 = Math.max(m.from.station, m.at.station);
      const seg = baked.samples.filter((q) => q.s >= s0 - 1e-6 && q.s <= s1 + 1e-6);
      if (seg.length > 1) s += `<path class="mPath" d="${pathOf(S, seg)}"/>`;
      rows.push(['lungo la pista', num(s1 - s0)]);
      rows.push(['progressive', `${fmt(s0, 1)} → ${fmt(s1, 1)} m`]);
    } else {
      const dx = Math.abs(m.at.point.x - m.from.point.x), dy = Math.abs(m.at.point.y - m.from.point.y);
      rows.push(['in orizzontale', num(dx)]);
      rows.push(['in verticale', num(dy)]);
    }
  } else if (m.at.onTrack) {
    rows.push(['progressiva', num(m.at.station)]);
    rows.push(['corsia qui', num(m.at.width)]);
    if (m.at.toEdge != null) rows.push(['dal bordo pista', num(m.at.toEdge)]);
    if (m.at.toArea != null) rows.push([m.at.inArea ? 'dal bordo area' : 'fuori area, dal bordo', num(m.at.toArea)]);
    const fin = (state.analysis.stats.finishStation || baked.totalLength) - m.at.station;
    rows.push(['manca all\'arrivo', num(Math.max(0, fin))]);
  } else {
    if (m.at.toEdge != null) rows.push(['dal bordo pista', num(m.at.toEdge)]);
    if (m.at.axisDist != null) rows.push(['dall\'asse pista', num(m.at.axisDist)]);
    if (m.at.toArea != null) rows.push([m.at.inArea ? 'dal bordo area' : 'fuori area, dal bordo', num(m.at.toArea)]);
  }

  // quando c'è un punto fissato, il bordo più vicino si vede anche a schermo
  if (!m.from && !m.at.onTrack && m.at.axisPoint && m.at.axisDist != null && m.at.axisDist < 60) {
    const ap = S(m.at.axisPoint);
    s += `<line class="mHair" x1="${ap.x.toFixed(1)}" y1="${ap.y.toFixed(1)}" x2="${here.x.toFixed(1)}" y2="${here.y.toFixed(1)}"/>`;
  }

  const bw = 204, bh = 18 + rows.length * 15 + (m.from ? 0 : 15);
  let bx = here.x + 14, by = here.y - bh - 10;
  if (bx + bw > state.W - 8) bx = here.x - bw - 14;
  if (by < 8) by = here.y + 14;
  s += `<rect class="mBox" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="${bh}" rx="7"/>`;
  rows.forEach(([k, v], i) => {
    s += label(bx + 10, by + 18 + i * 15, k, 'mKey');
    s += label(bx + bw - 10, by + 18 + i * 15, v, 'mVal', 0, ' text-anchor="end"');
  });
  if (!m.from) s += label(bx + 10, by + 18 + rows.length * 15, 'clicca per fissare il primo punto', 'mHint');
  return s + '</g>';
}

/* griglia di partenza (roller) o rampa di partenza (skate) */
function startZone(state, S) {
  const { project, analysis, view } = state;
  const baked = analysis.baked;
  let s = '<g class="start">';
  const gate = startGateGeometry(project, baked);
  if (gate) {
    const lvl = (analysis.status['__gate'] && analysis.status['__gate'].level) || 'ok';
    for (const b of gate.boxes) {
      s += `<path class="startBox ${lvl}" data-pick="gate" d="${pathOf(S, b.corners, true)}"/>`;
      if (view.scale > 7) {
        const c = S(b.center);
        s += label(c.x, c.y + 4, String(b.lane), 'boxNum', 0, ' text-anchor="middle"');
      }
    }
    for (const line of gate.laneLines) {
      s += `<path class="laneLine" d="${pathOf(S, line)}"/>`;
    }
    const a = S(gate.startLine[0]), b = S(gate.startLine[1]);
    s += `<line class="startLine" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
    if (view.scale > 5) {
      const ang0 = screenAngle(baked.startHeading);
      const up = S(add(gate.center, mul(leftOf(baked.startHeading), gate.totalWidth / 2 + 2.3)));
      // la barra degli strumenti copre la sinistra: l'etichetta resta visibile
      up.x = Math.max(up.x, 86);
      const gateTxt = view.scale > 9
        ? `PARTENZA · ${gate.lanes} box ${fmt(gate.depth, 2)} × ${fmt(gate.laneWidth, 2)} m = fronte ${fmtM(gate.totalWidth, 2)}`
        : `PARTENZA · fronte ${fmtM(gate.totalWidth, 2)}`;
      s += label(up.x, up.y, gateTxt, 'startLbl', ang0, ' text-anchor="middle"');
      reserve(up.x, up.y, gateTxt, ang0);
      const runS = Math.min(gate.runout, baked.totalLength);
      const fr = frameAt(baked, runS / 2);
      const run = S(add(fr.point, mul(leftOf(fr.heading), -(gate.totalWidth / 2 + 1.5))));
      run.x = Math.max(run.x, 86);
      const runTxt = `corsie guidate ${fmtM(gate.runout, 2)}`;
      s += label(run.x, run.y, runTxt, 'startLbl dim', screenAngle(fr.heading), ' text-anchor="middle"');
      reserve(run.x, run.y, runTxt, screenAngle(fr.heading));
    }
  }
  const ramp = startRampGeometry(project, baked);
  if (ramp) {
    const lvl = (analysis.status['__startramp'] && analysis.status['__startramp'].level) || 'ok';
    s += `<path class="struct ${lvl} startRamp" data-pick="startramp" d="${pathOf(S, ramp.corners, true)}"/>`;
    s += structureText(state, S, ramp.struct, ramp, null);
  }
  return s + '</g>';
}

/* strutture viste dall'alto */
function structures(state, S) {
  const { project, analysis, selection, view } = state;
  const baked = analysis.baked;
  let s = '<g class="structs">';
  for (const st of project.structures) {
    const fp = footprint(st, baked);
    const info = analysis.status[st.id] || { level: 'ok' };
    const sel = selection && selection.kind === 'structure' && selection.id === st.id;
    s += `<path class="struct ${info.level}${sel ? ' sel' : ''}" data-pick="structure" data-id="${st.id}" d="${pathOf(S, fp.corners, true)}"/>`;
    // freccia del senso di marcia
    if (view.scale > 6 && state.mode !== 'quota') {
      const c = fp.frame.center, d = dirOf(fp.frame.heading);
      const a1 = S(add(c, mul(d, st.length / 2 - 0.35)));
      const a2 = S(add(c, mul(d, st.length / 2 - 1.1)));
      s += `<line class="arrow" x1="${a2.x.toFixed(1)}" y1="${a2.y.toFixed(1)}" x2="${a1.x.toFixed(1)}" y2="${a1.y.toFixed(1)}"/>`;
    }
    s += structureText(state, S, st, fp, info);
  }
  return s + '</g>';
}

/** accorcia il testo che non entra nella sagoma */
function fitText(txt, pxWidth, perChar = 5.6) {
  const maxChars = Math.max(3, Math.floor(pxWidth / perChar));
  return txt.length <= maxChars ? txt : txt.slice(0, maxChars - 1) + '…';
}

/** spezza il testo in righe sulle parole, senza mai troncare a metà */
function wrapWords(txt, maxChars, maxLines = 3) {
  const words = String(txt).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? cur + ' ' + w : w;
    if (next.length <= maxChars || !cur) { cur = next; continue; }
    lines.push(cur);
    cur = w;
    if (lines.length === maxLines) break;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  // se è rimasto fuori qualcosa lo si segnala sull'ultima riga
  const used = lines.join(' ').split(/\s+/).length;
  if (used < words.length && lines.length) {
    lines[lines.length - 1] = lines[lines.length - 1].replace(/[.,;:]?$/, '…');
  }
  return lines;
}

/* nome + altezza dentro la sagoma, quote sui lati, distanza dal precedente */
function structureText(state, S, st, fp, info) {
  const { view } = state;
  const k = view.scale;
  const quota = state.mode === 'quota';
  const c = fp.frame.center;
  const h = fp.frame.heading;
  const d = dirOf(h), n = leftOf(h);
  const pxLen = st.length * k, pxWid = st.width * k;
  let s = '';

  // il testo segue il lato più lungo della sagoma: così nome e altezza
  // entrano anche nelle strutture corte e larghe (gobbe, rampe)
  const across = pxWid > pxLen * 1.15;
  const avail = across ? pxWid : pxLen;          // spazio per il testo
  const thick = across ? pxLen : pxWid;          // spazio per le due righe
  const ang = across ? screenAngle(h + Math.PI / 2) : screenAngle(h);
  const lineAxis = across ? d : n;               // asse su cui separare le righe
  const sep = (across ? st.length : st.width) / 4;

  if (avail > 48 && thick > 26 && !quota) {
    const p1 = S(add(c, mul(lineAxis, sep)));
    const p2 = S(sub(c, mul(lineAxis, sep)));
    const small = st.name.length * 7.2 > avail;
    const nameTxt = fitText(st.name, avail);
    // se il nome cadrebbe su una scritta già disegnata si scambia con l'altezza
    const r1 = labelRect(p1.x, p1.y + 4, nameTxt, ang);
    const scambia = isReserved(r1) && !isReserved(labelRect(p2.x, p2.y + 4, nameTxt, ang));
    const pn = scambia ? p2 : p1, ph = scambia ? p1 : p2;
    s += label(pn.x, pn.y + 4, nameTxt, 'stName' + (small ? ' small' : ''), ang, ' text-anchor="middle"');
    reserve(pn.x, pn.y + 4, nameTxt, ang);
    // l'altezza è informazione secondaria: si disegna solo se trova posto
    const hTxt = `h ${fmtM(st.height, 2)}`;
    if (!isReserved(labelRect(ph.x, ph.y + 4, hTxt, ang))) {
      s += label(ph.x, ph.y + 4, hTxt, 'stH', ang, ' text-anchor="middle"');
      reserve(ph.x, ph.y + 4, hTxt, ang);
    }
  } else if (avail > 30 || (quota && avail > 24)) {
    const c0 = S(c);
    const short = fitText(st.name, avail);
    s += label(c0.x, c0.y + 3, short, 'stName small', ang, ' text-anchor="middle"');
    reserve(c0.x, c0.y + 3, short, ang);
  }

  // quote sui lati: lunghezza lungo il percorso, larghezza in trasversale
  if (k > 8 && !quota) {
    // con spazio a sufficienza si scrive anche a quale misura si riferisce
    // lo scostamento minimo è in pixel: su una struttura corta mezzo metro
    // non basterebbe a staccare la quota dal nome
    const off = Math.max(0.55, 17 / k);
    const pL = S(sub(c, mul(n, st.width / 2 + off)));
    const lungTxt = (st.length * k > 96 ? 'lung. ' : '') + fmtM(st.length, 2);
    const aL = screenAngle(h);
    if (!isReserved(labelRect(pL.x, pL.y, lungTxt, aL))) {
      s += label(pL.x, pL.y, lungTxt, 'stDim', aL, ' text-anchor="middle"');
      reserve(pL.x, pL.y, lungTxt, aL);
    }
    const pW = S(sub(c, mul(d, st.length / 2 + off)));
    const largTxt = (st.width * k > 96 ? 'larg. ' : '') + fmtM(st.width, 2);
    const aW = screenAngle(h + Math.PI / 2);
    if (!isReserved(labelRect(pW.x, pW.y, largTxt, aW))) {
      s += label(pW.x, pW.y, largTxt, 'stDim', aW, ' text-anchor="middle"');
      reserve(pW.x, pW.y, largTxt, aW);
    }
  }

  // distanza dall'ostacolo precedente
  if (info && info.gap != null && k > 7 && !quota) {
    const p = S(add(add(c, mul(d, -(st.length / 2 + 1.6))), mul(n, st.width / 2 + 1.1)));
    const gTxt = `Δ ${fmtM(info.gap, 2)}`;
    if (!isReserved(labelRect(p.x, p.y, gTxt, 0))) {
      s += label(p.x, p.y, gTxt, `gapLbl ${info.level}`, 0, ' text-anchor="middle"');
      reserve(p.x, p.y, gTxt);
    }
  }
  return s;
}

/* quote del percorso: lunghezza totale al centro, lunghezze e raggi */
function trackLabels(state, S, detail) {
  const { analysis, view, project } = state;
  const baked = analysis.baked;
  if (!baked.elements.length) return '';
  const k = view.scale;
  const sts = analysis.stats;
  let s = '<g class="trackLbl">';

  /* riquadro dello sviluppo: si calcola prima per sapere dove cade, ma si
     disegna per ultimo così nessuna quota ci finisce sopra */
  const mainTxt = raceSummary(sts);
  const subTxt = `corsia ${fmtM(sts.minWidth, 2)}–${fmtM(sts.maxWidth, 2)}${sts.isClosed ? ' · anello chiuso' : ''}`;
  const bw = Math.max(164, mainTxt.length * 8 + 28, subTxt.length * 6.4 + 28);

  /* Il riquadro dello sviluppo va messo dove non copre nient'altro: si
     provano più posizioni lungo il percorso, da una parte e dall'altra, più
     il centro dell'area, e si tiene quella che si sovrappone di meno alle
     scritte già disegnate (nomi delle strutture, distanze, partenza). */
  const rectAt = (p) => ({ x: p.x - bw / 2 - 6, y: p.y - 24, w: bw + 12, h: 48 });
  const inside = (q) => q.x > 10 && q.y > 10 && q.x + q.w < state.W - 10 && q.y + q.h < state.H - 46;
  let centro = { x: 0, y: 0 };
  for (const q of baked.samples) { centro.x += q.x; centro.y += q.y; }
  centro.x /= baked.samples.length; centro.y /= baked.samples.length;
  const prove = [];
  for (const dist of [2.8, 6, 10]) {
    for (const frac of [0.5, 0.3, 0.7, 0.15, 0.85, 0.42, 0.58]) {
      const f = frameAt(baked, baked.totalLength * frac);
      const nn = leftOf(f.heading);
      const verso = G.dot(sub(centro, f.point), nn) >= 0 ? 1 : -1;
      prove.push(S(add(f.point, mul(nn, verso * (f.width / 2 + dist)))));
      prove.push(S(add(f.point, mul(nn, -verso * (f.width / 2 + dist)))));
    }
  }
  if (project.area.points.length >= 3) prove.push(S(G.polygonCentroid(project.area.points)));
  let pm = prove[0], best = Infinity;
  prove.forEach((p, i) => {
    const q = rectAt(p);
    let score = inside(q) ? 0 : 1000;
    for (const b of reserved) if (overlap(q, b)) score += 60;
    score += i;                               // a parità, vince la posizione più naturale
    if (score < best) { best = score; pm = p; }
  });
  const boxRect = rectAt(pm);
  // una quota si disegna solo se il suo ingombro non tocca il riquadro
  // dello sviluppo né le etichette già riservate (partenza, arrivo…)
  const inBox = (p, text = '', ang = 0) => {
    const rect = labelRect(p.x, p.y, text, ang);
    return overlap(rect, boxRect) || isReserved(rect);
  };

  if (detail) {
    let prevWidth = null;
    baked.elements.forEach((el, i) => {
      const lvl = (analysis.status[el.id] && analysis.status[el.id].level) || 'ok';
      /* Quota del tratto: sempre orizzontale e dentro alla pista, così si
         legge senza girare la testa e si capisce subito a quale pezzo
         appartiene. Se la scritta per intero non ci sta si accorcia, e se non
         ci sta nemmeno in breve si rinuncia. */
      if (el.length * k > 40) {
        const f = frameAt(baked, (el.startStation + el.endStation) / 2);
        const p = S(f.point);
        const varianti = el.type === 'arc'
          ? [`curva R${fmt(el.radius, 1)} · ${fmt(el.angle, 0)}° · ${fmtM(el.length, 2)}`,
             `R${fmt(el.radius, 1)} · ${fmtM(el.length, 2)}`,
             `R${fmt(el.radius, 1)}`]
          : [`rettilineo ${fmtM(el.length, 2)}`, fmtM(el.length, 2), fmtM(el.length, 0)];
        // spazio disponibile in orizzontale e in verticale dentro al tratto
        const dir = el.type === 'arc'
          ? Math.atan2(el.endPoint.y - el.startPoint.y, el.endPoint.x - el.startPoint.x)
          : el.startHeading;
        const corda = el.type === 'arc' ? G.dist(el.startPoint, el.endPoint) : el.length;
        const cs = Math.abs(Math.cos(dir)), sn = Math.abs(Math.sin(dir));
        const halfX = ((corda / 2) * cs + (f.width / 2) * sn) * k;
        const halfY = ((corda / 2) * sn + (f.width / 2) * cs) * k;
        if (halfY > 9.5) {
          const txt = varianti.find((t) => t.length * 3.7 + 7 <= halfX);
          if (txt && !inBox(p, txt, 0)) {
            s += label(p.x, p.y + 4, txt, `elLbl inLane ${lvl}`, 0, ' text-anchor="middle"');
            reserve(p.x, p.y + 4, txt, 0);
          }
        }
      }
      // quota di larghezza solo dove la corsia cambia (e all'inizio)
      const changed = prevWidth === null || Math.abs(el.widthStart - prevWidth) > 0.01;
      if (changed && k > 8) {
        const f0 = frameAt(baked, el.startStation);
        const n0 = leftOf(f0.heading);
        const a = S(add(f0.point, mul(n0, f0.width / 2)));
        const b = S(sub(f0.point, mul(n0, f0.width / 2)));
        s += `<line class="widthTick" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
        const pw = S(sub(f0.point, mul(n0, f0.width / 2 + 1.1)));
        const wTxt = fmtM(f0.width, 2), wAng = screenAngle(f0.heading + Math.PI / 2);
        if (!inBox(pw, wTxt, wAng)) {
          s += label(pw.x, pw.y, wTxt, `wLbl ${f0.width < project.rules.minWidth ? 'bad' : 'ok'}`, wAng, ' text-anchor="middle"');
          reserve(pw.x, pw.y, wTxt, wAng);
        }
        if (k > 12) {
          const ps = S(add(f0.point, mul(n0, f0.width / 2 + 1.1)));
          const sTxt = `${fmt(el.startStation, 1)} m`, sAng = screenAngle(f0.heading + Math.PI / 2);
          if (!inBox(ps, sTxt, sAng)) {
            s += label(ps.x, ps.y, sTxt, 'stationLbl', sAng, ' text-anchor="middle"');
            reserve(ps.x, ps.y, sTxt, sAng);
          }
        }
      }
      if (i === baked.elements.length - 1 && Math.abs(el.widthEnd - el.widthStart) > 0.01 && k > 8) {
        const f1 = frameAt(baked, el.endStation);
        const n1 = leftOf(f1.heading);
        const pw = S(sub(f1.point, mul(n1, f1.width / 2 + 1.1)));
        const wTxt1 = fmtM(f1.width, 2), wAng1 = screenAngle(f1.heading + Math.PI / 2);
        if (!inBox(pw, wTxt1, wAng1)) {
          s += label(pw.x, pw.y, wTxt1, `wLbl ${f1.width < project.rules.minWidth ? 'bad' : 'ok'}`, wAng1, ' text-anchor="middle"');
          reserve(pw.x, pw.y, wTxt1, wAng1);
        }
      }
      prevWidth = el.widthEnd;
    });
  }

  s += `<rect class="totalBg" x="${(pm.x - bw / 2).toFixed(1)}" y="${(pm.y - 18).toFixed(1)}" width="${bw.toFixed(1)}" height="36" rx="9"/>`;
  s += label(pm.x, pm.y - 1, mainTxt, 'totalLbl', 0, ' text-anchor="middle"');
  s += label(pm.x, pm.y + 13.5, subTxt, 'totalSub', 0, ' text-anchor="middle"');
  return s + '</g>';
}

/* anteprima del tratto che si sta disegnando */
function ghost(state, S) {
  const g = state.ghost;
  if (!g || !g.samples || g.samples.length < 2) return '';
  let s = `<g class="ghost ${g.level}">`;
  s += `<path class="ghostLane" d="${pathOf(S, [...g.left, ...g.right.slice().reverse()], true)}"/>`;
  s += `<path class="ghostEdge" d="${pathOf(S, g.left)}"/>`;
  s += `<path class="ghostEdge" d="${pathOf(S, g.right)}"/>`;
  s += `<path class="ghostAxis" d="${pathOf(S, g.samples)}"/>`;
  const end = S(g.samples[g.samples.length - 1]);
  const reasonLines = g.reasons.length ? wrapWords(g.reasons[0], 32, 3) : [];
  const bw = reasonLines.length ? 214 : 158;
  const bh = 34 + reasonLines.length * 12;
  // il riquadro resta dentro la finestra anche col puntatore sul bordo
  let bx = end.x + 16, by = end.y - bh - 10;
  if (bx + bw > state.W - 8) bx = end.x - bw - 16;
  if (bx < 8) bx = 8;
  if (by < 8) by = end.y + 16;
  if (by + bh > state.H - 8) by = state.H - bh - 8;
  s += `<rect class="ghostBg ${g.level}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="${bh}" rx="7"/>`;
  s += label(bx + 9, by + 15, `+ ${fmtM(g.length, 2)}${g.turn ? ` · curva R${fmt(g.turn.radius, 1)}` : ''}`, 'ghostLbl b');
  s += label(bx + 9, by + 28, `sviluppo totale ${fmtM(g.total, 2)}`, 'ghostLbl sub');
  reasonLines.forEach((ln, i) => {
    s += label(bx + 9, by + 40 + i * 12, ln, 'ghostLbl bad');
  });
  return s + '</g>';
}

/* maniglie di editing */
function handles(state, S) {
  const { analysis, mode, selection, project, view } = state;
  const baked = analysis.baked;
  if (mode === 'area' || mode === 'view') return '';
  let s = '<g class="handles">';

  // maniglia di partenza + rotazione
  const sp = S(baked.startPoint);
  s += `<circle class="h start" data-pick="trackstart" cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" r="9"/>`;
  const rp = S(add(baked.startPoint, mul(dirOf(baked.startHeading), -3.2)));
  s += `<line class="hLink" x1="${sp.x.toFixed(1)}" y1="${sp.y.toFixed(1)}" x2="${rp.x.toFixed(1)}" y2="${rp.y.toFixed(1)}"/>`;
  s += `<circle class="h rot" data-pick="trackrot" cx="${rp.x.toFixed(1)}" cy="${rp.y.toFixed(1)}" r="8"/>`;

  // maniglie di fine elemento
  for (const el of baked.elements) {
    const q = S(el.endPoint);
    const sel = selection && selection.kind === 'element' && selection.id === el.id;
    s += `<circle class="h node${sel ? ' sel' : ''}" data-pick="node" data-id="${el.id}" cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" r="${sel ? 8 : 6}"/>`;
    if (el.type === 'arc' && sel) {
      const c = S(el.center);
      s += `<circle class="arcCenter" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3"/>`;
      s += `<line class="hLink" x1="${c.x.toFixed(1)}" y1="${c.y.toFixed(1)}" x2="${q.x.toFixed(1)}" y2="${q.y.toFixed(1)}"/>`;
    }
  }

  // maniglie della carreggiata: una per lato, all'inizio e alla fine del
  // tratto scelto. Si trascinano per allargare o stringere quel solo lato.
  if (view.scale > 4 && selection && selection.kind === 'element') {
    const el = baked.elements.find((e) => e.id === selection.id);
    if (el) {
      for (const where of ['start', 'end']) {
        const st = where === 'start' ? el.startStation : el.endStation;
        const f = frameAt(baked, st);
        const n = leftOf(f.heading);
        for (const side of ['left', 'right']) {
          const d = side === 'left' ? f.left : -f.right;
          const p = S(add(f.point, mul(n, d)));
          s += `<circle class="h width" data-pick="width" data-id="${el.id}" data-side="${side}" data-where="${where}"`
            + ` cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6"/>`;
        }
      }
    }
  }
  return s + '</g>';
}

/* barra di scala */
function scaleBar(state) {
  const { view, H } = state;
  const targets = [1, 2, 5, 10, 20, 50, 100];
  let m = targets[0];
  for (const t of targets) if (t * view.scale <= 150) m = t;
  const px = m * view.scale;
  const y = H - 22;
  return `<g class="scaleBar"><line x1="18" y1="${y}" x2="${18 + px}" y2="${y}"/>` +
    `<line x1="18" y1="${y - 5}" x2="18" y2="${y + 5}"/>` +
    `<line x1="${18 + px}" y1="${y - 5}" x2="${18 + px}" y2="${y + 5}"/>` +
    `<text class="lbl scaleTxt" x="${18 + px / 2}" y="${y - 9}" text-anchor="middle">${fmtM(m, 0)}</text>` +
    creditText(state) + '</g>';
}

/* credito delle immagini: va mostrato finché lo sfondo è acceso */
function creditText(state) {
  const bm = state.project.basemap;
  if (!bm || !bm.on) return '';
  const L = tileLayer(bm, state.view, state.W, state.H, { apiKey: state.mapsKey, customUrl: bm.customUrl, maxTiles: 300, probe: false });
  if (!L || !L.tiles.length) return '';
  const nord = bm.rotation ? ` · nord ruotato di ${fmt(bm.rotation, 0)}°` : '';
  // quando si ingrandisce oltre il dettaglio delle foto conviene dirlo,
  // altrimenti la sgranatura sembra un difetto del disegno
  const sgranata = L.upscaled ? ' · foto ingrandita: dettaglio massimo disponibile qui' : '';
  return `<text class="lbl mapCredit" x="${state.W - 14}" y="20" text-anchor="end">${esc(L.credit + nord + sgranata)}</text>`;
}

/* ------------------------------------------------- miniatura (candidati) */

export function thumbSVG(project, analysis, w = 220, h = 150) {
  const b = G.polygonBounds(project.area.points);
  const pad = 8;
  const scale = Math.min((w - pad * 2) / Math.max(1, b.w), (h - pad * 2) / Math.max(1, b.h));
  const view = { scale, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2 };
  const S = (p) => toScreen(view, w, h, p);
  const baked = analysis.baked;
  let s = `<svg class="thumb" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">`;
  s += `<path class="areaFill" d="${pathOf(S, project.area.points, true)}"/>`;
  if (baked.elements.length) {
    const { left, right } = edgePaths(baked);
    s += `<path class="lane" d="${pathOf(S, [...left, ...right.slice().reverse()], true)}"/>`;
    s += `<path class="axis" d="${pathOf(S, baked.samples)}"/>`;
  }
  for (const st of project.structures) {
    const fp = footprint(st, baked);
    const lvl = (analysis.status[st.id] && analysis.status[st.id].level) || 'ok';
    s += `<path class="struct ${lvl}" d="${pathOf(S, fp.corners, true)}"/>`;
  }
  const gate = startGateGeometry(project, baked);
  if (gate) for (const bx of gate.boxes) s += `<path class="startBox ok" d="${pathOf(S, bx.corners, true)}"/>`;
  const ramp = startRampGeometry(project, baked);
  if (ramp) s += `<path class="struct ok" d="${pathOf(S, ramp.corners, true)}"/>`;
  return s + '</svg>';
}
