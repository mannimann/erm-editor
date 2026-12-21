/* ============================================================
   pruefung.js  –  Prüfungsmodus (Leistungskontrolle, z. B. mit LernSax) und Korrektur
   Ein Szenario mit „pruefung: true“ (js/szenario.js) öffnet die Aufgabe ohne Lösung, Prüfung und Hinweise.
   Die Schüler geben eine Datei ab (.erm-abgabe.json); die Lehrkraft öffnet sie mit ihrer Szenario-Datei und
   bekommt eine Korrekturliste, die sie als Text in die Korrektur kopiert. Plan: .plan/pruefungsmodus.md
   ============================================================ */
'use strict';

(function () {
  const ABGABE_FORMAT = 'erm-editor-abgabe';
  // Ganze Korrektur als Datei (Lösungsdateien, Abgaben, Korrekturlisten): auf einem anderen Rechner weitermachen
  const KORREKTUR_FORMAT = 'erm-editor-korrektur';
  // Arbeitsstand einer Prüfung: alle Schlüssel mit „pruefung-<id>“ (Stand der Aufgabe, Lernpfad, dieser hier)
  const META_PREFIX = 'erm-editor-pruefung-';
  // Geteilte Schul-PCs: Ein Stand ohne Änderung seit 2 Stunden gehört nicht mehr zu einer laufenden Prüfung
  const ABLAUF_MS = 2 * 60 * 60 * 1000;
  // Diesem Tab gehört der Stand schon (Neuladen fragt nicht erneut); sessionStorage gilt nur für diesen Tab
  const BESTAETIGT_KEY = 'erm-editor-pruefung-bestaetigt';
  const ARTEN = ['entitaet', 'attribut', 'beziehung'];

  let pruefung = null; // laufende Prüfung: { sz, pid, markierungen }
  // { loesungen: [{ sz, daten }], abgaben: [{ datei, abgabe, punkte, kopiert }], index, meldungen, sortierung }
  let korrektur = null;
  // Korrektur im Browser gespeichert (Lösungsdateien, Abgaben, Korrekturlisten), bis die Lehrkraft sie löscht
  const KORREKTUR_KEY = 'erm-editor-korrekturen-v1';

  const text = (v, max) =>
    String(v ?? '')
      .replace(/[<>]/g, '')
      .trim()
      .slice(0, max);

  // ---- Arbeitsstand und Ablauf ----
  function schluessel() {
    try {
      return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    } catch (_e) {
      return [];
    }
  }

  function standLoeschen(pid) {
    schluessel()
      .filter((k) => k.includes(`pruefung-${pid}`))
      .forEach((k) => localStorage.removeItem(k));
  }

  function metaLesen(pid) {
    try {
      return JSON.parse(localStorage.getItem(META_PREFIX + pid)) || null;
    } catch (_e) {
      return null;
    }
  }

  function metaSchreiben() {
    if (!pruefung) return;
    try {
      localStorage.setItem(
        META_PREFIX + pruefung.pid,
        JSON.stringify({ geaendert: Date.now(), markierungen: pruefung.markierungen }),
      );
    } catch (_e) {
      // Speicher voll: Der Stand hält nur bis zum Neuladen
    }
  }

  // Alle Prüfungsstände, deren letzte Änderung länger als ABLAUF_MS her ist, löschen
  function aufraeumen(jetzt = Date.now()) {
    schluessel()
      .filter((k) => k.startsWith(META_PREFIX) && k !== BESTAETIGT_KEY)
      .forEach((k) => {
        const pid = k.slice(META_PREFIX.length);
        const geaendert = metaLesen(pid)?.geaendert;
        if (!(jetzt - geaendert < ABLAUF_MS)) standLoeschen(pid);
      });
  }

  const sitzung = {
    lesen: () => {
      try {
        return sessionStorage.getItem(BESTAETIGT_KEY);
      } catch (_e) {
        return null;
      }
    },
    schreiben: (wert) => {
      try {
        if (wert) sessionStorage.setItem(BESTAETIGT_KEY, wert);
        else sessionStorage.removeItem(BESTAETIGT_KEY);
      } catch (_e) {
        // ohne sessionStorage fragt jedes Neuladen
      }
    },
  };

  // Aufgabe eines Szenarios als Lernpfad, der in keinem Menü steht
  function sonderLernpfad(sz, art) {
    const lernpfad = window.Lernpfad.eigenerLernpfad(sz);
    Object.assign(lernpfad, { id: `${art}-${window.Szenario.pruefungsId(sz)}`, [art]: true });
    // Prüfung: weder Musterlösung noch Prüfung. Überführen aus einem Link: kein ER-Modell (nur sein Bild), die
    // Zeichenfläche bleibt leer – ohne ER-Modell kann relmodel.js auch keine Lösung ausrechnen.
    if (art === 'pruefung')
      lernpfad.aufgaben = lernpfad.aufgaben.map(({ masterlösung, validator, ...a }) =>
        sz.aufgabe === 'rm' && !sz.erm ? { ...a, erm: { nodes: [], edges: [], diagramTitle: sz.titel } } : a,
      );
    window.Lernpfad.setSonderLernpfad(lernpfad);
    return lernpfad;
  }

  // ======================================================================
  // PRÜFUNG (Schüler)
  // ======================================================================

  async function starten(sz) {
    const pid = window.Szenario.pruefungsId(sz);
    const lernpfad = sonderLernpfad(sz, 'pruefung');
    aufraeumen();
    const meta = metaLesen(pid);
    if (meta && sitzung.lesen() !== pid) {
      const uhrzeit = new Date(meta.geaendert).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      // Abbrechen (auch Esc) lässt den Stand stehen: Ein versehentlicher Klick löscht nichts
      const neu = await window.App.showAppModal({
        title: 'Prüfung',
        message: `Auf diesem Gerät gibt es schon eine Bearbeitung dieser Aufgabe (zuletzt geändert um ${uhrzeit} Uhr). Ist das deine?`,
        mode: 'confirm',
        confirmLabel: 'Nein – neu beginnen',
        cancelLabel: 'Ja – weiterarbeiten',
      });
      if (neu) standLoeschen(pid);
    }
    sitzung.schreiben(pid);
    pruefung = { sz, pid, markierungen: metaLesen(pid)?.markierungen || {} };
    metaSchreiben();

    document.body.classList.add('pruefung', `pruefung-${sz.aufgabe}`);
    const titel = document.getElementById('app-title');
    titel.textContent = `Prüfung: ${sz.titel}`;
    titel.title = titel.textContent;
    if (sz.ermBild) ermBildZeigen(ermBildSvg(sz.ermBild));
    // Der Link bleibt in der Adresszeile: Neuladen öffnet die Prüfung wieder. Ausnahme: Die Lehrkraft sieht sich
    // eine Überführen-Prüfung aus ihrer Datei an – deren ER-Modell gehört nicht in eine Adresse, die man kopiert.
    if (!(sz.aufgabe === 'rm' && sz.erm)) {
      const link = `#szenario=${await window.Szenario.packen(window.Szenario.fuerLink(sz))}`;
      window.history.replaceState(null, '', window.location.pathname + link);
    }
    return window.App.startLernpfad(lernpfad.id, true);
  }

  // ---- Überführen: Bild des ER-Modells statt seiner Daten (Format: Szenario.pruefeErmBild). Aus der
  // Zeichenfläche der Lehrkraft kommen nur Formen, Linien und Beschriftungen – wer womit verbunden ist, steht
  // nirgends, und der Link bleibt kurz. ----
  function ermBildAusEditor() {
    const r = (n) => Math.round(Number(n) || 0);
    const attr = (el, ...namen) => namen.map((n) => r(el.getAttribute(n)));
    const k = [...document.querySelectorAll('#nodes-layer .node')].map((g) => {
      const [, x, y] = /translate\(\s*([-\d.]+)[,\s]+([-\d.]+)/.exec(g.getAttribute('transform')) || [0, 0, 0];
      const form = g.querySelector('rect, ellipse, polygon');
      const zeilen = [...g.querySelectorAll('text tspan')].map((t) => t.textContent);
      const text = zeilen.length ? zeilen.join('\n') : g.querySelector('text')?.textContent || '';
      const pk = g.classList.contains('node-attribute') && g.querySelector(':scope > line') ? 1 : 0;
      if (form.tagName === 'rect') return ['e', r(x), r(y), ...attr(form, 'width', 'height'), text, 0];
      if (form.tagName === 'ellipse') return ['a', r(x), r(y), ...attr(form, 'rx', 'ry'), text, pk];
      const p = form
        .getAttribute('points')
        .split(/[\s,]+/)
        .map(Number); // 0,-h/2 w/2,0 0,h/2 -w/2,0
      return ['r', r(x), r(y), r(p[2] * 2), r(p[5] * 2), text, 0];
    });
    const l = [...document.querySelectorAll('#edges-layer line.edge-line')].flatMap((el) =>
      attr(el, 'x1', 'y1', 'x2', 'y2'),
    );
    const z = [...document.querySelectorAll('#edges-layer text.edge-label')].flatMap((el) => [
      ...attr(el, 'x', 'y'),
      el.textContent,
    ]);
    // Ausschnitt: alle Formen und Zahlen mit Rand
    const xs = [];
    const ys = [];
    k.forEach(([art, x, y, a, b]) => {
      const [w, h] = art === 'a' ? [a, b] : [a / 2, b / 2];
      xs.push(x - w, x + w);
      ys.push(y - h, y + h);
    });
    for (let i = 0; i < z.length; i += 3) {
      xs.push(z[i], z[i] + 12);
      ys.push(z[i + 1] - 14, z[i + 1]);
    }
    const rand = 12;
    const [x0, y0] = [Math.min(...xs) - rand, Math.min(...ys) - rand];
    return { v: [x0, y0, Math.max(...xs) + rand - x0, Math.max(...ys) + rand - y0], k, l, z };
  }

  // Zeichnet wie js/diagram.js (renderNode, renderEdge), nur ohne Kennungen
  function ermBildSvg({ v, k, l, z }) {
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const teile = [`<rect x="${v[0]}" y="${v[1]}" width="${v[2]}" height="${v[3]}" fill="#fff"/>`];
    for (let i = 0; i + 3 < l.length; i += 4)
      teile.push(
        `<line x1="${l[i]}" y1="${l[i + 1]}" x2="${l[i + 2]}" y2="${l[i + 3]}" stroke="#475569" stroke-width="2"/>`,
      );
    for (let i = 0; i + 2 < z.length; i += 3)
      teile.push(
        `<text x="${z[i]}" y="${z[i + 1]}" font-size="13" font-weight="700" fill="#1e293b">${esc(z[i + 2])}</text>`,
      );
    k.forEach(([art, x, y, a, b, text, pk]) => {
      const form = {
        e: `<rect x="${-a / 2}" y="${-b / 2}" width="${a}" height="${b}" fill="#dbeafe" stroke="#2563eb" stroke-width="2"/>`,
        a: `<ellipse rx="${a}" ry="${b}" fill="#fef3c7" stroke="#d97706" stroke-width="2"/>`,
        r: `<polygon points="0,${-b / 2} ${a / 2},0 0,${b / 2} ${-a / 2},0" fill="#dcfce7" stroke="#16a34a" stroke-width="2"/>`,
      }[art];
      const zeilen = String(text).split('\n');
      const zeile = (t, i) => `<tspan x="0" y="${i * 14 - ((zeilen.length - 1) * 14) / 2}">${esc(t)}</tspan>`;
      const breite = Math.max(8, text.trim().length * 7.1) / 2; // Unterstrich wie makePrimaryKeyDecoration
      teile.push(
        `<g transform="translate(${x},${y})">${form}<text text-anchor="middle" dominant-baseline="middle" font-size="13" fill="#1e293b"${pk ? ' font-weight="800"' : ''}>${zeilen.map(zeile).join('')}</text>${
          pk
            ? `<line x1="${-breite}" x2="${breite}" y1="8" y2="8" stroke="#1e293b" stroke-width="2.5" stroke-linecap="round"/>`
            : ''
        }</g>`,
      );
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${v[2]}" height="${v[3]}" viewBox="${v.join(' ')}" font-family="system-ui, 'Segoe UI', sans-serif">${teile.join('')}</svg>`;
  }

  // Das Bild über der (leeren) Zeichenfläche; Klick wechselt zwischen eingepasst und Originalgröße.
  // Als <img> geladen, darum liefe in einem präparierten Bild auch kein Skript.
  function ermBildZeigen(svg) {
    const box = ermBildElement(svg, 'ER-Modell der Aufgabe');
    box.id = 'pruefung-erm-bild';
    document.getElementById('canvas-container').appendChild(box);
  }

  function ermBildElement(svg, alt) {
    const box = document.createElement('div');
    box.className = 'erm-bild';
    const img = document.createElement('img');
    img.alt = alt;
    img.title = 'Klicken: Originalgröße / einpassen';
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.addEventListener('load', () => URL.revokeObjectURL(img.src), { once: true });
    img.addEventListener('click', () => box.classList.toggle('gross'));
    box.appendChild(img);
    return box;
  }

  // Jede Änderung (ER-Modell, Relationen, Textmarker) hält den Stand frisch
  function beruehrt() {
    if (pruefung && window.Lernpfad?.state?.lernpfadId === `pruefung-${pruefung.pid}`) metaSchreiben();
  }

  function abgabeDaten() {
    const { sz, pid, markierungen } = pruefung;
    const s = window.AppState.state;
    return {
      format: ABGABE_FORMAT,
      version: 1,
      pruefungsId: pid,
      titel: sz.titel,
      name: pruefung.name,
      aufgabe: sz.aufgabe,
      abgegeben: new Date().toISOString(),
      ...(sz.aufgabe === 'erm'
        ? { erm: { nodes: s.nodes, edges: s.edges } }
        : {
            relationen: window.RelModel.getStudentRelations().map((r) => ({
              name: r.name,
              attrs: r.attrs.map((a) => ({ name: a.name, isPk: !!a.isPk, isFk: !!a.isFk })),
            })),
          }),
      markierungen,
    };
  }

  function herunterladen(daten, dateiname) {
    const blob = new Blob([JSON.stringify(daten, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = dateiname;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function abgeben() {
    if (!pruefung) return;
    const name = await window.App.showAppModal({
      title: 'Abgeben',
      message: 'Trage deine Klasse und deinen Namen ein, \nz. B. 9c-Mustermann-Max.',
      mode: 'confirm',
      eingabe: '9c-Mustermann-Max',
      wert: pruefung.name || '',
      confirmLabel: '⬇ Datei speichern',
    });
    if (!name) return;
    pruefung.name = name; // nur bis zum Neuladen: Der Name bleibt nicht auf geteilten Geräten liegen
    const dateiname = `${pruefung.sz.titel} - ${name}.erm-abgabe.json`.replace(/[\\/:*?"<>|]/g, '-');
    herunterladen(abgabeDaten(), dateiname);
    const loeschen = await window.App.showAppModal({
      title: 'Abgabe gespeichert',
      message: `Lade die Datei „${dateiname}“ jetzt hoch (z. B. in LernSax). Danach kannst du deinen Arbeitsstand auf diesem Gerät löschen, damit ihn niemand nach dir sieht. Du kannst auch weiterarbeiten und später erneut abgeben.`,
      mode: 'confirm',
      confirmLabel: 'Arbeitsstand löschen',
      cancelLabel: 'Weiterarbeiten',
    });
    if (!loeschen) return;
    standLoeschen(pruefung.pid);
    sitzung.schreiben(null);
    pruefung = null; // kein Speichern mehr bis zum Neuladen
    window.location.reload();
  }

  // ======================================================================
  // KORREKTUR (Lehrkraft)
  // ======================================================================

  // Abgabe von außen (Schüler): nur bekannte Felder, Namen ohne < und >, Größen begrenzt
  function pruefeAbgabe(d) {
    if (!d || d.format !== ABGABE_FORMAT) return { fehler: 'Das ist keine Abgabe-Datei des ERM-Editors.' };
    if (d.version !== 1) return { fehler: 'Die Abgabe stammt aus einer neueren Version des ERM-Editors.' };
    const aufgabe = d.aufgabe === 'rm' ? 'rm' : 'erm';
    const markierungen = {};
    Object.entries(d.markierungen && typeof d.markierungen === 'object' ? d.markierungen : {})
      .slice(0, 5000)
      .forEach(([i, art]) => {
        if (/^\d{1,5}$/.test(i) && ARTEN.includes(art)) markierungen[i] = art;
      });
    const abgabe = {
      pruefungsId: String(d.pruefungsId ?? '')
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 16),
      titel: text(d.titel, 80),
      name: text(d.name, 80),
      aufgabe,
      abgegeben: text(d.abgegeben, 40),
      markierungen,
    };
    if (aufgabe === 'erm') {
      abgabe.erm = window.Szenario.pruefeErm(d.erm);
      if (!abgabe.erm) return { fehler: 'Das ER-Modell in der Abgabe ist ungültig.' };
    } else {
      if (!Array.isArray(d.relationen) || d.relationen.length > 200)
        return { fehler: 'Die Relationen in der Abgabe sind ungültig.' };
      abgabe.relationen = d.relationen.map((r) => ({
        name: text(r?.name, 100),
        attrs: (Array.isArray(r?.attrs) ? r.attrs.slice(0, 200) : []).map((a) => ({
          name: text(a?.name, 100),
          isPk: !!a?.isPk,
          isFk: !!a?.isFk,
        })),
      }));
    }
    return { abgabe };
  }

  // ---- Zuordnung: Die Lehrkraft sagt, welches Element der Abgabe gemeint ist, wenn es anders heißt als in der
  // Lösung („Kundde“). Verglichen wird dann mit dem Namen der Lösung – so zählen auch seine Attribute, Schlüssel und
  // Beziehungen. zuordnung: { Zeile der Korrekturliste: { el, name } }; el: Element der Abgabe (Id im ER-Modell, bei
  // Relationen ihre Stelle: „2“, Attribut „2.0“), name: Name in der Lösung ----
  const zeilenKey = (z) => `${z.art}|${z.text}`;

  // Entitätsklassen und Relationen, die nur in der anderen Zahl stehen („Bücher“ statt „Buch“), von selbst zuordnen.
  // Genaue Namen und die Zuordnung der Lehrkraft gehen vor. Format wie zuordnung
  function mehrzahlZuordnung(sz, zuordnung, alle) {
    const N = window.RelModel.normalizeName;
    const art = sz.aufgabe === 'erm' ? 'Entitätsklassen' : 'Relationen';
    const namen =
      sz.aufgabe === 'erm'
        ? window.Lernpfad.masterAusErm(sz.erm, sz.kardinalitaeten).entities
        : window.RelModel.getCheckSolution().map((r) => r.name);
    const vergeben = Object.values(zuordnung).map((z) => z.el);
    const klassen = alle.filter((e) => e.klasse && String(e.name || '').trim());
    const frei = klassen.filter((e) => !vergeben.includes(e.el) && !namen.some((n) => N(n) === N(e.name)));
    const ergebnis = {};
    namen.forEach((name) => {
      const key = zeilenKey({ art, text: name });
      if (zuordnung[key] || klassen.some((e) => N(e.name) === N(name))) return;
      const i = frei.findIndex((e) => window.Lernpfad.einzahlMehrzahl(e.name, name));
      if (i >= 0) ergebnis[key] = { el: frei.splice(i, 1)[0].el, name };
    });
    return ergebnis;
  }

  // Elemente der geladenen Abgabe: [{ el, id, name, klasse (Entitätsklasse oder Relation) }]
  function elemente(sz) {
    if (sz.aufgabe === 'erm')
      return window.AppState.state.nodes.map((n) => ({ el: n.id, id: n.id, name: n.name, klasse: n.type === 'entity' }));
    return window.RelModel.getStudentRelations().flatMap((r, i) => [
      { el: `${i}`, id: r.id, name: r.name, klasse: true },
      ...r.attrs.map((a, j) => ({ el: `${i}.${j}`, id: a.id, name: a.name })),
    ]);
  }

  // fn mit den Namen der Lösung ausführen; danach heißt in der Abgabe alles wieder wie vorher
  function mitZuordnung(sz, zuordnung, fn) {
    const namen = new Map(Object.values(zuordnung).map((z) => [z.el, z.name]));
    if (!namen.size) return fn();
    const umbenannt = (x, el) => (namen.has(el) ? { ...x, name: namen.get(el) } : x);
    if (sz.aufgabe === 'erm') {
      const { state } = window.AppState;
      const { nodes } = state;
      state.nodes = nodes.map((n) => umbenannt(n, n.id));
      try {
        return fn();
      } finally {
        state.nodes = nodes;
      }
    }
    const R = window.RelModel;
    const rels = R.getStudentRelations();
    R.setStudentRelations(
      rels.map((r, i) => umbenannt({ ...r, attrs: r.attrs.map((a, j) => umbenannt(a, `${i}.${j}`)) }, `${i}`)),
    );
    try {
      return fn();
    } finally {
      R.setStudentRelations(rels);
    }
  }

  // Korrekturliste und dazu, was sich noch zuordnen lässt: offen: Map Zeile → { name, frei: [{ el, name }] }
  function vergleichen(sz, vonHand = {}) {
    const alle = elemente(sz);
    const zuordnung = { ...mehrzahlZuordnung(sz, vonHand, alle), ...vonHand };
    const offen = new Map();
    const punkte = mitZuordnung(sz, zuordnung, () => punkteAusModell(sz, offen));
    offen.forEach((o) => (o.frei = o.frei.map((id) => alle.find((e) => e.id === id)).filter(Boolean)));
    punkte.gruppen.flat().forEach((z) => {
      const zu = alle.find((e) => e.el === zuordnung[zeilenKey(z)]?.el);
      if (!zu) return;
      z.zu = String(zu.name).trim();
      if (z.ok) delete z.fehlt; // auf ✗ gesetzt heißt nur: Schreibfehler zählt
    });
    return { punkte, offen };
  }

  const punkteBerechnen = (sz, zuordnung) => vergleichen(sz, zuordnung).punkte;

  // Zeile der Korrekturliste einem Element der Abgabe zuordnen (ziel: { el, name }, null: aufheben) und neu
  // vergleichen. Was die Lehrkraft von Hand geändert hat, bleibt.
  function zuordnen(sz, a, key, ziel) {
    // Zeilen über ihren Text finden: Zu viel markierte Schlüssel kommen durch die Zuordnung dazu oder fallen weg
    const nachKey = (p) => new Map(p.gruppen.flat().map((z) => [zeilenKey(z), z]));
    const vorher = nachKey(punkteBerechnen(sz, a.zuordnung));
    if (ziel) a.zuordnung[key] = ziel;
    else delete a.zuordnung[key];
    const { punkte, offen } = vergleichen(sz, a.zuordnung);
    const alt = a.punkte;
    const altZeilen = nachKey(alt);
    punkte.gruppen.flat().forEach((z) => {
      const altZeile = altZeilen.get(zeilenKey(z));
      const roh = vorher.get(zeilenKey(z));
      if (altZeile && roh && altZeile.ok !== roh.ok) z.ok = altZeile.ok;
      if (altZeile?.warFalsch) z.warFalsch = true;
    });
    punkte.zusaetzlich.forEach((z) => (z.an = alt.zusaetzlich.some((x) => x.an && x.text === z.text)));
    a.punkte = { ...punkte, eigene: alt.eigene, kommentar: alt.kommentar, richtig: alt.richtig };
    a.offen = offen;
  }

  // Zahl der Tippfehler zwischen zwei Namen: Zeichen zu viel, zu wenig, falsch oder mit dem nächsten vertauscht
  function tippfehler(a, b) {
    const [x, y] = [a, b].map(window.RelModel.normalizeName);
    const d = Array.from({ length: x.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= y.length; j++) d[0][j] = j;
    for (let i = 1; i <= x.length; i++)
      for (let j = 1; j <= y.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1])
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    return d[x.length][y.length];
  }

  // „Als alles richtig werten“ setzen oder aufheben. Vorher werden offene Zeilen ähnlich geschriebenen Elementen
  // zugeordnet, damit die Schreibfehler im Feedback stehen; Aufheben nimmt auch diese Zuordnungen zurück (auto).
  function alsRichtigWerten(sz, a, an) {
    if (!an) {
      richtigSetzen(a.punkte, false);
      Object.keys(a.zuordnung)
        .filter((key) => a.zuordnung[key].auto)
        .forEach((key) => zuordnen(sz, a, key, null));
      return;
    }
    // Ein Tippfehler je 4 Zeichen, mindestens einer; der ähnlichste Name gewinnt
    const aehnlich = (o) =>
      o.frei
        .map((f) => ({ ...f, fehler: tippfehler(f.name, o.name) }))
        .filter((f) => f.fehler <= Math.max(1, Math.floor(o.name.length / 4)))
        .sort((x, y) => x.fehler - y.fehler)[0];
    // Nach jeder Zuordnung neu suchen: Mit der Entitätsklasse werden auch ihre Attribute vergleichbar
    for (;;) {
      const ziele = a.punkte.gruppen
        .flat()
        .filter((z) => !z.ok && !a.zuordnung[zeilenKey(z)] && a.offen.has(zeilenKey(z)))
        .map((z) => ({ key: zeilenKey(z), name: a.offen.get(zeilenKey(z)).name, f: aehnlich(a.offen.get(zeilenKey(z))) }));
      const ziel = ziele.filter((z) => z.f).sort((x, y) => x.f.fehler - y.f.fehler)[0];
      if (!ziel) break;
      zuordnen(sz, a, ziel.key, { el: ziel.f.el, name: ziel.name, auto: true });
    }
    richtigSetzen(a.punkte, true);
  }

  // Korrekturliste aus dem geladenen Modell (ER-Modell bzw. Relationen der Abgabe) und der Musterlösung.
  // Gruppen aus Zeilen { art, text, fehlt, ok }; fehlt steht nur bei ✗ im Feedback. offen: siehe vergleichen
  function punkteAusModell(sz, offen) {
    const L = window.Lernpfad;
    const zeilen = (art, items, fehlt, beschriften = (i) => i.label.replace('.', ': '), frei = (i) => i.frei) =>
      items.map((i) => {
        const z = { art, text: beschriften(i), fehlt: i.fehlt ?? fehlt, ok: i.ok };
        const ids = !i.ok && frei(i)?.map((x) => x.id);
        if (ids?.length) offen.set(zeilenKey(z), { name: i.name ?? i.label, frei: ids });
        return z;
      });
    const gruppen = [];
    let zusaetzlich;
    if (sz.aufgabe === 'erm') {
      const spec = L.masterAusErm(sz.erm, sz.kardinalitaeten);
      const st = L.getExpertChecklistStatus(spec);
      const anzeige = (k) => (k === 'n:n' ? 'n:m' : k);
      const fremd = L.zusaetzlicheErmElemente(spec);
      const frei = (type, besitzer) =>
        fremd.filter((f) => f.node.type === type && f.besitzer === besitzer).map((f) => f.node);
      gruppen.push(
        zeilen(
          'Entitätsklassen',
          st.entities.items,
          'fehlt',
          (i) => i.label,
          () => frei('entity'),
        ),
      );
      gruppen.push(
        st.relationships.items.flatMap(({ rel, verbunden, karteOk, gezeichnet }) => [
          ...zeilen(
            'Beziehungen',
            [{ ok: verbunden, name: rel.name }],
            'fehlt oder verbindet andere Entitätsklassen',
            () => `„${rel.name}“ zwischen ${rel.from} und ${rel.to}`,
            () => frei('relationship'),
          ),
          ...(rel.cardinality
            ? [
                {
                  art: 'Kardinalitäten',
                  text: `„${rel.name}“: ${rel.cardinality}`,
                  fehlt: verbunden ? `gezeichnet ${anzeige(gezeichnet)}` : 'Beziehung fehlt',
                  ok: karteOk,
                },
              ]
            : []),
        ]),
      );
      gruppen.push(
        zeilen('Attribute', st.attributes.items, 'fehlt', undefined, (i) => i.besitzer && frei('attribute', i.besitzer)),
      );
      gruppen.push(zeilen('Primärschlüssel', st.primaryKeys.items, 'nicht als Primärschlüssel markiert'));
      zusaetzlich = fremd.map((f) => f.text);
    } else {
      const st = L.getRelmodelChecklistStatus() || {
        relations: { items: [] },
        attributes: { items: [] },
        primaryKeys: { items: [] },
        foreignKeys: { items: [] },
        extras: [],
      };
      gruppen.push(zeilen('Relationen', st.relations.items, 'fehlt', (i) => i.label));
      gruppen.push(zeilen('Attribute', st.attributes.items, 'fehlt'));
      gruppen.push(zeilen('Primärschlüssel', st.primaryKeys.items, 'nicht als PS markiert'));
      gruppen.push(zeilen('Fremdschlüssel', st.foreignKeys.items, 'fehlt oder nicht als FS markiert'));
      zusaetzlich = st.extras;
    }
    return {
      gruppen: gruppen.filter((g) => g.length),
      zusaetzlich: zusaetzlich.map((t) => ({ text: t, an: false })), // nur auf Wunsch ins Feedback
      eigene: [],
      kommentar: '',
    };
  }

  // Abschnitt, in dem etwas Zusätzliches steht – nach dem ersten Wort der Meldung („Attribut „Farbe“ bei …“)
  const ZUSATZ_ART = {
    Entitätsklasse: 'Entitätsklassen',
    Beziehung: 'Beziehungen',
    Relation: 'Relationen',
    Attribut: 'Attribute',
  };
  const zusatzArt = (z) => ZUSATZ_ART[/Entitätsklasse|Beziehung|Relation|Attribut/.exec(z.text)?.[0]];

  // „Beziehungen (3/4) · Kardinalitäten (2/4)“ – je Art die erfüllten Zeilen
  function gruppenTitel(gruppe) {
    return [...new Set(gruppe.map((z) => z.art))]
      .map((art) => {
        const zs = gruppe.filter((z) => z.art === art);
        return `${art} (${zs.filter((z) => z.ok).length}/${zs.length})`;
      })
      .join(' · ');
  }

  const zeileText = (z) =>
    `${z.ok ? '✓' : '✗'} ${z.text}${z.zu ? ` (geschrieben: „${z.zu}“)` : ''}${!z.ok && z.fehlt ? ` – ${z.fehlt}` : ''}`;

  // Alles ✓ (auch durch Zuordnen) und nichts Zusätzliches im Modell – oder die Lehrkraft lässt es gelten (richtig)
  const alleZeilen = (punkte) => [...punkte.gruppen.flat(), ...punkte.eigene];
  const allesRichtig = (punkte) =>
    (punkte.richtig || !punkte.zusaetzlich.length) && alleZeilen(punkte).every((z) => z.ok);

  // „Alles richtig“ von Hand setzen oder aufheben; warFalsch merkt sich, welche Zeilen dann wieder ✗ werden
  function richtigSetzen(punkte, an) {
    punkte.richtig = an;
    alleZeilen(punkte).forEach((z) => {
      if (an && !z.ok) z.ok = z.warFalsch = true;
      else if (!an && z.warFalsch) {
        z.ok = false;
        delete z.warFalsch;
      }
    });
  }

  // nurFehler: je Gruppe nur der Stand („Entitätsklassen (3/3)“), die ✗-Zeilen und zugeordnete (anders geschriebene)
  // Elemente; eigene Punkte bleiben alle.
  // Ist alles richtig, statt der Gruppen „Alles richtig“ und was anders geschrieben ist
  function feedbackText(punkte, nurFehler = false) {
    const teile =
      nurFehler && allesRichtig(punkte)
        ? [['Alles richtig', ...punkte.gruppen.flat().filter((z) => z.zu).map(zeileText)].join('\n')]
        : punkte.gruppen.map((g) =>
            [gruppenTitel(g), ...g.filter((z) => !nurFehler || !z.ok || z.zu).map(zeileText)].join('\n'),
          );
    const zusaetzlich = punkte.zusaetzlich.filter((z) => z.an);
    if (zusaetzlich.length) teile.push(['Zusätzlich im Modell', ...zusaetzlich.map((z) => `• ${z.text}`)].join('\n'));
    if (punkte.eigene.length) teile.push(['Weitere Punkte', ...punkte.eigene.map(zeileText)].join('\n'));
    if (punkte.kommentar.trim()) teile.push(`Anmerkung: ${punkte.kommentar.trim()}`);
    return teile.join('\n\n');
  }

  // ---- Korrektur-Ansicht: Leiste unten (#korrektur-leiste) mit Reitern Lösungsdatei, Abgaben, Korrigieren, Aufgabentext ----
  // Dateien werden am Inhalt erkannt (Szenario oder Abgabe), egal über welchen Knopf oder per Ziehen.

  // Korrekturliste aus dem Speicher oder einer Datei: nur bekannte Felder. Ungültig: null, dann neu berechnet
  function pruefePunkte(p) {
    if (!Array.isArray(p?.gruppen)) return null;
    const kurz = (v) => String(v ?? '').slice(0, 500);
    const zeilen = (l) =>
      (Array.isArray(l) ? l : []).map((z) => ({
        ...(z?.art && { art: kurz(z.art) }),
        text: kurz(z?.text),
        ...(z?.fehlt && { fehlt: kurz(z.fehlt) }),
        ok: !!z?.ok,
        ...(z?.zu && { zu: kurz(z.zu) }),
        ...(z?.warFalsch && { warFalsch: true }),
      }));
    const gruppen = p.gruppen.map(zeilen).filter((g) => g.length && g.every((z) => z.art));
    if (!gruppen.length) return null; // sonst gälte die Abgabe als „Alles richtig“
    return {
      gruppen,
      zusaetzlich: (Array.isArray(p.zusaetzlich) ? p.zusaetzlich : []).map((z) => ({ text: kurz(z?.text), an: !!z?.an })),
      eigene: zeilen(p.eigene),
      kommentar: String(p.kommentar ?? ''),
      ...(p.richtig && { richtig: true }),
    };
  }

  // Zuordnung aus dem Speicher oder einer Datei (fehlt in Ständen von früher)
  const pruefeZuordnung = (z) =>
    Object.fromEntries(
      Object.entries(z && typeof z === 'object' ? z : {})
        .filter(([, ziel]) => ziel?.el && ziel.name)
        .map(([key, ziel]) => [
          key.slice(0, 500),
          { el: text(ziel.el, 24), name: text(ziel.name, 200), ...(ziel.auto && { auto: true }) },
        ]),
    );

  function gespeicherteKorrektur() {
    try {
      return JSON.parse(localStorage.getItem(KORREKTUR_KEY)) || {};
    } catch (_e) {
      return {}; // nichts gespeichert
    }
  }

  // Korrektur aus dem Browser oder einer Datei; Dateien von außen werden dabei wie beim Öffnen geprüft
  function korrekturLaden(gespeichert = gespeicherteKorrektur()) {
    // Früher eine Lösungsdatei (szenario), jetzt beliebig viele (loesungen)
    const roh = Array.isArray(gespeichert.loesungen)
      ? gespeichert.loesungen
      : gespeichert.szenario
        ? [gespeichert.szenario]
        : [];
    const loesungen = roh
      .map((daten) => ({ sz: window.Szenario.pruefeSzenario(daten).sz, daten }))
      .filter((l) => l.sz?.erm);
    const abgaben = (Array.isArray(gespeichert.abgaben) ? gespeichert.abgaben : [])
      .map((a) => {
        const { abgabe } = pruefeAbgabe(a?.daten);
        if (!abgabe) return null;
        const punkte = pruefePunkte(a.punkte);
        const { szId, kopiert, fertig } = a;
        return {
          datei: text(a.datei, 200),
          daten: a.daten,
          abgabe,
          punkte,
          zuordnung: pruefeZuordnung(a.zuordnung),
          szId,
          kopiert: !!kopiert,
          fertig: !!fertig,
        };
      })
      .filter(Boolean);
    const letzte = Number.isInteger(gespeichert.index) ? gespeichert.index : 0;
    return {
      loesungen,
      abgaben,
      index: -1,
      letzte,
      meldungen: [],
      reiter: 1,
      sortierung: gespeichert.sortierung === 'name' ? 'name' : 'aufgabe',
    };
  }

  // Stand der Korrektur, wie ihn korrekturLaden liest (Browser und Datei)
  function korrekturDaten({ loesungen, abgaben, index, sortierung }) {
    return {
      loesungen: loesungen.map((l) => l.daten),
      index,
      sortierung,
      abgaben: abgaben.map(({ datei, daten, punkte, zuordnung, szId, kopiert, fertig }) => ({
        datei,
        daten,
        punkte,
        zuordnung,
        szId,
        kopiert,
        fertig,
      })),
    };
  }

  function korrekturSpeichern() {
    if (korrektur) localStorage.setItem(KORREKTUR_KEY, JSON.stringify(korrekturDaten(korrektur)));
  }

  // ---- Korrektur als Datei: auf einem anderen Rechner weitermachen ----
  function korrekturAlsDatei() {
    const jetzt = new Date();
    const z = (n) => String(n).padStart(2, '0');
    const zeit = `${jetzt.getFullYear()}-${z(jetzt.getMonth() + 1)}-${z(jetzt.getDate())}_${z(jetzt.getHours())}-${z(jetzt.getMinutes())}`;
    // Titel vorn wie bei Lösungsdatei und Abgabe; mehrere Aufgaben: alle Titel, zu lang nur ihre Anzahl
    const { loesungen } = korrektur;
    const alle = loesungen.map((l) => l.sz.titel).join(' + ') || 'Abgaben';
    const titel = alle.length > 80 ? `${loesungen.length} Aufgaben` : alle;
    const dateiname = `${titel}.erm-korrekturpaket_${zeit}.json`.replace(/[\\/:*?"<>|]/g, '-');
    herunterladen(
      { format: KORREKTUR_FORMAT, version: 1, gespeichert: jetzt.toISOString(), ...korrekturDaten(korrektur) },
      dateiname,
    );
    window.App.showTopToast(`Korrekturpaket gespeichert: ${dateiname} (im Download-Ordner).`, 4000);
  }

  // Inhalt einer Korrektur-Datei: { stand, unlesbar } wie aus korrekturLaden, oder { fehler }
  function pruefeKorrektur(d) {
    if (d?.format !== KORREKTUR_FORMAT) return { fehler: 'Das ist kein Korrekturpaket des ERM-Editors.' };
    if (d.version !== 1) return { fehler: 'Die Korrektur stammt aus einer neueren Version des ERM-Editors.' };
    const stand = korrekturLaden(d);
    const anzahl = (l) => (Array.isArray(l) ? l.length : 0);
    if (!stand.loesungen.length && !stand.abgaben.length)
      return { fehler: 'Die Datei enthält keine lesbaren Lösungsdateien und Abgaben.' };
    return {
      stand,
      unlesbar: anzahl(d.loesungen) + anzahl(d.abgaben) - stand.loesungen.length - stand.abgaben.length,
    };
  }

  // Korrektur-Datei ersetzt den Stand im Browser, nach Rückfrage, wenn es dort schon einen gibt.
  // false: abgebrochen
  async function korrekturAusDatei(name, daten) {
    const { stand, unlesbar, fehler } = pruefeKorrektur(daten);
    if (fehler) {
      korrektur.meldungen.push(`„${name}“: ${fehler}`);
      return true;
    }
    if (korrektur.loesungen.length || korrektur.abgaben.length) {
      const umfang = ({ abgaben: a }) =>
        `${a.length} ${a.length === 1 ? 'Abgabe' : 'Abgaben'}, ${a.filter((x) => x.fertig).length} fertig`;
      const ja = await window.App.showAppModal({
        title: 'Korrektur in diesem Browser ersetzen?',
        message: `In diesem Browser: ${umfang(korrektur)}.\nIn der Datei: ${umfang(stand)}${
          daten.gespeichert ? `, gespeichert ${datum(text(daten.gespeichert, 40))}` : ''
        }.\n\nDie Datei ersetzt die Korrektur in diesem Browser. Soll sie erhalten bleiben, brich ab und wähle vorher „Korrekturpaket speichern“.`,
        mode: 'confirm',
        confirmLabel: 'Ersetzen',
      });
      if (!ja || !korrektur) return false;
    }
    anzeigeLeeren();
    Object.assign(korrektur, stand); // Titel und Höhe der Leiste bleiben
    if (unlesbar)
      korrektur.meldungen.push(
        `„${name}“: ${unlesbar === 1 ? 'Eine Lösungsdatei oder Abgabe war' : `${unlesbar} Lösungsdateien oder Abgaben waren`} nicht lesbar und ${unlesbar === 1 ? 'fehlt' : 'fehlen'}.`,
      );
    return true;
  }

  // Kopien der gerade angezeigten Abgabe (Arbeitsstand des Korrektur-Lernpfads)
  const kopienLoeschen = () =>
    schluessel()
      .filter((k) => /(:|lernpfad-)korrektur-/.test(k))
      .forEach((k) => localStorage.removeItem(k));

  // Die gerade angezeigte Abgabe aus dem Diagramm nehmen
  function anzeigeLeeren() {
    const L = window.Lernpfad;
    if (L.getLernpfad()?.korrektur && L.state.lernpfadAktiv) L.hidePanel();
    kopienLoeschen();
    korrektur.index = -1;
    document.getElementById('app-title').innerHTML = korrektur.titelVorher;
  }

  // Abgaben aus der Liste nehmen (eine oder eine ganze Gruppe); war eine davon offen, wird sie auch aus dem
  // Diagramm genommen
  async function abgabenEntfernen(weg, frage) {
    const ja = await window.App.showAppModal({
      title: weg.length === 1 ? 'Abgabe entfernen' : `${weg.length} Abgaben entfernen`,
      message: `${frage} ${
        weg.length === 1
          ? 'Deine Korrekturliste dazu geht verloren. Die Datei auf deinem Rechner bleibt.'
          : 'Deine Korrekturlisten dazu gehen verloren. Die Dateien auf deinem Rechner bleiben.'
      }`,
      mode: 'confirm',
      confirmLabel: 'Entfernen',
    });
    if (!ja || !korrektur) return;
    const offen = korrektur.abgaben[korrektur.index];
    korrektur.abgaben = korrektur.abgaben.filter((a) => !weg.includes(a));
    korrektur.index = korrektur.abgaben.indexOf(offen);
    if (offen && korrektur.index < 0) anzeigeLeeren();
    korrektur.meldungen = [];
    korrekturSpeichern();
    zeichnen();
  }

  async function korrekturLoeschen() {
    const was = await window.App.showAppModal({
      title: 'Gespeicherte Korrektur löschen',
      message:
        'Was soll aus diesem Browser gelöscht werden? Deine Korrekturlisten gehen dabei verloren. Die Dateien auf deinem Rechner bleiben.',
      mode: 'confirm',
      confirmLabel: 'Nur die Abgaben',
      extraLabel: 'Abgaben und Lösungsdateien',
    });
    if (!was) return;
    anzeigeLeeren();
    Object.assign(korrektur, { abgaben: [], meldungen: [] });
    if (was === 'extra') korrektur.loesungen = [];
    korrektur.reiter = korrektur.loesungen.length ? 2 : 1;
    if (korrektur.loesungen.length) korrekturSpeichern();
    else localStorage.removeItem(KORREKTUR_KEY);
    zeichnen();
  }

  // Eine Lösungsdatei aus der Liste nehmen; die Korrekturlisten der Abgaben bleiben (kommt sie wieder, gelten sie)
  function loesungEntfernen(l) {
    const offen = korrektur.abgaben[korrektur.index];
    korrektur.loesungen = korrektur.loesungen.filter((x) => x !== l);
    if (offen && !passt(offen)) anzeigeLeeren();
    korrektur.meldungen = [];
    if (korrektur.loesungen.length || korrektur.abgaben.length) korrekturSpeichern();
    else localStorage.removeItem(KORREKTUR_KEY);
    zeichnen();
  }

  async function korrekturOeffnen(dateien = []) {
    const L = window.Lernpfad;
    if (!korrektur) {
      window.Szenario?.panelSchliessen?.();
      if (L.state.lernpfadAktiv) L.hidePanel();
      korrektur = korrekturLaden();
      hoeheZuruecksetzen();
      const titel = document.getElementById('app-title');
      korrektur.titelVorher = titel.innerHTML;
      document.body.classList.add('korrektur');
      window.App.ansichtMerken({ leiste: 'korrektur' });
      window.dispatchEvent(new Event('resize')); // Aufgabenleiste endet vor der Seitenleiste
    }
    if (dateien.length) await dateienLesen(dateien);
    // Weiter, wo die Lehrkraft aufgehört hat
    else if (passt(korrektur.abgaben[korrektur.letzte])) await zeigen(korrektur.letzte);
    else {
      korrektur.reiter = korrektur.loesungen.length ? 2 : 1;
      zeichnen();
    }
  }

  function korrekturBeenden() {
    if (!korrektur) return;
    if (window.Lernpfad.getLernpfad()?.korrektur && window.Lernpfad.state.lernpfadAktiv) window.Lernpfad.hidePanel();
    kopienLoeschen(); // gespeichert bleibt die Korrektur selbst (KORREKTUR_KEY)
    document.getElementById('app-title').innerHTML = korrektur.titelVorher;
    korrektur = null;
    musterZeigen();
    hoeheZuruecksetzen();
    document.body.classList.remove('korrektur');
    window.App.ansichtMerken({ leiste: null });
    window.dispatchEvent(new Event('resize'));
  }

  // [{ name, daten }]: Szenario-Dateien kommen zu den Lösungsdateien, Abgaben in die Liste; eine gespeicherte
  // Korrektur ersetzt vorher den ganzen Stand
  async function dateienLesen(dateien) {
    korrektur.meldungen = [];
    zeichnen(); // steht schon hinter der Rückfrage
    const istKorrektur = (d) => d.daten?.format === KORREKTUR_FORMAT;
    for (const { name, daten } of dateien.filter(istKorrektur))
      if (!(await korrekturAusDatei(name, daten))) return; // abgebrochen: auch die übrigen Dateien nicht
    const neu = [];
    // Lösungsdateien zuerst: Abgaben werden nur mit mindestens einer angenommen
    const istSzenario = (d) => d.daten?.format === window.Szenario.FORMAT;
    const uebrige = dateien.filter((d) => !istSzenario(d) && !istKorrektur(d));
    for (const { name, daten } of [...dateien.filter(istSzenario), ...uebrige]) {
      if (daten?.format === window.Szenario.FORMAT) {
        const { sz, fehler } = window.Szenario.pruefeSzenario(daten);
        if (fehler) korrektur.meldungen.push(`„${name}“: ${fehler}`);
        else if (!sz.erm)
          korrektur.meldungen.push(
            `„${name}“ ist eine Schülerdatei oder ein Prüfungslink, keine Lösungsdatei. Nimm die Datei „….lehrer.erm-szenario.json“, die du beim Erstellen der Prüfung gespeichert hast.`,
          );
        else {
          // Gleiche Prüfung (Titel, Text, Aufgabe): neue Fassung ersetzt die alte, sonst eine Lösungsdatei mehr
          const pid = window.Szenario.pruefungsId(sz);
          const alt = korrektur.loesungen.findIndex((l) => window.Szenario.pruefungsId(l.sz) === pid);
          if (alt >= 0) korrektur.loesungen[alt] = { sz, daten };
          else korrektur.loesungen.push({ sz, daten });
        }
      } else if (daten?.format === ABGABE_FORMAT && !korrektur.loesungen.length) {
        // Schüler ohne Lösungsdatei öffnen ihre Abgabe nicht wieder, und nichts bleibt im Browser liegen
        korrektur.meldungen.push(
          `„${name}“ ist eine Abgabe. Abgaben lassen sich nur zusammen mit der Lösungsdatei öffnen: Wähle erst die Lösungsdatei.`,
        );
      } else if (daten?.format === ABGABE_FORMAT) {
        const { abgabe, fehler } = pruefeAbgabe(daten);
        const roh = JSON.stringify(daten);
        const doppelt = korrektur.abgaben.findIndex((a) => JSON.stringify(a.daten) === roh);
        if (fehler) korrektur.meldungen.push(`„${name}“: ${fehler}`);
        else if (doppelt >= 0 || neu.some((a) => JSON.stringify(a.daten) === roh))
          korrektur.meldungen.push(`„${name}“ ist schon in der Liste.`);
        else neu.push({ datei: name, daten, abgabe, punkte: null, zuordnung: {}, kopiert: false, fertig: false });
      } else {
        korrektur.meldungen.push(`„${name}“ ist weder Lösungsdatei noch Abgabe noch Korrekturpaket des ERM-Editors.`);
      }
    }
    korrektur.abgaben.push(...neu);
    korrekturSpeichern();
    // Mit Abgaben bleibt die Liste stehen, gewählt wird von Hand; nur Lösungsdateien oder eine gespeicherte
    // Korrektur: weiter wie zuletzt
    const ziel = korrektur.index >= 0 ? korrektur.index : korrektur.letzte;
    if (!uebrige.length && passt(korrektur.abgaben[ziel])) await zeigen(ziel);
    else {
      korrektur.reiter = korrektur.loesungen.length ? 2 : 1;
      zeichnen();
    }
  }

  // Lösungsdatei zur Abgabe: gleiche Prüfungs-Kennung; sonst die einzige mit gleichem Titel und gleicher Aufgabe
  // (Aufgabe nach der Prüfung geändert, gleich: false). Keine oder mehrere: null.
  function loesungZu(abgabe, loesungen) {
    const genau = loesungen.find((l) => window.Szenario.pruefungsId(l.sz) === abgabe.pruefungsId);
    if (genau) return { ...genau, gleich: true };
    const titel = loesungen.filter((l) => l.sz.titel === abgabe.titel && l.sz.aufgabe === abgabe.aufgabe);
    return titel.length === 1 ? { ...titel[0], gleich: false } : null;
  }
  const loesung = (a) => (a ? loesungZu(a.abgabe, korrektur.loesungen) : null);
  const passt = (a) => !!loesung(a);

  // Reihenfolge der Abgaben in der Liste und für ◀ ▶: nach Aufgabe (Lösungsdateien in ihrer Reihenfolge, ohne
  // Lösung zuletzt), darin nach Name – oder nur nach Name. [{ i, l }]
  function reihenfolge() {
    const { abgaben, loesungen, sortierung } = korrektur;
    const name = (e) => abgaben[e.i].abgabe.name || abgaben[e.i].datei;
    const gruppe = (e) => (e.l ? loesungen.findIndex((l) => l.sz === e.l.sz) : loesungen.length);
    const titel = (e) => e.l?.sz.titel ?? abgaben[e.i].abgabe.titel;
    const vergleich = (x, y) => x.localeCompare(y, 'de', { numeric: true, sensitivity: 'base' });
    return abgaben
      .map((a, i) => ({ i, l: loesung(a) }))
      .sort((x, y) =>
        sortierung === 'name'
          ? vergleich(name(x), name(y)) || vergleich(titel(x), titel(y))
          : gruppe(x) - gruppe(y) || vergleich(titel(x), titel(y)) || vergleich(name(x), name(y)),
      );
  }

  // Abgabe i ins Diagramm bzw. Relationenmodell laden (nur ansehen) und ihre Korrekturliste zeigen
  async function zeigen(i) {
    const a = korrektur.abgaben[i];
    const l = loesung(a);
    if (!l) return;
    const { sz } = l;
    const L = window.Lernpfad;
    const id = `korrektur-${window.Szenario.pruefungsId(sz)}`;
    korrektur.index = i;
    const daten =
      sz.aufgabe === 'erm'
        ? {
            ...a.abgabe.erm,
            kardinalitaeten: sz.kardinalitaeten,
            diagramTitle: `Abgabe: ${sz.titel}`,
            snapToGrid: true,
          }
        : { studentRelations: JSON.parse(JSON.stringify(a.abgabe.relationen)), nextId: 1 };
    if (L.state.lernpfadAktiv && L.state.lernpfadId === id) {
      // Korrektur läuft schon: nur das Modell austauschen
      if (sz.aufgabe === 'erm') window.AppState.applyErmPayload(JSON.parse(JSON.stringify(daten)), true);
      else window.RelModel.setStudentRelations(daten.studentRelations);
    } else {
      if (L.state.lernpfadAktiv) L.hidePanel();
      sonderLernpfad(sz, 'korrektur');
      localStorage.setItem(L.getWorkKey(id, 1), JSON.stringify(daten));
      await window.App.startLernpfad(id, true);
    }
    window.AppState.state.diagramLocked = true; // nur ansehen
    // Neu berechnet nur ohne Liste oder mit einer anderen Szenario-Datei; sonst bleibt, was die Lehrkraft abgehakt hat
    if (a.szId !== sz.id) a.zuordnung = {}; // ihre Zeilen gibt es in der anderen Lösung vielleicht nicht
    const { punkte, offen } = vergleichen(sz, a.zuordnung);
    if (!a.punkte || a.szId !== sz.id) a.punkte = punkte;
    a.szId = sz.id;
    a.offen = offen; // nicht gespeichert
    korrekturSpeichern();
    document.getElementById('app-title').textContent = `Korrektur: ${sz.titel}`;
    if (korrektur.reiter < 3) korrektur.reiter = 3;
    zeichnen();
    window.Diagram.centerView(true); // die ganze Abgabe über der Leiste
  }

  const el = (tag, klasse, inhalt) => {
    const e = document.createElement(tag);
    if (klasse) e.className = klasse;
    if (inhalt !== undefined) e.textContent = inhalt;
    return e;
  };
  const knopf = (inhalt, klasse, aktion) => {
    const b = el('button', klasse, inhalt);
    b.type = 'button';
    b.addEventListener('click', aktion);
    return b;
  };

  // Leiste unten neu aufbauen; ihre Höhe springt beim Reiterwechsel nicht
  function zeichnen() {
    zeichnenInhalt();
    hoeheAnpassen();
    musterZeigen();
  }

  // Musterlösung als Bild neben der Abgabe (nur ER-Modell zeichnen; beim Überführen steht das ER-Modell ohnehin da).
  // Bleibt beim Wechsel der Abgabe offen (korrektur.muster).
  function musterZeigen() {
    const sz = korrektur?.muster ? loesung(korrektur.abgaben[korrektur.index])?.sz : null;
    const erm = sz?.aufgabe === 'erm' ? sz.erm : null;
    const box = document.getElementById('korrektur-muster');
    if (!box || box.erm === erm) return;
    if (!box.erm !== !erm) {
      // Die Zeichenfläche wird schmaler oder breiter: einpassen, sobald js/diagram.js die neue Größe kennt
      requestAnimationFrame(() => requestAnimationFrame(() => window.Diagram.centerView(true)));
    }
    box.erm = erm;
    box.hidden = !erm;
    if (erm) box.replaceChildren(el('h4', '', 'Musterlösung'), ermBildElement(ermBildSvg(ermBildAus(erm)), 'Musterlösung'));
    else box.replaceChildren();
  }

  // Bild eines ER-Modells, das nicht auf der Zeichenfläche liegt: kurz zeichnen, ablesen, zurück – der Browser
  // zeigt den Zwischenstand nicht
  function ermBildAus(erm) {
    const { state } = window.AppState;
    const { nodes, edges } = state;
    try {
      Object.assign(state, JSON.parse(JSON.stringify({ nodes: erm.nodes, edges: erm.edges })));
      window.Diagram.renderAll();
      return ermBildAusEditor();
    } finally {
      Object.assign(state, { nodes, edges });
      window.Diagram.renderAll();
    }
  }

  // Die Leiste wächst mit dem höchsten bisher gezeigten Reiter und schrumpft nicht. Von Hand gezogen (js/app.js setzt
  // dann maxHeight = 'none') bleibt die gezogene Höhe – bis die Korrektur geschlossen wird.
  function hoeheAnpassen() {
    const leiste = document.getElementById('korrektur-leiste');
    if (!korrektur || leiste.style.maxHeight === 'none') return;
    leiste.style.height = '';
    korrektur.hoehe = Math.max(korrektur.hoehe || 0, leiste.offsetHeight);
    leiste.style.height = `${korrektur.hoehe}px`;
  }

  function hoeheZuruecksetzen() {
    const leiste = document.getElementById('korrektur-leiste');
    leiste.style.height = leiste.style.maxHeight = '';
  }

  // Kopf mit Reitern, darunter der Inhalt des Reiters
  function zeichnenInhalt() {
    const leiste = document.getElementById('korrektur-leiste');
    if (!leiste) return;
    // Scrollstand behalten, solange Reiter und Abschnitt gleich bleiben (Korrigieren: nur rechts gescrollt)
    const scrollBox = () => leiste.querySelector('.korrektur-inhalt') || leiste.querySelector('.lk-seiten');
    const scroll =
      scrollBox() && `${korrektur?.reiter}|${korrektur?.abschnitt}` === korrektur?.gezeichnet
        ? scrollBox().scrollTop
        : 0;
    leiste.innerHTML = '';
    if (!korrektur) return;
    const { loesungen, abgaben, index, meldungen } = korrektur;
    const aktuell = abgaben[index];
    const l = loesung(aktuell);
    const sz = l?.sz;
    const reiter = aktuell?.punkte && l ? korrektur.reiter : Math.min(korrektur.reiter, 2);
    korrektur.gezeichnet = `${reiter}|${korrektur.abschnitt}`;
    const folge = reihenfolge();
    const artText = (s) => (s.aufgabe === 'rm' ? 'Ins Relationenmodell überführen' : 'ER-Modell zeichnen');

    const kopf = el('div', 'lk-kopf');
    const reiterleiste = el('div', 'lk-reiter');
    reiterleiste.setAttribute('role', 'tablist');
    const reiterKnopf = (nr, text, an, fertig) => {
      const b = knopf(text, fertig ? 'fertig' : '', () => {
        korrektur.reiter = nr;
        zeichnen();
      });
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(nr === reiter));
      b.disabled = !an;
      reiterleiste.appendChild(b);
    };
    reiterKnopf(
      1,
      `1 · Lösungsdatei${loesungen.length > 1 ? `en (${loesungen.length})` : ''}`,
      true,
      loesungen.length > 0,
    );
    reiterKnopf(2, `2 · Abgaben${abgaben.length ? ` (${abgaben.length})` : ''}`, true, abgaben.length > 0);
    reiterKnopf(3, '3 · Korrigieren', reiter >= 3, false);
    reiterKnopf(4, '📄 Aufgabentext', reiter >= 3, false);
    const loeschen = knopf('🗑 Löschen …', 'lk-gefahr', korrekturLoeschen);
    loeschen.title = 'Gespeicherte Abgaben (und auf Wunsch die Lösungsdateien) aus diesem Browser löschen';
    loeschen.disabled = !loesungen.length && !abgaben.length;
    const sichern = knopf('💾 Korrekturpaket speichern', 'rel-btn', korrekturAlsDatei);
    sichern.title =
      'Lösungsdateien, Abgaben und alles bisher Bewertete in einer Datei – auf einem anderen Rechner laden und dort weitermachen. In diesem Browser wird von selbst gespeichert.';
    sichern.disabled = loeschen.disabled;
    const schliessen = knopf('✕', 'aufgabe-close-btn', korrekturBeenden);
    schliessen.title = 'Korrektur beenden – gespeichert bleibt alles';
    const knoepfe = el('div', 'lk-kopf-knoepfe');
    knoepfe.append(sichern, loeschen, schliessen);
    const kopfSz = sz || (loesungen.length === 1 ? loesungen[0].sz : null);
    kopf.append(
      el('h3', '', kopfSz ? `📝 Korrektur: ${kopfSz.titel}` : '📝 Abgaben korrigieren'),
      reiterleiste,
      knoepfe,
    );
    leiste.appendChild(kopf);

    const seite = el('div', 'lk-seiten');
    leiste.appendChild(seite);
    if (meldungen.length) {
      const box = el('div', 'korrektur-meldungen');
      meldungen.forEach((m) => box.appendChild(el('p', '', `⚠ ${m}`)));
      seite.appendChild(box);
    }

    if (reiter === 1) {
      seite.classList.add('lk-loesungen');
      loesungen.forEach((x) => {
        const zu = folge.filter((e) => e.l?.sz === x.sz);
        const zahl = zu.length;
        const fertig = zu.filter((e) => abgaben[e.i].fertig).length;
        const zeile = el('div', 'lk-zeile');
        const weg = knopf('🗑', 'lk-gefahr', () => loesungEntfernen(x));
        weg.title = 'Lösungsdatei aus der Liste nehmen – die Korrekturlisten der Abgaben bleiben';
        weg.setAttribute('aria-label', `${x.sz.titel} aus der Liste nehmen`);
        zeile.append(
          el(
            'span',
            '',
            `✓ ${x.sz.titel} · ${artText(x.sz)} · ${zahl} ${zahl === 1 ? 'Abgabe' : 'Abgaben'}${
              zahl ? `, ${fertig} fertig` : ''
            }`,
          ),
          weg,
        );
        seite.appendChild(zeile);
      });
      seite.append(
        el(
          'p',
          'lk-hinweis',
          'Die Dateien „….lehrer.erm-szenario.json“, gespeichert beim Erstellen der Prüfungen. Mehrere Aufgaben: alle wählen – jede Abgabe bekommt ihre Lösungsdatei von selbst.',
        ),
        knopf(
          loesungen.length ? '⬆ Weitere Lösungsdateien wählen' : '⬆ Lösungsdateien wählen',
          `rel-btn${loesungen.length ? '' : ' primary'}`,
          dateiWaehlen,
        ),
        el(
          'p',
          'lk-hinweis',
          'Auf einem anderen Rechner angefangen? Dort „💾 Korrekturpaket speichern“, hier die Datei „….erm-korrekturpaket_….json“ laden.',
        ),
        knopf('⬆ Korrekturpaket laden', 'rel-btn', dateiWaehlen),
      );
    } else if (reiter === 2) {
      if (abgaben.length) {
        const sortieren = el('div', 'korrektur-sortierung');
        sortieren.append(el('span', 'lk-hinweis', 'Sortiert:'));
        [
          ['aufgabe', 'nach Aufgabe'],
          ['name', 'nach Name'],
        ].forEach(([wert, text]) => {
          const b = knopf(text, '', () => {
            korrektur.sortierung = wert;
            korrekturSpeichern();
            zeichnen();
          });
          b.setAttribute('aria-pressed', String(korrektur.sortierung === wert));
          sortieren.appendChild(b);
        });
        seite.appendChild(sortieren);
        const liste = el('div', 'korrektur-abgaben');
        // Überschriften, sobald es mehr als eine Gruppe gibt (mehrere Lösungsdateien oder Abgaben ohne)
        const nachAufgabe = korrektur.sortierung === 'aufgabe' && (loesungen.length > 1 || folge.some((e) => !e.l));
        let gruppe;
        let ziel = liste; // Einträge in die Karte ihrer Gruppe, ohne Gruppen direkt in die Liste
        folge.forEach((e, nr) => {
          const a = abgaben[e.i];
          // Überschriften nur nach Aufgabe; ohne Lösungsdatei stehen die Abgaben dort am Ende
          if (nachAufgabe || (!e.l && korrektur.sortierung === 'aufgabe')) {
            // Ohne Lösungsdatei: nach dem Titel der Prüfung, damit klar ist, welche Datei fehlt
            const g = e.l ? `${e.l.sz.titel} · ${artText(e.l.sz)}` : `Ohne Lösungsdatei: ${a.abgabe.titel}`;
            if (g !== gruppe) {
              gruppe = g;
              const zu = folge.filter((x) => (x.l ? x.l.sz === e.l?.sz : !e.l && abgaben[x.i].abgabe.titel === a.abgabe.titel));
              const kopfzeile = el('div', 'korrektur-gruppe-kopf');
              const alleWeg = knopf('🗑', 'lk-gefahr', () =>
                abgabenEntfernen(
                  zu.map((x) => abgaben[x.i]),
                  zu.length === 1
                    ? `Die Abgabe unter „${g}“ aus der Liste entfernen?`
                    : `Alle ${zu.length} Abgaben unter „${g}“ aus der Liste entfernen?`,
                ),
              );
              alleWeg.title = 'Alle Abgaben dieser Gruppe aus der Liste entfernen';
              alleWeg.setAttribute('aria-label', `Alle Abgaben unter ${g} aus der Liste entfernen`);
              kopfzeile.append(el('span', '', `${g} (${zu.length})`), alleWeg);
              ziel = el('div', 'korrektur-gruppe');
              ziel.appendChild(kopfzeile);
              liste.appendChild(ziel);
            }
          }
          const b = knopf(
            `${a.fertig ? '✅' : `${nr + 1}.`} ${a.abgabe.name || a.datei}${
              e.l && !nachAufgabe && loesungen.length > 1 ? ` · ${e.l.sz.titel}` : ''
            }${a.abgabe.abgegeben ? ` · ${datum(a.abgabe.abgegeben)}` : ''}${a.kopiert ? ' · 📋 kopiert' : ''}`,
            `korrektur-abgabe${e.i === index ? ' aktiv' : ''}${a.fertig ? ' fertig' : ''}`,
            () => zeigen(e.i),
          );
          b.disabled = !e.l;
          if (!e.l) {
            b.title = `Keine Lösungsdatei zu „${a.abgabe.titel}“ – wähle sie im Reiter 1`;
            if (korrektur.sortierung === 'name') b.textContent += ' · ohne Lösungsdatei';
          }
          else if (!e.l.gleich) {
            b.title = 'Gleicher Titel, aber der Aufgabentext weicht etwas ab – vielleicht nur ein korrigierter Tippfehler.';
            b.textContent += ' · ⚠ möglicherweise andere Fassung';
          }
          const weg = knopf('🗑', 'lk-gefahr', () =>
            abgabenEntfernen([a], `„${a.abgabe.name || a.datei}“ aus der Liste entfernen?`),
          );
          weg.title = 'Abgabe aus der Liste entfernen';
          weg.setAttribute('aria-label', `${b.textContent} aus der Liste entfernen`);
          const eintrag = el('div', 'korrektur-eintrag');
          eintrag.append(b, weg);
          ziel.appendChild(eintrag);
        });
        seite.appendChild(liste);
      }
      // Wählen unten links, unter der Liste
      const fuss = el('div', 'lk-fuss lk-fuss-links');
      fuss.append(
        knopf('⬆ Abgaben wählen', `rel-btn${loesungen.length && !abgaben.length ? ' primary' : ''}`, dateiWaehlen),
        el('span', 'lk-hinweis', 'Eine oder mehrere „….erm-abgabe.json“ – oder Dateien einfach ins Fenster ziehen.'),
      );
      leiste.appendChild(fuss);
    } else if (!l.gleich)
      seite.appendChild(
        el(
          'p',
          'korrektur-warnung',
          '⚠ Möglicherweise eine andere Fassung: Titel gleich, Aufgabentext etwas anders als in der Prüfung des Schülers (z. B. ein Tippfehler korrigiert).',
        ),
      );
    if (reiter === 3) {
      seite.classList.add('korrektur-seite');
      korrekturListe(seite, aktuell, sz);
    } else if (reiter === 4) {
      // Aufgabentext mit den Markierungen des Schülers (nur ansehen, nicht bewertet); Überführen ohne Markieren
      const text = el('div', 'aufgabe-task korrektur-text');
      text.innerHTML = window.Lernpfad.eigenerLernpfad(sz).aufgaben[0].szenario;
      if (sz.aufgabe === 'erm') {
        const hinweis = el('p', 'korrektur-markiert', '🖍 Die Markierungen hat der Schüler in der Prüfung gesetzt.');
        seite.append(hinweis, text);
        window.Lernpfad.freierTextmarker(text, hinweis, aktuell.abgabe.markierungen);
      } else seite.appendChild(text);
    }
    scrollBox().scrollTop = scroll;

    // Fuß beim Korrigieren: zurück, weiter (in der Reihenfolge der Liste), welche Abgabe, kopieren
    if (reiter < 3) return;
    const fuss = el('div', 'lk-fuss');
    const mit = folge.filter((e) => e.l);
    const pos = mit.findIndex((e) => e.i === index);
    const vor = mit[pos + 1]?.i;
    const zurueck = mit[pos - 1]?.i;
    const wo = el(
      'span',
      'korrektur-wo',
      `${pos + 1} von ${mit.length}: ${aktuell.abgabe.name || aktuell.datei}${
        loesungen.length > 1 ? ` · ${sz.titel}` : ''
      }${aktuell.abgabe.abgegeben ? ` · abgegeben ${datum(aktuell.abgabe.abgegeben)}` : ''}`,
    );
    const zurueckKnopf = knopf('◀', 'rel-btn', () => zeigen(zurueck));
    zurueckKnopf.disabled = zurueck === undefined;
    zurueckKnopf.title = 'Vorige Abgabe';
    const vorKnopf = knopf('▶', 'rel-btn', () => zeigen(vor));
    vorKnopf.disabled = vor === undefined;
    vorKnopf.title = 'Nächste Abgabe';
    fuss.append(zurueckKnopf, vorKnopf, wo);
    // Nur für die Lehrkraft: Abgabe abgeschlossen (Liste zeigt ✅)
    const fertig = el('label', 'korrektur-fertig');
    const haken = el('input');
    haken.type = 'checkbox';
    haken.checked = aktuell.fertig;
    haken.addEventListener('change', () => {
      aktuell.fertig = haken.checked;
      korrekturSpeichern();
      zeichnen();
    });
    fertig.append(haken, ' Fertig korrigiert');
    fuss.appendChild(fertig);
    if (sz.aufgabe === 'erm') {
      const muster = knopf('🔍 Musterlösung', 'rel-btn korrektur-muster-knopf', () => {
        korrektur.muster = !korrektur.muster;
        zeichnen();
      });
      muster.title = 'Musterlösung neben der Abgabe zeigen';
      muster.setAttribute('aria-pressed', String(!!korrektur.muster));
      fuss.appendChild(muster);
    }
    if (reiter === 3)
      fuss.append(
        knopf('📋 Feedback kopieren', 'rel-btn primary', () => feedbackKopieren()),
        knopf('📋 Nur Fehler kopieren', 'rel-btn primary', () => feedbackKopieren(true)),
      );
    leiste.appendChild(fuss);
  }

  // Korrekturliste in Spalten, darunter eigene Punkte und Anmerkung
  function korrekturListe(box, aktuell, sz) {
    const { punkte, zuordnung, offen } = aktuell;
    const neuZeichnen = () => {
      korrekturSpeichern();
      zeichnen();
    };
    const zeile = (z, wechseln, entfernen, entfernenTitel = 'Punkt entfernen') => {
      const b = knopf(zeileText(z), `korrektur-zeile${z.ok ? ' ok' : ''}`, () => {
        wechseln();
        neuZeichnen();
      });
      if (!entfernen) return b;
      const reihe = el('div', 'korrektur-reihe');
      const weg = knopf('✕', 'korrektur-weg', () => {
        entfernen();
        neuZeichnen();
      });
      weg.title = entfernenTitel;
      weg.setAttribute('aria-label', entfernenTitel);
      reihe.append(b, weg);
      return reihe;
    };
    // Zeile der Korrekturliste; bei ✗ dahinter die Auswahl, welches Element der Abgabe gemeint ist
    const listenZeile = (z) => {
      const key = zeilenKey(z);
      const wechseln = () => (z.ok = !z.ok);
      if (zuordnung[key]) return zeile(z, wechseln, () => zuordnen(sz, aktuell, key, null), 'Zuordnung aufheben');
      const o = !z.ok && offen.get(key);
      if (!o) return zeile(z, wechseln);
      const wahl = el('select', 'korrektur-zuordnen');
      wahl.setAttribute('aria-label', `${z.text}: anders geschrieben als`);
      wahl.title = 'Anders geschrieben? Das gemeinte Element der Abgabe wählen';
      wahl.append(new Option('anders geschrieben?', ''), ...o.frei.map((f) => new Option(`„${f.name.trim()}“`, f.el)));
      wahl.addEventListener('change', () => {
        if (!wahl.value) return;
        zuordnen(sz, aktuell, key, { el: wahl.value, name: o.name });
        neuZeichnen();
      });
      const reihe = el('div', 'korrektur-reihe');
      reihe.append(zeile(z, wechseln), wahl);
      return reihe;
    };
    // Zusätzlich im Modell: neutral, der Haken dahinter heißt „ins Feedback“ (nicht ✓ richtig)
    const extraZeile = (z) => {
      const reihe = el('label', 'korrektur-extra');
      const haken = el('input');
      haken.type = 'checkbox';
      haken.checked = z.an;
      haken.title = 'Ins Feedback';
      haken.addEventListener('change', () => {
        z.an = haken.checked;
        neuZeichnen();
      });
      reihe.append(el('span', '', z.text), haken);
      return reihe;
    };
    // Eigene Punkte und Anmerkung: je ein eigener Abschnitt
    const eigeneSeite = (ziel) => {
      if (punkte.eigene.length) {
        const liste = el('div', 'korrektur-spalten');
        punkte.eigene.forEach((z, i) =>
          liste.appendChild(
            zeile(
              z,
              () => (z.ok = !z.ok),
              () => punkte.eigene.splice(i, 1),
            ),
          ),
        );
        ziel.appendChild(liste);
      }
      const form = el('form', 'korrektur-neu');
      const eingabe = el('input', 'prop-input');
      Object.assign(eingabe, {
        type: 'text',
        maxLength: 200,
        placeholder: 'Eigener Punkt, z. B. „übersichtlich angeordnet“',
      });
      form.append(eingabe, el('button', 'rel-btn', '+'));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const t = eingabe.value.trim();
        if (t) punkte.eigene.push({ text: t, ok: true });
        neuZeichnen();
        document.querySelector('.korrektur-neu input')?.focus();
      });
      ziel.appendChild(form);
    };
    const anmerkungSeite = (ziel) => {
      const kommentar = el('textarea', 'prop-input korrektur-kommentar');
      kommentar.rows = 5;
      kommentar.placeholder = 'Anmerkung für den Schüler';
      kommentar.value = punkte.kommentar;
      kommentar.addEventListener('input', () => {
        punkte.kommentar = kommentar.value;
        korrekturSpeichern();
        document.querySelector('.korrektur-abschnitte [data-key="anmerkung"]').textContent = anmerkungTitel();
      });
      ziel.appendChild(kommentar);
    };
    const anmerkungTitel = () => `Anmerkung${punkte.kommentar.trim() ? ' ✎' : ''}`;

    // Abschnitte als Reiter links untereinander, der Inhalt rechts daneben (korrektur.abschnitt: key, bleibt
    // beim Wechsel der Abgabe)
    const zeilenSeite = (zeilen) => (ziel) => {
      const spalten = el('div', 'korrektur-spalten');
      spalten.append(...zeilen());
      ziel.appendChild(spalten);
    };
    // Zusätzliches steht bei seiner Art, zählt dort aber nicht mit; ohne passenden Abschnitt (die Lösung hat z. B.
    // keine Beziehungen) in einem eigenen
    const extraUnter = (extras) => {
      const an = extras.filter((z) => z.an).length;
      return extras.length ? `+ ${extras.length} zusätzlich${an ? ` (${an} ins Feedback)` : ''}` : '';
    };
    const extraZeilen = (extras) =>
      extras.length
        ? [el('div', 'korrektur-extra-titel', 'Zusätzlich im Modell – mit Haken ins Feedback:'), ...extras.map(extraZeile)]
        : [];
    const extrasZu = (g) => punkte.zusaetzlich.filter((z) => zusatzArt(z) === g[0].art);
    const uebrige = punkte.zusaetzlich.filter((z) => !punkte.gruppen.some((g) => g[0].art === zusatzArt(z)));
    const abschnitte = [
      ...punkte.gruppen.map((g) => ({
        key: g[0].art,
        titel: gruppenTitel(g).replace(' · ', '\n'),
        unter: extraUnter(extrasZu(g)),
        hinweis: `Klick auf eine Zeile wechselt zwischen ✓ und ✗.${
          g.some((z) => !z.ok && !zuordnung[zeilenKey(z)] && offen.has(zeilenKey(z)))
            ? ' Schreibfehler oder anderer Name: rechts das gemeinte Element wählen, dann wird neu verglichen.'
            : ''
        }`,
        seite: zeilenSeite(() => [...g.map(listenZeile), ...extraZeilen(extrasZu(g))]),
      })),
      ...(uebrige.length
        ? [
            {
              key: 'zusaetzlich',
              titel: 'Zusätzlich im Modell',
              unter: extraUnter(uebrige),
              hinweis:
                'Steht in der Abgabe, aber nicht in der Lösung – weder richtig noch falsch. Mit Haken kommt es ins Feedback.',
              seite: zeilenSeite(() => uebrige.map(extraZeile)),
            },
          ]
        : []),
      {
        key: 'eigene',
        titel: `Eigene Punkte${punkte.eigene.length ? ` (${punkte.eigene.length})` : ''}`,
        hinweis: 'Kommen ins Feedback, z. B. zur Darstellung. ✕ entfernt einen Punkt.',
        seite: eigeneSeite,
      },
      {
        key: 'anmerkung',
        titel: anmerkungTitel(),
        hinweis: 'Steht am Ende des Feedbacks.',
        seite: anmerkungSeite,
      },
    ];
    const nr = Math.max(
      0,
      abschnitte.findIndex((a) => a.key === korrektur.abschnitt),
    );
    const reiter = el('div', 'korrektur-abschnitte');
    reiter.setAttribute('role', 'tablist');
    reiter.setAttribute('aria-orientation', 'vertical');
    const richtig = allesRichtig(punkte);
    if (richtig && !punkte.richtig) reiter.appendChild(el('div', 'korrektur-alles-richtig', '✓ Alles richtig'));
    else {
      const b = knopf(
        richtig ? '✓ Alles richtig ✕' : 'Als alles richtig werten',
        `korrektur-alles-richtig${richtig ? '' : ' aus'}`,
        () => {
          alsRichtigWerten(sz, aktuell, !richtig);
          neuZeichnen();
        },
      );
      b.title = richtig
        ? 'Von dir gesetzt – Klick hebt es auf'
        : 'Alle Zeilen auf ✓, Zusätzliches im Modell gelten lassen; Schreibfehler stehen im Feedback – lässt sich wieder aufheben';
      reiter.appendChild(b);
    }
    abschnitte.forEach((a, i) => {
      const b = knopf(a.titel, '', () => {
        korrektur.abschnitt = a.key;
        zeichnen();
      });
      if (a.unter) b.appendChild(el('span', 'korrektur-unter', a.unter));
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(i === nr));
      b.dataset.key = a.key;
      reiter.appendChild(b);
    });
    const inhalt = el('div', 'korrektur-inhalt');
    inhalt.setAttribute('role', 'tabpanel');
    inhalt.appendChild(el('p', 'lk-hinweis', abschnitte[nr].hinweis));
    abschnitte[nr].seite(inhalt);
    const liste = el('div', 'korrektur-liste');
    liste.append(reiter, inhalt);
    box.appendChild(liste);
  }

  const datum = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
  };

  async function feedbackKopieren(nurFehler = false) {
    const a = korrektur?.abgaben[korrektur.index];
    if (!a?.punkte) return;
    const t = feedbackText(a.punkte, nurFehler);
    try {
      await navigator.clipboard.writeText(t);
      window.App.showTopToast('Feedback kopiert.');
    } catch (_e) {
      window.App.showAppModal({ title: 'Feedback', message: t, mode: 'alert', confirmLabel: 'Schließen' });
    }
    a.kopiert = true;
    korrekturSpeichern();
    zeichnen();
  }

  function dateiWaehlen() {
    document.getElementById('korrektur-datei').click();
  }

  async function dateienAus(fileList) {
    const dateien = [];
    for (const datei of fileList) {
      let daten = null;
      try {
        daten = JSON.parse(await datei.text());
      } catch (_e) {
        // keine JSON-Datei: wird als unbekannt gemeldet
      }
      dateien.push({ name: datei.name, daten });
    }
    return dateien;
  }

  // Markierungen im Aufgabentext: in der Prüfung zum Bearbeiten, in der Korrektur nur zum Ansehen
  function textmarker(container, kopf) {
    const lernpfad = window.Lernpfad.getLernpfad();
    const abgabe = korrektur?.abgaben[korrektur.index]?.abgabe;
    if (lernpfad?.pruefung && pruefung)
      window.Lernpfad.freierTextmarker(container, kopf, pruefung.markierungen, metaSchreiben);
    else if (lernpfad?.korrektur && abgabe) window.Lernpfad.freierTextmarker(container, kopf, abgabe.markierungen);
  }

  // ---- Prüfung absichern: Was die Prüfung ausblendet, ist auch ohne CSS (Firefox „Ansicht → Kein Stil“) nicht
  // klickbar. Gegen die Entwicklerwerkzeuge des Browsers hilft das nicht – darum steht bei ERM-Aufgaben keine
  // Lösung im Link. ----
  const GESPERRT = [
    '#btn-import',
    '#btn-export-json',
    '#btn-export-png',
    '#btn-clear',
    '#btn-relmodel-import',
    '#btn-relmodel-export-json',
    '#btn-relmodel-export-png',
    '#btn-rules-modal',
    '#btn-check',
    '#btn-preview-student',
    '#btn-sql',
    '#solution-area',
    '#feedback-area',
    '.tab-dropdown',
    '#btn-aufgabe-close',
    '.aufgabe-reset-btn',
    '#aufgabe-mehr',
  ];
  const GESPERRT_ERM = ['#btn-relmodel-toggle', '#relmodel-drawer', '#relmodel-resizer'];
  const stil = document.createElement('style');
  stil.textContent = `body.pruefung :is(${GESPERRT.join()}, .nicht-in-pruefung),
    body.pruefung-erm :is(${GESPERRT_ERM.join()}) { display: none !important; }`;
  document.head?.appendChild(stil);

  document.addEventListener(
    'click',
    (e) => {
      const b = document.body.classList;
      if (!b.contains('pruefung')) return;
      if (
        e.target.closest?.(GESPERRT.join()) ||
        (b.contains('pruefung-erm') && e.target.closest?.(GESPERRT_ERM.join()))
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );

  document.addEventListener('DOMContentLoaded', () => {
    const input = document.getElementById('korrektur-datei');
    if (!input) return;
    // Die Musterlösung endet über der Leiste (js/app.js ändert deren Höhe beim Ziehen)
    const leiste = document.getElementById('korrektur-leiste');
    new ResizeObserver(() =>
      document.documentElement.style.setProperty('--korrektur-hoehe', `${leiste.offsetHeight}px`),
    ).observe(leiste);
    input.addEventListener('change', async (e) => {
      const dateien = await dateienAus(e.target.files);
      e.target.value = '';
      if (dateien.length) korrekturOeffnen(dateien);
    });
    // Korrektur: Dateien ins Fenster ziehen
    const ziehen = (an) => document.body.classList.toggle('korrektur-ziehen', an);
    document.addEventListener('dragover', (e) => {
      if (!korrektur || !e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      ziehen(true);
    });
    document.addEventListener('dragleave', (e) => !e.relatedTarget && ziehen(false));
    document.addEventListener('drop', async (e) => {
      if (!korrektur || !e.dataTransfer?.files.length) return;
      e.preventDefault();
      ziehen(false);
      korrekturOeffnen(await dateienAus(e.dataTransfer.files));
    });
  });

  // Abgelaufene Stände gleich beim Laden entfernen, auch wenn keine Prüfung geöffnet wird
  aufraeumen();

  window.Pruefung = {
    ABGABE_FORMAT,
    KORREKTUR_FORMAT,
    // Datei, die in die Korrektur gehört, auch wenn sie woanders geöffnet wird
    fuerKorrektur: (d) => [ABGABE_FORMAT, KORREKTUR_FORMAT].includes(d?.format),
    ABLAUF_MS,
    starten,
    beruehrt,
    abgeben,
    aufraeumen,
    pruefeAbgabe,
    pruefeKorrektur,
    korrekturDaten,
    vergleichen,
    zuordnen,
    richtigSetzen,
    alsRichtigWerten,
    loesungZu,
    punkteBerechnen,
    feedbackText,
    zusatzArt,
    korrekturOeffnen,
    korrekturBeenden,
    textmarker,
    ermBildAusEditor,
    ermBildSvg,
  };
})();
