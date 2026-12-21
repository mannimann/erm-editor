/* Prüfskript: node test/pruefen.js  (braucht Node und das Programm sqlite3)
   1. Toleranter Namensvergleich: Beispiele aus dem Umbauplan
   2. Keine zwei Namen derselben Entitätsklasse fallen nach der Normalisierung zusammen
      (Musterlösungen und ER-Modelle in files/); jedes ER-Modell erfüllt seine ERM-Aufgabe
   3. Relationenmodell-Prüfung: Musterlösung, umbenannte Fremdschlüssel, Rollennamen, zweite 1:1-Richtung,
      SQL-Regeln
   4. SQL aus allen Musterlösungen der Relationenmodell-Aufgaben läuft in SQLite, die Verweise stimmen
   5. Eigene Szenarien: Musterlösung aus dem ER-Modell, Prüfen von außen, Link hin und zurück
   6. Prüfungsmodus: Link ohne Lösung, Abgabe von außen, Korrekturliste, Korrektur als Datei, Ablauf nach 2 Stunden
   7. Auto-Layout: keine Überlappung in allen ER-Modellen und bei langen Namen, 3 Entitätsklassen auch nebeneinander
   8. Browser-Speicher gesperrt oder voll */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FILES = path.join(ROOT, 'files');

// Minimaler Browser-Ersatz: jedes DOM-Element nimmt jeden Zugriff an
function fakeElement() {
  return new Proxy(function () {}, {
    get(t, key) {
      if (Object.prototype.hasOwnProperty.call(t, key)) return t[key];
      if (key === 'style' || key === 'dataset') return (t[key] = {});
      if (key === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (typeof key === 'symbol' || key === 'then') return undefined;
      return () => fakeElement();
    },
    set(t, key, value) {
      t[key] = value;
      return true;
    },
  });
}

const storage = new Map();
const context = {
  console,
  setTimeout,
  clearTimeout,
  // für die Szenario-Links (js/szenario.js)
  Blob,
  Response,
  CompressionStream,
  DecompressionStream,
  btoa,
  atob,
  document: {
    getElementById: () => fakeElement(),
    querySelector: () => fakeElement(),
    querySelectorAll: () => [],
    createElement: () => fakeElement(),
    createTextNode: () => fakeElement(),
    addEventListener() {},
  },
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    key: (i) => [...storage.keys()][i] ?? null,
    get length() {
      return storage.size;
    },
  },
};
context.window = context;
vm.createContext(context);
for (const file of ['js/relmodel.js', 'js/sql.js', 'js/lernpfad.js', 'js/szenario.js', 'js/pruefung.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
}
const { RelModel, SQLExport, Lernpfad, Szenario, Pruefung } = context;
const N = RelModel.normalizeName;
const kopie = (x) => JSON.parse(JSON.stringify(x));
const ermLaden = (datei) => JSON.parse(fs.readFileSync(path.join(FILES, datei), 'utf8'));

let fehler = 0;
function pruefe(name, fn) {
  try {
    fn();
    console.log('ok   ' + name);
  } catch (e) {
    fehler++;
    console.log('FEHL ' + name + '\n     ' + e.message.split('\n').join('\n     '));
  }
}

// ---- 1. Toleranter Namensvergleich ----
pruefe('Namen: Schreibweisen aus dem Umbauplan gelten als gleich', () => {
  for (const [a, b] of [
    ['Lehrerkürzel', 'Lehrer-Kürzel'],
    ['Lehrer Kürzel', 'Lehrer-Kürzel'],
    ['lehrer_kuerzel', 'Lehrer-Kürzel'],
    ['AnzahlNächte', 'AnzahlNaechte'],
    ['Schueler', 'Schüler'],
    ['EMail', 'E-Mail'],
  ])
    assert.strictEqual(N(a), N(b), `„${a}“ ≠ „${b}“`);
  assert.notStrictEqual(N('Name'), N('Vorname'));
});

pruefe('Namen: „Nummer“ und die Kurzform „Nr“ gelten als gleich, auch bei Fremdschlüsseln', () => {
  for (const kurz of ['PersonalNr', 'personalnr', 'Personal-Nr.', 'Personal Nr', 'personal_nummer'])
    assert.strictEqual(N(kurz), N('Personalnummer'), kurz);
  assert.notStrictEqual(N('PersonalNr'), N('KundenNr'));
  assert(RelModel.fkRawNameMatches('PersonalNr-Chef', 'Personalnummer'), 'Fremdschlüssel mit Zusatz');
  assert(RelModel.fkRawNameMatches('fk_Schülernummer', 'SchülerNr'), 'umgekehrt');
  assert(RelModel.selfRefFkRawNameMatchesBase('Schülernummer2', 'SchülerNr'), 'Selbstbeziehung');
  assert.strictEqual(RelModel.foldName('Personalnummer'), 'personalnummer', 'SQL-Spalte bleibt wie geschrieben');
});

// ---- 2. Eindeutige Namen ----
function eindeutig(namen, wo) {
  const gesehen = new Map();
  for (const name of namen) {
    const n = N(name);
    assert(!gesehen.has(n), `${wo}: „${gesehen.get(n)}“ und „${name}“ fallen zusammen`);
    gesehen.set(n, name);
  }
}

const lernpfade = Lernpfad.getLernpfade();
pruefe('Musterlösungen: keine zusammenfallenden Namen', () => {
  for (const lernpfad of lernpfade)
    for (const q of lernpfad.aufgaben) {
      const m = q.masterlösung;
      if (!m) continue;
      const wo = `${lernpfad.id} ${q.number} ${q.title}`;
      eindeutig(m.entities, wo + ', Entitätsklassen');
      eindeutig(
        m.relationships.map((r) => r.name),
        wo + ', Beziehungen',
      );
      m.entities.forEach((e) => eindeutig(m.attributes[e] || [], `${wo}, ${e}`));
      m.relationships.forEach((r) => eindeutig(r.attributes || [], `${wo}, ${r.name}`));
    }
});

pruefe('ER-Modelle in files/: keine zusammenfallenden Namen', () => {
  for (const datei of fs.readdirSync(FILES).filter((f) => f.endsWith('.json'))) {
    const d = ermLaden(datei);
    for (const typ of ['entity', 'relationship'])
      eindeutig(
        d.nodes.filter((n) => n.type === typ).map((n) => n.name),
        `${datei}, ${typ}`,
      );
    for (const besitzer of d.nodes.filter((n) => n.type !== 'attribute')) {
      const attrs = d.edges
        .filter((e) => e.edgeType === 'attribute' && [e.fromId, e.toId].includes(besitzer.id))
        .map((e) => d.nodes.find((n) => n.id === (e.fromId === besitzer.id ? e.toId : e.fromId)).name);
      eindeutig(attrs, `${datei}, ${besitzer.name}`);
    }
  }
});

// Szenarien: ERM-Aufgabe und Relationenmodell-Aufgabe gehören über den Titel zusammen
const ermSzenarien = new Map();
for (const id of ['erm-uebung', 'erm-experten'])
  Lernpfad.getAlleAufgaben(id)
    .filter((q) => q.masterlösung)
    .forEach((q) => ermSzenarien.set(q.title, q));
const rmSzenarien = ['rm-uebung', 'rm-experten'].flatMap((id) =>
  Lernpfad.getAlleAufgaben(id).filter((q) => q.jsonFile),
);
// Die Relationenmodell-Aufgaben der Stufe Einstieg lassen n:m weg und passen daher nicht genau zur ERM-Aufgabe
const ohneNm = ['uebung-2-krankenhaus.json', 'uebung-3-bibliothek.json', 'uebung-4-fussball-rm.json'];
const rmSzenarienMitErm = rmSzenarien.filter((q) => !ohneNm.includes(q.jsonFile));

pruefe('Relationenmodell-Übung (Einstieg): keine n:m-Beziehung, sonst dieselben Beziehungen wie in der ERM-Übung', () => {
  for (const q of Lernpfad.getAlleAufgaben('rm-uebung')) {
    const hand = ermSzenarien.get(q.title).masterlösung.relationships.filter((r) => r.cardinality !== 'n:m');
    const auto = Lernpfad.masterAusErm(ermLaden(q.jsonFile)).relationships;
    assert(auto.every((r) => r.cardinality !== 'n:m'), `${q.jsonFile}: n:m`);
    assert.strictEqual(auto.map((r) => r.name).sort().join('|'), hand.map((r) => r.name).sort().join('|'), q.jsonFile);
  }
});

pruefe('Jedes ER-Modell erfüllt die Musterlösung seiner ERM-Aufgabe', () => {
  for (const q of rmSzenarienMitErm) {
    context.AppState = { state: ermLaden(q.jsonFile) };
    const result = ermSzenarien.get(q.title).validator();
    assert(result.passed, `${q.jsonFile}: ${result.error}`);
  }
});

pruefe('ERM-Aufgabe: „AnzahlNaechte“ und „EMail“ werden erkannt', () => {
  const state = ermLaden('uebung-1-hotel.json');
  state.nodes.find((n) => n.name === 'AnzahlNächte').name = 'AnzahlNaechte';
  state.nodes.find((n) => n.name === 'E-Mail').name = 'EMail';
  context.AppState = { state };
  const result = ermSzenarien.get('Hotel-Verwaltung').validator();
  assert(result.passed, result.error);
});

// ---- 3. Relationenmodell-Prüfung ----
function loesung(datei) {
  context.AppState = { state: ermLaden(datei) };
  RelModel.syncFromDiagram();
  return kopie(RelModel.generateSolution(context.AppState.state)).map((rel, i) => ({
    id: 'r' + i,
    name: rel.name,
    attrs: rel.attrs.map((a, j) => ({ id: `a${i}_${j}`, name: a.name, isPk: a.isPk, isFk: a.isFk })),
  }));
}
function rel(rels, name) {
  const r = rels.find((x) => N(x.name) === N(name));
  assert(r, `Relation ${name} fehlt`);
  return r;
}
function attr(rels, relName, attrName) {
  const a = rel(rels, relName).attrs.find((x) => N(x.name) === N(attrName));
  assert(a, `${relName}.${attrName} fehlt`);
  return a;
}
function check(rels) {
  RelModel.setStudentRelations(rels);
  return RelModel.checkAndGetResult().passed;
}

pruefe('Relationenmodell: jede Musterlösung besteht die eigene Prüfung', () => {
  const dateien = [...rmSzenarien.map((q) => q.jsonFile), 'schule-rm-grundlagen.json', 'schule-auffrischung.json'];
  for (const datei of dateien) assert(check(loesung(datei)), datei);
});

pruefe('Relationenmodell: umbenannte Fremdschlüssel nach Konvention werden erkannt', () => {
  let rels = loesung('experten-2-flugbetrieb.json');
  const flug = rel(rels, 'Flug').attrs.filter((a) => a.isFk && /flughafencode/i.test(a.name));
  assert.strictEqual(flug.length, 2);
  flug[0].name = 'Flughafencode-Start';
  flug[1].name = 'Flughafencode_Ziel';
  rel(rels, 'Pilot').attrs.find((a) => a.isFk).name = 'Lizenznummer-Ausbilder';
  assert(check(rels), 'Flugbetrieb mit Flughafencode-Start/-Ziel und Lizenznummer-Ausbilder');

  rel(rels, 'Flug').attrs = rel(rels, 'Flug').attrs.filter((a) => a !== flug[1]);
  assert(!check(rels), 'Flugbetrieb mit nur einem Flughafen-Fremdschlüssel darf nicht bestehen');

  rels = loesung('experten-5-katastrophenschutz.json');
  rel(rels, 'Einsatzkraft').attrs.find((a) => a.isFk && /funkrufname/i.test(a.name)).name = 'Funkrufname-Einarbeiter';
  assert(check(rels), 'Katastrophenschutz mit Funkrufname-Einarbeiter');

  rels = loesung('schule-auffrischung.json');
  const freunde = rel(rels, 'ist befreundet mit').attrs;
  freunde[0].name = 'SchülerNr';
  freunde[1].name = 'Schuelernr-Freund';
  assert(check(rels), 'ist befreundet mit (SchülerNr, Schuelernr-Freund)');
});

pruefe('Relationenmodell: Fremdschlüssel nach der Zieltabelle benannt (z. B. „Gast“ statt „Gastnummer“)', () => {
  let rels = loesung('uebung-1-hotel.json');
  attr(rels, 'Buchung', 'Gastnummer').name = 'Gast';
  attr(rels, 'Buchung', 'Zimmernummer').name = 'Zimmer';
  assert(check(rels), 'Hotel mit Gast↑ und Zimmer↑ in Buchung');

  rels = loesung('experten-2-flugbetrieb.json');
  const flug = rel(rels, 'Flug').attrs.filter((a) => a.isFk);
  flug.find((a) => /lizenznummer/i.test(a.name)).name = 'Pilot';
  flug
    .filter((a) => /flughafencode/i.test(a.name))
    .forEach((a, i) => (a.name = ['Flughafen-Start', 'Flughafen-Ziel'][i]));
  rel(rels, 'Pilot').attrs.find((a) => a.isFk).name = 'Pilot-Ausbilder';
  assert(check(rels), 'Flugbetrieb mit Pilot↑, Flughafen-Start↑, Flughafen-Ziel↑, Pilot-Ausbilder↑');

  // NOT NULL-Regeln finden auch so benannte Fremdschlüssel
  const fahrschule = Lernpfad.getAlleAufgaben('sql-uebung').find((q) => q.title === 'Fahrschule');
  rels = loesung(fahrschule.jsonFile);
  attr(rels, 'Fahrlehrer', 'Kennzeichen').name = 'Fahrzeug';
  rel(rels, 'Fahrlehrer')
    .attrs.filter((a) => a.isFk)
    .forEach((a) => (a.notNull = true));
  RelModel.setStudentRelations(rels);
  const result = fahrschule.validator();
  assert(result.passed, result.message || result.error);
});

pruefe('Relationenmodell: 1:1-Fremdschlüssel auch in der anderen Richtung', () => {
  let rels = loesung('experten-3-universitaet.json');
  const hk = rel(rels, 'Hilfskraft');
  hk.attrs = hk.attrs.filter((a) => !(a.isFk && N(a.name) === N('Matrikelnummer')));
  rel(rels, 'Student').attrs.push({ id: 'neu1', name: 'HiwiNummer', isPk: false, isFk: true });
  assert(check(rels), 'Universität: HiwiNummer in Student');

  rels = loesung('uebung-4-fussball.json');
  const team = rel(rels, 'Team');
  team.attrs = team.attrs.filter((a) => !(a.isFk && N(a.name) === N('SpielerNr')));
  rel(rels, 'Spieler').attrs.push({ id: 'neu2', name: 'Teamname-Kapitän', isPk: false, isFk: true });
  assert(check(rels), 'Fußball: Teamname-Kapitän in Spieler');
});

pruefe('Relationenmodell: Fremdschlüssel mit reinem Rollennamen', () => {
  // Eindeutig ohne „verweist auf“: Selbstbeziehung, zwei Rollen auf dieselbe Tabelle
  let rels = loesung('experten-2-flugbetrieb.json');
  rel(rels, 'Flug')
    .attrs.filter((a) => /flughafencode/i.test(a.name))
    .forEach((a, i) => (a.name = ['Start', 'Ziel'][i]));
  attr(rels, 'Pilot', 'Pilot-Lizenznummer').name = 'Ausbilder';
  assert(check(rels), 'Flugbetrieb mit Start↑, Ziel↑ und Ausbilder↑');

  // Zwei Rollen auf verschiedene Tabellen: erst mit „verweist auf“ eindeutig
  rels = loesung('uebung-1-hotel.json');
  const bucher = attr(rels, 'Buchung', 'Gastnummer');
  bucher.name = 'Bucher';
  attr(rels, 'Buchung', 'Zimmernummer').name = 'Unterkunft';
  assert(!check(rels), 'Hotel: Bucher↑ und Unterkunft↑ ohne Ziel sind nicht eindeutig');
  bucher.fkTarget = { rel: rel(rels, 'Gast').id, attr: attr(rels, 'Gast', 'Gastnummer').id };
  assert(check(rels), 'Hotel: Bucher↑ verweist auf Gast');
  bucher.fkTarget = { rel: rel(rels, 'Buchung').id, attr: attr(rels, 'Buchung', 'Buchungsnummer').id };
  assert(!check(rels), 'Hotel: Bucher↑ mit falschem Ziel');

  // Nennt der Name eine andere Tabelle, ist es kein Rollenname
  rels = loesung('uebung-4-fussball.json');
  attr(rels, 'Team', 'SpielerNr').name = 'SpielID';
  assert(!check(rels), 'Fußball: SpielID↑ in Team ist falsch platziert');
  attr(rels, 'Team', 'SpielID').fkTarget = {
    rel: rel(rels, 'Spieler').id,
    attr: attr(rels, 'Spieler', 'SpielerNr').id,
  };
  assert(check(rels), 'Fußball: mit gewähltem Ziel zählt SpielID↑ als Rolle');

  // Steht der Fremdschlüssel unmarkiert da, nimmt kein anderer seinen Platz ein
  rels = loesung('uebung-4-fussball.json');
  attr(rels, 'Team', 'SpielerNr').isFk = false;
  rel(rels, 'Team').attrs.push({ id: 'neu4', name: 'Quatsch', isPk: false, isFk: true });
  assert(!check(rels), 'Fußball: SpielerNr unmarkiert, Quatsch↑ als Ersatz');

  // Ein normales Attribut oder der eigene Primärschlüssel ist kein Rollenname
  rels = loesung('uebung-1-hotel.json');
  rel(rels, 'Buchung').attrs = rel(rels, 'Buchung').attrs.filter((a) => N(a.name) !== N('Zimmernummer'));
  attr(rels, 'Buchung', 'Anreisedatum').isFk = true;
  assert(!check(rels), 'Hotel: Anreisedatum↑ statt Zimmernummer↑');
  attr(rels, 'Buchung', 'Anreisedatum').isFk = false;
  attr(rels, 'Buchung', 'Buchungsnummer').isFk = true;
  assert(!check(rels), 'Hotel: Buchungsnummer als PS und FS statt Zimmernummer↑');

  // 1:1: Rollenname auf einer Seite, dazu Fremdschlüssel auf der anderen → beide Richtungen
  rels = loesung('uebung-4-fussball.json');
  attr(rels, 'Team', 'SpielerNr').name = 'Kapitän';
  assert(check(rels), 'Fußball: Kapitän↑ in Team');
  rel(rels, 'Spieler').attrs.push({ id: 'neu3', name: 'Teamname-Kapitän', isPk: false, isFk: true });
  assert(!check(rels), 'Fußball: Kapitän↑ in Team und Teamname-Kapitän↑ in Spieler');
  assert(
    RelModel.getCheckSolution().find((r) => r.name === 'Team').attrs.some((a) => a.isFk && a.name === 'SpielerNr'),
    'Rollenname zählt als Standard-Richtung, Lösung bleibt unverändert',
  );
});

pruefe('Relationenmodell: Meldungen der Hinweisbox, Checkliste urteilt wie die Prüfung', () => {
  const weg = (rels, r, a) => (rel(rels, r).attrs = rel(rels, r).attrs.filter((x) => N(x.name) !== N(a)));
  const neu = (rels, r, name, isPk = false, isFk = true) => {
    const a = { id: 'n' + rel(rels, r).attrs.length, name, isPk, isFk };
    rel(rels, r).attrs.push(a);
    return a;
  };
  const faelle = [];
  // Prüft, merkt sich das Ergebnis für den Abgleich mit der Checkliste und liefert die Meldungen als Text
  const pruefen = (titel, rels) => {
    RelModel.setStudentRelations(kopie(rels));
    const r = RelModel.checkAndGetResult();
    const st = Lernpfad.getRelmodelChecklistStatus();
    const alleOk =
      ['relations', 'attributes', 'primaryKeys', 'foreignKeys'].every((k) => st[k].done === st[k].total) &&
      st.extras.length === 0;
    assert.strictEqual(alleOk, r.passed, `${titel}: Checkliste ${alleOk ? 'ok' : 'offen'}, Prüfung ${r.passed}`);
    faelle.push(titel);
    const m = r.meldungen || {};
    const text = (k) => (m[k] || []).join(' | ').replace(/<[^>]+>/g, '');
    return { passed: r.passed, text, m };
  };

  let r = loesung('uebung-1-hotel.json');
  weg(r, 'Buchung', 'Gastnummer');
  let e = pruefen('FS fehlt ganz', r);
  assert(/Fremdschlüssel Gastnummer \(verweist auf „Gast“\) fehlt/.test(e.text('fkFehlt')), e.text('fkFehlt'));
  assert(!e.text('fkWarnings'), 'nicht „sollte als FS markiert sein“');

  r = loesung('uebung-1-hotel.json');
  attr(r, 'Buchung', 'Gastnummer').isFk = false;
  e = pruefen('FS nicht markiert', r);
  assert(/Gastnummer sollte als Fremdschlüssel/.test(e.text('fkWarnings')), e.text('fkWarnings'));

  r = loesung('uebung-1-hotel.json');
  neu(r, 'Buchung', 'Gast', false, false);
  e = pruefen('FS doppelt, zweiter unmarkiert', r);
  assert(!e.passed && /Gast ist nicht erwartet/.test(e.text('extraAttrs')), e.text('extraAttrs'));

  r = loesung('uebung-1-hotel.json');
  neu(r, 'Buchung', 'Gast');
  e = pruefen('FS doppelt, beide markiert', r);
  assert(/^@@REL:Buchung@@Gast ist kein/.test(e.text('fkOverWarnings')), 'gemeldet wird „Gast“, nicht „Gastnummer“');

  r = loesung('uebung-1-hotel.json');
  r.push({ id: 'dup', name: 'Gast', attrs: [{ id: 'd1', name: 'Gastnummer', isPk: true, isFk: false }] });
  e = pruefen('Relation doppelt', r);
  assert(/Gast ist doppelt vorhanden/.test(e.text('extraRelations')), e.text('extraRelations'));

  r = loesung('experten-2-flugbetrieb.json');
  weg(r, 'Pilot', 'Pilot-Lizenznummer');
  e = pruefen('Selbstbeziehung 1:n fehlt', r);
  assert(/Pilot-Lizenznummer \(verweist auf „Pilot“\) fehlt/.test(e.text('fkFehlt')), e.text('fkFehlt'));
  attr(r, 'Pilot', 'Lizenznummer').isFk = true;
  e = pruefen('eigener PS als FS statt Selbstbezug', r);
  assert(!e.passed, 'der eigene PS ist kein Fremdschlüssel');

  r = loesung('experten-2-flugbetrieb.json');
  attr(r, 'Pilot', 'Pilot-Lizenznummer').isFk = false;
  e = pruefen('Selbstbeziehung 1:n unmarkiert', r);
  assert(/^@@REL:Pilot@@Pilot-Lizenznummer sollte/.test(e.text('fkWarnings')), e.text('fkWarnings'));

  r = loesung('experten-2-flugbetrieb.json');
  rel(r, 'Flug').attrs = rel(r, 'Flug').attrs.filter((a) => !a.isFk);
  neu(r, 'Flug', 'Kapitän');
  e = pruefen('eine unklare Rolle, zwei FS fehlen', r);
  assert(/fehlen noch 2 Fremdschlüssel/.test(e.text('fkFehlt')) && /Kapitän/.test(e.text('fkUnklar')));

  r = loesung('uebung-4-fussball.json');
  weg(r, 'bestreitet', 'Teamname');
  e = pruefen('n:m: FS fehlt ganz', r);
  assert(/gehört auch zum Primärschlüssel/.test(e.text('fkFehlt')) && !e.text('pkErrors'), e.text('pkErrors'));

  // 1:1 mit Verbundschlüssel in der anderen Richtung: Klassenstufe und Parallelklasse des Sprechers in Schüler
  r = loesung('schule-auffrischung.json');
  weg(r, 'Klasse', 'SchülerNr');
  neu(r, 'Schüler', 'Klassenstufe-Sprecher');
  neu(r, 'Schüler', 'Parallelklasse-Sprecher');
  assert(pruefen('1:1 Verbundschlüssel andere Richtung', r).passed, '1:1 Verbundschlüssel andere Richtung');

  // Selbstbeziehung aus n:m: Rollennamen erlaubt, fremde Schlüssel nicht
  r = loesung('schule-auffrischung.json');
  const freunde = rel(r, 'ist befreundet mit').attrs;
  freunde[0].name = 'SchülerNr';
  freunde[1].name = 'Freund';
  assert(pruefen('Selbstbeziehung n:m mit Rolle', r).passed, 'SchülerNr und Freund');
  freunde[1].name = 'Lehrer-Kürzel';
  assert(!pruefen('Selbstbeziehung n:m mit fremdem Schlüssel', r).passed, 'Lehrer-Kürzel ist keine Rolle');
  freunde[1].name = 'SchülerNr2';
  freunde[1].isFk = false;
  e = pruefen('Selbstbeziehung n:m: zweiter nur PS', r);
  assert(/SchülerNr2 sollte als PS und FS/.test(e.text('pkWarnings')), e.text('pkWarnings'));

  freunde[1].isFk = true;
  freunde.push({ id: 'x3', name: 'SchülerNr3', isPk: true, isFk: false });
  e = pruefen('Selbstbeziehung n:m: drittes Attribut nur PS', r);
  assert(/SchülerNr3 ist nicht erwartet/.test(e.text('extraAttrs')) && !e.text('pkWarnings'), e.text('pkWarnings'));

  // Zusätzliche Markierungen: Prüfung und Checkliste bemängeln sie beide
  r = loesung('uebung-1-hotel.json');
  attr(r, 'Gast', 'Nachname').isPk = true;
  assert(!pruefen('zusätzlicher PS', r).passed);
  r = loesung('uebung-1-hotel.json');
  attr(r, 'Buchung', 'Anreisedatum').isFk = true;
  assert(!pruefen('zusätzlich Anreisedatum↑', r).passed);

  // Was früher nur in der Karte stand, steht jetzt im Kasten (und in der Checkliste)
  r = loesung('uebung-1-hotel.json');
  neu(r, 'Gast', 'Vorname', false, false);
  e = pruefen('Attribut doppelt', r);
  assert(/Vorname ist doppelt vorhanden/.test(e.text('extraAttrs')), e.text('extraAttrs'));
  r = loesung('uebung-1-hotel.json');
  r.push({ id: 'u', name: '', attrs: [{ id: 'u1', name: 'Betrag', isPk: true, isFk: false }] });
  e = pruefen('Relation ohne Namen', r);
  assert(/noch keinen Namen/.test(e.text('extraRelations')), e.text('extraRelations'));

  assert(faelle.length >= 19);
});

pruefe('Relationenmodell: „Überprüfen“ klappt nur fertige Relationen zu', () => {
  const rels = loesung('uebung-1-hotel.json');
  rels.forEach((r) => (r.isEditing = true));
  rel(rels, 'Buchung').attrs = rel(rels, 'Buchung').attrs.filter((a) => N(a.name) !== N('Gastnummer'));
  rels.push({ id: 'leer', name: 'Rechnung', attrs: [{ id: 'l1', name: 'Betrag', isPk: false, isFk: false }] });
  RelModel.setStudentRelations(rels);
  assert(!RelModel.checkAndGetResult().passed);
  const offen = Object.fromEntries(RelModel.getStudentRelations().map((r) => [r.name, r.isEditing !== false]));
  assert.deepStrictEqual(offen, { Gast: false, Zimmer: false, Buchung: true, Rechnung: true });
  // Meldungen nur im Kasten oben, nicht in den Karten
  assert(RelModel.getStudentRelations().every((r) => !r.inlineError), 'keine Fehler in den Karten');
});

pruefe('Relationenmodell: Hinweis bei nichtssagendem Fremdschlüsselnamen, Prüfung besteht trotzdem', () => {
  context.AppState = {
    state: {
      nodes: [
        { id: 'e1', type: 'entity', name: 'Band' },
        { id: 'a1', type: 'attribute', name: 'name', isPrimaryKey: true },
        { id: 'e2', type: 'entity', name: 'Auftritt' },
        { id: 'a2', type: 'attribute', name: 'nr', isPrimaryKey: true },
        { id: 'b1', type: 'relationship', name: 'spielt' },
      ],
      edges: [
        { id: 'k1', fromId: 'e1', toId: 'a1', edgeType: 'attribute' },
        { id: 'k2', fromId: 'e2', toId: 'a2', edgeType: 'attribute' },
        { id: 'k3', fromId: 'b1', toId: 'e1', edgeType: 'relationship', chenFrom: '1', chenTo: '1' },
        { id: 'k4', fromId: 'b1', toId: 'e2', edgeType: 'relationship', chenFrom: '1', chenTo: 'n' },
      ],
    },
  };
  RelModel.syncFromDiagram();
  const rels = [
    { id: 'r1', name: 'Band', attrs: [{ id: 'x1', name: 'name', isPk: true, isFk: false }] },
    {
      id: 'r2',
      name: 'Auftritt',
      attrs: [
        { id: 'x2', name: 'nr', isPk: true, isFk: false },
        { id: 'x3', name: 'name', isPk: false, isFk: true },
      ],
    },
  ];
  RelModel.setStudentRelations(kopie(rels));
  let result = RelModel.checkAndGetResult();
  assert(result.passed, 'name↑ besteht');
  assert.strictEqual(result.namensTipps.length, 1, 'mit Hinweis');
  assert(/ist richtig/.test(result.namensTipps[0]) && /band_name↑/i.test(result.namensTipps[0]), result.namensTipps[0]);

  rels[1].attrs[1].name = 'Band';
  RelModel.setStudentRelations(kopie(rels));
  result = RelModel.checkAndGetResult();
  assert(result.passed && result.namensTipps.length === 0, 'Band↑ ohne Hinweis');
});

pruefe('SQL-Übung: NOT NULL und UNIQUE nach den Regeln, Relationenmodell-Experten ohne', () => {
  assert(
    Lernpfad.getAlleAufgaben('rm-experten').every((q) => !q.sqlRegeln),
    'Relationenmodell-Experten prüfen nur die Überführung',
  );
  const fahrschule = Lernpfad.getAlleAufgaben('sql-uebung').find((q) => q.title === 'Fahrschule');
  const rels = loesung(fahrschule.jsonFile);
  RelModel.setStudentRelations(rels);
  const ohne = fahrschule.validator();
  assert(!ohne.passed && /NOT NULL/.test(ohne.message), 'ohne NOT NULL darf die Aufgabe nicht bestehen');
  rel(rels, 'Fahrlehrer')
    .attrs.filter((a) => a.isFk)
    .forEach((a) => (a.notNull = true));
  RelModel.setStudentRelations(rels);
  assert(fahrschule.validator().passed, 'mit NOT NULL muss die Aufgabe bestehen');

  // Aufgabe 1: Schul-Relationenmodell der Auffrischung
  const schule = Lernpfad.getAlleAufgaben('sql-uebung')[0];
  const s = loesung(schule.jsonFile);
  RelModel.setStudentRelations(s);
  assert(!schule.validator().passed, 'Schule ohne NOT NULL und UNIQUE');
  attr(s, 'Schüler', 'Klassenstufe').notNull = true;
  attr(s, 'Schüler', 'Parallelklasse').notNull = true;
  attr(s, 'Klasse', 'SchülerNr').unique = true;
  RelModel.setStudentRelations(s);
  const mitRegeln = schule.validator();
  assert(mitRegeln.passed, mitRegeln.message);

  const uni = Lernpfad.getAlleAufgaben('sql-uebung').find((q) => q.title === 'Universität');
  const u = loesung(uni.jsonFile);
  for (const r of u) for (const a of r.attrs) if (a.isFk && !a.isPk) a.notNull = true;
  RelModel.setStudentRelations(u);
  assert(/UNIQUE/.test(uni.validator().message || ''), 'Universität ohne UNIQUE');
  attr(u, 'Hilfskraft', 'Matrikelnummer').unique = true;
  RelModel.setStudentRelations(u);
  const mitUnique = uni.validator();
  assert(mitUnique.passed, mitUnique.message);
});

pruefe('Schritt-Lernpfade: das fertige Modell erfüllt jede Aufgabe', () => {
  const bestehen = (lernpfad, von, bis) => {
    for (const q of Lernpfad.getAlleAufgaben(lernpfad).slice(von - 1, bis)) {
      if (q.seitenleisteSelbstOeffnen) continue; // prüft die geöffnete Seitenleiste im Browser
      const result = q.validator();
      assert(result.passed, `${lernpfad} ${q.number} ${q.title}: ${result.error || result.message}`);
    }
  };
  // ERM-Grundlagen prüfen nur Verbindungen: mit und ohne Kardinalitäten
  context.AppState = { state: ermLaden('schule-ohne-kardinalitaeten.json') };
  bestehen('erm-grundlagen', 1, 99);
  context.AppState = { state: ermLaden('schule-grundlagen.json') };
  bestehen('erm-grundlagen', 1, 99);

  // ERM-Kardinalitäten: Vorlage hat „?“, fertig mit Zahlen und „ist Klassenleiter von“ (Lehrer 1 : 1 Klasse)
  context.AppState = { state: ermLaden('schule-ohne-kardinalitaeten.json') };
  assert(
    !Lernpfad.getAlleAufgaben('erm-kardinalitaeten')[0].validator().passed,
    'Vorlage ohne Zahlen darf nicht bestehen',
  );
  const fertig = ermLaden('schule-grundlagen.json');
  const id = (name) => fertig.nodes.find((n) => n.name === name).id;
  fertig.nodes.push({ id: 's900', type: 'relationship', x: 0, y: 0, name: 'ist Klassenleiter von' });
  fertig.edges.push(
    { id: 's901', fromId: 's900', toId: id('Lehrer'), edgeType: 'relationship', chenFrom: '1', chenTo: '1' },
    { id: 's902', fromId: 's900', toId: id('Klasse'), edgeType: 'relationship', chenFrom: '1', chenTo: '1' },
  );
  context.AppState = { state: fertig };
  bestehen('erm-kardinalitaeten', 1, 99);

  // ERM-Auffrischung: bis Aufgabe 4 mit „Bezeichnung“, ab Aufgabe 5 mit dem Verbundschlüssel
  const vorher = ermLaden('schule-auffrischung.json');
  const parallel = vorher.nodes.find((n) => n.name === 'Parallelklasse');
  vorher.nodes = vorher.nodes.filter((n) => n !== parallel);
  vorher.edges = vorher.edges.filter((e) => ![e.fromId, e.toId].includes(parallel.id));
  vorher.nodes.find((n) => n.name === 'Klassenstufe').name = 'Bezeichnung';
  context.AppState = { state: vorher };
  bestehen('erm-auffrischung', 1, 4);
  context.AppState = { state: ermLaden('schule-auffrischung.json') };
  bestehen('erm-auffrischung', 5, 99);

  RelModel.setStudentRelations(loesung('schule-rm-grundlagen.json'));
  bestehen('rm-grundlagen', 1, 99);
  // Fremdschlüssel auf Klasse nach dem Lehrbuch benannt: „Klasse_Bezeichnung“ bzw. „Klasse“
  const lehrbuch = loesung('schule-rm-grundlagen.json');
  attr(lehrbuch, 'Schüler', 'Bezeichnung').name = 'Klasse_Bezeichnung';
  RelModel.setStudentRelations(lehrbuch);
  bestehen('rm-grundlagen', 5, 99);
  // 1:1 „ist Klassenleiter von“: Der Fremdschlüssel darf auf beiden Seiten stehen
  const andereSeite = loesung('schule-rm-grundlagen.json');
  rel(andereSeite, 'Klasse').attrs = rel(andereSeite, 'Klasse').attrs.filter((a) => a.name !== 'Lehrer-Kürzel');
  RelModel.setStudentRelations(andereSeite);
  const klassenleiter = Lernpfad.getAlleAufgaben('rm-grundlagen')[6];
  assert(!klassenleiter.validator().passed, 'ohne Fremdschlüssel nicht bestanden');
  rel(andereSeite, 'Lehrer').attrs.push({ id: 'x', name: 'Bezeichnung', isPk: false, isFk: true });
  assert(klassenleiter.validator().passed, 'Fremdschlüssel in „Lehrer“ gilt auch');
  RelModel.setStudentRelations(lehrbuch);
  const mitLehrbuch = RelModel.checkAndGetResult();
  assert(mitLehrbuch.passed && mitLehrbuch.namensTipps.length === 0, 'Lehrbuch-Namen ohne 💡-Hinweis');

  RelModel.setStudentRelations(loesung('schule-auffrischung.json'));
  bestehen('rm-auffrischung', 1, 99);
});

pruefe('Relationenmodell: 1:1 mit Verbundschlüssel – Fremdschlüssel auf der Seite mit weniger Spalten', () => {
  // Schul-ERM der Auffrischung, „ist Klassensprecher“ mit Klasse als erster Seite
  const state = ermLaden('schule-auffrischung.json');
  const sprecher = state.nodes.find((n) => n.name === 'ist Klassensprecher');
  state.edges
    .filter((e) => e.fromId === sprecher.id)
    .reverse()
    .forEach((e, i) => (e.id = `x${i}`));
  state.edges.sort((a, b) => (a.fromId === sprecher.id) - (b.fromId === sprecher.id) || a.id.localeCompare(b.id));
  context.AppState = { state };
  const rels = kopie(RelModel.generateSolution(state));
  assert(attr(rels, 'Klasse', 'SchülerNr').isFk, 'SchülerNr als Fremdschlüssel in Klasse');
  assert(
    !rel(rels, 'Schüler').attrs.some((a) => a.isFk && /sprecher/i.test(a.name)),
    'kein zweites Klassen-Paar in Schüler',
  );

  // Beide Seiten mit Verbundschlüssel: alle Schlüsselteile wandern mit
  const zwei = {
    nodes: [
      { id: 'e1', type: 'entity', name: 'Raum' },
      { id: 'a1', type: 'attribute', name: 'Gebäude', isPrimaryKey: true },
      { id: 'a2', type: 'attribute', name: 'Nummer', isPrimaryKey: true },
      { id: 'e2', type: 'entity', name: 'Beamer' },
      { id: 'a3', type: 'attribute', name: 'Hersteller', isPrimaryKey: true },
      { id: 'a4', type: 'attribute', name: 'Seriennummer', isPrimaryKey: true },
      { id: 'b1', type: 'relationship', name: 'hängt in' },
    ],
    edges: [
      { id: 'k1', fromId: 'e1', toId: 'a1', edgeType: 'attribute' },
      { id: 'k2', fromId: 'e1', toId: 'a2', edgeType: 'attribute' },
      { id: 'k3', fromId: 'e2', toId: 'a3', edgeType: 'attribute' },
      { id: 'k4', fromId: 'e2', toId: 'a4', edgeType: 'attribute' },
      { id: 'k5', fromId: 'b1', toId: 'e1', edgeType: 'relationship', chenFrom: '1', chenTo: '1' },
      { id: 'k6', fromId: 'b1', toId: 'e2', edgeType: 'relationship', chenFrom: '1', chenTo: '1' },
    ],
  };
  const r2 = kopie(RelModel.generateSolution(zwei));
  const fks = rel(r2, 'Beamer').attrs.filter((a) => a.isFk);
  assert.deepStrictEqual(fks.map((a) => a.name).sort(), ['Gebäude', 'Nummer'], 'beide Teile von Raum in Beamer');
  const { fehler: f } = SQLExport.generateSQL(r2);
  assert.strictEqual(f.length, 0, f.join('; '));
});

pruefe('Lernpfade: Schritt-Lernpfade enden mit Abschluss, Übungs-Lernpfade ohne', () => {
  for (const lernpfad of lernpfade) {
    const letzte = lernpfad.aufgaben[lernpfad.aufgaben.length - 1];
    if (lernpfad.schritt) assert(letzte.abschluss, `${lernpfad.id}: letzte Aufgabe ist der Abschluss`);
    else {
      assert(
        lernpfad.aufgaben.every((q) => !q.abschluss),
        `${lernpfad.id}: keine gesperrte Abschlussaufgabe`,
      );
      assert(lernpfad.abschlussText, `${lernpfad.id}: Glückwunschtext`);
    }
    // 🔷 ER-Modell lernen, Tabellen-Symbol Relationenmodell lernen, ✏️ üben
    const erwartet = !lernpfad.schritt ? '✏️' : lernpfad.art === 'erm' ? '🔷' : 'icon-tabelle';
    assert(lernpfad.icon.includes(erwartet), `${lernpfad.id}: Symbol ${lernpfad.icon}`);
  }
  storage.set(Lernpfad.getStorageKey('erm-uebung'), JSON.stringify({ geloesteAufgaben: [1, 2, 3, 4, 5] }));
  assert(Lernpfad.isLernpfadDone('erm-uebung'), 'ERM-Übung mit fünf gelösten Szenarien ist fertig');
  storage.set(
    Lernpfad.getStorageKey('erm-grundlagen'),
    JSON.stringify({ geloesteAufgaben: [1, 2, 3, 4, 5, 6, 7, 8, 9] }),
  );
  assert(Lernpfad.isLernpfadDone('erm-grundlagen'), 'ERM-Grundlagen ohne die Abschlussaufgabe fertig');
  assert.deepStrictEqual({ ...Lernpfad.getFortschritt('erm-grundlagen') }, { erledigt: 9, gesamt: 9 });
  storage.clear();
});

pruefe('Relationenmodell: fehlende Kardinalitäten ergeben keine falsche 1:1-Lösung', () => {
  const ohne = loesung('schule-ohne-kardinalitaeten.json');
  assert(
    ohne.every((r) => r.attrs.every((a) => !a.isFk)),
    'ohne Kardinalitäten keine Fremdschlüssel in der Lösung',
  );
  context.AppState = { state: ermLaden('schule-ohne-kardinalitaeten.json') };
  RelModel.syncFromDiagram();
  RelModel.setStudentRelations(ohne);
  assert(!RelModel.checkAndGetResult().passed, 'Prüfung meldet fehlende Kardinalitäten');
});

pruefe('Feedback: HTML in Namen bleibt Text, <em> und <strong> bleiben Auszeichnung', () => {
  context.AppState = { state: ermLaden('schule-grundlagen.json') };
  RelModel.syncFromDiagram();
  const rels = RelModel.loesungAlsRelationen();
  rels[0].attrs.push({ id: 'x', name: '<img src=x onerror=y>', isPk: false, isFk: false });
  RelModel.setStudentRelations(rels);
  const erzeugt = [];
  const original = context.document.createElement;
  context.document.createElement = () => {
    const el = fakeElement();
    erzeugt.push(el);
    return el;
  };
  RelModel.checkAndGetResult();
  context.document.createElement = original;
  const html = erzeugt
    .map((el) => el.innerHTML)
    .filter((h) => typeof h === 'string')
    .join('\n');
  assert(html.includes('<em>&lt;img src=x onerror=y&gt;</em>'), html);
  assert(!html.includes('<img'), 'HTML aus dem Namen');
});

// ---- 4. SQL ----
function sqlite(script) {
  return execFileSync('sqlite3', ['-batch', '-bail', ':memory:'], { input: script, stdio: 'pipe' }).toString();
}

pruefe('SQL: Beispiel aus dem Umbauplan (Schul-ERM, Stufe Einstieg)', () => {
  const a = (name, isPk = false, isFk = false, sqlType) => ({ name, isPk, isFk, sqlType });
  const rels = [
    { name: 'Klasse', attrs: [a('Bezeichnung', true), a('Klassenraum'), a('SchülerNr', false, true)] },
    { name: 'Lehrer', attrs: [a('Lehrer-Kürzel', true), a('Vorname'), a('Nachname')] },
    {
      name: 'Schüler',
      attrs: [a('SchülerNr', true, false, 'INTEGER'), a('Vorname'), a('Nachname'), a('Bezeichnung', false, true)],
    },
    { name: 'unterrichtet', attrs: [a('Lehrer-Kürzel', true, true), a('Bezeichnung', true, true), a('Fach')] },
  ];
  const erwartet = `CREATE TABLE klasse (
  bezeichnung TEXT PRIMARY KEY NOT NULL,
  klassenraum TEXT,
  schuelernr INTEGER REFERENCES schueler(schuelernr)
);

CREATE TABLE lehrer (
  lehrer_kuerzel TEXT PRIMARY KEY NOT NULL,
  vorname TEXT,
  nachname TEXT
);

CREATE TABLE schueler (
  schuelernr INTEGER PRIMARY KEY,
  vorname TEXT,
  nachname TEXT,
  bezeichnung TEXT REFERENCES klasse(bezeichnung)
);

CREATE TABLE unterrichtet (
  lehrer_kuerzel TEXT NOT NULL REFERENCES lehrer(lehrer_kuerzel),
  bezeichnung TEXT NOT NULL REFERENCES klasse(bezeichnung),
  fach TEXT,
  PRIMARY KEY (lehrer_kuerzel, bezeichnung)
);`;
  const { sql, fehler: f } = SQLExport.generateSQL(rels);
  assert.strictEqual(f.length, 0, f.join('; '));
  assert.strictEqual(sql, erwartet);
  // Der Verweis greift beim Einfügen
  sqlite(
    `PRAGMA foreign_keys = ON;\n${sql}\nINSERT INTO klasse VALUES ('9a', 'R1', NULL);\nINSERT INTO schueler VALUES (1, 'Lena', 'M', '9a');`,
  );
  assert.throws(
    () => sqlite(`PRAGMA foreign_keys = ON;\n${sql}\nINSERT INTO schueler VALUES (1, 'Lena', 'M', '9z');`),
    /FOREIGN KEY constraint failed/,
  );
});

pruefe('SQL: Musterlösung aus dem Kapitel „Eigene Datenbank“ (Fremdschlüssel mannschaft)', () => {
  const a = (name, sqlType, isPk = false, isFk = false) => ({ name, sqlType, isPk, isFk });
  const rels = [
    { name: 'mannschaft', attrs: [a('name', 'TEXT', true), a('gruendungsjahr', 'INTEGER'), a('stadion', 'TEXT')] },
    {
      name: 'spieler',
      attrs: [
        a('spielernr', 'INTEGER', true),
        a('name', 'TEXT'),
        a('geburtsjahr', 'INTEGER'),
        a('position', 'TEXT'),
        a('rueckennr', 'INTEGER'),
        a('mannschaft', '', false, true),
      ],
    },
  ];
  const erwartet = `CREATE TABLE mannschaft (
  name TEXT PRIMARY KEY NOT NULL,
  gruendungsjahr INTEGER,
  stadion TEXT
);

CREATE TABLE spieler (
  spielernr INTEGER PRIMARY KEY,
  name TEXT,
  geburtsjahr INTEGER,
  position TEXT,
  rueckennr INTEGER,
  mannschaft TEXT REFERENCES mannschaft(name)
);`;
  const { sql, fehler: f } = SQLExport.generateSQL(rels);
  assert.strictEqual(f.length, 0, f.join('; '));
  assert.strictEqual(sql, erwartet);
});

pruefe('SQL: Namen, Kollisionen, fehlender Primärschlüssel', () => {
  assert.strictEqual(SQLExport.sqlName('Lehrer-Kürzel'), 'lehrer_kuerzel');
  assert.strictEqual(SQLExport.sqlName('ist befreundet mit'), 'ist_befreundet_mit');
  assert.strictEqual(SQLExport.sqlName('Straße'), 'strasse');
  const ohnePs = SQLExport.generateSQL([{ name: 'Ort', attrs: [{ name: 'Name' }] }]);
  assert(!ohnePs.sql && ohnePs.fehler.some((m) => m.includes('Relation „Ort“ hat keinen Primärschlüssel')));
  const doppelt = SQLExport.generateSQL([
    { name: 'Gast', attrs: [{ name: 'E-Mail', isPk: true }, { name: 'E_Mail' }] },
  ]);
  assert(!doppelt.sql && doppelt.fehler.length === 1, doppelt.fehler.join('; '));
});

pruefe('SQL: reservierte Wörter und Ziffer am Namensanfang laufen in SQLite', () => {
  const a = (name, isPk = false) => ({ name, isPk, isFk: false, sqlType: 'TEXT' });
  const { sql, fehler: f } = SQLExport.generateSQL([
    { name: 'Order', attrs: [a('Alter', true), a('Index'), a('2. Vorname')] },
    { name: 'Table', attrs: [a('Check', true), { name: 'Alter', isPk: false, isFk: true }] },
  ]);
  assert.strictEqual(f.length, 0, f.join('; '));
  assert(sql.includes('REFERENCES "order"("alter")'), sql);
  sqlite(sql);
});

pruefe('SQL: Primärschlüssel ohne NULL, Tabellennamen mit sqlite_ werden gemeldet', () => {
  const pk = (name, sqlType) => ({ name, isPk: true, isFk: false, sqlType });
  const { sql } = SQLExport.generateSQL([
    { name: 'T', attrs: [pk('a', 'TEXT')] },
    { name: 'V', attrs: [pk('a', 'INTEGER'), pk('b', 'INTEGER')] },
    { name: 'N', attrs: [pk('a', 'INTEGER')] },
  ]);
  for (const einfuegen of ['t VALUES (NULL)', 'v VALUES (NULL, 1)'])
    assert.throws(() => sqlite(`${sql}\nINSERT INTO ${einfuegen};`), /NOT NULL constraint failed/, einfuegen);
  sqlite(`${sql}\nINSERT INTO n VALUES (NULL);`); // INTEGER PRIMARY KEY vergibt die Nummer selbst
  const verboten = SQLExport.generateSQL([{ name: 'SQLite x', attrs: [pk('a', 'TEXT')] }]);
  assert(!verboten.sql && verboten.fehler[0].includes('sqlite_'), verboten.fehler.join('; '));
});

pruefe('SQL: alle Musterlösungen laufen in SQLite, Verweise stimmen', () => {
  const dateien = [
    ...new Set([...rmSzenarien.map((q) => q.jsonFile), 'schule-rm-grundlagen.json', 'schule-auffrischung.json']),
  ];
  for (const datei of dateien) {
    context.AppState = { state: ermLaden(datei) };
    const solution = kopie(RelModel.generateSolution(context.AppState.state));
    // Fortgeschritten: NOT NULL und UNIQUE an allen Fremdschlüsseln, damit auch diese Schreibweise läuft
    const rels = solution.map((r) => ({
      ...r,
      attrs: r.attrs.map((a) => ({ ...a, notNull: a.isFk && !a.isPk, unique: false })),
    }));
    const { sql, fehler: f } = SQLExport.generateSQL(rels, { erweitert: true });
    assert.strictEqual(f.length, 0, `${datei}: ${f.join('; ')}`);

    const tabellen = rels.map((r) => SQLExport.sqlName(r.name));
    const ausgabe = sqlite(
      `PRAGMA foreign_keys = ON;\n${sql}\n` +
        tabellen
          .map((t) => `SELECT '${t}', id, "table", "from", "to" FROM pragma_foreign_key_list('${t}');`)
          .join('\n'),
    );
    const verweise = ausgabe
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((zeile) => {
        const [tabelle, id, ziel, von, nach] = zeile.split('|');
        return { tabelle, id, ziel, von, nach };
      });

    // Erwartung aus der Musterlösung: Fremdschlüssel → Entitätsklasse, deren Primärschlüssel sein Basisname ist
    const entitaeten = solution.filter((r) => r._kind !== 'mn');
    for (const r of solution) {
      for (const a of r.attrs.filter((x) => x.isFk)) {
        const basis = r._hasSelfRefFks ? r._selfRefBasePk : a._fkBaseName || a.name;
        const ziel = entitaeten.filter((e) => e.attrs.some((p) => p.isPk && N(p.name) === N(basis)));
        if (ziel.length !== 1) continue;
        const t = SQLExport.sqlName(r.name);
        const v = verweise.find((x) => x.tabelle === t && x.von === SQLExport.sqlName(a.name));
        assert(v, `${datei}: ${t}.${SQLExport.sqlName(a.name)} hat keinen Verweis`);
        assert.strictEqual(v.ziel, SQLExport.sqlName(ziel[0].name), `${datei}: Ziel von ${t}.${v.von}`);
        assert.strictEqual(v.nach, SQLExport.sqlName(basis), `${datei}: Zielspalte von ${t}.${v.von}`);
      }
      const t = SQLExport.sqlName(r.name);
      const anzahlFks = r.attrs.filter((x) => x.isFk).length;
      assert.strictEqual(
        verweise.filter((x) => x.tabelle === t).length,
        anzahlFks,
        `${datei}: Anzahl Verweise in ${t}`,
      );
    }

    if (datei === 'experten-5-katastrophenschutz.json') {
      // Zusammengesetzter Fremdschlüssel: eine Regel mit drei Spalten
      const bearbeitet = verweise.filter((x) => x.tabelle === 'bearbeitet' && x.ziel === 'einsatz');
      assert.strictEqual(bearbeitet.length, 3);
      assert.strictEqual(new Set(bearbeitet.map((x) => x.id)).size, 1, 'ein FOREIGN KEY für einsatz');
      assert(
        /FOREIGN KEY \((\w+, \w+, \w+)\) REFERENCES einsatz\(\1\)/.test(sql),
        'FOREIGN KEY (…) REFERENCES einsatz(…)',
      );
      assert(sql.includes('REFERENCES einsatzkraft(funkrufname)'), 'Selbstverweis');
    }
  }
});

// ---- 5. Eigene Szenarien ----
const alsSzenario = (datei, aufgabe = 'erm') => ({
  format: 'erm-editor-szenario',
  version: 1,
  titel: datei,
  text: 'Text',
  aufgabe,
  kardinalitaeten: true,
  erm: ermLaden(datei),
});

pruefe('Eigene Szenarien: Musterlösung aus dem ER-Modell = handgeschriebene Musterlösung', () => {
  const menge = (namen) => [...new Set(namen.map(N))].sort().join('|');
  for (const q of rmSzenarienMitErm) {
    const hand = ermSzenarien.get(q.title).masterlösung;
    const auto = Lernpfad.masterAusErm(ermLaden(q.jsonFile));
    const wo = q.jsonFile;
    assert.strictEqual(menge(auto.entities), menge(hand.entities), `${wo}: Entitätsklassen`);
    for (const e of hand.entities) {
      const autoE = auto.entities.find((x) => N(x) === N(e));
      assert.strictEqual(menge(auto.attributes[autoE]), menge(hand.attributes[e]), `${wo}: Attribute von ${e}`);
      const pks = Array.isArray(hand.primaryKeys[e]) ? hand.primaryKeys[e] : [hand.primaryKeys[e]];
      assert.strictEqual(menge(auto.primaryKeys[autoE]), menge(pks), `${wo}: Primärschlüssel von ${e}`);
    }
    assert.strictEqual(auto.relationships.length, hand.relationships.length, `${wo}: Anzahl Beziehungen`);
    for (const h of hand.relationships) {
      const a = auto.relationships.find((x) => N(x.name) === N(h.name));
      assert(a, `${wo}: Beziehung ${h.name}`);
      const gleich = N(a.from) === N(h.from) && N(a.to) === N(h.to);
      assert(gleich || (N(a.from) === N(h.to) && N(a.to) === N(h.from)), `${wo}: Seiten von ${h.name}`);
      if (h.cardinality) {
        const [x, y] = a.cardinality.replace(/m/g, 'n').split(':');
        const erwartet = h.cardinality.replace(/m/g, 'n');
        assert.strictEqual(gleich ? `${x}:${y}` : `${y}:${x}`, erwartet, `${wo}: Kardinalität von ${h.name}`);
      }
      assert.strictEqual(menge(a.attributes), menge(h.attributes || []), `${wo}: Attribute von ${h.name}`);
    }
  }
});

pruefe('Eigene Szenarien: als Lernpfad lösbar – ER-Modell zeichnen und ins Relationenmodell überführen', () => {
  for (const q of rmSzenarien) {
    const zeichnen = Szenario.pruefeSzenario(alsSzenario(q.jsonFile)).sz;
    const ueberfuehren = Szenario.pruefeSzenario(alsSzenario(q.jsonFile, 'rm')).sz;
    Lernpfad.setEigeneSzenarien([zeichnen, ueberfuehren]);
    const erm = Lernpfad.getLernpfad(`eigen-${zeichnen.id}`);
    const rm = Lernpfad.getLernpfad(`eigen-${ueberfuehren.id}`);
    assert(erm.art === 'erm' && rm.art === 'rm' && erm.aufgaben.length === 1, q.jsonFile);
    context.AppState = { state: ermLaden(q.jsonFile) };
    const r1 = erm.aufgaben[0].validator();
    assert(r1.passed, `${q.jsonFile} zeichnen: ${r1.error}`);
    RelModel.setStudentRelations(loesung(q.jsonFile));
    const r2 = rm.aufgaben[0].validator();
    assert(r2.passed, `${q.jsonFile} überführen: ${r2.error || r2.message}`);
  }
  // Ohne Kardinalitäten zählt nur die Verbindung
  const ohne = Szenario.pruefeSzenario({ ...alsSzenario('uebung-2-krankenhaus.json'), kardinalitaeten: false }).sz;
  Lernpfad.setEigeneSzenarien([ohne]);
  const state = ermLaden('uebung-2-krankenhaus.json');
  state.edges.forEach((e) => e.edgeType === 'relationship' && (e.chenFrom = e.chenTo = ''));
  context.AppState = { state };
  assert(Lernpfad.getLernpfad(`eigen-${ohne.id}`).aufgaben[0].validator().passed, 'Krankenhaus ohne Kardinalitäten');
  Lernpfad.setEigeneSzenarien([]);
  assert(!Lernpfad.getLernpfade().some((r) => r.eigen), 'eigene Lernpfade wieder entfernt');
});

pruefe('Eigene Szenarien: Daten von außen werden geprüft', () => {
  const html = Lernpfad.textAlsHtml('Ein **Kino** <script>alert(1)</script>\n\n- Film\n- Saal');
  assert(!html.includes('<script>') && html.includes('&lt;script&gt;'), html);
  assert(html.includes('<strong>Kino</strong>') && html.includes('<ul><li>Film</li><li>Saal</li></ul>'), html);
  const boese = alsSzenario('uebung-1-hotel.json');
  boese.titel = 'Hotel <img src=x onerror=alert(1)>';
  boese.erm.nodes[0].name = '<b>Gast</b>';
  boese.erm.nodes[0].onclick = 'alert(1)';
  const { sz } = Szenario.pruefeSzenario(boese);
  assert(!/[<>]/.test(sz.titel + sz.erm.nodes.map((n) => n.name).join()), 'keine spitzen Klammern');
  assert(!('onclick' in sz.erm.nodes[0]), 'nur bekannte Felder');
  assert(Szenario.pruefeSzenario({ format: 'x' }).fehler);
  assert(Szenario.pruefeSzenario({ ...alsSzenario('uebung-1-hotel.json'), erm: { nodes: 'x', edges: [] } }).fehler);
  const ohneZahlen = alsSzenario('uebung-1-hotel.json', 'rm');
  ohneZahlen.erm.edges.forEach((e) => (e.chenFrom = e.chenTo = ''));
  assert(/Kardinalitäten/.test(Szenario.pruefeSzenario(ohneZahlen).fehler), 'Überführen braucht Kardinalitäten');
});

pruefe('ERM-Aufgabe: Beziehungen auch in anderer Verbform („teilnehmen“ für „nimmt teil an“)', () => {
  const uni = ermSzenarien.get('Universität');
  const mit = (aenderung) => {
    const state = ermLaden('experten-3-universitaet.json');
    for (const [alt, neu] of Object.entries(aenderung)) state.nodes.find((n) => n.name === alt).name = neu;
    context.AppState = { state };
    return uni.validator();
  };
  const r = mit({ 'nimmt teil an': 'teilnehmen', 'gehört zu': 'gehören', hält: 'halten' });
  assert(r.passed, r.error);
  // dieselbe Form zwischen falschen Entitätsklassen zählt nicht: „besucht“ heißt jetzt „teilnehmen“
  assert(!mit({ 'nimmt teil an': 'X', besucht: 'teilnehmen' }).passed, 'falsche Entitätsklassen');
  assert(!mit({ Student: 'Studenten' }).passed, 'Mehrzahl bei Entitätsklassen bleibt falsch');
});

pruefe('Eigene Szenarien: zwei Beziehungen „hat“ zwischen verschiedenen Entitätsklassen', () => {
  const k = (id, fromId, toId, chenTo) => ({ id, fromId, toId, edgeType: 'relationship', chenFrom: '1', chenTo });
  const a = (id, fromId, toId) => ({ id, fromId, toId, edgeType: 'attribute' });
  const erm = {
    nodes: [
      { id: 'e1', type: 'entity', name: 'Schule' },
      { id: 'e2', type: 'entity', name: 'Klasse' },
      { id: 'e3', type: 'entity', name: 'Lehrer' },
      ...['e1', 'e2', 'e3'].map((e, i) => ({ id: `p${i}`, type: 'attribute', name: 'Nr', isPrimaryKey: true })),
      { id: 'b1', type: 'relationship', name: 'hat' },
      { id: 'b2', type: 'relationship', name: 'hat' },
    ],
    edges: [
      a('a1', 'e1', 'p0'),
      a('a2', 'e2', 'p1'),
      a('a3', 'e3', 'p2'),
      k('k1', 'b1', 'e1', '1'),
      k('k2', 'b1', 'e2', 'n'),
      k('k3', 'b2', 'e2', 'n'),
      k('k4', 'b2', 'e3', 'm'),
    ],
  };
  // Überführen: zwei n:m-Beziehungen „hat“ wären zwei Tabellen „hat“ – das meldet der Bericht
  const nm = JSON.parse(JSON.stringify(erm));
  nm.edges.forEach((e) => e.edgeType === 'relationship' && (e.chenTo = 'n'));
  const bericht = Szenario.bericht({ titel: 'Hat', text: 'x', aufgabe: 'rm', kardinalitaeten: true, erm: nm });
  assert(
    bericht.some((z) => z.art === 'fehler' && /n:m-Beziehungen verschiedene Namen/.test(z.text)),
    'n:m doppelt',
  );
  // Die zweite „hat“ steht im Modell zuerst: die Prüfung muss die passende nehmen
  erm.nodes.reverse();
  const { sz } = Szenario.pruefeSzenario({
    format: 'erm-editor-szenario',
    version: 1,
    titel: 'Hat',
    text: 'x',
    aufgabe: 'erm',
    kardinalitaeten: true,
    erm,
  });
  assert(!Szenario.bericht({ ...sz, erm }).some((z) => z.art === 'fehler'), 'kein Fehler „doppelte Namen“');
  Lernpfad.setEigeneSzenarien([sz]);
  context.AppState = { state: JSON.parse(JSON.stringify(erm)) };
  const r = Lernpfad.getLernpfad(`eigen-${sz.id}`).aufgaben[0].validator();
  assert(r.passed, r.error);
  // falsche Kardinalität an der zweiten „hat“ wird bemerkt
  context.AppState.state.edges.find((e) => e.id === 'k4').chenTo = '1';
  assert(!Lernpfad.getLernpfad(`eigen-${sz.id}`).aufgaben[0].validator().passed, 'Fehler an der zweiten „hat“');
  Lernpfad.setEigeneSzenarien([]);
});

pruefe('Eigene Szenarien: von Hand festgelegte Klicks bleiben erhalten und werden begrenzt', () => {
  const d = { format: Szenario.FORMAT, version: 1, titel: 'T', text: 'x', aufgabe: 'erm', erm: ermLaden('uebung-1-hotel.json') };
  const k = (klicks, weiteres = {}) => Szenario.pruefeSzenario({ ...d, klicks, ...weiteres }).sz.klicks;
  assert.strictEqual(k(30), 30);
  assert.strictEqual(k(0), 0);
  assert.strictEqual(k(5000), 999);
  assert.strictEqual(k(-2), 0);
  assert.strictEqual(k('abc'), undefined);
  assert.strictEqual(k(NaN), undefined);
  assert.strictEqual(k(3, { pruefung: true }), undefined);
  assert.strictEqual(k(3, { aufgabe: 'rm', kardinalitaeten: true }), undefined);
  assert.strictEqual(Szenario.pruefeSzenario(d).sz.klicks, undefined, 'ohne Angabe: automatisch');
  assert.strictEqual(Szenario.fuerLink(Szenario.pruefeSzenario({ ...d, klicks: 3 }).sz).klicks, 3);
});

pruefe('Textmarker: Zahlen, Schreibweisen, Kardinalitäten und Großschreibung', () => {
  const fehlt = (name, text) =>
    Lernpfad.nichtImText({ entities: [name], attributes: {}, relationships: [] }, text).length === 1;
  assert(!fehlt('Attribut', 'Das Attribut und mehr'), 'genauer Name');
  assert(fehlt('Attribut', 'nur Attribut 2 und Attribut 3.'), 'fremde Zahl');
  assert(!fehlt('Attribut 2', 'hier Attribut 2 und mehr'), 'Name mit Zahl');
  assert(!fehlt('Attribut1', 'hier Attribut 1 steht'), 'Modell zusammen, Text getrennt');
  assert(!fehlt('Attribut 1', 'hier Attribut1 steht'), 'Modell getrennt, Text zusammen');
  assert(!fehlt('Lehrer-Kürzel', 'das Lehrer Kürzel'), 'Bindestrich');
  for (const karte of ['1 : n Behandlung', '1:n Behandlung', '1 zu n Behandlung', '1 zu 1 Behandlung'])
    assert(!fehlt('Patient', `Patient ${karte}`), `Kardinalität: ${karte}`);
  assert(fehlt('Patient 1', 'Patient 1 : n Behandlung'), 'die 1 der Kardinalität gehört nicht zum Namen');
  assert(fehlt('Spiel', 'Teams spielen gern'), 'Verb ist kein Nomen');
  assert(!fehlt('Spiel', 'Teams an Spielen'), 'gebeugtes Nomen');
});

// ---- 6. Prüfungsmodus ----
const alsPruefung = (datei, aufgabe = 'erm') => ({ ...alsSzenario(datei, aufgabe), pruefung: true });

pruefe('Prüfung: Präparierte Abgabe-Datei wird geprüft (Format, spitze Klammern, Größe)', () => {
  assert(Pruefung.pruefeAbgabe({ format: 'erm-editor-szenario', version: 1 }).fehler, 'falsches Format');
  // Die normale Seite nimmt eine Abgabe nicht: kein Szenario, kein ER-Modell auf oberster Ebene
  const abgabe = { format: Pruefung.ABGABE_FORMAT, version: 1, aufgabe: 'erm', erm: ermLaden('uebung-1-hotel.json') };
  assert(Szenario.pruefeSzenario(abgabe).fehler && !Array.isArray(abgabe.nodes), 'Import der normalen Seite');
  abgabe.erm.nodes[0].name = '<img src=x onerror=alert(1)>Gast';
  abgabe.erm.nodes[0].onclick = 'alert(1)';
  abgabe.markierungen = { 3: 'entitaet', 4: '<b>', x: 'attribut' };
  abgabe.pruefungsId = 'abc"><script>';
  const a = Pruefung.pruefeAbgabe(abgabe).abgabe;
  assert(!/[<>]/.test(a.erm.nodes.map((n) => n.name).join()) && !('onclick' in a.erm.nodes[0]), 'ER-Modell bereinigt');
  assert.strictEqual(JSON.stringify(a.markierungen), '{"3":"entitaet"}');
  assert(/^[a-z0-9]*$/.test(a.pruefungsId), a.pruefungsId);
  const rm = Pruefung.pruefeAbgabe({
    format: Pruefung.ABGABE_FORMAT,
    version: 1,
    aufgabe: 'rm',
    relationen: [{ name: 'Gast<script>', attrs: [{ name: '<i>Nr', isPk: 1, extra: 1 }] }],
  }).abgabe;
  assert.strictEqual(JSON.stringify(rm.relationen), '[{"name":"Gastscript","attrs":[{"name":"iNr","isPk":true,"isFk":false}]}]');
  const zuViel = { format: Pruefung.ABGABE_FORMAT, version: 1, aufgabe: 'rm', relationen: Array(201).fill({}) };
  assert(Pruefung.pruefeAbgabe(zuViel).fehler, 'zu viele Relationen');
});

pruefe('Korrektur: Abgabe findet ihre Lösungsdatei (Kennung, sonst einziger gleicher Titel)', () => {
  const lade = (d) => ({ sz: Szenario.pruefeSzenario(d).sz });
  const hotel = lade(alsPruefung('uebung-1-hotel.json'));
  const kh = lade(alsPruefung('uebung-2-krankenhaus.json'));
  const abgabe = (sz, titel = sz.titel) => ({ pruefungsId: Szenario.pruefungsId(sz), titel, aufgabe: sz.aufgabe });
  const zu = (a, l) => Pruefung.loesungZu(a, l);
  assert.strictEqual(zu(abgabe(kh.sz), [hotel, kh]).sz, kh.sz, 'gleiche Kennung');
  assert.strictEqual(zu(abgabe(kh.sz), [hotel, kh]).gleich, true);
  // Text nach der Prüfung geändert: andere Kennung, gleicher Titel
  const geaendert = { ...abgabe(kh.sz), pruefungsId: 'anders' };
  assert.strictEqual(zu(geaendert, [hotel, kh]).sz, kh.sz, 'gleicher Titel');
  assert.strictEqual(zu(geaendert, [hotel, kh]).gleich, false);
  assert.strictEqual(zu(geaendert, [hotel, kh, { sz: { ...kh.sz } }]), null, 'Titel nicht eindeutig');
  assert.strictEqual(zu({ ...geaendert, titel: 'Fremd' }, [hotel, kh]), null, 'keine passende');
});

pruefe('Korrektur als Datei: Stand kommt vollständig zurück, Fremdes wird geprüft', () => {
  const loesung = alsPruefung('uebung-1-hotel.json');
  const sz = Szenario.pruefeSzenario(loesung).sz;
  const abgabe = {
    format: Pruefung.ABGABE_FORMAT,
    version: 1,
    pruefungsId: Szenario.pruefungsId(sz),
    titel: sz.titel,
    name: '9c-Muster',
    aufgabe: 'erm',
    erm: ermLaden('uebung-1-hotel.json'),
  };
  const punkte = {
    gruppen: [[{ art: 'Entitätsklassen', text: 'Gast', fehlt: 'fehlt', ok: false }]],
    zusaetzlich: [{ text: 'Rechnung', an: true }],
    eigene: [{ text: 'Länge < 3', ok: true }],
    kommentar: 'Gut\n',
  };
  const datei = {
    format: Pruefung.KORREKTUR_FORMAT,
    version: 1,
    loesungen: [loesung],
    index: 1,
    sortierung: 'name',
    abgaben: [
      { datei: 'a.json', daten: abgabe, punkte, zuordnung: { 'Entitätsklassen|Gast': { el: 'n1', name: 'Gast' } }, szId: sz.id, kopiert: true, fertig: true },
      { datei: 'b.json', daten: { ...abgabe, name: '9c-Zwei' }, punkte: null, zuordnung: {}, szId: sz.id, kopiert: false, fertig: false },
    ],
  };
  const { stand, unlesbar } = Pruefung.pruefeKorrektur(kopie(datei));
  assert.strictEqual(unlesbar, 0);
  assert.strictEqual(stand.letzte, 1, 'weiter bei der zuletzt offenen Abgabe');
  const zurueck = { ...Pruefung.korrekturDaten(stand), index: stand.letzte };
  const { format, version, ...inhalt } = datei;
  assert.deepStrictEqual(kopie(zurueck), kopie(inhalt));
  // beschädigt: nicht lesbare Abgabe wird gemeldet, kaputte Korrekturliste wird neu berechnet
  const kaputt = kopie(datei);
  kaputt.abgaben[0].punkte = { gruppen: [[], [null], 'x'], eigene: 3 };
  kaputt.abgaben[1].daten = null;
  const k = Pruefung.pruefeKorrektur(kaputt);
  assert.strictEqual(k.unlesbar, 1);
  assert.strictEqual(k.stand.abgaben[0].punkte, null);
  assert(Pruefung.pruefeKorrektur({ ...datei, version: 2 }).fehler, 'neuere Version');
  assert(Pruefung.pruefeKorrektur({ ...datei, loesungen: [], abgaben: [] }).fehler, 'leer');
  assert(Pruefung.pruefeKorrektur(abgabe).fehler, 'Abgabe ist keine Korrektur');
});

pruefe('Prüfung: Korrekturliste ERM – Musterlösung alles ✓, leer alles ✗, Kardinalität eigene Zeile', () => {
  const sz = Szenario.pruefeSzenario(alsPruefung('uebung-2-krankenhaus.json')).sz;
  const alle = (p) => p.gruppen.flat();
  context.AppState = { state: ermLaden('uebung-2-krankenhaus.json') };
  let p = Pruefung.punkteBerechnen(sz);
  assert(alle(p).length > 10 && alle(p).every((z) => z.ok), 'Musterlösung');
  assert.strictEqual(p.zusaetzlich.length, 0, 'nichts zusätzlich');
  assert(alle(p).some((z) => z.art === 'Kardinalitäten'), 'Kardinalitäten als eigene Zeilen');
  // falsche Kardinalität: Beziehung ✓, Kardinalität ✗ mit dem, was gezeichnet ist
  const state = ermLaden('uebung-2-krankenhaus.json');
  const kante = state.edges.find((e) => e.edgeType === 'relationship' && e.chenFrom === '1' && e.chenTo === '1');
  kante.chenFrom = kante.chenTo = 'n';
  const extra = { id: 'x1', type: 'entity', name: 'Rechnung', x: 0, y: 0 };
  state.nodes.push(extra);
  context.AppState = { state };
  p = Pruefung.punkteBerechnen(sz);
  const falsch = alle(p).filter((z) => !z.ok);
  assert(falsch.length >= 1 && falsch.every((z) => z.art === 'Kardinalitäten' && /gezeichnet/.test(z.fehlt)), 'nur Kardinalität');
  assert(p.zusaetzlich.some((z) => /Rechnung/.test(z.text)), 'Rechnung zusätzlich');
  let text = Pruefung.feedbackText(p);
  assert(/^Entitätsklassen \(/.test(text) && /Beziehungen \(\d+\/\d+\) · Kardinalitäten/.test(text), text);
  // Zusätzliches kommt nur auf Wunsch der Lehrkraft ins Feedback
  assert(/✗ „.*“: .* – gezeichnet/.test(text) && !/Zusätzlich im Modell/.test(text), text);
  p.zusaetzlich.forEach((z) => (z.an = true));
  assert(/Zusätzlich im Modell\n• Entitätsklasse „Rechnung“/.test(Pruefung.feedbackText(p)), 'angehakt');
  // nur Fehler: Stand je Gruppe bleibt, ✓-Zeilen fallen weg
  text = Pruefung.feedbackText(p, true);
  assert(/Entitätsklassen \((\d+)\/\1\)/.test(text) && !/✓/.test(text) && /✗ /.test(text), text);
  assert(/Zusätzlich im Modell/.test(text), text);
  context.AppState = { state: { nodes: [], edges: [] } };
  assert(alle(Pruefung.punkteBerechnen(sz)).every((z) => !z.ok), 'leere Abgabe');
});

pruefe('Prüfung: Korrekturliste Relationenmodell – Musterlösung alles ✓, leer alles ✗', () => {
  for (const datei of ['uebung-1-hotel.json', 'experten-5-katastrophenschutz.json']) {
    const sz = Szenario.pruefeSzenario(alsPruefung(datei, 'rm')).sz;
    RelModel.setStudentRelations(loesung(datei));
    const p = Pruefung.punkteBerechnen(sz);
    const zeilen = p.gruppen.flat();
    assert(zeilen.length > 10 && zeilen.every((z) => z.ok), `${datei}: ${zeilen.filter((z) => !z.ok).map((z) => z.text)}`);
    assert.strictEqual(p.zusaetzlich.length, 0, `${datei}: nichts zusätzlich`);
    RelModel.setStudentRelations([{ id: 'r1', name: 'Rechnung', attrs: [] }]);
    const leer = Pruefung.punkteBerechnen(sz);
    assert(leer.gruppen.flat().every((z) => !z.ok), `${datei}: leer`);
    assert(leer.zusaetzlich.some((z) => /Rechnung/.test(z.text)), `${datei}: Rechnung zusätzlich`);
  }
});

pruefe('Korrektur: anders geschriebene Elemente zuordnen – danach zählen auch Attribute, Schlüssel, Beziehungen', () => {
  const zeilen = (a) => a.punkte.gruppen.flat();
  const offene = (a) => zeilen(a).filter((z) => !z.ok).length;
  const abgabeFuer = (sz) => ({ zuordnung: {}, ...Pruefung.vergleichen(sz) });
  // alle ✗ nacheinander zuordnen; vertippt: „Gast“ heißt „Gastx“
  const alleZuordnen = (sz, a) => {
    for (;;) {
      const z = zeilen(a).find((x) => !x.ok && a.offen.has(`${x.art}|${x.text}`));
      if (!z) return;
      const o = a.offen.get(`${z.art}|${z.text}`);
      const f = o.frei.find((x) => x.name === `${o.name}x`);
      assert(f, `${z.text}: ${o.frei.map((x) => x.name)}`);
      Pruefung.zuordnen(sz, a, `${z.art}|${z.text}`, { el: f.el, name: o.name });
    }
  };

  const erm = Szenario.pruefeSzenario(alsPruefung('uebung-1-hotel.json')).sz;
  const state = ermLaden('uebung-1-hotel.json');
  const klasse = state.nodes.find((n) => n.type === 'entity');
  const richtig = klasse.name;
  klasse.name += 'x';
  context.AppState = { state };
  let a = abgabeFuer(erm);
  assert(offene(a) > 3, 'ohne Zuordnung fehlen auch Attribute und Beziehungen');
  // von Hand geändert (irgendeine ✓-Zeile auf ✗), eigener Punkt und Anmerkung bleiben
  const hand = zeilen(a).findIndex((z) => z.ok);
  zeilen(a)[hand].ok = false;
  Object.assign(a.punkte, { eigene: [{ text: 'ordentlich', ok: true }], kommentar: 'Gut' });
  const key = `Entitätsklassen|${richtig}`;
  Pruefung.zuordnen(erm, a, key, { el: klasse.id, name: richtig });
  assert.strictEqual(offene(a), 1, 'nur die von Hand geänderte Zeile');
  assert(!zeilen(a)[hand].ok && a.punkte.eigene.length === 1 && a.punkte.kommentar === 'Gut', 'Handarbeit bleibt');
  assert.strictEqual(a.punkte.zusaetzlich.length, 0, 'nicht mehr zusätzlich');
  assert.strictEqual(klasse.name, `${richtig}x`, 'Abgabe unverändert');
  zeilen(a)[hand].ok = true;
  a.punkte.eigene = [];
  for (const nurFehler of [false, true])
    assert(Pruefung.feedbackText(a.punkte, nurFehler).includes(`✓ ${richtig} (geschrieben: „${richtig}x“)`), 'im Feedback');
  assert.strictEqual(
    Pruefung.feedbackText(a.punkte, true),
    `Alles richtig\n✓ ${richtig} (geschrieben: „${richtig}x“)\n\nAnmerkung: Gut`,
  );
  Pruefung.zuordnen(erm, a, key, null);
  assert(offene(a) > 3 && a.punkte.zusaetzlich.length > 0, 'aufgehoben');

  // alles vertippt, auch Relationen mit Fremdschlüsseln und Selbstbeziehung
  state.nodes.forEach((n) => n !== klasse && (n.name += 'x'));
  a = abgabeFuer(erm);
  alleZuordnen(erm, a);
  assert.strictEqual(offene(a), 0, zeilen(a).filter((z) => !z.ok).map((z) => z.text).join());
  for (const datei of ['uebung-1-hotel.json', 'experten-5-katastrophenschutz.json']) {
    const rm = Szenario.pruefeSzenario(alsPruefung(datei, 'rm')).sz;
    const rels = loesung(datei).map((r) => ({
      ...r,
      name: `${r.name}x`,
      attrs: r.attrs.map((at) => ({ ...at, name: `${at.name}${at.isFk ? '' : 'x'}` })),
    }));
    RelModel.setStudentRelations(kopie(rels));
    const namen = () => JSON.stringify(RelModel.getStudentRelations().map((r) => [r.name, r.attrs.map((x) => x.name)]));
    const vorher = namen();
    const b = abgabeFuer(rm);
    alleZuordnen(rm, b);
    assert.strictEqual(offene(b), 0, `${datei}: ${zeilen(b).filter((z) => !z.ok).map((z) => z.text)}`);
    assert.strictEqual(namen(), vorher, 'Relationen der Abgabe unverändert');
  }
});

pruefe('Korrektur: Entitätsklassen und Relationen in Einzahl oder Mehrzahl', () => {
  const gleich = Lernpfad.einzahlMehrzahl;
  for (const [a, b] of [
    ['Buch', 'Bücher'],
    ['Schulbuch', 'Schulbuecher'],
    ['Arzt', 'Ärzte'],
    ['Kunde', 'kunden'],
    ['Mitglied', 'Mitglieder'],
    ['Lehrerin', 'Lehrerinnen'],
    ['Auto', 'Autos'],
    ['Firma', 'Firmen'],
    ['Museum', 'Museen'],
    ['Praktikum', 'Praktika'],
    ['Zeugnis', 'Zeugnisse'],
    ['Raum', 'Räume'],
  ])
    assert(gleich(a, b) && gleich(b, a), `${a} = ${b}`);
  for (const [a, b] of [
    ['Spiel', 'Spieler'],
    ['Verkauf', 'Verkäufer'],
    ['Besuch', 'Besucher'],
    ['Lehre', 'Lehrer'],
    ['Arbeit', 'Arbeiter'],
    ['Lehrer', 'Lehrerin'],
  ])
    assert(!gleich(a, b) && !gleich(b, a), `${a} ≠ ${b}`);

  // Keine zwei Entitätsklassen der eingebauten Übungen gelten als Einzahl und Mehrzahl
  for (const datei of fs.readdirSync(FILES).filter((f) => f.endsWith('.json'))) {
    const namen = ermLaden(datei).nodes.filter((n) => n.type === 'entity').map((n) => n.name);
    namen.forEach((a, i) => namen.slice(i + 1).forEach((b) => assert(!gleich(a, b), `${datei}: ${a}, ${b}`)));
  }

  const falsch = (p) => p.gruppen.flat().filter((z) => !z.ok).map((z) => z.text).join();
  const sz = Szenario.pruefeSzenario(alsPruefung('uebung-1-hotel.json')).sz;
  const state = ermLaden('uebung-1-hotel.json');
  const gast = state.nodes.find((n) => n.name === 'Gast');
  gast.name = 'Gäste';
  context.AppState = { state };
  let p = Pruefung.punkteBerechnen(sz);
  assert.strictEqual(falsch(p) + p.zusaetzlich.length, '0', 'ER-Modell');
  assert.strictEqual(Pruefung.feedbackText(p, true), 'Alles richtig\n✓ Gast (geschrieben: „Gäste“)');
  assert.strictEqual(gast.name, 'Gäste', 'Abgabe unverändert');
  // „Gast“ steht schon da: „Gäste“ ist dann eine Klasse zu viel
  state.nodes.push({ id: 'x1', type: 'entity', name: 'Gast', x: 0, y: 0 });
  p = Pruefung.punkteBerechnen(sz);
  assert(p.zusaetzlich.some((z) => /„Gäste“/.test(z.text)), 'genauer Name geht vor');

  const rm = Szenario.pruefeSzenario(alsPruefung('uebung-1-hotel.json', 'rm')).sz;
  const rels = loesung('uebung-1-hotel.json');
  rels.find((r) => r.name === 'Gast').name = 'Gäste';
  RelModel.setStudentRelations(kopie(rels));
  p = Pruefung.punkteBerechnen(rm);
  assert.strictEqual(falsch(p) + p.zusaetzlich.length, '0', 'Relationenmodell');
});

pruefe('Korrektur: „Als alles richtig werten“ nennt Schreibfehler im Feedback, Aufheben nimmt alles zurück', () => {
  const sz = Szenario.pruefeSzenario(alsPruefung('uebung-1-hotel.json')).sz;
  const state = ermLaden('uebung-1-hotel.json');
  const nenne = (alt, neu) => (state.nodes.find((n) => n.name === alt).name = neu);
  nenne('Gast', 'Gsat'); // vertauscht
  nenne('Nachname', 'Nachnahme'); // Attribut der falsch geschriebenen Klasse
  nenne('Kategorie', 'Farbe'); // kein Schreibfehler
  context.AppState = { state };
  const a = { zuordnung: {}, ...Pruefung.vergleichen(sz) };
  const vorher = JSON.stringify(a.punkte.gruppen);
  Pruefung.alsRichtigWerten(sz, a, true);
  assert.strictEqual(
    Pruefung.feedbackText(a.punkte, true),
    'Alles richtig\n✓ Gast (geschrieben: „Gsat“)\n✓ Gast: Nachname (geschrieben: „Nachnahme“)',
  );
  Pruefung.alsRichtigWerten(sz, a, false);
  assert.strictEqual(JSON.stringify(a.punkte.gruppen), vorher, 'wie vorher');
  assert.strictEqual(Object.keys(a.zuordnung).length, 0, 'Zuordnungen zurückgenommen');
});

pruefe('Zu viel markierte Schlüssel: ✗ beim Primär- bzw. Fremdschlüssel, Übung besteht nicht', () => {
  const falsch = (p) => p.gruppen.flat().filter((z) => !z.ok).map((z) => `${z.art}: ${z.text} – ${z.fehlt}`).join();
  const sz = Szenario.pruefeSzenario(alsPruefung('uebung-1-hotel.json')).sz;
  const state = ermLaden('uebung-1-hotel.json');
  const gast = state.nodes.find((n) => n.name === 'Gast');
  state.nodes.find((n) => n.name === 'Vorname').isPrimaryKey = true;
  context.AppState = { state };
  const p = Pruefung.punkteBerechnen(sz);
  assert.strictEqual(falsch(p) + p.zusaetzlich.length, 'Primärschlüssel: Gast: Vorname – kein Primärschlüssel0');
  assert(/Primärschlüssel \(3\/4\)\n✗ Gast: Vorname – kein Primärschlüssel/.test(Pruefung.feedbackText(p, true)));
  const aufgabe = lernpfade.flatMap((l) => l.aufgaben).find((q) => q.masterlösung?.entities?.includes('Gast'));
  assert.strictEqual(aufgabe.validator().message, '„Vorname“ bei „Gast“ ist kein Primärschlüssel.');

  // Klasse falsch geschrieben: Die Zeile kommt mit der Zuordnung dazu, Handarbeit bleibt an ihrer Zeile
  gast.name = 'Hotelgast';
  const a = { zuordnung: {}, ...Pruefung.vergleichen(sz) };
  const zimmer = () => a.punkte.gruppen.flat().find((z) => z.art === 'Primärschlüssel' && /^Zimmer/.test(z.text));
  zimmer().ok = false;
  Pruefung.zuordnen(sz, a, 'Entitätsklassen|Gast', { el: gast.id, name: 'Gast' });
  assert(/Gast: Vorname – kein/.test(falsch(a.punkte)) && !zimmer().ok, falsch(a.punkte));

  const rm = Szenario.pruefeSzenario(alsPruefung('uebung-1-hotel.json', 'rm')).sz;
  const rels = loesung('uebung-1-hotel.json');
  const attr = (name) => rels.find((r) => r.name === 'Gast').attrs.find((x) => x.name === name);
  attr('Vorname').isPk = true;
  attr('Telefon').isFk = true;
  RelModel.setStudentRelations(kopie(rels));
  const q = Pruefung.punkteBerechnen(rm);
  assert.strictEqual(
    falsch(q) + q.zusaetzlich.length,
    'Primärschlüssel: Gast: Vorname – kein Primärschlüssel,Fremdschlüssel: Gast: Telefon – kein Fremdschlüssel0',
  );
});

pruefe('Korrektur: Zusätzliches steht im Abschnitt seiner Art', () => {
  const arten = (p) => p.zusaetzlich.map(Pruefung.zusatzArt).join();
  const state = ermLaden('uebung-1-hotel.json');
  state.nodes.push(
    { id: 'x1', type: 'entity', name: 'Beziehung', x: 0, y: 0 },
    { id: 'x2', type: 'relationship', name: 'mag', x: 0, y: 0 },
    { id: 'x3', type: 'attribute', name: 'Farbe', x: 0, y: 0 },
  );
  context.AppState = { state };
  const sz = Szenario.pruefeSzenario(alsPruefung('uebung-1-hotel.json')).sz;
  assert.strictEqual(arten(Pruefung.punkteBerechnen(sz)), 'Entitätsklassen,Beziehungen,Attribute');
  const rm = Szenario.pruefeSzenario(alsPruefung('uebung-1-hotel.json', 'rm')).sz;
  const rels = loesung('uebung-1-hotel.json');
  rels[0].attrs.push({ id: 'y1', name: 'Farbe', isPk: false, isFk: false });
  RelModel.setStudentRelations([...kopie(rels), { id: 'y2', name: 'Rechnung', attrs: [] }, { id: 'y3', name: '', attrs: [{ id: 'y4', name: 'a' }] }]);
  assert.strictEqual(arten(Pruefung.punkteBerechnen(rm)), 'Relationen,Relationen,Attribute');
});

pruefe('Lernpfade: „Gäste“ statt „Gast“ besteht nicht, der Hinweis nennt die Einzahl', () => {
  const aufgabe = lernpfade.flatMap((l) => l.aufgaben).find((q) => q.masterlösung?.entities?.includes('Gast'));
  const state = ermLaden('uebung-1-hotel.json');
  context.AppState = { state };
  assert(aufgabe.validator().passed, 'Musterlösung');
  state.nodes.find((n) => n.name === 'Gast').name = 'Gäste';
  const r = aufgabe.validator();
  assert(!r.passed);
  assert.strictEqual(r.message, 'Nenne die Entitätsklasse „Gäste“ in „Gast“ um. Entitätsklassen stehen in der Einzahl.');
  state.nodes.find((n) => n.name === 'Gäste').name = 'Rechnung';
  assert(!aufgabe.validator().message, 'sonst kein Lösungshinweis');
  assert.strictEqual(
    Lernpfad.zahlHinweis('Buch', [{ name: 'Bücher' }], 'Relation'),
    'Nenne die Relation „Bücher“ in „Buch“ um. Relationen stehen in der Einzahl.',
  );
  assert.strictEqual(Lernpfad.zahlHinweis('Daten', [{ name: 'Date' }]), 'Nenne die Entitätsklasse „Date“ in „Daten“ um.');
  assert.strictEqual(Lernpfad.zahlHinweis('Buch', [{ name: 'Buch' }, { name: 'Bücher' }]), null);
});

pruefe('Korrektur: „Alles richtig“ von Hand setzen und wieder aufheben', () => {
  const sz = Szenario.pruefeSzenario(alsPruefung('uebung-1-hotel.json')).sz;
  const state = ermLaden('uebung-1-hotel.json');
  state.nodes.find((n) => n.type === 'entity').name = 'Falsch';
  context.AppState = { state };
  const p = Pruefung.punkteBerechnen(sz);
  const haken = () => p.gruppen.flat().map((z) => z.ok).join();
  const vorher = haken();
  Pruefung.richtigSetzen(p, true);
  assert.strictEqual(Pruefung.feedbackText(p, true), 'Alles richtig');
  assert(!/✗/.test(Pruefung.feedbackText(p)), 'vollständiges Feedback ohne ✗');
  p.kommentar = 'Weiter so';
  p.eigene = [{ text: 'übersichtlich', ok: true }];
  for (const nurFehler of [false, true])
    assert(
      Pruefung.feedbackText(p, nurFehler).endsWith('\n\nWeitere Punkte\n✓ übersichtlich\n\nAnmerkung: Weiter so'),
      'eigene Punkte und Anmerkung auch bei „Alles richtig“',
    );
  p.zusaetzlich[0].an = true;
  assert(/^Alles richtig\n\nZusätzlich im Modell\n• /.test(Pruefung.feedbackText(p, true)), 'Angehaktes bleibt');
  p.gruppen[0][0].ok = false;
  assert(!/Alles richtig/.test(Pruefung.feedbackText(p, true)), 'eine Zeile auf ✗');
  Pruefung.richtigSetzen(p, false);
  assert.strictEqual(haken(), vorher, 'wie vorher');
});

pruefe('Prüfung: Bild des ER-Modells aus dem Link wird geprüft und sicher gezeichnet', () => {
  const link = (ermBild) => ({ ...alsPruefung('uebung-1-hotel.json', 'rm'), erm: undefined, ermId: 'abc', ermBild });
  const gut = { v: [0, 0, 300, 120], k: [['a', 80, 60, 60, 26, 'Nr & <b>Name</b>', 1]], l: [1.4, 2, 3, 4], z: [5, 6, 'n'] };
  const sz = Szenario.pruefeSzenario(link(gut)).sz;
  assert(sz && !sz.erm, 'Link mit Bild lesbar');
  assert.strictEqual(sz.ermBild.l[0], 1, 'Zahlen gerundet');
  const svg = Pruefung.ermBildSvg(sz.ermBild);
  assert(svg.startsWith('<svg') && svg.includes('Nr &amp; bName/b') && !/<b>|<script/.test(svg), svg);
  for (const kaputt of [
    { ...gut, k: [['x', 1, 2, 3, 4, 'a']] },
    { ...gut, v: [0, 0, 1] },
    { ...gut, l: ['1', 2, 3, 4] },
    { ...gut, k: Array(401).fill(gut.k[0]) },
    'kein Bild',
  ])
    assert(Szenario.pruefeSzenario(link(kaputt)).fehler, JSON.stringify(kaputt).slice(0, 60));
});

pruefe('Prüfung: Prüfbericht warnt, wenn das Szenario einer eingebauten Übung gleicht', () => {
  const aehnlich = (e) => Szenario.bericht(e).some((z) => z.art === 'warnung' && /eingebauten Übung/.test(z.text));
  assert(aehnlich(alsPruefung('uebung-1-hotel.json')), 'Hotel ist eingebaut');
  assert(!aehnlich(alsSzenario('uebung-1-hotel.json')), 'ohne Prüfung keine Warnung');
  const eigenes = {
    nodes: [
      { id: 'e1', type: 'entity', name: 'Raumschiff' },
      { id: 'a1', type: 'attribute', name: 'Kennung', isPrimaryKey: true },
    ],
    edges: [{ id: 'k1', fromId: 'e1', toId: 'a1', edgeType: 'attribute' }],
  };
  assert(!aehnlich({ ...alsPruefung('uebung-1-hotel.json'), erm: eigenes }), 'eigenes Szenario');
});

pruefe('Prüfung: Arbeitsstand läuft nach 2 Stunden ohne Änderung ab', () => {
  const jetzt = Date.now();
  const stand = (pid, alter) => {
    storage.set(`erm-editor-pruefung-${pid}`, JSON.stringify({ geaendert: jetzt - alter, markierungen: {} }));
    storage.set(`erm-editor-arbeitsstand-v1:pruefung-${pid}:a1`, '{}');
  };
  stand('alt', Pruefung.ABLAUF_MS + 1000);
  stand('frisch', Pruefung.ABLAUF_MS - 60000);
  storage.set('erm-editor-pruefung-kaputt', 'kein json');
  Pruefung.aufraeumen(jetzt);
  assert(![...storage.keys()].some((k) => k.includes('pruefung-alt') || k.includes('kaputt')), 'alter Stand gelöscht');
  assert(storage.has('erm-editor-arbeitsstand-v1:pruefung-frisch:a1'), 'frischer Stand bleibt');
});

// ---- 7. Auto-Layout ----
function diagrammFuer(state) {
  const fenster = {
    console,
    setTimeout,
    clearTimeout,
    performance,
    ResizeObserver: class {
      observe() {}
    },
    document: { ...context.document, createElementNS: () => fakeElement() },
    AppState: { state, getNodeById: (id) => state.nodes.find((n) => n.id === id) || null },
    AppUtils: {},
  };
  fenster.window = fenster;
  vm.createContext(fenster);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/diagram.js'), 'utf8'), fenster, { filename: 'js/diagram.js' });
  return fenster.Diagram;
}

function keineUeberlappung(wo, state, diagramm) {
  const kaesten = state.nodes.map(diagramm.getNodeBounds);
  kaesten.forEach((a, i) =>
    kaesten.slice(i + 1).forEach((b, j) => {
      const frei = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      assert(frei, `${wo}: „${state.nodes[i].name}“ überlappt „${state.nodes[i + 1 + j].name}“`);
    }),
  );
}

pruefe('Attribute neu anordnen: Entitätsklassen und Beziehungen bleiben stehen, nichts überlappt', () => {
  for (const datei of fs.readdirSync(FILES).filter((f) => f.endsWith('.json'))) {
    const state = ermLaden(datei);
    const diagramm = diagrammFuer(state);
    const fest = () => JSON.stringify(state.nodes.filter((n) => n.type !== 'attribute').map((n) => [n.x, n.y]));
    const vorher = fest();
    diagramm.autoLayout(true);
    assert.strictEqual(fest(), vorher, datei);
    keineUeberlappung(datei, state, diagramm);
  }
});

pruefe('Auto-Layout: keine Überlappung, auch bei langen Namen; Raster-Einstellung bleibt', () => {
  const langeNamen = { nodes: [], edges: [] };
  ['Kunde', 'Bestellung', 'Artikelstammdatensatz'].forEach((name, i) => {
    langeNamen.nodes.push({ id: `e${i}`, type: 'entity', x: 0, y: 0, name });
    ['Mitgliedschaftsbeginn', 'Telefonnummer privat und mobil', 'Sozialversicherungsnummer'].forEach((attr, j) => {
      langeNamen.nodes.push({ id: `a${i}${j}`, type: 'attribute', x: 0, y: 0, name: attr });
      langeNamen.edges.push({ id: `k${i}${j}`, fromId: `e${i}`, toId: `a${i}${j}`, edgeType: 'attribute' });
    });
  });
  const dateien = fs.readdirSync(FILES).filter((f) => f.endsWith('.json'));
  for (const [wo, state] of [...dateien.map((f) => [f, ermLaden(f)]), ['lange Namen', langeNamen]]) {
    state.snapToGrid = false;
    const diagramm = diagrammFuer(state);
    diagramm.autoLayout();
    assert.strictEqual(state.snapToGrid, false, `${wo}: Raster-Einstellung`);
    keineUeberlappung(wo, state, diagramm);
  }
});

pruefe('Auto-Layout: drei Entitätsklassen stehen je nach Klick 2+1 oder alle nebeneinander', () => {
  const reihen = new Set();
  for (let lauf = 0; lauf < 30 && reihen.size < 2; lauf += 1) {
    const state = ermLaden('uebung-1-hotel.json');
    const diagramm = diagrammFuer(state);
    diagramm.autoLayout();
    keineUeberlappung(`Hotel, Lauf ${lauf + 1}`, state, diagramm);
    reihen.add(new Set(state.nodes.filter((n) => n.type === 'entity').map((n) => n.y)).size);
  }
  assert.deepStrictEqual([...reihen].sort(), [1, 2], 'beide Formen kommen vor');
});

pruefe('Auto-Layout: zwei Beziehungen zwischen denselben Entitätsklassen liegen symmetrisch zur Verbindungslinie', () => {
  for (let lauf = 0; lauf < 10; lauf += 1) {
    const state = {
      nodes: [
        { id: 'e1', type: 'entity', x: 0, y: 0, name: 'Lehrer' },
        { id: 'e2', type: 'entity', x: 0, y: 0, name: 'Klasse' },
        { id: 'r1', type: 'relationship', x: 0, y: 0, name: 'unterrichtet' },
        { id: 'r2', type: 'relationship', x: 0, y: 0, name: 'leitet' },
      ],
      edges: [
        { id: 'k1', fromId: 'r1', toId: 'e1', edgeType: 'relationship' },
        { id: 'k2', fromId: 'r1', toId: 'e2', edgeType: 'relationship' },
        // Umgekehrte Reihenfolge der Enden: Beide müssen trotzdem auf verschiedenen Seiten landen
        { id: 'k3', fromId: 'r2', toId: 'e2', edgeType: 'relationship' },
        { id: 'k4', fromId: 'r2', toId: 'e1', edgeType: 'relationship' },
      ],
    };
    diagrammFuer(state).autoLayout();
    const [e1, e2, r1, r2] = state.nodes;
    const mitte = { x: (e1.x + e2.x) / 2, y: (e1.y + e2.y) / 2 };
    assert.deepStrictEqual({ x: (r1.x + r2.x) / 2, y: (r1.y + r2.y) / 2 }, mitte, 'symmetrisch um die Mitte');
    assert(Math.hypot(r1.x - mitte.x, r1.y - mitte.y) > 0, 'keine liegt in der Mitte');
  }
});

// ---- 8. Browser-Speicher ----
pruefe('Speicher gesperrt oder voll: app.js läuft weiter, setItem wirft nicht', () => {
  class Storage {
    setItem() {
      throw new Error('QuotaExceededError');
    }
  }
  const fenster = {
    console,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    Storage,
    matchMedia: () => fakeElement(),
    location: { search: '', hash: '', pathname: '/' },
    addEventListener() {},
    document: context.document,
  };
  fenster.window = fenster;
  Object.defineProperty(fenster, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('SecurityError');
    },
  });
  vm.createContext(fenster);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8'), fenster, { filename: 'js/app.js' });
  fenster.localStorage.setItem('a', 1);
  assert.strictEqual(fenster.localStorage.getItem('a'), '1');
  new fenster.Storage().setItem('a', 1); // voll: wirft nicht
});

async function pruefeAsync(name, fn) {
  try {
    await fn();
    console.log('ok   ' + name);
  } catch (e) {
    fehler++;
    console.log('FEHL ' + name + '\n     ' + e.message.split('\n').join('\n     '));
  }
}

(async () => {
  await pruefeAsync('Eigene Szenarien: Link hin und zurück', async () => {
    const original = alsSzenario('experten-5-katastrophenschutz.json');
    const link = await Szenario.packen(original);
    assert(/^[A-Za-z0-9_-]+$/.test(link), 'base64url');
    const zurueck = await Szenario.auspacken(link);
    // als JSON vergleichen: Arrays aus dem vm-Kontext haben einen anderen Prototyp
    const json = (d) => JSON.stringify(Szenario.pruefeSzenario(d).sz);
    assert.strictEqual(json(zurueck), json(original));
    console.log(`     (Katastrophenschutz: ${link.length} Zeichen im Link)`);
  });
  await pruefeAsync('Eigene Szenarien: präparierter Link (Zip-Bombe, fremde Zeichen) wird abgelehnt', async () => {
    const bombe = await Szenario.packen({ format: 'erm-editor-szenario', text: 'a'.repeat(5000000) });
    await assert.rejects(Szenario.auspacken(bombe), /zu groß/);
    await assert.rejects(Szenario.auspacken('abc"><img'), /ungültig/);
  });
  await pruefeAsync('Prüfung: Link ohne ER-Modell (Überführen: nur als Bild), gleiche Prüfungs-ID wie die Datei', async () => {
    const bild = { v: [0, 0, 300, 120], k: [['e', 80, 60, 140, 50, 'Bild', 0]], l: [150, 60, 200, 60], z: [160, 50, 'n'] };
    for (const aufgabe of ['erm', 'rm']) {
      const datei = Szenario.pruefeSzenario(alsPruefung('uebung-3-bibliothek.json', aufgabe)).sz;
      const link = await Szenario.packen(Szenario.fuerLink(datei, bild));
      const ausLink = await Szenario.auspacken(link);
      const namen = datei.erm.nodes.map((n) => n.name).filter((n) => !datei.text.includes(n));
      const roh = JSON.stringify(ausLink);
      assert(!namen.some((n) => roh.includes(`"${n}"`)) && !('erm' in ausLink), `${aufgabe}: ohne ER-Modell`);
      if (aufgabe === 'rm') {
        assert.strictEqual(JSON.stringify(ausLink.ermBild), JSON.stringify(bild), 'Überführen: ER-Modell als Bild');
        const ohneBild = { ...ausLink, ermBild: undefined };
        assert(Szenario.pruefeSzenario(ohneBild).fehler, 'Überführen ohne Bild abgelehnt');
        // erneut verpackt (Neuladen der Prüfung): Bild bleibt, ER-Modell kommt nicht dazu
        const wieder = Szenario.fuerLink(Szenario.pruefeSzenario(ausLink).sz);
        assert(JSON.stringify(wieder.ermBild) === JSON.stringify(bild) && !wieder.erm, 'neu verpackt');
      }
      // Schülerdatei: derselbe Inhalt als JSON, ohne Lösung, startet die Prüfung und nicht die Lehrer-Ansicht
      const schuelerDatei = JSON.parse(JSON.stringify(Szenario.fuerLink(datei, bild)));
      assert(!('erm' in schuelerDatei) && !Szenario.pruefeSzenario(schuelerDatei).sz.erm, `${aufgabe}: Schülerdatei ohne Lösung`);
      assert.strictEqual(Szenario.pruefungsId(Szenario.pruefeSzenario(schuelerDatei).sz), Szenario.pruefungsId(datei), `${aufgabe}: Abgaben passen`);
      const sz = Szenario.pruefeSzenario(ausLink).sz;
      assert(sz && sz.pruefung, `${aufgabe}: Link lesbar`);
      assert.strictEqual(Szenario.pruefungsId(sz), Szenario.pruefungsId(datei), `${aufgabe}: Prüfungs-ID`);
      // Prüfungen landen nicht unter „Eigene Szenarien“
      storage.set('erm-editor-eigene-szenarien-v1', JSON.stringify([Szenario.fuerLink(datei)]));
      assert.strictEqual(Szenario.liste().length, 0, 'nicht in der Liste');
      storage.delete('erm-editor-eigene-szenarien-v1');
    }
    assert(Szenario.pruefeSzenario({ ...alsSzenario('uebung-1-hotel.json'), erm: undefined }).fehler, 'ohne Prüfung braucht es ein ER-Modell');
  });
  console.log(fehler ? `\n${fehler} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
  process.exit(fehler ? 1 : 0);
})();
