/* ui.js — pannelli dell'interfaccia. Tutto l'HTML è generato da qui;
   gli eventi sono gestiti per delega in app.js tramite data-act / data-bind. */

import * as G from './geometry.js';
import { STRUCTURE_LIBRARY, GROUP_LABELS } from './model.js';
import { ROLLER, SKATE, CATEGORIES, categoryInfo, REG_SOURCE } from './regulation.js';
import { fmt, fmtM, thumbSVG, raceSummary } from './render.js';
import { PROVIDERS, provider, worldToLatLon, formatLatLon, validCustomUrl } from './basemap.js';
import { ZONE_KINDS, zoneKind } from './model.js';
import { bakeRunoff } from './track.js';
import { buildPlateSet, autoScale, sheetSize, SHEETS, SCALES } from './plate.js';

/* ------------------------------------------------- lettura/scrittura path */

export function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
}
export function setPath(obj, path, value) {
  const ks = path.split('.');
  let o = obj;
  for (let i = 0; i < ks.length - 1; i++) {
    if (o[ks[i]] == null) o[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {};
    o = o[ks[i]];
  }
  o[ks[ks.length - 1]] = value;
}

const e = (s) => String(s == null ? '' : s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const nv = (v) => (v == null || v === '' || Number.isNaN(+v) ? '' : String(Math.round(+v * 1000) / 1000));

/** campo numerico legato a una proprietà del progetto */
function num(labelTxt, bind, value, opts = {}) {
  const { step = 0.1, min = null, max = null, unit = 'm', hint = '', cls = '' } = opts;
  // l'etichetta può portare una precisazione fra <small>, che non va sfuggita
  const lab = /<small>/.test(labelTxt)
    ? labelTxt.replace(/^([^<]*)/, (m0) => e(m0)).replace(/<small>([^<]*)<\/small>/, (m0, t) => `<small>${e(t)}</small>`)
    : e(labelTxt);
  return `<label class="fld ${cls}"><span>${lab}</span>` +
    `<input type="number" inputmode="decimal" data-bind="${bind}" value="${nv(value)}" step="${step}"` +
    `${min !== null ? ` min="${min}"` : ''}${max !== null ? ` max="${max}"` : ''}${hint ? ` placeholder="${e(hint)}"` : ''}>` +
    `${unit ? `<i>${e(unit)}</i>` : ''}</label>`;
}
function txt(labelTxt, bind, value, opts = {}) {
  return `<label class="fld"><span>${e(labelTxt)}</span><input type="text" data-bind="${bind}" value="${e(value)}" ${opts.ph ? `placeholder="${e(opts.ph)}"` : ''}></label>`;
}
function sel(labelTxt, bind, value, options) {
  return `<label class="fld"><span>${e(labelTxt)}</span><select data-bind="${bind}">` +
    options.map(([v, t]) => `<option value="${e(v)}"${String(v) === String(value) ? ' selected' : ''}>${e(t)}</option>`).join('') +
    `</select></label>`;
}
function rng(labelTxt, bind, value, opts = {}) {
  const { min = 0, max = 1, step = 0.05, fmtv = (v) => Math.round(v * 100) + '%' } = opts;
  return `<label class="fld rng"><span>${e(labelTxt)}</span>`
    + `<input type="range" data-bind="${bind}" value="${value}" min="${min}" max="${max}" step="${step}">`
    + `<i>${e(fmtv(value))}</i></label>`;
}
function chk(labelTxt, bind, value) {
  return `<label class="fld chk"><input type="checkbox" data-bind="${bind}"${value ? ' checked' : ''}><span>${e(labelTxt)}</span></label>`;
}
function btn(act, labelTxt, cls = '', id = '') {
  return `<button class="btn ${cls}" data-act="${e(act)}"${id ? ` data-id="${e(id)}"` : ''}>${labelTxt}</button>`;
}
function badge(level, textTxt) {
  return `<span class="badge ${level}">${e(textTxt)}</span>`;
}

export const TABS = [
  ['area', 'Area'],
  ['track', 'Percorso'],
  ['structures', 'Strutture'],
  ['start', 'Partenza'],
  ['auto', 'Genera'],
  ['rules', 'Regole'],
  ['check', 'Verifica'],
  ['plate', 'Tavola'],
  ['cloud', 'Cloud'],
];

export function tabsHTML(state) {
  const counts = {
    structures: state.project.structures.length,
    check: state.analysis.issues.length,
  };
  return TABS.map(([k, t]) => {
    const c = counts[k];
    const bad = k === 'check' && state.analysis.issues.some((i) => i.level === 'bad');
    return `<button class="tab${state.tab === k ? ' on' : ''}" data-act="tab:${k}">${t}` +
      (c ? `<em class="${bad ? 'bad' : ''}">${c}</em>` : '') + `</button>`;
  }).join('');
}

/* ------------------------------------------------------------- pannelli */

export function panelHTML(state) {
  switch (state.tab) {
    case 'area': return areaPanel(state);
    case 'track': return trackPanel(state);
    case 'structures': return structPanel(state);
    case 'start': return startPanel(state);
    case 'auto': return autoPanel(state);
    case 'rules': return rulesPanel(state);
    case 'check': return checkPanel(state);
    case 'plate': return platePanel(state);
    case 'cloud': return cloudPanel(state);
    default: return '';
  }
}

/* --------------------------------------------------------------- AREA */

function areaPanel(state) {
  const a = state.project.area;
  const p = a.params;
  const areaVal = Math.abs(G.polygonArea(a.points));
  let shapeFields = '';
  if (a.shape === 'rect') {
    shapeFields = num('Larghezza', 'area.params.w', p.w, { step: 0.5 }) + num('Profondità', 'area.params.h', p.h, { step: 0.5 });
  } else if (a.shape === 'trapezoid') {
    shapeFields = num('Base inferiore', 'area.params.b1', p.b1, { step: 0.5 }) +
      num('Base superiore', 'area.params.b2', p.b2, { step: 0.5 }) +
      num('Altezza', 'area.params.h', p.h, { step: 0.5 }) +
      num('Sfalsamento base sup.', 'area.params.offset', p.offset, { step: 0.5, hint: 'centrato' });
  } else if (a.shape === 'triangle') {
    shapeFields = num('Base', 'area.params.base', p.base, { step: 0.5 }) +
      num('Altezza', 'area.params.h', p.h, { step: 0.5 }) +
      num('Posizione apice (x)', 'area.params.apexX', p.apexX, { step: 0.5, hint: 'centrato' });
  } else {
    shapeFields = num('Numero lati', 'area.params.sides', p.sides, { step: 1, unit: '', min: 3, max: 14 }) +
      num('Raggio', 'area.params.r', p.r, { step: 0.5 });
  }

  const rows = a.points.map((q, i) => `<tr>
      <th>V${i + 1}</th>
      <td><input type="number" inputmode="decimal" step="0.1" data-bind="area.points.${i}.x" value="${nv(q.x)}"></td>
      <td><input type="number" inputmode="decimal" step="0.1" data-bind="area.points.${i}.y" value="${nv(q.y)}"></td>
      <td>${btn('area.delVertex', '✕', 'mini danger', String(i))}${btn('area.splitEdge', '＋', 'mini', String(i))}</td>
    </tr>`).join('');

  return `
  <section class="grp">
    <h3>Forma dell'area</h3>
    <div class="seg">
      ${['rect', 'Rettangolo', 'trapezoid', 'Trapezio', 'triangle', 'Triangolo', 'polygon', 'Poligono']
      .reduce((acc, _, i, arr) => (i % 2 ? acc : [...acc, [arr[i], arr[i + 1]]]), [])
      .map(([k, t]) => `<button class="segb${a.shape === k ? ' on' : ''}" data-act="area.shape:${k}">${t}</button>`).join('')}
    </div>
    <div class="flds">${shapeFields}</div>
    ${btn('area.apply', 'Rigenera forma', 'primary')}
    <p class="hint">Qualsiasi forma va bene: anche trapezi o triangoli irregolari. Puoi sempre spostare i vertici a mano (anche trascinandoli sulla mappa con <b>Modifica area</b> attivo).</p>
  </section>
  <section class="grp">
    <h3>Vertici <span class="dim">${a.points.length} · ${fmt(areaVal, 1)} m² · perimetro ${fmtM(G.polygonPerimeter(a.points), 1)}</span></h3>
    <div class="tblWrap"><table class="tbl vtx">
      <thead><tr><th></th><th>X (m)</th><th>Y (m)</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="row">
      ${btn('area.addVertex', '+ Vertice')}
      ${btn('area.toggleEdit', state.mode === 'area' ? 'Modifica area attiva' : 'Modifica area', state.mode === 'area' ? 'primary' : '')}
      ${btn('area.normalize', 'Porta a origine')}
    </div>
  </section>
  ${extrasSection(state)}
  ${basemapSection(state)}`;
}

/* -------------------------------------- zone funzionali e vie di fuga */

export function extrasSection(state) {
  const p = state.project;
  const zs = p.zones || [], rs = p.runoffs || [];
  const selId = state.selection ? state.selection.id : null;

  const zoneList = zs.map((z) => {
    const k = zoneKind(z.kind);
    const b = G.polygonBounds(z.points);
    const sel = selId === z.id;
    return `<div class="elCard${sel ? ' sel' : ''}" data-zone="${z.id}">
      <div class="elHead">
        <span class="zdot" style="background:${k.color}"></span>
        <b>${e(z.name)}</b>
        <span class="dim">${fmt(Math.abs(G.polygonArea(z.points)), 0)} m² · ${fmt(b.w, 1)}×${fmt(b.h, 1)} m</span>
      </div>
      <div class="flds">
        ${txt('Nome', `zones.${zs.indexOf(z)}.name`, z.name)}
      </div>
      <div class="row tight">
        ${btn('zone.rect', 'Riporta a rettangolo', 'mini', z.id)}
        ${btn('zone.dup', 'Duplica', 'mini', z.id)}
        ${btn('zone.del', 'Elimina', 'mini danger', z.id)}
      </div>
    </div>`;
  }).join('');

  const runoffList = rs.map((r, i) => {
    const bk = bakeRunoff(r);
    const sel = selId === r.id;
    const w = r.elements.length ? r.elements[0].widthStart : 4;
    return `<div class="elCard${sel ? ' sel' : ''}" data-runoff="${r.id}">
      <div class="elHead"><b>${e(r.name)}</b>
        <span class="dim">${fmtM(bk.totalLength, 1)} · larga ${fmtM(w, 2)} · ${r.elements.length} tratti</span>
      </div>
      <div class="flds">
        ${txt('Nome', `runoffs.${i}.name`, r.name)}
        ${num('Direzione', `runoffs.${i}.start.heading`, r.start.heading, { step: 5, unit: '°' })}
        ${num('X', `runoffs.${i}.start.x`, r.start.x, { step: 0.5 })}
        ${num('Y', `runoffs.${i}.start.y`, r.start.y, { step: 0.5 })}
      </div>
      <div class="row tight">
        ${btn('runoff.addStraight', '+ rettilineo', 'mini', r.id)}
        ${btn('runoff.addArc', '+ curva', 'mini', r.id)}
        ${btn('runoff.delLast', '− ultimo', 'mini', r.id)}
        ${btn('runoff.width', 'Larghezza', 'mini', r.id)}
        ${btn('runoff.del', 'Elimina', 'mini danger', r.id)}
      </div>
    </div>`;
  }).join('');

  return `
  <section class="grp">
    <h3>Zone funzionali <span class="dim">${zs.length || 'nessuna'}</span></h3>
    <div class="lib">${ZONE_KINDS.map((k) => `<button class="libb zoneb" data-act="zone.add:${k.key}">
      <b><span class="zdot" style="background:${k.color}"></span>${e(k.name)}</b>
      <i class="dim">${k.w} × ${k.h} m</i></button>`).join('')}</div>
    <p class="hint">Si trascinano dove servono e possono uscire dall'area di gara: servono a mostrare dove stanno atleti, giudici, pubblico e servizi. Selezionandone una compaiono i pallini per cambiarne la forma.</p>
    ${zoneList}
  </section>
  <section class="grp">
    <h3>Vie di fuga <span class="dim">${rs.length || 'nessuna'}</span></h3>
    <div class="row">${btn('runoff.add', '+ Via di fuga', 'primary')}</div>
    <p class="hint">Pezzi di pista <b>fuori dal tracciato di gara</b>, disegnati in grigio: servono a far rallentare e rientrare gli atleti. Non entrano nello sviluppo né nei controlli di regolamento. Nascono attaccate alla fine del tratto selezionato.</p>
    ${runoffList}
  </section>`;
}

/* ------------------------------------------------ sfondo satellitare */

export function basemapSection(state) {
  const bm = state.project.basemap;
  const prov = provider(bm.provider);
  const c = worldToLatLon(bm, G.polygonCentroid(state.project.area.points));
  const needKey = prov.needsKey && !state.mapsKey;
  return `
  <section class="grp">
    <h3>Sfondo satellitare ${bm.on ? `<span class="dim">${bm.locked ? 'fissato' : 'libero'}</span>` : ''}</h3>
    <div class="row">
      ${btn('map.toggle', bm.on ? 'Sfondo acceso' : 'Accendi lo sfondo', bm.on ? 'primary' : '')}
      ${bm.on ? btn('map.lock', bm.locked ? 'Sfondo fissato' : 'Fissa lo sfondo', bm.locked ? 'primary' : '') : ''}
    </div>
    ${bm.on ? `
    <div class="flds">
      ${txt('Link di Google Maps o coordinate', 'ui.placeText', state.placeText, { ph: 'incolla qui: https://maps.google.com/… oppure 45.0836, 7.7064' })}
    </div>
    <div class="row">
      ${btn('map.place', 'Porta qui lo sfondo', 'primary')}
      ${btn('map.here', 'Usa la mia posizione')}
      ${btn('map.openMaps', 'Apri in Google Maps')}
    </div>
    <p class="hint">Su Google Maps trova il campo di gara, fai clic destro sul punto e copia le coordinate (o copia il link dalla barra degli indirizzi) e incollalo qui: lo sfondo si porta al centro dell'area, in scala reale.</p>
    <div class="flds">
      ${sel('Immagini', 'basemap.provider', bm.provider, Object.values(PROVIDERS).map((p) => [p.key, p.name]))}
      ${num('Rotazione', 'basemap.rotation', bm.rotation, { step: 1, unit: '°', min: 0, max: 360 })}
    </div>
    <div class="row tight">
      ${btn('map.rotateBy', '↺ 1°', 'mini', '-1')}
      ${btn('map.rotateBy', '↺ 15°', 'mini', '-15')}
      ${btn('map.north', 'Nord in alto', 'mini')}
      ${btn('map.rotateBy', '15° ↻', 'mini', '15')}
      ${btn('map.rotateBy', '1° ↻', 'mini', '1')}
    </div>
    ${rng('Trasparenza', 'basemap.opacity', bm.opacity, { min: 0.1, max: 1, step: 0.05 })}
    <div class="row">
      ${btn('map.move', state.mode === 'map' ? 'Sto spostando lo sfondo' : 'Sposta o ruota lo sfondo', state.mode === 'map' ? 'primary' : '', '')}
      ${state.mode === 'map' ? `<div class="seg mini">
        <button class="segb${state.mapDrag !== 'rotate' ? ' on' : ''}" data-act="map.drag:move">Sposta</button>
        <button class="segb${state.mapDrag === 'rotate' ? ' on' : ''}" data-act="map.drag:rotate">Ruota</button>
      </div>` : ''}
    </div>
    ${bm.provider === 'custom' ? `<div class="flds">
      ${txt('Indirizzo delle tessere', 'basemap.customUrl', bm.customUrl, { ph: 'https://…/{z}/{x}/{y}.png' })}
    </div>
    <p class="hint${validCustomUrl(bm.customUrl) ? '' : ' bad'}">Serve un indirizzo con i segnaposto <b>{z}</b>, <b>{x}</b> e <b>{y}</b> (per esempio le ortofoto di un geoportale regionale, spesso più fitte del satellite gratuito). Se il servizio numera le righe al contrario usa <b>{-y}</b>.</p>` : ''}
    ${needKey ? `<p class="hint bad"><b>Serve la tua chiave.</b> Le immagini di Google si pagano a consumo: crea una chiave della <b>Maps Static API</b> nella console Google Cloud e incollala qui sotto. Resta solo su questo browser.</p>` : ''}
    <div class="flds">
      ${txt('Chiave Maps Static API (facoltativa)', 'ui.mapsKey', state.mapsKey, { ph: 'AIza…' })}
    </div>
    ${state.mapsKey ? `<div class="row">${btn('map.clearKey', 'Togli la chiave da questo browser', 'mini danger')}</div>` : ''}
    ${chk('Metti lo sfondo anche nella tavola in scala', 'basemap.onPlate', bm.onPlate)}
    <p class="hint">Centro dell'area: <b>${formatLatLon(c.lat, c.lon, 6)}</b> · ${e(prov.credit)}.
    Un metro del disegno è un metro sul terreno: il percorso si sovrappone allo spazio reale.</p>
    ` : '<p class="hint">Accende sotto il disegno la vista dall\'alto, in scala reale: utile per capire quanto spazio c\'è davvero. Si posiziona incollando un link di Google Maps e poi si fissa, così non si sposta più mentre disegni.</p>'}
  </section>`;
}

/* -------------------------------------------------------------- PERCORSO */

function trackPanel(state) {
  const t = state.project.track;
  const st = state.analysis.status;
  const baked = state.analysis.baked;
  const st2 = state.analysis.stats;

  const rows = t.elements.map((el, i) => {
    const b = baked.elements[i] || {};
    const lvl = (st[el.id] && st[el.id].level) || 'ok';
    const selCls = state.selection && state.selection.id === el.id ? ' sel' : '';
    const head = `<div class="elHead"><b>${i + 1}. ${el.type === 'arc' ? 'Curva' : 'Rettilineo'}</b>
        <span class="dim">${fmtM(b.length || 0, 2)} · da ${fmt(b.startStation || 0, 1)} a ${fmt(b.endStation || 0, 1)} m</span>
        ${lvl !== 'ok' ? badge(lvl, lvl === 'bad' ? 'fuori regola' : 'da verificare') : ''}
      </div>`;
    const fields = el.type === 'arc'
      ? num('Raggio interno', `track.elements.${i}.radius`, el.radius, { step: 0.5, min: 0 }) +
        num('Angolo', `track.elements.${i}.angle`, el.angle, { step: 5, unit: '°', min: 1, max: 350 }) +
        sel('Senso', `track.elements.${i}.dir`, el.dir, [['left', 'Sinistra'], ['right', 'Destra']])
      : num('Lunghezza', `track.elements.${i}.length`, el.length, { step: 0.5, min: 0.2 });
    const asimm = Math.abs(el.leftStart - el.rightStart) > 0.01 || Math.abs(el.leftEnd - el.rightEnd) > 0.01;
    const varia = Math.abs(el.widthStart - el.widthEnd) > 0.01;
    const widths = `
      <div class="subHead">Carreggiata
        <span class="dim">${fmtM(el.widthStart, 2)}${varia ? ` → ${fmtM(el.widthEnd, 2)}` : ''}</span>
        ${asimm ? badge('warn', 'asimmetrica') : ''}
      </div>
      <div class="flds">
        ${num('Sinistra <small>a inizio tratto</small>', `track.elements.${i}.leftStart`, el.leftStart, { step: 0.25, min: 0 })}
        ${num('Sinistra <small>a fine tratto</small>', `track.elements.${i}.leftEnd`, el.leftEnd, { step: 0.25, min: 0 })}
        ${num('Destra <small>a inizio tratto</small>', `track.elements.${i}.rightStart`, el.rightStart, { step: 0.25, min: 0 })}
        ${num('Destra <small>a fine tratto</small>', `track.elements.${i}.rightEnd`, el.rightEnd, { step: 0.25, min: 0 })}
      </div>
      <div class="row tight">
        ${btn('el.wUniform', 'Uguale su tutto il tratto', 'mini', el.id)}
        ${btn('el.wSym', 'Rendi simmetrica', 'mini', el.id)}
        ${i > 0 ? btn('el.wBlend', 'Raccorda dal precedente', 'mini', el.id) : ''}
        ${i > 0 ? btn('el.wStep', 'Gradino netto', 'mini', el.id) : ''}
      </div>
      <p class="hint small">Le due misure sono le distanze dall'asse ai bordi: con valori diversi la corsia si allarga solo da un lato. Sul disegno, selezionando il tratto, compaiono quattro maniglie verdi da trascinare: <b>Maiusc</b> muove i due lati insieme, <b>Alt</b> tutto il tratto.</p>`;
    const reasons = (st[el.id] && st[el.id].reasons || []).map((r) => `<li>${e(r)}</li>`).join('');
    // su una curva si esplicitano i tre raggi, per non confondere interno e asse
    let radiiNote = '';
    if (el.type === 'arc') {
      const axis = b.sweep ? Math.abs(b.length / b.sweep) : (+el.radius + (+el.widthStart + +el.widthEnd) / 4);
      const halfW = (+el.widthStart + +el.widthEnd) / 4;
      radiiNote = `<p class="hint small">Raggio <b>interno ${fmtM(el.radius, 2)}</b> · asse ${fmtM(axis, 2)} · esterno ${fmtM(axis + halfW, 2)}${el.angle >= 179 ? ` · bordi interni distanti ${fmtM(2 * el.radius, 2)}` : ''}</p>`;
    }
    return `<div class="elCard ${lvl}${selCls}" data-el="${el.id}">
      ${head}
      <div class="flds">${fields}</div>
      ${radiiNote}
      ${widths}
      ${reasons ? `<ul class="reasons">${reasons}</ul>` : ''}
      <div class="row tight">
        ${btn('el.up', '↑', 'mini', el.id)}${btn('el.down', '↓', 'mini', el.id)}
        ${btn('el.dup', 'Duplica', 'mini', el.id)}
        ${btn('el.insStraight', '+ rett. dopo', 'mini', el.id)}
        ${btn('el.insArc', '+ curva dopo', 'mini', el.id)}
        ${btn('el.del', 'Elimina', 'mini danger', el.id)}
      </div>
    </div>`;
  }).join('');

  return `
  <section class="grp">
    <h3>Strumenti</h3>
    <div class="row">
      ${btn('tool:draw', state.tool === 'draw' ? 'Sto disegnando' : 'Disegna percorso', state.tool === 'draw' ? 'primary' : '')}
      ${btn('track.closeLoop', 'Chiudi verso la partenza')}
      ${btn('clear.open:track', 'Svuota…', 'danger')}
    </div>
    <p class="hint">${state.tool === 'draw'
      ? (!baked.elements.length && !state.drawArmed
        ? '<b>Passo 1:</b> clicca sulla mappa dove deve partire il percorso. Poi muovendo il puntatore la corsia si allunga e un secondo clic ne fissa la lunghezza.'
        : 'Muovi il puntatore sulla mappa: vedi in tempo reale il tratto che stai per aggiungere, con la sua lunghezza e lo sviluppo totale. Clicca per fissarlo. Se le distanze o le misure non tornano il tratto resta verde o diventa rosso, ma il clic vale comunque. Esc per uscire.')
      : 'Trascina i pallini bianchi per allungare i rettilinei; sul pallino di una curva selezionata controlli insieme raggio e angolo. Le strutture si trascinano direttamente, anche prendendole dal nome.'}</p>
  </section>
  <section class="grp">
    <h3>Partenza del tracciato</h3>
    <div class="flds">
      ${num('X', 'track.start.x', t.start.x, { step: 0.5 })}
      ${num('Y', 'track.start.y', t.start.y, { step: 0.5 })}
      ${num('Direzione', 'track.start.heading', t.start.heading, { step: 5, unit: '°' })}
    </div>
  </section>
  <section class="grp">
    <h3>Anello e giri</h3>
    <p class="hint">${st2.isClosed
      ? `<b class="cOk">Anello chiuso</b>: il percorso rientra in partenza con la stessa direzione, quindi si può ripetere a giri.`
      : `<b>Anello aperto</b>: il percorso finisce lontano dalla partenza${baked.elements.length ? ` (${fmtM(st2.closeGap, 1)}, ${fmt(st2.closeTurn, 0)}° di scarto)` : ''}.`}</p>
    <div class="flds">
      ${num('Passaggi sul tracciato', 'track.laps', t.laps || 1, { step: 1, unit: '×', min: 1, max: 2 })}
      ${num('Arrivo alla progressiva', 'track.finishAt', t.finishAt, { step: 5, min: 0, hint: 'fine del tracciato' })}
      ${num('Raggio interno raccordo', 'ui.drawRadius', state.drawRadius, { step: 0.5, min: 0 })}
    </div>
    ${baked.elements.length
      ? `<p class="hint">Sviluppo di gara: <b>${raceSummary(st2)}</b>${st2.finishAt !== null ? `, con l'arrivo alla progressiva ${fmtM(st2.finishStation, 1)} del ${st2.laps}° passaggio` : ''}. Le distanze sono controllate anche a cavallo della partenza. La linea di arrivo si sposta anche col tasto a bandiera nella barra a sinistra.</p>`
      : '<p class="hint">Utile sulle aree piccole: si chiude l\'anello e si ripassa quanto basta per arrivare alla lunghezza richiesta. Con <b>2 passaggi</b> e un <b>arrivo</b> a metà non serve concludere il secondo giro.</p>'}
    <div class="row">${btn('track.closeLoop', 'Chiudi l\'anello alla partenza', 'primary')}${st2.raceLength > st2.totalLength + 0.5 ? btn('track.openLoop', 'Torna a un giro solo') : ''}</div>
  </section>
  <section class="grp">
    <h3>Larghezza corsia</h3>
    <div class="flds">${num('Larghezza predefinita', 'track.defaultWidth', t.defaultWidth, { step: 0.25, min: 0.5 })}</div>
    <div class="row">${btn('track.applyWidthAll', 'Applica a tutti i tratti', 'primary')}${btn('track.taperTo3', 'Restringi a 3 m il tratto selezionato')}</div>
    <p class="hint">Nominale 5 m, si può restringere fino a 3 m (e anche meno: sotto il minimo impostato il tratto diventa rosso, ma resta modificabile).</p>
  </section>
  <section class="grp">
    <h3>Elementi <span class="dim">${t.elements.length} · sviluppo ${fmtM(baked.totalLength, 2)}</span></h3>
    ${rows || '<p class="hint">Nessun elemento: aggiungi un rettilineo o usa "Disegna percorso".</p>'}
  </section>`;
}

/* ------------------------------------------------------------- STRUTTURE */

/** pulsante della libreria: misure sempre con la loro dicitura */
function libButton(state, s) {
  const on = state.tool === 'add:' + s.key;
  const tip = `${s.name} · lunghezza ${fmt(s.length, 2)} m lungo il percorso, larghezza ${fmt(s.width, 2)} m in trasversale, altezza ${fmt(s.height, 2)} m${s.note ? ' · ' + s.note : ''}`;
  return `<button class="libb${on ? ' on' : ''}" data-act="st.pick:${s.key}" title="${e(tip)}">
    <b>${e(s.name)}</b>
    <i>lung. ${fmt(s.length, 2)} · larg. ${fmt(s.width, 2)} m</i>
    <i class="dim">altezza ${fmt(s.height, 2)} m</i></button>`;
}

/** misure di riferimento della voce di libreria, per confronto */
function standardOf(key) { return STRUCTURE_LIBRARY.find((x) => x.key === key) || null; }
function sizeChanged(s) {
  const std = standardOf(s.key);
  if (!std) return false;
  return Math.abs(s.length - std.length) > 0.005 || Math.abs(s.width - std.width) > 0.005;
}

function structPanel(state) {
  const p = state.project;
  const st = state.analysis.status;
  const groups = ['gimkane', 'barriere', 'rampe', 'altro'];
  const counts = { gimkane: 0, barriere: 0, rampe: 0, altro: 0 };
  const rampTypes = new Set();
  for (const s of p.structures) {
    const g = s.group || 'altro';
    if (counts[g] !== undefined) counts[g]++;
    if (g === 'rampe') rampTypes.add(s.key);
  }
  const need = p.discipline === 'roller'
    ? { gimkane: ROLLER.groups.gimkane, barriere: ROLLER.groups.barriere, rampe: ROLLER.groups.rampe }
    : {};

  const lib = groups.map((g) => {
    const items = STRUCTURE_LIBRARY.filter((s) => s.group === g);
    if (!items.length) return '';
    const q = need[g];
    const head = `<div class="libHead">${e(GROUP_LABELS[g])}` +
      (q ? ` <span class="${counts[g] >= q ? 'cOk' : 'cBad'}">${counts[g]}/${q}</span>` : '') +
      (g === 'rampe' && q ? ` <span class="dim">· ${rampTypes.size}/${ROLLER.groups.rampeTipologie} tipologie</span>` : '') +
      `</div>`;
    const btns = items.map((s) => libButton(state, s)).join('');
    return head + `<div class="lib">${btns}</div>`;
  }).join('');

  const list = p.structures
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.station - b.s.station)
    .map(({ s, i }) => {
      const info = st[s.id] || { level: 'ok' };
      const selCls = state.selection && state.selection.id === s.id ? ' sel' : '';
      const reasons = (info.reasons || []).map((r) => `<li>${e(r)}</li>`).join('');
      const libIt = STRUCTURE_LIBRARY.find((x) => x.key === s.key);
      return `<div class="elCard ${info.level}${selCls}" data-st="${s.id}">
        <div class="elHead"><b>${e(s.name)}</b>
          <span class="badge">${e(GROUP_LABELS[s.group] || 'Altro')}</span>
          <span class="dim">prog. ${fmt(s.station, 1)} m${info.gap != null ? ` · Δ ${fmt(info.gap, 2)} m da ${e(info.prevLabel || '—')}` : ''}</span>
          ${badge(info.level, info.level === 'bad' ? 'posizione non valida' : info.level === 'warn' ? 'da verificare' : 'ok')}
        </div>
        ${libIt && libIt.note ? `<p class="hint small">${e(libIt.note)}</p>` : ''}
        <div class="flds">
          ${txt('Nome', `structures.${i}.name`, s.name)}
        </div>
        <div class="subHead">Misure della struttura ${sizeChanged(s) ? '<span class="badge warn">personalizzate</span>' : ''}</div>
        <div class="flds">
          ${num('Lunghezza <small>nel senso di marcia</small>', `structures.${i}.length`, s.length, { step: 0.1, min: 0.2 })}
          ${num('Larghezza <small>in trasversale</small>', `structures.${i}.width`, s.width, { step: 0.1, min: 0.2 })}
          ${num('Altezza <small>da terra</small>', `structures.${i}.height`, s.height, { step: 0.05 })}
        </div>
        ${libIt ? `<p class="hint small">Misure di riferimento del regolamento: <b>lunghezza ${fmt(libIt.length, 2)} m</b> nel senso di marcia, <b>larghezza ${fmt(libIt.width, 2)} m</b> in trasversale, <b>altezza ${fmt(libIt.height, 2)} m</b>. Se la struttura che hai davvero è diversa, cambia pure i valori qui sopra.
          ${sizeChanged(s) ? btn('st.resetSize', 'Rimetti le misure standard', 'mini', s.id) : ''}</p>` : ''}
        <div class="subHead">Posizione</div>
        <div class="flds">
          ${s.mode === 'path'
          ? num('Progressiva <small>lungo l\'asse</small>', `structures.${i}.station`, s.station, { step: 0.5 }) + num('Scostamento <small>dal centro corsia</small>', `structures.${i}.side`, s.side, { step: 0.25 })
          : num('X', `structures.${i}.x`, s.x, { step: 0.5 }) + num('Y', `structures.${i}.y`, s.y, { step: 0.5 })}
          ${num('Rotazione', `structures.${i}.rotation`, s.rotation, { step: 5, unit: '°' })}
          ${sel('Ancoraggio', `structures.${i}.mode`, s.mode, [['path', 'Sul percorso'], ['free', 'Libera']])}
        </div>
        ${reasons ? `<ul class="reasons">${reasons}</ul>` : ''}
        <div class="row tight">
          ${btn('st.center', 'Centra in corsia', 'mini', s.id)}
          ${btn('st.snapValid', 'Porta in posizione valida', 'mini', s.id)}
          ${btn('st.dup', 'Duplica', 'mini', s.id)}
          ${btn('st.del', 'Elimina', 'mini danger', s.id)}
        </div>
      </div>`;
    }).join('');

  return `
  <section class="grp">
    <h3>Libreria ostacoli <span class="dim">${p.discipline === 'roller' ? 'Art. 64' : 'Art. 102'}</span></h3>
    ${lib}
    <p class="hint">${state.tool && state.tool.startsWith('add:')
      ? 'Tocca la mappa per posizionare la struttura. Tocca di nuovo la voce della libreria per annullare.'
      : 'Scegli un ostacolo e poi tocca la mappa. Dentro ogni sagoma vedi nome e altezza, sui lati le dimensioni. Le quote sono quelle dell\'Allegato 3 (indicative) e restano modificabili.'}</p>
    <div class="row">${btn('st.auto', 'Piazza automaticamente', 'primary')}${btn('clear.open:structures', 'Rimuovi…', 'danger')}</div>
  </section>
  <section class="grp">
    <h3>Ostacoli sul percorso <span class="dim">${p.structures.length}</span></h3>
    ${list || '<p class="hint">Ancora nessun ostacolo.</p>'}
  </section>`;
}

/* ------------------------------------------------------------- PARTENZA */

function startPanel(state) {
  const p = state.project;
  const g = p.startGate, r = p.startRamp;
  const isRoller = p.discipline === 'roller';
  return `
  <section class="grp">
    <h3>Disciplina</h3>
    <div class="seg">
      <button class="segb${isRoller ? ' on' : ''}" data-act="discipline:roller">Roller cross</button>
      <button class="segb${!isRoller ? ' on' : ''}" data-act="discipline:skate">Skate cross</button>
    </div>
    <p class="hint">${isRoller
      ? 'Roller cross (Art. 65): griglia con box di partenza e corsie guidate dopo la linea.'
      : 'Skate cross (Art. 102): 4 gate su rampa di partenza alta al massimo 2 m.'}</p>
  </section>
  <section class="grp">
    <h3>Categoria</h3>
    <div class="seg col">
      ${CATEGORIES.map((c) => `<button class="segb${p.category === c.key ? ' on' : ''}" data-act="cat:${c.key}">${e(c.label)}</button>`).join('')}
    </div>
    <p class="hint">Determina le altezze normate: salti a secco <b>${fmt(categoryInfo(p.category).dryJump * 100, 0)} cm</b> (±2 cm) e sottopassi <b>${fmt(categoryInfo(p.category).underpass * 100, 0)} cm</b>. Cambiando categoria le altezze degli ostacoli interessati vengono aggiornate.</p>
  </section>
  ${isRoller ? `
  <section class="grp">
    <h3>Griglia di partenza</h3>
    ${chk('Mostra la griglia', 'startGate.enabled', g.enabled)}
    <div class="flds">
      ${num('Numero corsie', 'startGate.lanes', g.lanes, { step: 1, unit: '', min: 1, max: 12 })}
      ${num('Larghezza corsia', 'startGate.laneWidth', g.laneWidth, { step: 0.05 })}
      ${num('Profondità box', 'startGate.boxDepth', g.boxDepth, { step: 0.05 })}
      ${num('Corsie guidate dopo la linea', 'startGate.runoutLength', g.runoutLength, { step: 0.5 })}
    </div>
    <p class="hint">Totale fronte di partenza: <b>${fmtM(g.lanes * g.laneWidth, 2)}</b> (${g.lanes} × ${fmtM(g.laneWidth, 2)}).
    Box ${fmt(g.boxDepth, 2)} × ${fmt(g.laneWidth, 2)} m ciascuno. Dopo la linea, ${fmtM(g.runoutLength, 2)} di corsie separate.
    <br>Regolamento: 4 box di 1 m di lunghezza e larghezza pari alle corsie, corsie separate di almeno 1,25 m per 5 m dopo la linea, rettilineo di partenza largo almeno 5 m e lungo almeno 20 m.
    Il <b>primo ostacolo</b> non può stare a meno di <b>12 m dalla linea di partenza</b>.</p>
    ${btn('start.preset', 'Riporta allo standard (4 × 1,25 m)', 'primary')}
  </section>` : `
  <section class="grp">
    <h3>Rampa di partenza</h3>
    ${chk('Rampa di partenza attiva', 'startRamp.enabled', r.enabled)}
    <div class="flds">
      ${txt('Nome', 'startRamp.name', r.name)}
      ${num('Lunghezza', 'startRamp.length', r.length, { step: 0.5, min: 0.5 })}
      ${num('Larghezza', 'startRamp.width', r.width, { step: 0.25, min: 0.5 })}
      ${num('Altezza', 'startRamp.height', r.height, { step: 0.1 })}
    </div>
    <p class="hint">La rampa occupa i primi ${fmtM(r.length, 2)} del tracciato e conta come primo ostacolo.
    <br>Allegato 3: piattaforma 2,00 m a quota 2,00 m e scivolo di 4,80 m inclinato 25° (ingombro a terra 6,35 m).
    Art. 102: 4 gate su rampa di altezza massima 2 m.</p>
  </section>`}`;
}

/* --------------------------------------------------------------- GENERA */

function autoPanel(state) {
  const gp = state.project.genParams;
  const reqs = (gp.curveReqs || []).map((rq, i) => `<div class="reqRow">
      ${num('Raggio interno', `genParams.curveReqs.${i}.radius`, rq.radius, { step: 0.5, min: 0 })}
      ${num('Quante', `genParams.curveReqs.${i}.count`, rq.count, { step: 1, unit: '×', min: 1 })}
      ${btn('gen.delReq', '✕', 'mini danger', String(i))}
    </div>`).join('');

  const cands = (state.candidates || []).map((c, i) => `
    <div class="cand${state.candidateIndex === i ? ' on' : ''}">
      <div class="candThumb">${thumbSVG(c.project, c.analysisCache, 240, 160)}</div>
      <div class="candBody">
        <b>${e(c.name)}</b>
        <div class="dim">${fmtM(c.stats.totalLength, 1)} · ${c.stats.curveCount} curve · ${c.stats.structureCount} strutture</div>
        <div class="candTags">
          ${c.stats.badCount ? badge('bad', `${c.stats.badCount} fuori regola`) : badge('ok', 'regole rispettate')}
          ${c.stats.outsideRuns ? badge('bad', 'esce dall\'area') : ''}
          ${c.trimmed ? badge('warn', 'adattata all\'area') : ''}
        </div>
        ${c.notes.length ? `<ul class="reasons">${c.notes.map((n) => `<li>${e(n)}</li>`).join('')}</ul>` : ''}
        <div class="row tight">${btn('gen.use', 'Usa questa opzione', 'primary', String(i))}</div>
      </div>
    </div>`).join('');

  return `
  <section class="grp">
    <h3>Parametri</h3>
    <p class="hint">I campi vuoti non sono vincolanti: vengono usati solo i parametri che compili.
    <br><b>Varianti da proporre</b> è quante proposte diverse vuoi vedere in fondo alla scheda: ne calcola molte e ti mostra le migliori, da confrontare e scegliere.</p>
    <div class="flds">
      ${num('Larghezza percorso', 'genParams.width', gp.width, { step: 0.25, min: 0.5 })}
      ${num('Lunghezza totale', 'genParams.targetLength', gp.targetLength, { step: 10, hint: 'libera' })}
      ${num('Curve minime', 'genParams.minCurves', gp.minCurves, { step: 1, unit: '', hint: 'libere' })}
      ${num('Numero strutture', 'genParams.structureCount', gp.structureCount, { step: 1, unit: '', hint: 'auto' })}
      ${num('Margine dal bordo', 'genParams.margin', gp.margin, { step: 0.25, min: 0 })}
      ${num('Varianti da proporre', 'genParams.seedCount', gp.seedCount, { step: 1, unit: '', min: 1, max: 12 })}
      ${sel('Schema', 'genParams.strategy', gp.strategy, [['auto', 'Tutti gli schemi'], ['serpentina', 'Serpentina'], ['ovale', 'Ovale'], ['spirale', 'Spirale'], ['organica', 'Libera']])}
    </div>
    ${chk('Ammetti anelli con un secondo passaggio', 'genParams.closedLoop', gp.closedLoop !== false)}
    <p class="hint">Prima il generatore prova a far stare tutto in <b>un giro solo</b>. Se con l'area e i parametri dati non ci sta, e questa opzione è attiva, propone percorsi che <b>rientrano in partenza</b> e ripassano una seconda volta: solo per i metri che mancano, senza chiudere per forza un secondo giro (per esempio «giro da 160 m + 115 m»). Mai più di due passaggi. Le proposte sono marcate «anello».</p>
  </section>
  <section class="grp">
    <h3>Curve richieste</h3>
    ${reqs || '<p class="hint">Nessun vincolo di raggio.</p>'}
    ${btn('gen.addReq', '+ Aggiungi raggio')}
    <p class="hint">Esempio: 4 curve con raggio 8 m. Il generatore le preferisce e, se non riesce a inserirle tutte nell'area, te lo scrive nella scheda dell'opzione.</p>
  </section>
  <section class="grp">
    <h3>Generazione</h3>
    <div class="row">${btn('gen.run', 'Genera opzioni', 'primary')}${btn('gen.runMore', 'Altre varianti')}</div>
    ${state.generating ? '<p class="hint">Sto calcolando…</p>' : ''}
    <div class="cands">${cands || '<p class="hint">Nessuna opzione ancora generata.</p>'}</div>
  </section>`;
}

/* --------------------------------------------------------------- REGOLE */

function rulesPanel(state) {
  const r = state.project.rules;
  const roller = state.project.discipline === 'roller';
  return `
  <section class="grp">
    <h3>Distanze fra ostacoli</h3>
    <div class="flds">
      ${num('Distanza minima', 'rules.minGap', r.minGap, { step: 0.5, min: 0 })}
      ${num('Distanza massima', 'rules.maxGap', r.maxGap, { step: 0.5, min: 0 })}
      ${num('Partenza → 1° ostacolo', 'rules.firstObstacleMin', r.firstObstacleMin, { step: 0.5, min: 0 })}
      ${num('Ultimo ostacolo → arrivo', 'rules.finishMin', r.finishMin, { step: 0.5, min: 0 })}
    </div>
    <p class="hint">Valgono fra due ostacoli consecutivi: <b>anche una curva è un ostacolo</b>. Fuori intervallo la struttura diventa <b class="cBad">rossa</b>, dentro <b class="cOk">verde</b>. Nessun blocco: puoi comunque lasciarla lì.
    ${roller ? '<br>Regolamento roller cross: minima <b>5 m</b>, massima <b>25 m</b>, <b>12 m</b> dalla linea di partenza al primo ostacolo e <b>10 m</b> fra ultimo ostacolo e arrivo.' : '<br>Per lo skate cross il regolamento non fissa distanze fra gli ostacoli: questi valori sono solo di lavoro.'}</p>
  </section>
  <section class="grp">
    <h3>Corsia e curve</h3>
    <div class="flds">
      ${num('Larghezza minima', 'rules.minWidth', r.minWidth, { step: 0.25, min: 0 })}
      ${num('Larghezza nominale', 'rules.maxWidth', r.maxWidth, { step: 0.25, min: 0 })}
      ${num('Raggio interno minimo', 'rules.minRadius', r.minRadius, { step: 0.5, min: 0, hint: '0 = libero' })}
    </div>
    <p class="hint">${roller
      ? 'Regolamento: larghezza minima <b>3,5 m</b>, ma <b>5 m</b> sul rettilineo di partenza e sulla prima curva; servono almeno <b>2 curve a destra e 2 a sinistra</b>; lunghezza totale <b>250–300 m</b>.'
      : 'Regolamento skate cross: larghezza minima <b>5 m</b> e almeno <b>2 curve con raggio inferiore a 5 m</b>.'}</p>
    ${chk('Segnala ciò che esce dall\'area', 'rules.checkArea', r.checkArea)}
    ${chk('Mostra la verifica di conformità al regolamento', 'rules.regCheck', r.regCheck !== false)}
    <div class="row">
      ${btn('rules.preset', 'Valori di regolamento', 'primary')}
      ${btn('rules.reset', 'Ripristina predefiniti')}
    </div>
  </section>`;
}

/* -------------------------------------------------------------- VERIFICA */

function checkPanel(state) {
  const a = state.analysis;
  const s = a.stats;
  const issues = a.issues.map((i) => `<li class="iss ${i.level}"${i.target ? ` data-act="focus" data-id="${e(i.target)}"` : ''}>${e(i.text)}</li>`).join('');
  const checks = (a.checks || []).map((c) =>
    `<li class="iss ${c.ok ? 'ok' : 'bad'}">${e(c.label)} — <span class="dim">${e(c.detail)}</span></li>`).join('');
  const radii = Object.entries(s.curvesByRadius).map(([r, n]) => `${n}× R${r}`).join(' · ') || '—';
  const regList = a.regulation || [];
  const regKo = regList.filter((c) => !c.ok).length;
  const reg = regList.map((c) =>
    `<li class="iss ${c.ok ? 'ok' : 'bad'}"><b>${c.ok ? '✓' : '✕'}</b> ${e(c.label)} — <span class="dim">${e(c.detail)}${c.ref ? ' · ' + e(c.ref) : ''}</span></li>`).join('');
  return `
  <section class="grp">
    <h3>Dati del percorso</h3>
    <table class="tbl kv">
      <tr><th>Sviluppo asse</th><td>${fmtM(s.totalLength, 2)}</td></tr>
      ${s.asymmetric ? `<tr><th>Sviluppo in mezzeria <span class="dim">misura di regolamento</span></th><td>${fmtM(s.centerLength, 2)}</td></tr>` : ''}
      <tr><th>di cui rettilinei</th><td>${fmtM(s.straightLength, 2)}</td></tr>
      <tr><th>di cui curve</th><td>${fmtM(s.curveLength, 2)}</td></tr>
      <tr><th>Curve</th><td>${s.curveCount} (${radii})</td></tr>
      <tr><th>di cui destra / sinistra</th><td>${s.curvesRight} / ${s.curvesLeft}</td></tr>
      <tr><th>Strutture</th><td>${s.structureCount}</td></tr>
      <tr><th>Larghezza corsia</th><td>${fmtM(s.minWidth, 2)} – ${fmtM(s.maxWidth, 2)}</td></tr>
      <tr><th>Superficie area</th><td>${fmt(s.areaValue, 1)} m²</td></tr>
      <tr><th>Superficie pista</th><td>${fmt(s.areaUsed, 1)} m² (${fmt(s.areaValue ? (s.areaUsed / s.areaValue) * 100 : 0, 0)}%)</td></tr>
      <tr><th>Incroci</th><td>${s.crossings}</td></tr>
    </table>
  </section>
  ${reg ? `<section class="grp">
    <h3>Conformità al regolamento <span class="dim">${regKo ? regKo + ' da sistemare' : 'tutto a posto'}</span></h3>
    <ul class="issues">${reg}</ul>
    <p class="hint">${e(REG_SOURCE)}. Le quote dei disegni (Allegato 3) sono dichiarate indicative dal regolamento stesso.</p>
  </section>` : ''}
  ${checks ? `<section class="grp"><h3>Parametri richiesti</h3><ul class="issues">${checks}</ul></section>` : ''}
  <section class="grp">
    <h3>Segnalazioni <span class="dim">${a.issues.length}</span></h3>
    ${issues ? `<ul class="issues">${issues}</ul>` : '<p class="hint cOk">Tutto nei limiti impostati.</p>'}
  </section>
  <section class="grp">
    <h3>Esporta</h3>
    <div class="row">
      ${btn('exp.png', 'PNG')}${btn('exp.svg', 'SVG')}${btn('exp.csv', 'Distinta CSV')}${btn('exp.json', 'Progetto JSON')}
    </div>
  </section>`;
}

/* ---------------------------------------------------------------- TAVOLA */

function ta(labelTxt, bind, value, rows = 3) {
  return `<label class="fld area"><span>${e(labelTxt)}</span><textarea data-bind="${bind}" rows="${rows}">${e(value || '')}</textarea></label>`;
}

function platePanel(state) {
  const pl = state.project.plate;
  const auto = autoScale(state.project, pl.sheet, pl.orientation);
  const scale = pl.scale === 'auto' ? auto : +pl.scale;
  const size = sheetSize(pl.sheet, pl.orientation);
  const b = G.polygonBounds(state.project.area.points);
  const wmm = (b.w * 1000) / scale, hmm = (b.h * 1000) / scale;
  let preview = '', pages = 1, fits = true;
  try {
    const set = buildPlateSet(state.project, state.analysis, { ...pl, mapsKey: state.mapsKey });
    preview = set.pages[0].svg.replace(/^<\?xml[^>]*\?>\s*/, '');
    pages = set.pages.length;
    fits = set.fits;
  } catch (err) {
    preview = `<p class="hint cBad">Anteprima non disponibile: ${e(err.message)}</p>`;
  }

  return `
  <section class="grp">
    <h3>Foglio e scala</h3>
    <div class="flds">
      ${sel('Formato', 'plate.sheet', pl.sheet, Object.keys(SHEETS).map((k) => [k, `${k} (${SHEETS[k][0]}×${SHEETS[k][1]} mm)`]))}
      ${sel('Orientamento', 'plate.orientation', pl.orientation, [['landscape', 'Orizzontale'], ['portrait', 'Verticale']])}
      ${sel('Scala', 'plate.scale', pl.scale, [['auto', `Automatica (1:${auto})`], ...SCALES.map((s) => [String(s), `1:${s}`])])}
      ${num('Progressive ogni', 'plate.stationStep', pl.stationStep, { step: 5, min: 0, hint: '0 = nessuna' })}
    </div>
    <p class="hint">Foglio ${fmt(size.w, 0)}×${fmt(size.h, 0)} mm · a <b>1:${scale}</b> l'area di ${fmtM(b.w, 1)}×${fmtM(b.h, 1)} occupa <b>${fmt(wmm, 0)}×${fmt(hmm, 0)} mm</b>.
    ${fits ? 'Stampando al 100% le misure sul foglio sono in scala.' : '<b class="cBad">A questa scala il disegno non entra nel foglio: scegli una scala più piccola o un formato più grande.</b>'}</p>
    ${chk('Griglia metrica di riferimento', 'plate.grid', pl.grid)}
    ${chk('Includi la distinta degli ostacoli', 'plate.schedule', pl.schedule !== false)}
    ${chk('Includi la verifica di conformità', 'plate.compliance', pl.compliance !== false)}
  </section>
  <section class="grp">
    <h3>Cartiglio</h3>
    <div class="flds">
      ${txt('Organizzazione', 'plate.organization', pl.organization, { ph: 'A.S.D. ...' })}
      ${txt('Località', 'plate.location', pl.location, { ph: 'Campo, città' })}
      ${txt('Redatto da', 'plate.author', pl.author)}
      ${txt('Data', 'plate.date', pl.date, { ph: 'oggi' })}
      ${txt('Pavimentazione', 'plate.surface', pl.surface, { ph: 'asfalto, cemento…' })}
    </div>
    ${ta('Note', 'plate.notes', pl.notes)}
  </section>
  <section class="grp">
    <h3>Produci la tavola <span class="dim">${pages} fogli</span></h3>
    <div class="row">
      ${btn('plate.print', '🖨 Stampa / PDF', 'primary')}
      ${btn('plate.svg', 'SVG')}
      ${btn('plate.png', 'PNG 200 dpi')}
    </div>
    <p class="hint">Per il PDF in scala: <b>Stampa → Salva come PDF</b>, formato ${pl.sheet} ${pl.orientation === 'portrait' ? 'verticale' : 'orizzontale'}, margini <b>nessuno</b> e scala <b>100%</b> (non "adatta alla pagina").</p>
  </section>
  <section class="grp">
    <h3>Anteprima foglio 1</h3>
    <div class="platePrev">${preview}</div>
  </section>`;
}

/* ----------------------------------------------------------------- CLOUD */

function cloudPanel(state) {
  const u = state.user;
  const cfg = state.firebaseConfig;
  const cloudList = (state.cloudProjects || []).map((p) => `<li>
      <b>${e(p.name)}</b><span class="dim">${new Date(p.updatedAt || 0).toLocaleString('it-IT')}</span>
      <span class="row tight">${btn('cloud.open', 'Apri', 'mini', p.id)}${btn('cloud.del', '✕', 'mini danger', p.id)}</span>
    </li>`).join('');
  const localList = (state.localProjects || []).map((p) => `<li>
      <b>${e(p.name)}</b><span class="dim">${new Date(p.updatedAt || 0).toLocaleString('it-IT')}</span>
      <span class="row tight">${btn('loc.open', 'Apri', 'mini', p.id)}${btn('loc.del', '✕', 'mini danger', p.id)}</span>
    </li>`).join('');

  return `
  <section class="grp">
    <h3>Account</h3>
    ${!cfg ? `<p class="hint">Firebase non è ancora configurato: l'app sta salvando <b>solo in questo browser</b>.</p>`
      : u ? `<p class="hint cOk">Connesso come <b>${e(u.name || u.email || 'utente anonimo')}</b>${u.anon ? ' (accesso anonimo)' : ''}.</p>`
        : `<p class="hint">Firebase configurato. Accedi per salvare sul cloud.</p>`}
    <div class="row">
      ${!u ? btn('cloud.google', 'Accedi con Google', 'primary') + btn('cloud.anon', 'Accesso anonimo') : btn('cloud.signout', 'Esci')}
      ${u ? btn('cloud.save', 'Salva sul cloud', 'primary') + btn('cloud.list', 'Aggiorna elenco') : ''}
    </div>
  </section>
  ${u ? `<section class="grp"><h3>Progetti sul cloud</h3><ul class="plist">${cloudList || '<li class="dim">nessuno</li>'}</ul></section>` : ''}
  <section class="grp">
    <h3>Progetti in questo browser</h3>
    <div class="row">${btn('loc.save', 'Salva qui', 'primary')}${btn('proj.new', 'Nuovo progetto')}${btn('imp.json', 'Importa JSON')}</div>
    <ul class="plist">${localList || '<li class="dim">nessuno</li>'}</ul>
  </section>
  <section class="grp">
    <h3>Configurazione Firebase</h3>
    <p class="hint">Incolla qui l'oggetto <code>firebaseConfig</code> della tua app web (Console Firebase → Impostazioni progetto → Le tue app). Resta salvato in questo browser.</p>
    <textarea id="cfgBox" rows="8" spellcheck="false" placeholder='{ "apiKey": "...", "authDomain": "...", "projectId": "...", "appId": "..." }'>${cfg ? e(JSON.stringify(cfg, null, 2)) : ''}</textarea>
    <div class="row">${btn('cloud.saveCfg', 'Salva configurazione', 'primary')}${btn('cloud.clearCfg', 'Rimuovi', 'danger')}</div>
  </section>`;
}

/* --------------------------------------------- finestra: svuota il disegno */

export function clearDialogHTML(state) {
  const sel = state.clearSel || {};
  const els = state.project.track.elements;
  const nStraight = els.filter((e) => e.type === 'straight').length;
  const nArc = els.filter((e) => e.type === 'arc').length;

  // strutture presenti, raggruppate come nel regolamento
  const byType = new Map();
  for (const s of state.project.structures) {
    const key = s.key || 'generica';
    const it = byType.get(key) || { key, group: s.group || 'altro', name: s.name, n: 0 };
    it.n++;
    byType.set(key, it);
  }
  const groups = ['gimkane', 'barriere', 'rampe', 'altro'];
  const struct = groups.map((g) => {
    const items = [...byType.values()].filter((x) => x.group === g);
    if (!items.length) return '';
    const allOn = items.every((x) => sel.types && sel.types[x.key]);
    return `<div class="clGroup">
      <label class="clRow head">
        <input type="checkbox" data-act="clear.group:${g}"${allOn ? ' checked' : ''}>
        <b>${e(GROUP_LABELS[g] || g)}</b>
        <span class="dim">${items.reduce((a, x) => a + x.n, 0)}</span>
      </label>
      ${items.map((x) => `<label class="clRow sub">
        <input type="checkbox" data-act="clear.type:${e(x.key)}"${sel.types && sel.types[x.key] ? ' checked' : ''}>
        <span>${e(x.name)}</span><span class="dim">${x.n}</span>
      </label>`).join('')}
    </div>`;
  }).join('');

  const nSelStruct = [...byType.values()].filter((x) => sel.types && sel.types[x.key]).reduce((a, x) => a + x.n, 0);
  const nSelEl = (sel.straight ? nStraight : 0) + (sel.arc ? nArc : 0);

  return `<div class="mdlBox">
    <header class="mdlHead">
      <h3>Svuota il disegno</h3>
      <button class="mdlX" data-act="modal.close" title="Chiudi">✕</button>
    </header>
    <div class="mdlBody">
      <p class="hint">È tutto selezionato: togli la spunta a ciò che vuoi <b>mantenere</b>. Si può annullare con Ctrl/⌘ + Z.</p>

      <h4>Percorso</h4>
      ${els.length ? `<div class="clGroup">
        <label class="clRow"><input type="checkbox" data-act="clear.el:straight"${sel.straight ? ' checked' : ''}><span>Rettilinei</span><span class="dim">${nStraight}</span></label>
        <label class="clRow"><input type="checkbox" data-act="clear.el:arc"${sel.arc ? ' checked' : ''}><span>Curve</span><span class="dim">${nArc}</span></label>
      </div>` : '<p class="hint dim">Nessun tratto disegnato.</p>'}

      <h4>Strutture</h4>
      ${struct || '<p class="hint dim">Nessuna struttura sul percorso.</p>'}

      <p class="hint">La zona di partenza non viene toccata: si disattiva dalla scheda <b>Partenza</b>.</p>
    </div>
    <footer class="mdlFoot">
      <div class="row tight" style="margin:0">
        ${btn('clear.all', 'Seleziona tutto', 'mini')}
        ${btn('clear.none', 'Deseleziona tutto', 'mini')}
      </div>
      <div class="row tight" style="margin:0">
        ${btn('modal.close', 'Annulla')}
        <button class="btn danger" data-act="clear.apply"${!nSelEl && !nSelStruct ? ' disabled' : ''}>
          Elimina ${nSelEl + nSelStruct} element${nSelEl + nSelStruct === 1 ? 'o' : 'i'}
        </button>
      </div>
    </footer>
  </div>`;
}

/* ------------------------------------------- barra strumenti sul disegno */

/* icone vettoriali dei tasti: più chiare di un'emoji per rettilineo,
   curva, arrivo e quota */
const ICO = {
  plus: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>`,
  minus: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 12h13"/></svg>`,
  fit: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V5.5a1.5 1.5 0 0 1 1.5-1.5H9"/><path d="M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9"/><path d="M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15"/><path d="M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/></svg>`,
  labels: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h10M4 12h16M4 17h7"/><path d="M17 5.5v3M15.5 7h3"/></svg>`,
  grid: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="1.6"/><path d="M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16"/></svg>`,
  pencil: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 19.5 1-4 10-10a1.8 1.8 0 0 1 2.5 0l.5.5a1.8 1.8 0 0 1 0 2.5l-10 10z"/><path d="m14 7 3 3"/></svg>`,
  straight: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 14h10"/><path d="M17.5 5.5v7M14 9h7"/></svg>`,
  arc: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 18.5A12 12 0 0 1 11 7"/><path d="M17.5 5.5v7M14 9h7"/></svg>`,
  flag: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 3.5v17"/><path d="M5.5 5h13v7.5h-13z"/><path d="M5.5 5h4.3v3.7H5.5zM14.2 5h4.3v3.7h-4.3zM9.8 8.7h4.4v3.8H9.8z" fill="currentColor" stroke="none"/></svg>`,
  ruler: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 12h17"/><path d="M3.5 8v8M20.5 8v8"/><path d="m7 9-2.5 3L7 15M17 9l2.5 3-2.5 3"/></svg>`,
  area: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 17.5 7 6.5l6.5 3.5L20.5 6l-2.5 11.5z"/><circle cx="7" cy="6.5" r="1.4"/><circle cx="20.5" cy="6" r="1.4"/><circle cx="18" cy="18" r="1.4"/><circle cx="3.5" cy="17.5" r="1.4"/></svg>`,
  globe: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="3.4" ry="8"/><path d="M4.4 9.2h15.2M4.4 14.8h15.2"/></svg>`,
  blocks: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="13" width="7" height="6.5" rx="1"/><rect x="13.5" y="13" width="7" height="6.5" rx="1"/><rect x="8.5" y="4.5" width="7" height="6.5" rx="1"/></svg>`,
  wand: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19 16 8"/><path d="m14.5 4.5 1.2 2.6 2.8 1-2.8 1-1.2 2.6-1.1-2.6-2.9-1 2.9-1z"/><path d="M19 14.5l.7 1.5 1.6.6-1.6.6-.7 1.5-.7-1.5-1.6-.6 1.6-.6z"/></svg>`,
  height: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5v17"/><path d="M8.5 7 12 3.5 15.5 7M8.5 17 12 20.5 15.5 17"/><path d="M3.5 20.5h17"/></svg>`,
  cube: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.2 20.2 8v8L12 20.8 3.8 16V8z"/><path d="M3.8 8 12 12.6 20.2 8M12 12.6v8.2"/></svg>`,
  spinL: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4h-4"/></svg>`,
  spinR: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v4h4"/></svg>`,
  zones: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="8" height="6" rx="1.2"/><rect x="13" y="4.5" width="8" height="6" rx="1.2" stroke-dasharray="3 2"/><rect x="3" y="13.5" width="18" height="6" rx="1.2" stroke-dasharray="3 2"/></svg>`,
  nodes: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 17.5c0-6 4.5-11 12-11"/><circle cx="6" cy="17.5" r="2.3"/><circle cx="18" cy="6.5" r="2.3"/></svg>`,
  trash: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 6.5h15"/><path d="M9 6.5V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1.5"/><path d="M6.5 6.5 7.4 19a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9l.9-12.5"/><path d="M10 10v6M14 10v6"/></svg>`,
};

const toolBtn = (act, icon, label, on = false, cls = '') =>
  `<button class="ft${on ? ' on' : ''} ${cls}" data-act="${e(act)}" title="${e(label)}" aria-label="${e(label)}">${icon}</button>`;

export function toolbarHTML(state) {
  const t = state.tool || '';
  const picking = t.startsWith('add:');
  if (state.view3d) {
    const cam = state.cam3d || {};
    return [
      toolBtn('view3d.toggle', ICO.pencil, 'Torna al disegno', false),
      '<div class="ftSep"></div>',
      toolBtn('view3d.spin:sx', ICO.spinL, 'Gira a sinistra'),
      toolBtn('view3d.spin:dx', ICO.spinR, 'Gira a destra'),
      toolBtn('view3d.preset:alto', ICO.grid, 'Vista dall\'alto'),
      toolBtn('view3d.preset:fronte', ICO.straight, 'Vista di fronte'),
      toolBtn('view3d.preset:iso', ICO.cube, 'Vista a tre quarti'),
      '<div class="ftSep"></div>',
      toolBtn('view3d.fit', ICO.fit, 'Inquadra tutto'),
      toolBtn('view3d.zscale', ICO.height, `Altezze ${(cam.zScale || 1) === 1 ? 'reali' : 'esagerate ' + String(cam.zScale).replace('.', ',') + '×'}`, (cam.zScale || 1) !== 1),
      toolBtn('view3d.labels', ICO.labels, 'Mostra o nascondi i nomi', cam.labels !== false),
    ].join('');
  }
  return [
    toolBtn('view.zoomIn', ICO.plus, 'Ingrandisci'),
    toolBtn('view.zoomOut', ICO.minus, 'Riduci'),
    toolBtn('view.fit', ICO.fit, 'Inquadra tutto'),
    toolBtn('labels.toggle', ICO.labels, 'Mostra o nascondi le quote', state.showLabels !== false),
    toolBtn('snap.toggle', ICO.grid, 'Aggancio alla griglia (25 cm)', !!state.snap),
    '<div class="ftSep"></div>',
    toolBtn('tool:draw', ICO.pencil, 'Disegna il percorso', t === 'draw'),
    toolBtn('el.addStraight', ICO.straight, 'Aggiungi un rettilineo in coda'),
    toolBtn('el.addArc', ICO.arc, 'Aggiungi una curva in coda'),
    toolBtn('tool:finish', ICO.flag, 'Sposta la linea di arrivo sul percorso', t === 'finish'),
    toolBtn('mode.quota', ICO.ruler, 'Modalità quota: tutto bloccato, misuri sulla pista', state.mode === 'quota'),
    '<div class="ftSep"></div>',
    toolBtn('fly:add', ICO.nodes, 'Opzioni dei tratti del percorso', state.flyout === 'add'),
    toolBtn('area.toggleEdit', ICO.area, 'Modifica i lati dell\'area', state.mode === 'area'),
    toolBtn('fly:map', ICO.globe, 'Sfondo satellitare sotto il disegno',
      state.flyout === 'map' || state.mode === 'map' || !!(state.project.basemap && state.project.basemap.on)),
    toolBtn('fly:extra', ICO.zones, 'Zone e vie di fuga', state.flyout === 'extra'),
    toolBtn('fly:struct', ICO.blocks, 'Libreria ostacoli', state.flyout === 'struct' || picking),
    toolBtn('fly:gen', ICO.wand, 'Genera il percorso', state.flyout === 'gen'),
    toolBtn('view3d.toggle', ICO.cube, 'Vista 3D del percorso'),
    '<div class="ftSep"></div>',
    toolBtn('clear.open:all', ICO.trash, 'Svuota il disegno', false, 'danger'),
  ].join('');
}

export function flyoutHTML(state) {
  const f = state.flyout;
  if (!f) return '';
  const head = (title) => `<header class="flyHead"><b>${e(title)}</b>
    <button class="mdlX" data-act="fly:none" title="Chiudi">✕</button></header>`;

  if (f === 'add') {
    const t = state.project.track;
    return `<div class="flyBox">${head('Tratti del percorso')}
      <div class="flyBody">
        <div class="flyRow">${btn('track.closeLoop', 'Chiudi l\'anello alla partenza', 'primary')}</div>
        <div class="flds">
          ${num('Raggio interno predefinito', 'ui.drawRadius', state.drawRadius, { step: 0.5, min: 0 })}
          ${num('Larghezza corsia', 'track.defaultWidth', t.defaultWidth, { step: 0.25, min: 0.5 })}
        </div>
        <div class="flyRow">${btn('track.applyWidthAll', 'Applica la larghezza a tutti', 'mini')}</div>
        <p class="hint">I tasti <b>+ rettilineo</b> e <b>+ curva</b> sono nella barra a sinistra, subito sotto la matita. Con la matita: primo clic la partenza, poi la corsia si allunga col puntatore e un secondo clic la fissa.</p>
      </div>
    </div>`;
  }

  if (f === 'map') {
    const bm = state.project.basemap;
    const prov = provider(bm.provider);
    const needKey = prov.needsKey && !state.mapsKey;
    return `<div class="flyBox wide">${head('Sfondo satellitare')}
      <div class="flyBody">
        <div class="flyRow">
          ${btn('map.toggle', bm.on ? 'Acceso' : 'Accendi', bm.on ? 'primary' : '')}
          ${bm.on ? btn('map.lock', bm.locked ? 'Fissato' : 'Fissa', bm.locked ? 'primary' : '') : ''}
          ${bm.on && !bm.locked ? btn('map.move', state.mode === 'map' ? 'Sposto' : 'Sposta/ruota', state.mode === 'map' ? 'primary' : '') : ''}
        </div>
        ${bm.on ? `
        <div class="flds">
          ${txt('Link di Google Maps o coordinate', 'ui.placeText', state.placeText, { ph: 'https://maps.google.com/… · 45.0836, 7.7064' })}
        </div>
        <div class="flyRow">${btn('map.place', 'Porta qui lo sfondo', 'primary')}${btn('map.here', 'La mia posizione')}</div>
        ${state.mode === 'map' ? `<div class="seg mini">
          <button class="segb${state.mapDrag !== 'rotate' ? ' on' : ''}" data-act="map.drag:move">Sposta</button>
          <button class="segb${state.mapDrag === 'rotate' ? ' on' : ''}" data-act="map.drag:rotate">Ruota</button>
        </div>` : ''}
        <div class="flds">
          ${sel('Immagini', 'basemap.provider', bm.provider, Object.values(PROVIDERS).map((p) => [p.key, p.name]))}
          ${num('Rotazione', 'basemap.rotation', bm.rotation, { step: 1, unit: '°', min: 0, max: 360 })}
        </div>
        ${bm.provider === 'custom' ? `<div class="flds">${txt('Indirizzo delle tessere', 'basemap.customUrl', bm.customUrl, { ph: 'https://…/{z}/{x}/{y}.png' })}</div>` : ''}
        ${rng('Trasparenza', 'basemap.opacity', bm.opacity, { min: 0.1, max: 1, step: 0.05 })}
        ${needKey ? `<div class="flds">${txt('Chiave Maps Static API', 'ui.mapsKey', state.mapsKey, { ph: 'AIza…' })}</div>
          <p class="hint bad">Le immagini di Google si pagano a consumo e richiedono una chiave tua. Senza chiave resta attivo lo sfondo satellitare gratuito.</p>` : ''}
        <p class="hint">${e(prov.credit)}. Il resto dei comandi è nella scheda <b>Area</b>.</p>
        ` : '<p class="hint">Mette sotto il disegno la vista dall\'alto, in scala reale. Si posiziona incollando un link di Google Maps e poi si fissa.</p>'}
      </div>
    </div>`;
  }

  if (f === 'extra') {
    const zs = state.project.zones || [], rs = state.project.runoffs || [];
    return `<div class="flyBox wide">${head('Zone e vie di fuga')}
      <div class="flyBody">
        <div class="flyGroup"><h5>Zone funzionali</h5>
          <div class="lib">${ZONE_KINDS.map((k) => `<button class="libb zoneb" data-act="zone.add:${k.key}">
            <b><span class="zdot" style="background:${k.color}"></span>${e(k.name)}</b>
            <i class="dim">${k.w} × ${k.h} m</i></button>`).join('')}</div>
        </div>
        <div class="flyRow">${btn('runoff.add', '+ Via di fuga', 'primary')}</div>
        <p class="hint">Le zone si trascinano e possono uscire dall'area. Le vie di fuga sono pista <b>fuori gara</b>, in grigio: non entrano nello sviluppo né nei controlli. Il resto dei comandi è nella scheda <b>Area</b>.</p>
        ${zs.length || rs.length ? `<p class="hint">Nel disegno: <b>${zs.length}</b> zone · <b>${rs.length}</b> vie di fuga.</p>` : ''}
      </div>
    </div>`;
  }

  if (f === 'struct') {
    const groups = ['gimkane', 'barriere', 'rampe', 'altro'];
    const body = groups.map((g) => {
      const items = STRUCTURE_LIBRARY.filter((s) => s.group === g);
      if (!items.length) return '';
      return `<div class="flyGroup"><h5>${e(GROUP_LABELS[g] || g)}</h5>
        <div class="lib">${items.map((s) => libButton(state, s)).join('')}</div></div>`;
    }).join('');
    return `<div class="flyBox wide">${head('Libreria ostacoli')}
      <div class="flyBody">
        ${body}
        <div class="flyRow">${btn('st.auto', 'Piazza automaticamente', 'primary')}${btn('clear.open:structures', 'Rimuovi…', 'danger')}</div>
        <p class="hint">Scegli un ostacolo e poi tocca la mappa dove vuoi metterlo.</p>
      </div>
    </div>`;
  }

  if (f === 'gen') {
    const gp = state.project.genParams;
    return `<div class="flyBox">${head('Genera il percorso')}
      <div class="flyBody">
        <div class="flds">
          ${num('Lunghezza totale', 'genParams.targetLength', gp.targetLength, { step: 10, hint: 'libera' })}
          ${num('Larghezza corsia', 'genParams.width', gp.width, { step: 0.25, min: 0.5 })}
          ${num('Varianti', 'genParams.seedCount', gp.seedCount, { step: 1, unit: '', min: 1, max: 12 })}
        </div>
        ${chk('Ammetti anelli con un secondo passaggio', 'genParams.closedLoop', gp.closedLoop !== false)}
        <div class="flyRow">
          ${btn('gen.runHere', 'Genera ora', 'primary')}
          ${btn('tab:auto', 'Tutti i parametri')}
        </div>
        ${state.generating ? '<p class="hint">Sto calcolando…</p>' : ''}
        ${(state.candidates || []).length ? `<p class="hint">${state.candidates.length} proposte pronte nella scheda <b>Genera</b>.</p>` : ''}
      </div>
    </div>`;
  }
  return '';
}

/* ------------------------------------------------------------ barra stato */

export function statusHTML(state) {
  const s = state.analysis.stats;
  const regKo = (state.analysis.regulation || []).filter((c) => !c.ok).length;
  const bad = state.analysis.issues.filter((i) => i.level === 'bad').length;
  const warn = state.analysis.issues.filter((i) => i.level === 'warn').length;
  return `<span><b>${fmtM(s.totalLength, 2)}</b> asse</span>
    <span>${s.curveCount} curve</span>
    <span>${s.structureCount} strutture</span>
    <span>corsia ${fmt(s.minWidth, 2)}–${fmt(s.maxWidth, 2)} m</span>
    ${bad ? `<span class="badge bad" data-act="tab:check">${bad} fuori regola</span>` : `<span class="badge ok">ok</span>`}
    ${warn ? `<span class="badge warn" data-act="tab:check">${warn} da verificare</span>` : ''}
    ${regKo ? `<span class="badge warn" data-act="tab:check">regolamento: ${regKo}</span>` : (state.analysis.regulation || []).length ? '<span class="badge ok" data-act="tab:check">regolamento ✓</span>' : ''}`;
}
