/* ============================================================
   relmodel.js  –  Relationenmodell: Konverter + Schüler-Eingabe + Prüfung
   ============================================================ */
'use strict';

(function () {
  const FK_SUFFIX = '↑';

  // Gemeinsame Namens-Normalisierung für ERM- und Relationenmodell-Aufgaben:
  // Groß-/Kleinschreibung egal, ä = ae, ö = oe, ü = ue, ß = ss ...
  function foldName(s) {
    return String(s || '')
      .trim()
      .toLocaleLowerCase('de')
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss');
  }

  // Zum Vergleichen gilt auch die Kurzform: „Personalnummer“ = „PersonalNr“ = „Personal-Nr.“. Nicht in foldName:
  // js/sql.js bildet daraus die Spaltennamen, und die bleiben, wie der Schüler sie schreibt.
  function vergleichsName(s) {
    return foldName(s).replace(/nummer/g, 'nr').replace(/nr\./g, 'nr');
  }

  // ... und Leerzeichen, _ und - werden ignoriert („Lehrer Kürzel“ = „lehrer_kuerzel“ = „Lehrer-Kürzel“).
  function normalizeName(s) {
    return vergleichsName(s).replace(/[\s_‐-―-]+/g, '');
  }

  function isNameSeparator(c) {
    return /[\s_‐-―-]/.test(c || '');
  }

  function normalize(s) {
    return normalizeName(s);
  }

  function hasForeignKeyMarker(name) {
    return /[↑*]\s*$/u.test((name || '').trim());
  }

  function stripForeignKeyMarker(name) {
    return (name || '')
      .trim()
      .replace(/[↑*]\s*$/u, '')
      .trim();
  }

  function normalizeAttrToken(name) {
    return normalizeName(stripForeignKeyMarker(name));
  }

  function normalizeRelationToken(name) {
    return normalizeName(name);
  }

  function normAttr(name) {
    return normalizeAttrToken(name);
  }

  /**
   * Prüft ob ein Schüler-FK-Name einem Lösungs-FK-Name entspricht: exakt oder mit Zusatz davor
   * und/oder danach, getrennt durch -, _ oder Leerzeichen („SchülerNr-Freund“, „fk_SchülerNr“,
   * „Flughafen-Flughafencode-2“).
   */
  function fkRawNameMatches(studentRaw, solutionRaw) {
    if (normAttr(studentRaw) === normAttr(solutionRaw)) return true;
    const s = vergleichsName(stripForeignKeyMarker(studentRaw));
    const base = vergleichsName(stripForeignKeyMarker(solutionRaw));
    if (base.length < 2 || s.length <= base.length + 1) return false;
    for (let i = s.indexOf(base); i !== -1; i = s.indexOf(base, i + 1)) {
      const davor = i === 0 || isNameSeparator(s[i - 1]);
      const danach = i + base.length === s.length || isNameSeparator(s[i + base.length]);
      if (davor && danach) return true;
    }
    return false;
  }

  /**
   * Wie fkRawNameMatches, erlaubt bei Selbstbeziehungen zusätzlich angehängte Ziffern (schülernr1, schülernr2).
   */
  function selfRefFkRawNameMatchesBase(studentRaw, basePkRaw) {
    if (fkRawNameMatches(studentRaw, basePkRaw)) return true;
    const s = vergleichsName(stripForeignKeyMarker(studentRaw));
    const base = vergleichsName(stripForeignKeyMarker(basePkRaw));
    return s.startsWith(base) && /^\d+$/.test(s.slice(base.length));
  }

  /**
   * Passt ein Schüler-Fremdschlüssel zu einem Fremdschlüssel der Musterlösung? Bei Namenskonflikten
   * benennt die Musterlösung um (z. B. „Flughafen-Flughafencode-2“); dann zählt der Basisname.
   */
  function fkMatches(studentName, solAttr) {
    if (fkRawNameMatches(studentName, solAttr.name)) return true;
    if (solAttr._fkBaseName && fkRawNameMatches(studentName, solAttr._fkBaseName)) return true;
    // Fremdschlüssel nach der Zieltabelle benannt, z. B. „Gast“ statt „Gastnummer“
    return !!solAttr._fkTabelle && fkRawNameMatches(studentName, solAttr._fkTabelle);
  }

  // Tabelle, die der Schüler bei „verweist auf“ gewählt hat (fkTarget, dasselbe Feld wie im SQL-Panel)
  function zielTabelle(attr, studRels) {
    const t = attr.fkTarget;
    return (t && studRels.find((r) => r.id === t.rel)?.name) || '';
  }

  // Nennt der Name eine andere Tabelle als ziel oder deren Primärschlüssel? Dann ist er kein Rollenname,
  // sondern ein falsch platzierter Fremdschlüssel („schülernr↑“ in klasse). Den Namen der eigenen Tabelle
  // darf er tragen („bühne_leitung“), ihren Primärschlüssel nur bei einer Selbstbeziehung.
  function zeigtWoandersHin(name, ziel, eigene, solution) {
    return solution.some((r) => {
      const n = normalizeName(r.name);
      if (n === normalizeName(ziel)) return false;
      return (
        (n !== normalizeName(eigene) && fkRawNameMatches(name, r.name)) ||
        r.attrs.some((a) => a.isPk && !a.isFk && fkRawNameMatches(name, a.name))
      );
    });
  }

  /**
   * Ordnet jedem Fremdschlüssel einer Lösungs-Relation höchstens einen Fremdschlüssel des Schülers zu
   * (Map Lösung → Schüler): zuerst nach dem Namen, dann die übrigen nach ihrer Rolle („leitung↑“ auf
   * mitarbeiter). Eine Rolle zählt, wenn bei „verweist auf“ die richtige Tabelle gewählt ist oder alle noch
   * freien Fremdschlüssel der Lösung auf dieselbe Tabelle zeigen. Rollen nur für einspaltige Fremdschlüssel.
   */
  function fkZuordnung(solRel, studAttrs, studRels = _studentRelations, solution = _solution) {
    const solFks = solRel.attrs.filter((a) => a.isFk);
    // Ein erwartetes Attribut der Relation (der eigene PS „Lizenznummer“, „Anreisedatum“) ist nie ein FS
    const erwartet = solRel.attrs.filter((a) => !a.isFk).map((a) => normAttr(a.name));
    const studFks = studAttrs.filter((a) => a.isFk && !erwartet.includes(normAttr(a.name)));
    const paare = new Map();
    const vergeben = new Set();
    const paar = (sf, a) => paare.set(sf, a) && vergeben.add(a);
    // Nach dem Namen: größtmögliche Zuordnung über Augmentierungspfade, exakte Namen zuerst
    // („Gastnummer↑“ neben „Gast↑“: Gastnummer gehört zum Lösungs-FS Gastnummer)
    const exakt = (a, sf) => [sf.name, sf._fkBaseName].some((n) => n && normAttr(n) === normAttr(a.name));
    const kandidaten = new Map(
      solFks.map((sf) => [
        sf,
        studFks.filter((a) => fkMatches(a.name, sf)).sort((a, b) => exakt(b, sf) - exakt(a, sf)),
      ]),
    );
    const halter = new Map(); // Schüler-FS → Lösungs-FS
    const versuche = (sf, besucht) =>
      kandidaten.get(sf).some((a) => {
        if (besucht.has(a)) return false;
        besucht.add(a);
        if (halter.has(a) && !versuche(halter.get(a), besucht)) return false;
        halter.set(a, sf);
        return true;
      });
    solFks.forEach((sf) => versuche(sf, new Set()));
    solFks.forEach((sf) => {
      const a = [...halter].find(([, s]) => s === sf)?.[0];
      if (a) paar(sf, a);
    });
    // Frei ist ein Lösungs-FS nur, wenn ihn kein unmarkiertes Attribut beim Namen nennt (außer den
    // erwarteten wie dem eigenen PS „Lizenznummer“ neben „Pilot-Lizenznummer“)
    const unmarkiert = studAttrs.filter((a) => !a.isFk && !erwartet.includes(normAttr(a.name)));
    const frei = () =>
      solFks.filter((sf) => !paare.has(sf) && sf._fkTabelle && !unmarkiert.some((a) => fkMatches(a.name, sf)));
    studFks
      .filter((a) => !vergeben.has(a))
      .sort((a, b) => !!zielTabelle(b, studRels) - !!zielTabelle(a, studRels))
      .forEach((a) => {
        // Ein gewähltes Ziel gilt auch, wenn der Name eine andere Tabelle nennt
        const ziel = zielTabelle(a, studRels);
        const offen = frei().filter(
          (sf) => ziel || !zeigtWoandersHin(a.name, sf._fkTabelle, solRel.name, solution),
        );
        const tabellen = new Set(offen.map((sf) => normalizeName(sf._fkTabelle)));
        const sf = ziel
          ? offen.find((s) => normalizeName(s._fkTabelle) === normalizeName(ziel))
          : tabellen.size === 1 && offen[0];
        if (sf) paar(sf, a);
      });
    return paare;
  }

  /**
   * Passt ein Name zur Selbstbeziehung einer n:m-Relation („ist befreundet mit“)? Der Basis-PS mit Zusatz
   * („SchülerNr2“, „SchülerNr-Freund“) oder ein Rollenname („Freund“), der keine andere Tabelle nennt und kein
   * erwartetes Attribut der Relation ist.
   */
  function selbstFsPasst(name, solRel, solution = _solution) {
    if (selfRefFkRawNameMatchesBase(name, solRel._selfRefBasePk || '')) return true;
    return (
      !solRel.attrs.some((a) => !a.isFk && normAttr(a.name) === normAttr(name)) &&
      !zeigtWoandersHin(name, solRel._selfRefEntity || '', solRel.name, solution)
    );
  }

  // Selbstbeziehung einer n:m-Relation: Attribute (PS und FS), die als ihre zwei Fremdschlüssel zählen.
  // Nach dem Basis-PS benannte zählen alle, Rollennamen („Freund“) füllen bis zu zwei auf.
  function selbstFsGueltig(solRel, studAttrs, solution = _solution) {
    const base = (a) => selfRefFkRawNameMatchesBase(a.name, solRel._selfRefBasePk || '');
    const kandidaten = studAttrs.filter((a) => a.isPk && a.isFk && selbstFsPasst(a.name, solRel, solution));
    return [...kandidaten.filter(base), ...kandidaten.filter((a) => !base(a))].filter((a, i) => base(a) || i < 2);
  }

  // Unmarkierte Attribute, die weder erwartet sind noch (auch per Prä-/Postfix) für einen noch fehlenden
  // Fremdschlüssel stehen; neben einem schon zugeordneten FS ist ein zweites überflüssig (paare: fkZuordnung)
  function unerwarteteAttribute(solRel, studAttrs, paare) {
    const erwartet = solRel.attrs.filter((a) => !a.isFk).map((a) => normAttr(a.name));
    const freieFks = solRel.attrs.filter((sf) => sf.isFk && !paare.has(sf));
    return studAttrs.filter((a) => {
      const sa = normAttr(a.name);
      if (a.isFk || !sa || erwartet.includes(sa)) return false;
      if (freieFks.some((sf) => fkMatches(a.name, sf))) return false;
      // Selbstbeziehung: dafür kommt „sollte als PS und FS markiert sein“, solange noch eins fehlt
      return !(
        solRel._hasSelfRefFks &&
        (a.isPk || selfRefFkRawNameMatchesBase(a.name, solRel._selfRefBasePk)) &&
        selbstFsPasst(a.name, solRel) &&
        selbstFsGueltig(solRel, studAttrs).length < 2
      );
    });
  }

  // Zweites, drittes … Attribut mit demselben Namen („Vorname“, „vorname“)
  function doppelteAttribute(attrs) {
    return attrs.filter(
      (a, i) => normAttr(a.name) && attrs.findIndex((b) => normAttr(b.name) === normAttr(a.name)) !== i,
    );
  }

  // Fremdschlüsselnamen, die nicht sagen, worauf sie verweisen (Lehrbuch: dann den Tabellennamen nehmen)
  const NICHTSSAGEND = ['id', 'nr', 'nummer', 'name', 'bezeichnung', 'titel'];

  function sortAttrsPrimaryFirst(attrs) {
    return attrs.sort((a, b) => {
      if (!!a.isPk !== !!b.isPk) return a.isPk ? -1 : 1;

      const aIsFk = !!a.isFk || hasForeignKeyMarker(a.name);
      const bIsFk = !!b.isFk || hasForeignKeyMarker(b.name);
      if (!a.isPk && !b.isPk && aIsFk !== bIsFk) return aIsFk ? 1 : -1;

      return stripForeignKeyMarker(a.name || '').localeCompare(stripForeignKeyMarker(b.name || ''), 'de', {
        sensitivity: 'base',
      });
    });
  }

  function ensureStudentIds() {
    _studentRelations.forEach((rel) => {
      if (!rel.id) rel.id = newRelId();
      rel.attrs = Array.isArray(rel.attrs) ? rel.attrs : [];
      rel.attrs.forEach((attr) => {
        if (!attr.id) attr.id = newAttrId();
      });
    });
  }

  function removeEmptyAttrs(rel) {
    rel.attrs = (rel.attrs || []).filter((attr) => (attr.name || '').trim().length > 0);
  }

  function hasAnyAttrName(rel) {
    return (rel.attrs || []).some((attr) => (attr.name || '').trim().length > 0);
  }

  function removeCompletelyEmptyRelations() {
    _studentRelations = _studentRelations.filter((rel) => {
      const hasName = (rel.name || '').trim().length > 0;
      const hasAttrs = hasAnyAttrName(rel);
      return hasName || hasAttrs;
    });
  }

  function clearInlineError(rel) {
    if (!rel) return;
    rel.inlineError = '';
  }

  function validateRelationInline(rel) {
    if (!(rel.name || '').trim()) {
      return 'Bitte Relationsnamen eintragen.';
    }

    if (!Array.isArray(rel.attrs) || rel.attrs.length === 0) {
      return 'Jede Relation braucht mindestens ein Attribut.';
    }

    const hasPk = rel.attrs.some((attr) => !!attr.isPk && (attr.name || '').trim().length > 0);
    if (!hasPk) {
      return 'Jede Relation benötigt einen Primärschlüssel.';
    }

    // Doppelte Attributnamen prüfen
    const seen = new Map();
    for (const attr of rel.attrs) {
      const name = normAttr(attr.name);
      if (!name) continue;
      if (seen.has(name)) {
        return `Das Attribut „${(attr.name || '').trim()}“ ist doppelt vorhanden.`;
      }
      seen.set(name, true);
    }

    return '';
  }

  // ======================================================================
  // LÖSUNG BERECHNEN
  // ======================================================================

  /**
   * Berechnet aus dem ER-Diagramm die Musterlösung.
   * Gibt Array von { name, attrs: [{ name, isPk, isFk }] } zurück.
   */
  function generateSolution(state) {
    _oneToOneInfos = [];
    _fehlendeKardinalitaeten = [];
    const { nodes, edges } = state;

    // Hilfsfunktionen
    const getNode = (id) => nodes.find((n) => n.id === id);

    // Alle Entitäten
    const entities = nodes.filter((n) => n.type === 'entity');
    // Alle Beziehungen
    const rels = nodes.filter((n) => n.type === 'relationship');

    // Attribute zu einem Knoten (direkt verbunden)
    function getAttrs(nodeId) {
      return edges
        .filter((e) => e.fromId === nodeId || e.toId === nodeId)
        .map((e) => {
          const otherId = e.fromId === nodeId ? e.toId : e.fromId;
          return getNode(otherId);
        })
        .filter((n) => n && n.type === 'attribute');
    }

    // Beziehungstyp anhand der Kanten zur Beziehung (nur Entitäts-Seiten)
    function getRelationshipType(relNode) {
      const incidentEdges = edges.filter((e) => e.fromId === relNode.id || e.toId === relNode.id);
      const entityEdges = incidentEdges.filter((e) => {
        const otherId = e.fromId === relNode.id ? e.toId : e.fromId;
        const other = getNode(otherId);
        return other && other.type === 'entity';
      });

      if (entityEdges.length < 2) return null; // unvollständig

      const sides = entityEdges.map((e) => {
        const isFrom = e.fromId === relNode.id;
        return String((isFrom ? e.chenTo : e.chenFrom) || '').toLowerCase();
      });
      // Ohne Kardinalität lässt sich die Beziehung nicht überführen
      if (sides.some((side) => !side)) {
        _fehlendeKardinalitaeten.push(relNode.name || 'Beziehung');
        return null;
      }

      const s0 = sides[0] === '1' ? '1' : 'N';
      const s1 = sides[1] === '1' ? '1' : 'N';

      if (s0 === '1' && s1 === '1') return '1:1';
      if ((s0 === '1' && s1 === 'N') || (s0 === 'N' && s1 === '1')) return '1:N';
      return 'M:N';
    }

    // Primärschlüssel einer Entität (erster Attributname, Fallback)
    function getPkAttr(entityId) {
      const attrs = getAttrs(entityId).filter((a) => a.isPrimaryKey);
      return attrs.length > 0 ? attrs[0].name : null;
    }

    // Alle Primärschlüssel-Attributnamen einer Entität (für Verbundschlüssel)
    function getPkAttrs(entityId) {
      return getAttrs(entityId)
        .filter((a) => a.isPrimaryKey)
        .map((a) => a.name);
    }

    // Ergebnis-Relationen (als Map: key → { name, attrs })
    const relMap = new Map();

    function ensureRelation(key, name) {
      if (!relMap.has(key)) relMap.set(key, { name, attrs: [] });
      return relMap.get(key);
    }

    function ensureEntityRelation(name) {
      const key = `entity:${normalizeRelationToken(name)}`;
      return ensureRelation(key, name);
    }

    function ensureManyToManyRelation(relNode) {
      const key = `mn:${relNode.id}`;
      const rel = ensureRelation(key, relNode.name || 'Beziehung');
      rel._kind = 'mn';
      rel._baseName = relNode.name || 'Beziehung';
      return rel;
    }

    function getDirectedEntityNamesForRelationship(relNode, entityEdges) {
      const incoming = [];
      const outgoing = [];

      entityEdges.forEach((e) => {
        const entityId = e.fromId === relNode.id ? e.toId : e.fromId;
        const entity = getNode(entityId);
        if (!entity || entity.type !== 'entity') return;

        if (e.toId === relNode.id) incoming.push(entity.name || 'Entität');
        else outgoing.push(entity.name || 'Entität');
      });

      const ordered = [...incoming, ...outgoing].filter((name) => !!String(name || '').trim());
      if (ordered.length >= 2) return [ordered[0], ordered[1]];

      const fallback = entityEdges
        .map((e) => {
          const entityId = e.fromId === relNode.id ? e.toId : e.fromId;
          const entity = getNode(entityId);
          return entity && entity.type === 'entity' ? entity.name || 'Entität' : '';
        })
        .filter((name) => !!String(name || '').trim());

      if (fallback.length >= 2) return [fallback[0], fallback[1]];
      return [fallback[0] || 'Entität', fallback[1] || 'Entität'];
    }

    function resolveManyToManyRelationNameConflicts(relations) {
      const mnRelations = relations.filter((rel) => rel._kind === 'mn');
      if (!mnRelations.length) return;

      const groups = new Map();
      mnRelations.forEach((rel) => {
        const key = normalizeRelationToken(rel._baseName || rel.name);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(rel);
      });

      const duplicateRelations = new Set();
      groups.forEach((group) => {
        if (group.length >= 2) group.forEach((rel) => duplicateRelations.add(rel));
      });

      const usedNames = new Set(
        relations
          .filter((rel) => !duplicateRelations.has(rel))
          .map((rel) => normalizeRelationToken(rel.name))
          .filter((name) => !!name),
      );

      groups.forEach((group) => {
        if (group.length < 2) return;

        group.forEach((rel) => {
          const pair = Array.isArray(rel._edgeEntityNames) ? rel._edgeEntityNames : ['Entität', 'Entität'];
          const baseRelName = String(rel._baseName || rel.name || 'Beziehung').trim() || 'Beziehung';
          const candidateBase = `${pair[0]}-${baseRelName}-${pair[1]}`;
          let candidate = candidateBase;
          let suffix = 2;

          while (usedNames.has(normalizeRelationToken(candidate))) {
            candidate = `${candidateBase}${suffix}`;
            suffix += 1;
          }

          rel.name = candidate;
          usedNames.add(normalizeRelationToken(candidate));
        });
      });
    }

    function buildFkCandidateName(entityName, baseName) {
      const cleanEntity = String(entityName || '').trim();
      const cleanBase = stripForeignKeyMarker(baseName);
      if (!cleanEntity) return cleanBase;
      return `${cleanEntity}-${cleanBase}`;
    }

    function buildRelationshipAttrCandidateName(relationshipName, baseName) {
      const cleanRelationship = String(relationshipName || '').trim() || 'Beziehung';
      const cleanBase = stripForeignKeyMarker(baseName);
      return `${cleanRelationship}-${cleanBase}`;
    }

    function getUniqueAttrName(rel, proposedName, ignoreAttr = null) {
      const cleanBase = stripForeignKeyMarker(proposedName);
      let candidate = cleanBase;
      let suffix = 2;
      while (rel.attrs.some((a) => a !== ignoreAttr && normAttr(a.name) === normAttr(candidate))) {
        candidate = `${cleanBase}-${suffix}`;
        suffix += 1;
      }
      return candidate;
    }

    function resolveForeignKeyConflicts(rel) {
      const attrs = rel.attrs || [];
      const baseGroups = new Map();

      attrs.forEach((attr) => {
        if (!attr.isFk) return;
        const key = normAttr(attr._fkBaseName || attr.name);
        if (!key) return;
        if (!baseGroups.has(key)) baseGroups.set(key, []);
        baseGroups.get(key).push(attr);
      });

      baseGroups.forEach((fkAttrs, key) => {
        const nonFkConflict = attrs.some((a) => !a.isFk && normAttr(a.name) === key);
        const distinctSources = new Set(
          fkAttrs.map((a) => normalize(a._fkSourceEntity || '')).filter((source) => !!source),
        );
        const mustPrefixAll = nonFkConflict || distinctSources.size >= 2 || fkAttrs.length >= 2;
        if (!mustPrefixAll) return;

        fkAttrs.forEach((attr) => {
          const baseName = attr._fkBaseName || attr.name;
          const prefixed = buildFkCandidateName(attr._fkSourceEntity, baseName);
          attr.name = getUniqueAttrName(rel, prefixed, attr);
        });
      });
    }

    // via: Beziehung, aus der ein Fremdschlüssel stammt. Zwei Beziehungen zwischen denselben
    // Entitätsklassen (z. B. „startet von“ und „landet in“) ergeben zwei Fremdschlüssel.
    function addAttr(rel, attrName, isPk = false, isFk = false, sourceEntityName = '', via = '') {
      const cleanName = stripForeignKeyMarker(attrName);
      const normalized = normAttr(cleanName);
      const existing = rel.attrs.find((a) => {
        if (normAttr(a.name) !== normalized) return false;
        if (isFk && a.isFk) {
          if ((a._fkVia || '') !== via) return false;
          const existingSource = normalize(a._fkSourceEntity || '');
          const currentSource = normalize(sourceEntityName || '');
          if (existingSource && currentSource && existingSource !== currentSource) return false;
        }
        if (isFk && !a.isFk) return false;
        return true;
      });

      if (existing) {
        existing.isPk = !!existing.isPk || !!isPk;
        existing.isFk = !!existing.isFk || !!isFk;
        if (isFk && sourceEntityName && !existing._fkSourceEntity) {
          existing._fkSourceEntity = sourceEntityName;
        }
        if (isFk && !existing._fkBaseName) {
          existing._fkBaseName = cleanName;
        }
        return;
      }

      // Doppeleinträge vermeiden
      rel.attrs.push({
        name: cleanName,
        isPk,
        isFk,
        _fkSourceEntity: isFk ? String(sourceEntityName || '').trim() : '',
        _fkBaseName: isFk ? cleanName : '',
        _fkVia: isFk ? via : '',
      });
    }

    function addRelationshipAttr(rel, relationshipName, attrName) {
      const cleanName = stripForeignKeyMarker(attrName);
      if (!cleanName) return;

      const hasCollision = rel.attrs.some((a) => normAttr(a.name) === normAttr(cleanName));
      if (!hasCollision) {
        addAttr(rel, cleanName, false, false);
        return;
      }

      const prefixed = buildRelationshipAttrCandidateName(relationshipName, cleanName);
      const uniqueName = getUniqueAttrName(rel, prefixed);
      addAttr(rel, uniqueName, false, false);
    }

    // 1. Jede Entität → eigene Relation
    entities.forEach((entity) => {
      const entityRel = ensureEntityRelation(entity.name);
      const attrs = getAttrs(entity.id);
      attrs.forEach((attr) => {
        addAttr(entityRel, attr.name, !!attr.isPrimaryKey, false);
      });
    });

    // 2. Beziehungen auswerten
    rels.forEach((rel) => {
      const type = getRelationshipType(rel);
      if (!type) return;

      const incidentEdges = edges.filter((e) => e.fromId === rel.id || e.toId === rel.id);
      const entityEdges = incidentEdges.filter((e) => {
        const otherId = e.fromId === rel.id ? e.toId : e.fromId;
        const other = getNode(otherId);
        return other && other.type === 'entity';
      });

      const relAttrs = getAttrs(rel.id); // eigene Attribute der Beziehung

      if (type === 'M:N') {
        // Eigene Relation pro M:N-Beziehung
        const mnRel = ensureManyToManyRelation(rel);
        mnRel._edgeEntityNames = getDirectedEntityNamesForRelationship(rel, entityEdges);
        // Prüfen auf Selbstbeziehung (beide Kanten zeigen auf dieselbe Entitätsklasse)
        const entityIds = entityEdges.map((e) => (e.fromId === rel.id ? e.toId : e.fromId));
        if (entityIds.length === 2 && entityIds[0] === entityIds[1]) {
          // Selbstbeziehung: Primärschlüssel zweimal einfügen, mit Suffix ...1 und ...2
          const entity = getNode(entityIds[0]);
          const pk = getPkAttr(entityIds[0]);
          if (entity && pk) {
            addAttr(mnRel, pk + '1', true, true, entity.name, rel.id);
            addAttr(mnRel, pk + '2', true, true, entity.name, rel.id);
            mnRel._hasSelfRefFks = true;
            mnRel._selfRefBasePk = pk;
            mnRel._selfRefEntity = entity.name;
          }
        } else {
          // Normale M:N-Beziehung: alle PK-Attribute der beteiligten Entitäten als FK übernehmen
          entityEdges.forEach((e) => {
            const entityId = e.fromId === rel.id ? e.toId : e.fromId;
            const entity = getNode(entityId);
            if (!entity) return;
            const pks = getPkAttrs(entityId);
            pks.forEach((pk) => addAttr(mnRel, pk, true, true, entity.name, rel.id));
          });
        }
        relAttrs.forEach((a) => addRelationshipAttr(mnRel, rel.name, a.name));
      } else if (type === '1:N') {
        // FS der 1-Seite in die N-Seite
        // Herausfinden welche Seite die „1“-Seite ist
        let oneSide = null;
        let nSide = null;

        entityEdges.forEach((e) => {
          const entityId = e.fromId === rel.id ? e.toId : e.fromId;
          const entity = getNode(entityId);
          const max = String((e.fromId === rel.id ? e.chenTo : e.chenFrom) || '1').toLowerCase();
          if (max === '1') oneSide = entity;
          else nSide = entity;
        });

        // Fallback wenn beide gleich
        if (!oneSide || !nSide) {
          const ids = entityEdges.map((e) => (e.fromId === rel.id ? e.toId : e.fromId));
          oneSide = getNode(ids[0]);
          nSide = getNode(ids[1]);
        }

        // Alle PK-Attribute der 1-Seite (Verbundschlüssel) als FK in N-Seite eintragen
        const onePks = getPkAttrs(oneSide.id);
        onePks.forEach((pk) => {
          addAttr(ensureEntityRelation(nSide.name), pk, false, true, oneSide.name, rel.id);
        });
        // Eigene Beziehungsattribute in N-Seite
        relAttrs.forEach((a) => addRelationshipAttr(ensureEntityRelation(nSide.name), rel.name, a.name));
      } else if (type === '1:1') {
        // 1:1-Beziehung: Standard-Richtung wählen, aber beide Richtungen werden beim Check akzeptiert.
        // Der Fremdschlüssel kommt auf die Seite, die dafür weniger Spalten braucht (SchülerNr in Klasse
        // statt Klassenstufe und Parallelklasse in Schüler); bei Gleichstand bleibt die Reihenfolge.
        const ids = entityEdges.map((e) => (e.fromId === rel.id ? e.toId : e.fromId));
        if (getPkAttrs(ids[0]).length > getPkAttrs(ids[1]).length) ids.reverse();
        const sourceEntity = getNode(ids[0]);
        const targetEntity = getNode(ids[1]);

        if (sourceEntity && targetEntity) {
          const srcPk = getPkAttr(sourceEntity.id);
          const tgtPk = getPkAttr(targetEntity.id);
          getPkAttrs(sourceEntity.id).forEach((pk) =>
            addAttr(ensureEntityRelation(targetEntity.name), pk, false, true, sourceEntity.name, rel.id),
          );
          relAttrs.forEach((a) => addRelationshipAttr(ensureEntityRelation(targetEntity.name), rel.name, a.name));

          // Metadata für bidirektionale Prüfung speichern
          _oneToOneInfos.push({
            sourceEntityName: sourceEntity.name,
            targetEntityName: targetEntity.name,
            sourcePk: srcPk,
            targetPk: tgtPk,
            targetPks: getPkAttrs(targetEntity.id),
            relAttrNames: relAttrs.map((a) => a.name),
            relationshipName: rel.name,
            via: rel.id,
          });
        }
      }
    });

    const relations = Array.from(relMap.values());
    resolveManyToManyRelationNameConflicts(relations);
    relations.forEach((rel) => {
      resolveForeignKeyConflicts(rel);
      sortAttrsPrimaryFirst(rel.attrs);
      rel.attrs = rel.attrs.map((attr) => ({
        name: attr.name,
        isPk: !!attr.isPk,
        isFk: !!attr.isFk,
        _fkBaseName: attr.isFk ? attr._fkBaseName || '' : '',
        _fkVia: attr.isFk ? attr._fkVia || '' : '',
        _fkZiel: attr.isFk ? attr._fkSourceEntity || '' : '',
        // Name der Zieltabelle, wenn der Fremdschlüssel allein auf ihren Schlüssel zeigt (erlaubt „mannschaft↑“)
        _fkTabelle:
          attr.isFk &&
          rel.attrs.filter((a) => a.isFk && a._fkVia === attr._fkVia && a._fkSourceEntity === attr._fkSourceEntity)
            .length === 1
            ? attr._fkSourceEntity
            : '',
      }));
    });

    // Abgebildete FK-Namen in _oneToOneInfos nachtragen
    _oneToOneInfos.forEach((info) => {
      const targetRel = relations.find(
        (r) => normalizeRelationToken(r.name) === normalizeRelationToken(info.targetEntityName),
      );
      if (targetRel && info.sourcePk) {
        // Finde den FK in der Lösung, der vom sourcePk abstammt
        const resolvedFk = targetRel.attrs.find(
          (a) =>
            a.isFk &&
            (normAttr(a.name) === normAttr(info.sourcePk) ||
              normAttr(a.name).endsWith(normAttr(info.sourcePk)) ||
              normAttr(a.name).startsWith(normAttr(info.sourcePk))),
        );
        if (resolvedFk) {
          info.resolvedSourceFkName = resolvedFk.name;
        }
      }
    });

    return relations;
  }

  // ======================================================================
  // SCHÜLER-FORMULAR
  // ======================================================================

  let _studentRelations = []; // [{ id, name, attrs:[{ id, name, isPk, isFk }], isEditing }]
  let _solution = [];
  let _oneToOneInfos = []; // Metadata über 1:1-Beziehungen für bidirektionale Prüfung
  let _fehlendeKardinalitaeten = []; // Beziehungen ohne Kardinalität (nicht überführbar)
  let _nextId = 1;
  let _syncDebounceTimer = null;
  const SYNC_DEBOUNCE_MS = 180;
  const RELMODEL_PERSIST_KEY = 'erm-relmodel-student-v1';
  let _persistKey = RELMODEL_PERSIST_KEY;

  function persistStudentRelations() {
    try {
      localStorage.setItem(
        _persistKey,
        JSON.stringify({
          studentRelations: _studentRelations,
          nextId: _nextId,
        }),
      );
    } catch (_e) {
      /* ignore */
    }
    window.App?.onRelmodelStudentChanged?.();
  }

  function loadStudentRelations(storageKey = _persistKey) {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!Array.isArray(data.studentRelations)) return false;
      _studentRelations = data.studentRelations;
      _nextId = 1;
      if (typeof data.nextId === 'number' && data.nextId > _nextId) _nextId = data.nextId;
      ensureStudentIds();
      return true;
    } catch (_e) {
      return false;
    }
  }

  const _hadPersistedData = loadStudentRelations();

  function newRelId() {
    return 'r' + _nextId++;
  }
  function newAttrId() {
    return 'a' + _nextId++;
  }

  function syncFromDiagram() {
    _solution = generateSolution(window.AppState.state);
    renderSolution();
    // Schüler-Liste NICHT zurücksetzen – sie können schon etwas eingegeben haben
    if (_studentRelations.length === 0) {
      renderStudentForm();
    }
  }

  function requestSyncFromDiagramDebounced() {
    if (_syncDebounceTimer) {
      clearTimeout(_syncDebounceTimer);
    }
    _syncDebounceTimer = setTimeout(() => {
      _syncDebounceTimer = null;
      syncFromDiagram();
    }, SYNC_DEBOUNCE_MS);
  }

  function reset() {
    _studentRelations = [];
    _solution = [];
    try {
      localStorage.removeItem(_persistKey);
    } catch (_e) {}
    document.getElementById('feedback-area').innerHTML = '';
    document.getElementById('solution-display').style.display = 'none';
    document.getElementById('btn-hide-solution').style.display = 'none';
    document.getElementById('btn-preview-solution').style.display = 'none';
    document.getElementById('btn-sql-solution').style.display = 'none';
    document.getElementById('btn-show-solution').style.display = '';
    renderStudentForm();
    renderSolution();
  }

  // Laufender Lernpfad (null im freien Modus)
  function aktiverLernpfad() {
    return window.Lernpfad?.state?.lernpfadAktiv ? window.Lernpfad.getLernpfad?.() : null;
  }

  // SQL-Übung: Das Relationenmodell ist vorgegeben – nur ansehen, eingestellt wird unter „SQL erzeugen“
  function rmGesperrt() {
    return !!aktiverLernpfad()?.rmVorgabe;
  }

  // ---- Render: Schüler-Eingabe ----
  function renderStudentForm() {
    ensureStudentIds();
    const gesperrt = rmGesperrt();
    const drawer = document.getElementById('relmodel-drawer');
    drawer?.classList.toggle('rm-gesperrt', gesperrt);
    // Relationenmodell-Schritt-Lernpfade (Erarbeitung): ohne Musterlösung
    const lernpfad = aktiverLernpfad();
    drawer?.classList.toggle('rm-ohne-loesung', lernpfad?.art === 'rm' && !!lernpfad.schritt);
    const titel = document.getElementById('student-relations-title');
    if (titel) titel.textContent = gesperrt ? 'Vorgegebene Relationen' : 'Deine Relationen';
    const container = document.getElementById('student-relations-list');
    container.innerHTML = '';
    _studentRelations.forEach((rel) => {
      container.appendChild(buildRelationCard(rel));
    });
  }

  // Alias für Konsistenz mit Datenänderungs-Aufrufen
  function renderAndPersist() {
    persistStudentRelations();
    renderStudentForm();
    // Debounced Aufgaben-Auto-Check bei Relmodel-Grundlagen
    notifyAufgabeChange();
  }

  let _aufgabeChangeTimer = null;
  function notifyAufgabeChange() {
    if (_aufgabeChangeTimer) clearTimeout(_aufgabeChangeTimer);
    _aufgabeChangeTimer = setTimeout(() => {
      _aufgabeChangeTimer = null;
      const lernpfad = window.Lernpfad?.getLernpfad?.(window.Lernpfad?.state?.lernpfadId);
      if (lernpfad?.art === 'rm' && lernpfad.schritt && window.Lernpfad.state.lernpfadAktiv) {
        window.Lernpfad.validateCurrentAufgabe();
      }
    }, 600);
  }

  function buildRelationCard(rel) {
    const gesperrt = rmGesperrt();
    const isEditing = rel.isEditing !== false && !gesperrt;
    const card = document.createElement('div');
    card.className = 'relation-card';
    card.dataset.id = rel.id;

    // Header
    const header = document.createElement('div');
    header.className = 'relation-card-header';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'relation-name-input';
    nameInput.placeholder = 'Relationsname';
    nameInput.value = rel.name;
    nameInput.addEventListener('input', (e) => {
      rel.name = e.target.value;
      clearInlineError(rel);
      persistStudentRelations();
      fkZieleAktualisieren();
      // Auch beim Tippen prüfen: Der Name allein kann eine Aufgabe lösen („Relationen anlegen“)
      notifyAufgabeChange();
    });
    nameInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      // Springe zum ersten Attribut, falls vorhanden — sonst neu anlegen
      const firstAttrInput = document.querySelector(`.relation-card[data-id="${rel.id}"] .attr-input`);
      if (firstAttrInput) {
        firstAttrInput.focus();
        return;
      }
      const newAttr = { id: newAttrId(), name: '', isPk: false, isFk: false };
      rel.attrs.push(newAttr);
      clearInlineError(rel);
      renderAndPersist();
      const targetInput = document.querySelector(
        `.relation-card[data-id="${rel.id}"] .attr-row[data-id="${newAttr.id}"] .attr-input`,
      );
      if (targetInput) targetInput.focus();
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-del-relation';
    delBtn.textContent = '✕';
    delBtn.title = 'Relation löschen';
    delBtn.addEventListener('click', async () => {
      const hasData = (rel.name || '').trim() || rel.attrs.some((a) => (a.name || '').trim());
      if (hasData) {
        const confirmed = await (window.App?.showConfirmModal?.(
          `Relation „${rel.name || 'unbenannt'}“ wirklich löschen?`,
          'Relation löschen',
        ) ?? Promise.resolve(confirm(`Relation „${rel.name || 'unbenannt'}“ wirklich löschen?`)));
        if (!confirmed) return;
      }
      _studentRelations = _studentRelations.filter((r) => r.id !== rel.id);
      renderAndPersist();
    });

    const modeBtn = document.createElement('button');
    modeBtn.className = 'btn-toggle-relation-mode';
    modeBtn.textContent = isEditing ? '✔' : '✎';
    modeBtn.title = isEditing ? 'Bearbeitung abschließen' : 'Bearbeiten';
    modeBtn.addEventListener('click', () => {
      if (isEditing) {
        removeEmptyAttrs(rel);
        const error = validateRelationInline(rel);
        if (error) {
          rel.inlineError = error;
          rel.isEditing = true;
          renderAndPersist();
          return;
        }
        sortAttrsPrimaryFirst(rel.attrs);
        clearInlineError(rel);
      }
      rel.isEditing = !isEditing;
      renderAndPersist();
    });

    if (isEditing) {
      header.appendChild(nameInput);
    } else {
      header.appendChild(buildRelationPreview(rel, true));
    }

    const actions = document.createElement('div');
    actions.className = 'relation-card-actions';
    actions.appendChild(modeBtn);
    actions.appendChild(delBtn);

    if (!gesperrt) header.appendChild(actions);
    card.appendChild(header);

    if (rel.inlineError) {
      const inlineError = document.createElement('div');
      inlineError.className = 'relation-inline-error';
      inlineError.textContent = rel.inlineError;
      card.appendChild(inlineError);
    }

    if (!isEditing) {
      return card;
    }

    // Attribute
    const attrsDiv = document.createElement('div');
    attrsDiv.className = 'relation-attrs';

    rel.attrs.forEach((attr) => {
      attrsDiv.appendChild(buildAttrRow(rel, attr));
    });

    // + Attribut Button
    const addAttrBtn = document.createElement('button');
    addAttrBtn.className = 'btn-add-attr';
    addAttrBtn.textContent = '+ Attribut';
    addAttrBtn.addEventListener('click', () => {
      const newAttr = { id: newAttrId(), name: '', isPk: false, isFk: false };
      rel.attrs.push(newAttr);
      clearInlineError(rel);
      renderAndPersist();
      const targetInput = document.querySelector(
        `.relation-card[data-id="${rel.id}"] .attr-row[data-id="${newAttr.id}"] .attr-input`,
      );
      if (targetInput) targetInput.focus();
    });

    attrsDiv.appendChild(addAttrBtn);
    card.appendChild(attrsDiv);
    return card;
  }

  function buildRelationPreview(rel, compact = false) {
    const wrapper = document.createElement('div');
    wrapper.className = compact ? 'relation-preview relation-preview-inline' : 'relation-preview';

    const formatted = document.createElement('div');
    formatted.className = compact
      ? 'solution-relation relation-preview-output relation-preview-output-inline'
      : 'solution-relation relation-preview-output';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'solution-relation-name';
    nameSpan.textContent = rel.name || 'Relation';
    formatted.appendChild(nameSpan);

    formatted.appendChild(document.createTextNode(' ( '));

    const attrSpan = document.createElement('span');
    attrSpan.className = 'solution-attr-list';

    const attrs = [...rel.attrs];
    const parts = attrs
      .filter((a) => (a.name || '').trim())
      .map((a) => {
        const sp = document.createElement('span');
        if (a.isPk && a.isFk) sp.className = 'solution-attr fkpk';
        else if (a.isPk) sp.className = 'solution-attr pk';
        else if (a.isFk) sp.className = 'solution-attr fk';
        else sp.className = 'solution-attr';

        let display = stripForeignKeyMarker(a.name);
        if (a.isFk) display += FK_SUFFIX;
        sp.textContent = display;
        return sp;
      });

    parts.forEach((p, i) => {
      attrSpan.appendChild(p);
      if (i < parts.length - 1) {
        attrSpan.appendChild(document.createTextNode(', '));
      }
    });

    formatted.appendChild(attrSpan);
    formatted.appendChild(document.createTextNode(' )'));
    wrapper.appendChild(formatted);

    return wrapper;
  }

  function buildTablePreviewRelations(source) {
    const baseRelations = source === 'solution' ? generateSolution(window.AppState.state) : _studentRelations;

    return (baseRelations || [])
      .map((rel) => {
        const relName = String(rel?.name || '').trim();
        const attrs = Array.isArray(rel?.attrs) ? rel.attrs : [];
        const cleanedAttrs = attrs
          .map((attr) => ({
            name: String(attr?.name || '').trim(),
            isPk: !!attr?.isPk,
            isFk: !!attr?.isFk || hasForeignKeyMarker(attr?.name || ''),
          }))
          .filter((attr) => !!attr.name);

        return {
          name: relName || 'Relation',
          attrs: sortAttrsPrimaryFirst(cleanedAttrs),
        };
      })
      .filter((rel) => rel.attrs.length > 0);
  }

  function buildTablePreviewAttrNode(attr) {
    const span = document.createElement('span');
    const cleanName = stripForeignKeyMarker(attr.name || '').trim() || 'Attribut';

    if (attr.isPk && attr.isFk) span.className = 'solution-attr fkpk';
    else if (attr.isPk) span.className = 'solution-attr pk';
    else if (attr.isFk) span.className = 'solution-attr fk';
    else span.className = 'solution-attr';

    span.textContent = attr.isFk ? cleanName + FK_SUFFIX : cleanName;
    return span;
  }

  function closeTablePreviewModal() {
    const backdrop = document.getElementById('modal-table-preview-backdrop');
    if (!backdrop) return;
    backdrop.style.display = 'none';
  }

  function openTablePreviewModal(source) {
    const backdrop = document.getElementById('modal-table-preview-backdrop');
    const titleEl = document.getElementById('modal-table-preview-title');
    const hintEl = document.getElementById('table-preview-hint');
    const contentEl = document.getElementById('table-preview-content');
    if (!backdrop || !titleEl || !hintEl || !contentEl) return;

    const isSolution = source === 'solution';
    const relations = buildTablePreviewRelations(source);

    titleEl.textContent = isSolution ? '🧾 Tabellenvorschau: Musterlösung' : '🧾 Tabellenvorschau: Deine Relationen';
    hintEl.textContent =
      'Hinweis: Diese Tabellen dienen nur der Veranschaulichung. Das Relationenmodell besteht fachlich aus Relationszeilen; die Tabellen werden erst daraus abgeleitet.';

    contentEl.innerHTML = '';
    if (relations.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'table-preview-empty';
      empty.textContent = isSolution
        ? 'Für die Musterlösung konnten aktuell keine tabellarisch darstellbaren Relationen erzeugt werden.'
        : 'Es sind noch keine Relationen mit Attributen für die Tabellenvorschau vorhanden.';
      contentEl.appendChild(empty);
    } else {
      relations.forEach((rel) => {
        const section = document.createElement('section');
        section.className = 'table-preview-relation';

        const relTitle = document.createElement('h4');
        relTitle.className = 'table-preview-relation-title';
        relTitle.textContent = rel.name;
        section.appendChild(relTitle);

        const tableWrap = document.createElement('div');
        tableWrap.className = 'table-preview-table-wrap';

        const table = document.createElement('table');
        table.className = 'table-preview-table';

        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        rel.attrs.forEach((attr) => {
          const th = document.createElement('th');
          th.appendChild(buildTablePreviewAttrNode(attr));
          headRow.appendChild(th);
        });
        thead.appendChild(headRow);

        const tbody = document.createElement('tbody');
        const valueRow = document.createElement('tr');
        rel.attrs.forEach(() => {
          const td = document.createElement('td');
          td.textContent = '...';
          valueRow.appendChild(td);
        });
        tbody.appendChild(valueRow);

        table.appendChild(thead);
        table.appendChild(tbody);
        tableWrap.appendChild(table);
        section.appendChild(tableWrap);
        contentEl.appendChild(section);
      });
    }

    backdrop.style.display = 'flex';
    backdrop.focus();
  }

  function buildAttrRow(rel, attr) {
    const row = document.createElement('div');
    row.className = 'attr-row';
    row.dataset.id = attr.id;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'attr-input';
    inp.placeholder = 'Attributname';
    inp.value = attr.name;
    inp.addEventListener('input', (e) => {
      attr.name = e.target.value;
      clearInlineError(rel);
      persistStudentRelations();
      notifyAufgabeChange();
    });
    // Nur speichern, nicht neu rendern: sonst ersetzt der blur das gerade angeklickte Feld
    // und der Fokuswechsel braucht einen zweiten Klick
    inp.addEventListener('blur', () => {
      attr.name = inp.value = inp.value.trim();
      persistStudentRelations();
      fkZieleAktualisieren();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      attr.name = inp.value.trim();
      // Springe zum nächsten Attribut, falls vorhanden — sonst neu anlegen
      const card = document.querySelector(`.relation-card[data-id="${rel.id}"]`);
      const allInputs = card ? Array.from(card.querySelectorAll('.attr-input')) : [];
      const currentIndex = allInputs.indexOf(inp);
      const nextInput = allInputs[currentIndex + 1];
      if (nextInput) {
        nextInput.focus();
        return;
      }
      const newAttr = { id: newAttrId(), name: '', isPk: false, isFk: false };
      rel.attrs.push(newAttr);
      clearInlineError(rel);
      renderAndPersist();
      const targetInput = document.querySelector(
        `.relation-card[data-id="${rel.id}"] .attr-row[data-id="${newAttr.id}"] .attr-input`,
      );
      if (targetInput) targetInput.focus();
    });

    const pkCb = document.createElement('input');
    pkCb.type = 'checkbox';
    pkCb.className = 'attr-pk-checkbox';
    pkCb.checked = attr.isPk;
    pkCb.id = 'pk-cb-' + attr.id;
    pkCb.addEventListener('change', (e) => {
      attr.isPk = e.target.checked;
      clearInlineError(rel);
      renderAndPersist();
    });

    const pkLbl = document.createElement('label');
    pkLbl.className = 'attr-key-toggle attr-pk-toggle';
    pkLbl.title = 'Primärschlüssel';
    const pkText = document.createElement('span');
    pkText.className = 'attr-pk-label';
    pkText.textContent = 'PS';
    pkLbl.appendChild(pkCb);
    pkLbl.appendChild(pkText);

    const fkCb = document.createElement('input');
    fkCb.type = 'checkbox';
    fkCb.className = 'attr-fk-checkbox';
    fkCb.checked = !!attr.isFk;
    fkCb.id = 'fk-cb-' + attr.id;
    fkCb.addEventListener('change', (e) => {
      attr.isFk = e.target.checked;
      clearInlineError(rel);
      renderAndPersist();
    });

    const fkLbl = document.createElement('label');
    fkLbl.className = 'attr-key-toggle attr-fk-toggle';
    fkLbl.title = 'Fremdschlüssel';
    const fkText = document.createElement('span');
    fkText.className = 'attr-fk-label';
    fkText.textContent = 'FS';
    fkLbl.appendChild(fkCb);
    fkLbl.appendChild(fkText);

    inp.id = 'attr-input-' + attr.id;
    pkCb.addEventListener('click', (e) => e.stopPropagation());
    fkCb.addEventListener('click', (e) => e.stopPropagation());

    const delAttrBtn = document.createElement('button');
    delAttrBtn.className = 'btn-del-attr';
    delAttrBtn.textContent = '✕';
    delAttrBtn.title = 'Attribut löschen';
    delAttrBtn.addEventListener('click', () => {
      rel.attrs = rel.attrs.filter((a) => a.id !== attr.id);
      clearInlineError(rel);
      renderAndPersist();
    });

    row.appendChild(inp);
    row.appendChild(pkLbl);
    row.appendChild(fkLbl);
    if (attr.isFk) row.appendChild(buildFkZielToggle(rel, attr, row));
    row.appendChild(delAttrBtn);
    if (attr.isFk && _fkZielOffen.has(attr.id)) row.appendChild(buildFkZielSelect(rel, attr, row));
    return row;
  }

  // „verweist auf“ ist nur nötig, wenn ein Rollenname nicht eindeutig ist – darum aufklappbar
  const _fkZielOffen = new Set(); // Attribut-IDs mit aufgeklappter Auswahl
  function buildFkZielToggle(rel, attr, row) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-fk-ziel';
    btn.textContent = '→';
    btn.setAttribute('aria-expanded', String(_fkZielOffen.has(attr.id)));
    zielAmPfeil(btn, attr);
    // Fokus im Namensfeld lassen, sonst rendert dessen blur die Zeile neu, bevor der Klick ankommt
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      const offen = row.querySelector('.fk-ziel');
      if (offen) {
        _fkZielOffen.delete(attr.id);
        offen.remove();
      } else {
        _fkZielOffen.add(attr.id);
        row.appendChild(buildFkZielSelect(rel, attr, row)).querySelector('select').focus();
      }
      btn.setAttribute('aria-expanded', String(!offen));
    });
    return btn;
  }

  // Gewähltes Ziel am Pfeil zeigen, auch wenn die Auswahl zugeklappt ist
  function zielAmPfeil(btn, attr) {
    const t = attr.fkTarget;
    const r = t && _studentRelations.find((x) => x.id === t.rel);
    const a = r && r.attrs.find((x) => x.id === t.attr);
    btn.classList.toggle('gewaehlt', !!a);
    const text = a ? `verweist auf ${r.name}.${a.name}` : 'verweist auf …';
    btn.dataset.tooltip = text; // nicht title: das wandelt app.js nur einmal in data-tooltip um
    btn.setAttribute('aria-label', text);
  }

  // Nach Umbenennung ohne Neu-Rendern: Namen an Pfeilen und in offenen Auswahllisten nachziehen
  function fkZieleAktualisieren() {
    _studentRelations.forEach((r) =>
      r.attrs.forEach((a) => {
        const row = document.querySelector(`.relation-card[data-id="${r.id}"] .attr-row[data-id="${a.id}"]`);
        const btn = row?.querySelector('.btn-fk-ziel');
        if (btn) zielAmPfeil(btn, a);
        document
          .querySelectorAll(`.fk-ziel option[value="${r.id}|${a.id}"]`)
          .forEach((o) => (o.textContent = `${r.name || '?'}.${a.name}`));
      }),
    );
  }

  function buildFkZielSelect(rel, attr, row) {
    const label = document.createElement('label');
    label.className = 'fk-ziel';
    label.textContent = 'verweist auf ';
    const select = document.createElement('select');
    const option = (text, value) => {
      const o = document.createElement('option');
      o.textContent = text;
      o.value = value;
      select.appendChild(o);
    };
    option('– nicht gewählt –', '');
    _studentRelations.forEach((r) =>
      r.attrs
        .filter((a) => a.isPk && a !== attr && (a.name || '').trim())
        .forEach((a) => option(`${r.name || '?'}.${a.name}`, `${r.id}|${a.id}`)),
    );
    const t = attr.fkTarget;
    select.value = t ? `${t.rel}|${t.attr}` : '';
    select.addEventListener('change', () => {
      const [relId, attrId] = select.value.split('|');
      attr.fkTarget = select.value ? { rel: relId, attr: attrId } : null;
      zielAmPfeil(row.querySelector('.btn-fk-ziel'), attr);
      clearInlineError(rel);
      persistStudentRelations();
    });
    label.appendChild(select);
    const hinweis = document.createElement('small');
    hinweis.className = 'fk-ziel-hinweis';
    hinweis.textContent =
      'Optional: Das Ziel wird aus dem Namen abgeleitet. Nur nötig, wenn der Name nicht eindeutig ist oder nicht erkannt wird.';
    label.appendChild(hinweis);
    return label;
  }

  // ---- Render: Musterlösung ----
  function renderSolution() {
    const container = document.getElementById('solution-display');
    container.innerHTML = '';
    // Prüfung (js/pruefung.js): Die Lösung steht gar nicht erst in der Seite, auch nicht unsichtbar
    if (document.body?.classList.contains('pruefung')) return;

    if (_solution.length === 0) {
      container.innerHTML = '<p style="color:#94a3b8;font-size:0.85rem">Noch kein ER-Diagramm vorhanden.</p>';
      return;
    }

    if (_fehlendeKardinalitaeten.length) {
      const hinweis = document.createElement('p');
      hinweis.className = 'solution-hinweis';
      hinweis.textContent = `${kardinalitaetenHinweis()} Diese Beziehungen fehlen in der Lösung.`;
      container.appendChild(hinweis);
    }

    _solution.forEach((rel) => {
      const div = document.createElement('div');
      div.className = 'solution-relation';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'solution-relation-name';
      nameSpan.textContent = rel.name;
      div.appendChild(nameSpan);

      div.appendChild(document.createTextNode(' ( '));

      const attrSpan = document.createElement('span');
      attrSpan.className = 'solution-attr-list';

      const attrs = sortAttrsPrimaryFirst([...rel.attrs]);
      const parts = attrs.map((a) => {
        const sp = document.createElement('span');
        if (a.isPk && a.isFk) sp.className = 'solution-attr fkpk';
        else if (a.isPk) sp.className = 'solution-attr pk';
        else if (a.isFk) sp.className = 'solution-attr fk';
        else sp.className = 'solution-attr';

        let display = stripForeignKeyMarker(a.name);
        if (a.isFk) display += FK_SUFFIX;
        sp.textContent = display;
        return sp;
      });

      parts.forEach((p, i) => {
        attrSpan.appendChild(p);
        if (i < parts.length - 1) {
          attrSpan.appendChild(document.createTextNode(', '));
        }
      });
      div.appendChild(attrSpan);
      div.appendChild(document.createTextNode(' )'));

      container.appendChild(div);
    });
  }

  // ======================================================================
  // PRÜFUNG
  // ======================================================================

  /**
   * Erstellt eine angepasste Lösung, die bei 1:1-Beziehungen die vom Schüler gewählte
   * Richtung berücksichtigt. Gibt { solution, bothDirectionErrors } zurück.
   */
  function getAdjustedSolution() {
    const solution = _solution.map((rel) => ({
      ...rel,
      attrs: rel.attrs.map((a) => ({ ...a })),
    }));
    const bothDirectionErrors = [];
    const bothDirectionRels = []; // Relationsnamen, in denen der FS beider Richtungen steht

    _oneToOneInfos.forEach((info) => {
      const {
        sourceEntityName,
        targetEntityName,
        sourcePk,
        targetPk,
        relAttrNames,
        relationshipName,
        resolvedSourceFkName,
        via,
      } = info;
      if (!sourcePk || !targetPk) return;

      const studTarget = _studentRelations.find(
        (r) => normalizeRelationToken(r.name) === normalizeRelationToken(targetEntityName),
      );
      const studSource = _studentRelations.find(
        (r) => normalizeRelationToken(r.name) === normalizeRelationToken(sourceEntityName),
      );

      // Standard-Richtung: FK(sourcePk) in target – prüfe sowohl den Original-PK als auch den abgebildeten FK-Namen
      // – auch als Rollenname („kapitän↑“), wenn die Zuordnung ihn dem FK dieser Beziehung gibt
      const solTarget = solution.find(
        (r) => normalizeRelationToken(r.name) === normalizeRelationToken(targetEntityName),
      );
      const hasStandard =
        studTarget?.attrs.some(
          (a) =>
            a.isFk &&
            (fkRawNameMatches(a.name, sourcePk) ||
              fkRawNameMatches(a.name, sourceEntityName) ||
              (resolvedSourceFkName && fkRawNameMatches(a.name, resolvedSourceFkName))),
        ) ||
        (!!studTarget &&
          !!solTarget &&
          [...fkZuordnung(solTarget, studTarget.attrs, _studentRelations, solution).keys()].some(
            (sf) => sf._fkVia === via,
          ));
      // Alternative Richtung: FS auf den Schlüssel von target in source. Erkannt, wenn source für jeden
      // Schlüsselteil mehr passende Attribute hat, als die Musterlösung dort aus anderen Beziehungen erwartet
      // (z. B. „Teamname-Kapitän“ neben „Teamname“ aus „spielt in“). Auch noch nicht als FS markierte Attribute
      // zählen. Tabellenname und „verweist auf“ nur bei einem einspaltigen Schlüssel.
      const solSource = solution.find(
        (r) => normalizeRelationToken(r.name) === normalizeRelationToken(sourceEntityName),
      );
      const tgtPks = info.targetPks?.length ? info.targetPks : [targetPk];
      const einteilig = tgtPks.length === 1;
      const teile = tgtPks.map((pk) => {
        const erwartet = (solSource?.attrs || []).filter(
          (a) =>
            a.isFk &&
            (normAttr(a._fkBaseName || a.name) === normAttr(pk) ||
              (einteilig && normAttr(a._fkTabelle) === normAttr(targetEntityName))),
        ).length;
        const kandidaten = (studSource?.attrs || []).filter(
          (a) =>
            !a.isPk &&
            (fkRawNameMatches(a.name, pk) ||
              (einteilig &&
                (fkRawNameMatches(a.name, targetEntityName) ||
                  (a.isFk &&
                    normalizeName(zielTabelle(a, _studentRelations)) === normalizeName(targetEntityName))))),
        );
        if (kandidaten.length <= erwartet) return { pk, alt: null };
        const alt =
          kandidaten.find(
            (a) => !(solSource?.attrs || []).some((s) => s.isFk && normAttr(s.name) === normAttr(a.name)),
          ) || kandidaten[kandidaten.length - 1];
        return { pk, alt };
      });
      const hasAlt = teile.every((t) => t.alt);

      if (hasStandard && hasAlt) {
        bothDirectionRels.push(sourceEntityName, targetEntityName);
        bothDirectionErrors.push(
          `@@REL:${relationshipName}@@Bei der 1:1-Beziehung „${relationshipName}“ wurde der Fremdschlüssel in <strong>beide</strong> Richtungen eingetragen. ` +
            `Wähle eine Richtung: entweder in „${sourceEntityName}“ oder in „${targetEntityName}“.`,
        );
      } else if (hasAlt && !hasStandard) {
        // Schüler hat alternative Richtung gewählt → Lösung anpassen
        const adjTarget = solution.find(
          (r) => normalizeRelationToken(r.name) === normalizeRelationToken(targetEntityName),
        );
        const adjSource = solution.find(
          (r) => normalizeRelationToken(r.name) === normalizeRelationToken(sourceEntityName),
        );
        if (adjTarget && adjSource) {
          // FS dieser Beziehung aus target entfernen (alle Teile eines Verbundschlüssels)
          adjTarget.attrs = adjTarget.attrs.filter((a) => !(a.isFk && a._fkVia === via));
          // Beziehungsattribute aus target entfernen
          relAttrNames.forEach((raName) => {
            adjTarget.attrs = adjTarget.attrs.filter((a) => normAttr(a.name) !== normAttr(raName));
          });
          // FS in source einfügen – mit den tatsächlichen Namen des Schülers
          teile.forEach(({ pk, alt }) =>
            adjSource.attrs.push({
              name: alt.name,
              isPk: false,
              isFk: true,
              _fkBaseName: pk,
              _fkTabelle: einteilig ? targetEntityName : '',
              _fkZiel: targetEntityName,
              _fkVia: via,
            }),
          );
          // Beziehungsattribute in source einfügen
          relAttrNames.forEach((raName) => {
            adjSource.attrs.push({ name: raName, isPk: false, isFk: false });
          });
        }
      }
    });

    return { solution, bothDirectionErrors, bothDirectionRels };
  }

  // Prüfen; zugeklappt werden nur Relationen, an denen nichts mehr zu tun ist. Unfertige bleiben, wie sie
  // sind. Alle Meldungen stehen im Kasten oben, nicht in den Karten (leere Felder sind in Lernpfaden gewollt).
  function pruefenUndFertigeZuklappen() {
    removeCompletelyEmptyRelations();
    _studentRelations.forEach((rel) => {
      removeEmptyAttrs(rel);
      clearInlineError(rel);
    });
    const result = checkInput();
    _studentRelations.forEach((rel) => {
      if (validateRelationInline(rel) || !result.fertig?.has(rel)) return;
      sortAttrsPrimaryFirst(rel.attrs);
      rel.isEditing = false;
    });
    return result;
  }

  function kardinalitaetenHinweis() {
    const namen = _fehlendeKardinalitaeten.map((n) => `„${n}“`).join(', ');
    return `Im ER-Modell fehlt die Kardinalität bei ${namen}. Ohne Kardinalitäten lässt sich eine Beziehung nicht überführen.`;
  }

  function checkInput() {
    // Lösung immer aktuell aus dem ERM berechnen
    // _solution = generateSolution(window.AppState.state);

    if (_fehlendeKardinalitaeten.length) {
      showFeedback('error', meldungHtml(kardinalitaetenHinweis()));
      return { passed: false };
    }

    if (_solution.length === 0) {
      showFeedback(
        'error',
        'Das ER-Diagramm enthält noch keine auswertbaren Elemente. Bitte zuerst das ER-Diagramm erstellen.',
      );
      return { passed: false };
    }

    // Angepasste Lösung: berücksichtigt vom Schüler gewählte 1:1-Richtung
    const { solution, bothDirectionErrors, bothDirectionRels } = getAdjustedSolution();

    const missingRelations = [];
    const extraRelations = [];
    const missingAttrs = [];
    const extraAttrs = [];
    const pkErrors = [];
    const pkWarnings = [];
    const fkFehlt = [];
    const fkWarnings = [];
    const fkOverWarnings = [...bothDirectionErrors];
    const fkUnklar = [];
    const namensTipps = []; // nur Hinweise, die Prüfung besteht trotzdem
    const missingNmRelations = [];

    const solutionNames = solution.map((r) => normalizeRelationToken(r.name));
    const studentNames = _studentRelations.map((r) => normalizeRelationToken(r.name));

    // Prüfe, ob die Relation aus einer n:m-Beziehung stammt
    solution.forEach((rel) => {
      const isNm = rel._kind === 'mn';
      const sn = normalizeRelationToken(rel.name);
      if (!studentNames.includes(sn)) {
        if (isNm) {
          missingNmRelations.push(`Beziehungstabelle <strong>${rel.name}</strong> (aus der n:m-Beziehung) fehlt.`);
        } else {
          const zahl = window.Lernpfad?.zahlHinweis?.(rel.name, _studentRelations, 'Relation');
          missingRelations.push(`Relation <strong>${rel.name}</strong> fehlt.${zahl ? ` ${zahl}` : ''}`);
        }
      }
    });
    const gesehen = new Set();
    _studentRelations.forEach((rel) => {
      const normalizedName = normalizeRelationToken(rel.name);
      const displayName = String(rel.name || '').trim();
      if (!displayName) {
        extraRelations.push('Eine Relation hat noch keinen Namen.');
      } else if (!solutionNames.includes(normalizedName)) {
        extraRelations.push(`Relation <strong>${displayName}</strong> ist nicht Teil der erwarteten Lösung.`);
      } else if (gesehen.has(normalizedName)) {
        // Geprüft wird nur die erste Relation dieses Namens
        extraRelations.push(`Relation <strong>${displayName}</strong> ist doppelt vorhanden.`);
      }
      gesehen.add(normalizedName);
    });

    solution.forEach((solRel) => {
      const studRel = _studentRelations.find(
        (r) => normalizeRelationToken(r.name) === normalizeRelationToken(solRel.name),
      );
      if (!studRel) return;
      // Für die Attribut-Prüfung:
      // - Pflicht: alle Nicht-Fremdschlüssel-Attribute aus der Lösung
      // - Kann: alle Fremdschlüssel-Attribute aus der Lösung
      const solNonFkAttrs = solRel.attrs.filter((a) => !a.isFk);
      const solAttrs = solNonFkAttrs.map((a) => normAttr(a.name));
      // Fremdschlüssel der Lösung ↔ Fremdschlüssel des Schülers (nach Name oder Rolle); die Selbstbeziehung
      // aus einer n:m-Beziehung hat unten eigene Regeln
      const paare = solRel._hasSelfRefFks
        ? new Map()
        : fkZuordnung(solRel, studRel.attrs, _studentRelations, solution);

      // Pflicht-Attribute müssen vorhanden sein (egal ob als Fremdschlüssel markiert oder nicht)
      solNonFkAttrs.forEach((solAttr) => {
        const sa = normAttr(solAttr.name);
        const exists = studRel.attrs.some((a) => normAttr(a.name) === sa);
        if (!exists) missingAttrs.push(`@@REL:${solRel.name}@@Attribut <em>${(solAttr.name || '').trim()}</em> fehlt.`);
      });
      // Überflüssig sind unmarkierte Attribute, die weder Pflicht sind noch (auch per Prä-/Postfix) für einen
      // noch fehlenden Fremdschlüssel stehen; neben einem schon zugeordneten FS ist ein zweites überflüssig
      unerwarteteAttribute(solRel, studRel.attrs, paare).forEach((a) =>
        extraAttrs.push(`@@REL:${solRel.name}@@Attribut <em>${a.name.trim()}</em> ist nicht erwartet.`),
      );
      doppelteAttribute(studRel.attrs).forEach((a) =>
        extraAttrs.push(`@@REL:${solRel.name}@@Attribut <em>${a.name.trim()}</em> ist doppelt vorhanden.`),
      );
      // Selbstbeziehung aus einer n:m-Beziehung: zwei Attribute als PS und FS, benannt nach dem Basis-PS
      // (mit Zusatz) oder nach ihrer Rolle
      if (solRel._hasSelfRefFks) {
        const basePk = solRel._selfRefBasePk || '';
        const base = (a) => selfRefFkRawNameMatchesBase(a.name, basePk);
        const passt = (a) => selbstFsPasst(a.name, solRel, solution);
        const gueltig = selbstFsGueltig(solRel, studRel.attrs, solution);
        if (gueltig.length < 2) {
          pkErrors.push(
            `@@REL:${solRel.name}@@Markiere zwei Attribute als PS und FS, die auf „${basePk}“ verweisen (z. B. ${basePk}1 und ${basePk}2 oder mit Rollennamen).`,
          );
        }
        studRel.attrs
          .filter((a) => !gueltig.includes(a))
          .forEach((a) => {
            const attr = `@@REL:${solRel.name}@@<em>${(a.name || '').trim()}</em>`;
            // Nicht als FS markierte, die nicht passen, meldet schon „Attribut … ist nicht erwartet“
            if (a.isFk) {
              if (!passt(a)) pkWarnings.push(`${attr} passt nicht zum erwarteten Basis-Primärschlüssel „${basePk}“.`);
              else if (gueltig.length >= 2)
                pkWarnings.push(`${attr} ist überzählig: Die Selbstbeziehung braucht zwei Attribute als PS und FS.`);
              else pkWarnings.push(`${attr} sollte als PS und FS markiert sein.`);
            } else if (gueltig.length < 2 && passt(a) && (a.isPk || base(a))) {
              pkWarnings.push(`${attr} sollte als PS und FS markiert sein.`);
            } else if (a.isPk && solAttrs.includes(normAttr(a.name))) {
              pkWarnings.push(`${attr} ist kein erwarteter Primärschlüssel (PS).`);
            }
          });
        return;
      }

      // Primärschlüssel-Prüfung (ein PS, der zugleich FS ist, darf wie ein FS umbenannt sein)
      const solPkAttrs = solRel.attrs.filter((a) => a.isPk);
      const studPkAttrs = studRel.attrs.filter((a) => a.isPk);
      const pkMatches = (studAttr, solAttr) =>
        normAttr(studAttr.name) === normAttr(solAttr.name) ||
        (solAttr.isFk && (fkMatches(studAttr.name, solAttr) || paare.get(solAttr) === studAttr));
      // Unmarkiertes Attribut, das für einen noch fehlenden FS der Lösung steht (nicht ein erwartetes wie
      // der eigene PS „Lizenznummer“ neben dem FS „Pilot-Lizenznummer“)
      const unmarkiertFuer = (sf) =>
        studRel.attrs.find((a) => !a.isFk && !solAttrs.includes(normAttr(a.name)) && fkMatches(a.name, sf));
      solPkAttrs.forEach((pkAttr) => {
        // Fehlt ein FS, der zum PS gehört, ganz, sagt das die Meldung „Fremdschlüssel … fehlt“
        if (pkAttr.isFk && !paare.has(pkAttr) && !unmarkiertFuer(pkAttr)) return;
        if (!studPkAttrs.some((a) => pkMatches(a, pkAttr))) {
          pkErrors.push(
            `@@REL:${solRel.name}@@<em>${(pkAttr.name || '').trim()}</em> sollte als Primärschlüssel (PS) markiert sein.`,
          );
        }
      });
      studPkAttrs.forEach((pkAttr) => {
        if (!solPkAttrs.some((s) => pkMatches(pkAttr, s))) {
          pkWarnings.push(
            `@@REL:${solRel.name}@@<em>${(pkAttr.name || '').trim()}</em> ist kein erwarteter Primärschlüssel (PS).`,
          );
        }
      });
      // Fremdschlüssel-Prüfung: jedem FS der Lösung genau ein FS des Schülers zuordnen
      // (Prä-/Postfix mit Trennzeichen erlaubt, z. B. „Flughafencode-Start“ und „Flughafencode-Ziel“)
      const solFkRawAttrs = solRel.attrs.filter((a) => a.isFk);
      const studFkRawAttrs = studRel.attrs.filter((a) => !!a.isFk);
      const assignedStudFks = new Set(paare.values());
      // Übrige FS des Schülers, deren Rolle nur nicht eindeutig ist: kein Ziel gewählt, und es ist noch ein
      // FS der Lösung frei, für den eine Rolle in Frage kommt (wie in fkZuordnung)
      const rollenFrei = solFkRawAttrs.filter((sf) => !paare.has(sf) && sf._fkTabelle && !unmarkiertFuer(sf));
      const unklar = studFkRawAttrs.filter(
        (a) =>
          !assignedStudFks.has(a) &&
          !a.fkTarget &&
          !solAttrs.includes(normAttr(a.name)) &&
          rollenFrei.some((sf) => !zeigtWoandersHin(a.name, sf._fkTabelle, solRel.name, solution)),
      );
      solFkRawAttrs.forEach((solFkAttr) => {
        const match = paare.get(solFkAttr);
        if (match) {
          const name = stripForeignKeyMarker(match.name);
          if (NICHTSSAGEND.includes(normAttr(name)) && solFkAttr._fkTabelle) {
            const tabelle = solFkAttr._fkTabelle;
            namensTipps.push(
              `„${name}↑“ in „${solRel.name}“ ist richtig, verrät aber nicht, worauf er verweist. Deutlicher ist der Tabellenname: „${tabelle}↑“ oder „${tabelle}_${name}↑“.`,
            );
          }
        } else {
          const unmarkiert = unmarkiertFuer(solFkAttr);
          if (unmarkiert) {
            fkWarnings.push(
              `@@REL:${solRel.name}@@<em>${unmarkiert.name.trim()}</em> sollte als Fremdschlüssel (FS) markiert sein.`,
            );
            return;
          }
          // Mit unklaren Rollen lässt sich nicht sagen, welcher dieser FS fehlt: dann nur die Anzahl (unten)
          if (unklar.length && rollenFrei.includes(solFkAttr)) return;
          const ziel = solFkAttr._fkZiel ? ` (verweist auf „${solFkAttr._fkZiel}“)` : '';
          fkFehlt.push(
            `@@REL:${solRel.name}@@Fremdschlüssel <em>${solFkAttr.name}</em>${ziel} fehlt` +
              (solFkAttr.isPk ? ' – er gehört auch zum Primärschlüssel.' : '.'),
          );
        }
      });
      const nochFehlend = rollenFrei.length - unklar.length;
      if (unklar.length && nochFehlend > 0)
        fkFehlt.push(
          `@@REL:${solRel.name}@@Neben ${unklar.map((a) => `<em>${a.name.trim()}</em>`).join(' und ')} ${
            nochFehlend === 1 ? 'fehlt noch ein Fremdschlüssel' : `fehlen noch ${nochFehlend} Fremdschlüssel`
          }.`,
        );
      // Überflüssige Fremdschlüssel-Markierungen
      studFkRawAttrs.forEach((studFkAttr) => {
        if (assignedStudFks.has(studFkAttr)) return;
        const name = (studFkAttr.name || '').trim();
        if (unklar.includes(studFkAttr))
          fkUnklar.push(
            `@@REL:${solRel.name}@@Worauf verweist <em>${name}</em>? Wähle es bei „verweist auf“ (Pfeil neben FS) oder nimm Tabelle bzw. Primärschlüssel in den Namen.`,
          );
        else
          fkOverWarnings.push(`@@REL:${solRel.name}@@<em>${name}</em> ist kein erwarteter Fremdschlüssel (FS).`);
      });
    });

    const hasErrors =
      missingRelations.length || missingNmRelations.length || missingAttrs.length || pkErrors.length || fkFehlt.length;
    const hasWarnings =
      extraRelations.length ||
      extraAttrs.length ||
      pkWarnings.length ||
      fkWarnings.length ||
      fkOverWarnings.length ||
      fkUnklar.length;
    const tippsHtml = namensTipps.map((t) => `<p class="feedback-tipp">💡 ${meldungHtml(t)}</p>`).join('');
    // Fertig ist eine Relation der Lösung, zu der keine Meldung gehört (nur die erste gleichen Namens)
    const offen = new Set(bothDirectionRels.map(normalizeRelationToken));
    [missingAttrs, extraAttrs, pkErrors, pkWarnings, fkFehlt, fkWarnings, fkOverWarnings, fkUnklar]
      .flat()
      .forEach((m) => {
        const treffer = m.match(/^@@REL:([^@]+)@@/);
        if (treffer) offen.add(normalizeRelationToken(treffer[1]));
      });
    const fertig = new Set(
      solution
        .filter((r) => !offen.has(normalizeRelationToken(r.name)))
        .map((r) => _studentRelations.find((x) => normalizeRelationToken(x.name) === normalizeRelationToken(r.name)))
        .filter(Boolean),
    );
    if (!hasErrors && !hasWarnings) {
      showFeedback('success', '✅ Sehr gut! Deine Überführung ist vollständig und korrekt.' + tippsHtml);
      return { passed: true, namensTipps, fertig };
    }
    const meldungen = {
      missingRelations,
      missingNmRelations,
      extraRelations,
      missingAttrs,
      extraAttrs,
      pkErrors,
      pkWarnings,
      fkFehlt,
      fkWarnings,
      fkOverWarnings,
      fkUnklar,
    };
    showFeedbackCategorized({ tippsHtml, ...meldungen });
    return { passed: false, meldungen, namensTipps, fertig };
  }

  // Meldungen enthalten Namen aus Eingaben und importierten Dateien: Nur <em> und <strong> bleiben Auszeichnung
  function meldungHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/&lt;(\/?(?:em|strong))&gt;/g, '<$1>');
  }

  function buildAccordionItem(label, messages, isWarning) {
    const wrapper = document.createElement('div');
    wrapper.className = 'feedback-group';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'feedback-group-toggle' + (isWarning ? ' warning' : '');
    toggle.innerHTML = `<span class="feedback-group-label">${meldungHtml(label)}</span><span class="feedback-group-action">Anzeigen <span class="feedback-group-chevron">&#x276F;</span></span>`;
    const body = document.createElement('div');
    body.className = 'feedback-group-body';
    body.hidden = true;
    const ul = document.createElement('ul');
    messages.forEach((m) => {
      const li = document.createElement('li');
      li.innerHTML = meldungHtml(m);
      ul.appendChild(li);
    });
    body.appendChild(ul);
    toggle.addEventListener('click', () => {
      const open = !body.hidden;
      body.hidden = open;
      toggle.classList.toggle('open', !open);
    });
    wrapper.appendChild(toggle);
    wrapper.appendChild(body);
    return wrapper;
  }

  function groupByRelation(messages) {
    const groups = new Map();
    // Die Gruppierung muss außerhalb von checkInput den Relationsnamen kennen.
    // Daher: Erwarte, dass showFeedbackCategorized die Nachrichten bereits nach Relation gruppiert übergibt.
    // Fallback: Wenn keine Gruppierung möglich, alles unter '—'.
    // Die Funktion wird aber weiterhin für die Gruppierung nach Relation verwendet,
    // daher erweitern wir die Nachrichten um einen Marker, z.B. "@@REL:Name@@" am Anfang.
    messages.forEach((msg) => {
      let relName = '—';
      const relMatch = msg.match(/^@@REL:([^@]+)@@/);
      let cleanMsg = msg;
      if (relMatch) {
        relName = relMatch[1];
        cleanMsg = msg.replace(/^@@REL:[^@]+@@/, '');
      }
      if (!groups.has(relName)) groups.set(relName, []);
      groups.get(relName).push(cleanMsg);
    });
    return groups;
  }

  function buildAccordionItemGrouped(label, messages, isWarning) {
    const groups = groupByRelation(messages);
    const wrapper = document.createElement('div');
    wrapper.className = 'feedback-group';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'feedback-group-toggle' + (isWarning ? ' warning' : '');
    toggle.innerHTML = `<span class="feedback-group-label">${meldungHtml(label)}</span><span class="feedback-group-action">Anzeigen <span class="feedback-group-chevron">&#x276F;</span></span>`;
    const body = document.createElement('div');
    body.className = 'feedback-group-body feedback-group-body--nested';
    body.hidden = true;
    groups.forEach((msgs, relName) => {
      body.appendChild(buildAccordionItem(`Relation „${relName}“`, msgs, isWarning));
    });
    toggle.addEventListener('click', () => {
      const open = !body.hidden;
      body.hidden = open;
      toggle.classList.toggle('open', !open);
    });
    wrapper.appendChild(toggle);
    wrapper.appendChild(body);
    return wrapper;
  }

  function showFeedbackCategorized({
    missingRelations,
    missingNmRelations = [],
    extraRelations,
    missingAttrs,
    extraAttrs,
    pkErrors,
    pkWarnings,
    fkFehlt = [],
    fkWarnings,
    fkOverWarnings = [],
    fkUnklar = [],
    tippsHtml = '',
  }) {
    const area = document.getElementById('feedback-area');
    area.innerHTML = '';
    const hasRelationIssues = missingRelations.length || extraRelations.length;
    const hasAttrIssues = missingAttrs.length || extraAttrs.length;
    const hasPkIssues = pkErrors.length || pkWarnings.length;
    const hasFkIssues =
      fkFehlt.length || fkWarnings.length || fkOverWarnings.length || fkUnklar.length || missingNmRelations.length;
    const hasErrors =
      missingRelations.length || missingNmRelations.length || missingAttrs.length || pkErrors.length || fkFehlt.length;

    const box = document.createElement('div');
    box.className = 'feedback-box ' + (hasErrors ? 'error' : 'success');

    const closeBtn = document.createElement('button');
    closeBtn.className = 'feedback-close';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Hinweis schließen');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => {
      area.innerHTML = '';
    });
    box.appendChild(closeBtn);

    const summary = document.createElement('div');
    summary.className = 'feedback-summary';
    summary.textContent = hasErrors
      ? '❌ Das Relationenmodell ist noch nicht korrekt.'
      : '⚠️ Fast richtig – es gibt noch kleine Hinweise.';
    box.appendChild(summary);

    const detailsBody = document.createElement('div');
    detailsBody.className = 'feedback-details-body';
    detailsBody.hidden = true;

    const detailsToggle = document.createElement('button');
    detailsToggle.type = 'button';
    detailsToggle.className = 'feedback-details-toggle';
    detailsToggle.innerHTML = 'Hinweise <span class="feedback-group-chevron">&#x276F;</span>';
    detailsToggle.addEventListener('click', () => {
      const open = !detailsBody.hidden;
      detailsBody.hidden = open;
      detailsToggle.classList.toggle('open', !open);
    });
    box.appendChild(detailsToggle);

    if (hasRelationIssues) {
      if (missingRelations.length)
        detailsBody.appendChild(buildAccordionItem('Fehlende Relationen', missingRelations, false));
      if (extraRelations.length)
        detailsBody.appendChild(buildAccordionItem('Überflüssige Relationen', extraRelations, true));
    } else if (hasAttrIssues) {
      if (missingAttrs.length)
        detailsBody.appendChild(buildAccordionItemGrouped('Fehlende Attribute', missingAttrs, false));
      if (extraAttrs.length)
        detailsBody.appendChild(buildAccordionItemGrouped('Überflüssige Attribute', extraAttrs, true));
    } else if (hasPkIssues || hasFkIssues) {
      if (pkErrors.length)
        detailsBody.appendChild(buildAccordionItemGrouped('Fehlende Primärschlüssel-Markierungen', pkErrors, false));
      if (pkWarnings.length)
        detailsBody.appendChild(
          buildAccordionItemGrouped('Überflüssige Primärschlüssel-Markierungen', pkWarnings, true),
        );
      if (fkFehlt.length) detailsBody.appendChild(buildAccordionItemGrouped('Fehlende Fremdschlüssel', fkFehlt, false));
      if (fkWarnings.length)
        detailsBody.appendChild(buildAccordionItemGrouped('Fehlende Fremdschlüssel-Markierungen', fkWarnings, false));
      if (fkOverWarnings.length)
        detailsBody.appendChild(
          buildAccordionItemGrouped('Überflüssige Fremdschlüssel-Markierungen', fkOverWarnings, true),
        );
      if (fkUnklar.length)
        detailsBody.appendChild(buildAccordionItemGrouped('Fremdschlüssel ohne eindeutiges Ziel', fkUnklar, true));
      if (missingNmRelations.length)
        detailsBody.appendChild(
          buildAccordionItem('Fehlende Beziehungstabellen (aus n:m-Beziehungen)', missingNmRelations, false),
        );
    }

    box.appendChild(detailsBody);
    box.insertAdjacentHTML('beforeend', tippsHtml);
    area.appendChild(box);
    area.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function showFeedback(type, html) {
    const area = document.getElementById('feedback-area');
    area.innerHTML = `<div class="feedback-box ${type}"><button id="feedback-close" class="feedback-close" type="button" aria-label="Hinweis schließen">✕</button>${html}</div>`;
    const closeBtn = document.getElementById('feedback-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        area.innerHTML = '';
      });
    }
    area.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ======================================================================
  // BUTTON-EVENTS
  // ======================================================================

  function initEvents() {
    document.getElementById('btn-add-relation').addEventListener('click', () => {
      const rel = { id: newRelId(), name: '', attrs: [], isEditing: true };
      _studentRelations.push(rel);
      const card = buildRelationCard(rel);
      document.getElementById('student-relations-list').appendChild(card);
      card.querySelector('.relation-name-input').focus();
    });

    document.getElementById('btn-check').addEventListener('click', () => {
      pruefenUndFertigeZuklappen();
      renderAndPersist();
    });

    document.getElementById('btn-show-solution').addEventListener('click', () => {
      // Sicherheitsabfrage: Modal anzeigen
      const modal = document.getElementById('modal-solution-confirm-backdrop');
      if (!modal) return;
      modal.style.display = 'flex';
      modal.focus();

      // Event-Handler für Modal-Buttons
      const cancelBtn = document.getElementById('btn-solution-cancel');
      const confirmBtn = document.getElementById('btn-solution-confirm');

      function closeModal() {
        modal.style.display = 'none';
      }

      // Nur einmalige Handler
      const onCancel = (e) => {
        e.preventDefault();
        closeModal();
        cancelBtn.removeEventListener('click', onCancel);
        confirmBtn.removeEventListener('click', onConfirm);
      };
      const onConfirm = (e) => {
        e.preventDefault();
        closeModal();
        cancelBtn.removeEventListener('click', onCancel);
        confirmBtn.removeEventListener('click', onConfirm);
        loesungAnzeigen();
      };
      cancelBtn.addEventListener('click', onCancel);
      confirmBtn.addEventListener('click', onConfirm);
    });

    document.getElementById('btn-hide-solution').addEventListener('click', loesungAusblenden);

    document.getElementById('btn-preview-student').addEventListener('click', () => {
      openTablePreviewModal('student');
    });

    document.getElementById('btn-preview-solution').addEventListener('click', () => {
      openTablePreviewModal('solution');
    });

    const previewBackdrop = document.getElementById('modal-table-preview-backdrop');
    const previewCloseBtn = document.getElementById('btn-table-preview-close');
    if (previewCloseBtn) previewCloseBtn.addEventListener('click', closeTablePreviewModal);
    if (previewBackdrop) {
      previewBackdrop.addEventListener('click', (e) => {
        if (e.target === previewBackdrop) closeTablePreviewModal();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeTablePreviewModal();
    });

    document.getElementById('btn-reset-relmodel').addEventListener('click', async () => {
      const confirmed = await (window.App?.showConfirmModal?.(
        'Alle eingegebenen Relationen zurücksetzen?',
        'Relationen zurücksetzen',
      ) ?? Promise.resolve(confirm('Alle eingegebenen Relationen zurücksetzen?')));
      if (!confirmed) return;
      _studentRelations = [];
      try {
        localStorage.removeItem(_persistKey);
      } catch (_e) {}
      document.getElementById('feedback-area').innerHTML = '';
      renderStudentForm();
      renderSolution();
    });
  }

  // Musterlösung aufklappen (nach der Sicherheitsabfrage; Lehrkraft beim Erstellen ohne Abfrage)
  function loesungAnzeigen() {
    _solution = generateSolution(window.AppState.state);
    renderSolution();
    const solDisplay = document.getElementById('solution-display');
    solDisplay.style.display = '';
    document.getElementById('btn-show-solution').style.display = 'none';
    ['btn-hide-solution', 'btn-preview-solution', 'btn-sql-solution'].forEach(
      (id) => (document.getElementById(id).style.display = ''),
    );
    solDisplay.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Musterlösung zuklappen (Knopf „Lösung ausblenden“, Wechsel der Aufgabe)
  function loesungAusblenden() {
    document.getElementById('solution-display').style.display = 'none';
    document.getElementById('btn-show-solution').style.display = '';
    ['btn-hide-solution', 'btn-preview-solution', 'btn-sql-solution'].forEach(
      (id) => (document.getElementById(id).style.display = 'none'),
    );
  }

  // ---- Import / Export ----
  function exportRelmodelJSON() {
    if (_studentRelations.length === 0) {
      window.App?.showAlertModal?.('Es sind keine Relationen zum Exportieren vorhanden.', 'Export nicht möglich');
      return;
    }
    const data = JSON.stringify({ studentRelations: _studentRelations, nextId: _nextId }, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const title = (window.AppState?.state?.diagramTitle || 'relationenmodell').replace(/[^a-zA-Z0-9äöüÄÖÜß_\- ]/g, '');
    a.download = title + '.erm-editor-relmodel.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function importRelmodelJSON(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = JSON.parse(e.target.result);
        if (!Array.isArray(data.studentRelations)) throw new Error('Ungültiges Format');
        // Datei von außen: Namen immer als Text, Einträge ohne Inhalt fallen weg
        const istObjekt = (x) => x && typeof x === 'object';
        _studentRelations = data.studentRelations.filter(istObjekt).map((rel) => ({
          ...rel,
          name: String(rel.name ?? ''),
          attrs: (Array.isArray(rel.attrs) ? rel.attrs : [])
            .filter(istObjekt)
            .map((a) => ({ ...a, name: String(a.name ?? '') })),
        }));
        if (typeof data.nextId === 'number' && data.nextId > _nextId) _nextId = data.nextId;
        ensureStudentIds();
        persistStudentRelations();
        renderStudentForm();
        document.getElementById('feedback-area').innerHTML = '';
      } catch (err) {
        window.App?.showAlertModal?.(`Fehler beim Importieren: ${err.message}`, 'Import fehlgeschlagen');
      }
    };
    reader.readAsText(file);
  }

  function exportRelmodelPNG() {
    if (_studentRelations.length === 0) {
      window.App?.showAlertModal?.('Es sind keine Relationen zum Exportieren vorhanden.', 'Export nicht möglich');
      return;
    }

    if (typeof html2canvas !== 'function') {
      window.App?.showAlertModal?.('html2canvas ist nicht verfügbar.', 'Export fehlgeschlagen');
      return;
    }

    // Temporären Export-Container aufbauen: nur die weißen Relation-Boxen, ohne graue Card-Header
    const exportContainer = document.createElement('div');
    exportContainer.style.cssText =
      'position:fixed;left:-9999px;top:-9999px;background:#fff;padding:4px;width:fit-content;max-width:900px;';

    _studentRelations.forEach((rel) => {
      const relCopy = {
        ...rel,
        attrs: rel.attrs.map((a) => ({ ...a })),
        isEditing: false,
      };
      removeEmptyAttrs(relCopy);
      sortAttrsPrimaryFirst(relCopy.attrs);
      const preview = buildRelationPreview(relCopy, false);
      // Abstand zwischen den Boxen verringern: Padding des Wrappers und margin der Box reduzieren
      preview.style.padding = '2px 0';
      const box = preview.querySelector('.solution-relation');
      if (box) box.style.marginBottom = '0';
      exportContainer.appendChild(preview);
    });

    document.body.appendChild(exportContainer);

    html2canvas(exportContainer, { backgroundColor: '#ffffff', scale: 2 })
      .then((canvas) => {
        canvas.toBlob((blob) => {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          const title = (window.AppState?.state?.diagramTitle || 'relationenmodell').replace(
            /[^a-zA-Z0-9äöüÄÖÜß_\- ]/g,
            '',
          );
          a.download = title + '.erm-editor-relmodel.png';
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 3000);
        }, 'image/png');
      })
      .catch(() => {
        window.App?.showAlertModal?.('PNG-Export fehlgeschlagen. Bitte versuche es erneut.', 'Export fehlgeschlagen');
      })
      .finally(() => {
        document.body.removeChild(exportContainer);
      });
  }

  // ======================================================================
  // INIT
  // ======================================================================
  document.addEventListener('DOMContentLoaded', () => {
    if (_hadPersistedData) {
      renderStudentForm();
    }
    initEvents();

    // Import/Export Event-Listener
    const importBtn = document.getElementById('btn-relmodel-import');
    const fileInput = document.getElementById('relmodel-file-input');
    if (importBtn && fileInput) {
      importBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', (e) => {
        if (e.target.files[0]) {
          importRelmodelJSON(e.target.files[0]);
          e.target.value = '';
        }
      });
    }
    const exportJsonBtn = document.getElementById('btn-relmodel-export-json');
    if (exportJsonBtn) exportJsonBtn.addEventListener('click', exportRelmodelJSON);
    const exportPngBtn = document.getElementById('btn-relmodel-export-png');
    if (exportPngBtn) exportPngBtn.addEventListener('click', exportRelmodelPNG);
  });

  // Globale Exports
  window.RelModel = {
    foldName,
    normalizeName,
    fkRawNameMatches,
    selfRefFkRawNameMatchesBase,
    fkMatches,
    fkZuordnung,
    selbstFsPasst,
    selbstFsGueltig,
    unerwarteteAttribute,
    doppelteAttribute,
    stripForeignKeyMarker,
    // Musterlösung, angepasst an die vom Schüler gewählte 1:1-Richtung (für die Checkliste)
    getCheckSolution: () => getAdjustedSolution().solution,
    // Musterlösung im Format der Schüler-Relationen (SQL-Übung, „SQL erzeugen“ an der Musterlösung)
    loesungAlsRelationen: () =>
      generateSolution(window.AppState.state).map((rel, i) => ({
        id: `m${i}`,
        name: rel.name,
        isEditing: false,
        attrs: rel.attrs.map((a, j) => ({ id: `m${i}_${j}`, name: a.name, isPk: a.isPk, isFk: a.isFk })),
      })),
    syncFromDiagram,
    requestSyncFromDiagramDebounced,
    loesungAusblenden,
    loesungAnzeigen,
    reset,
    generateSolution,
    hadPersistedData: () => _hadPersistedData,
    getStudentRelations: () => JSON.parse(JSON.stringify(_studentRelations)),
    setStudentRelations: (rels) => {
      _studentRelations = Array.isArray(rels) ? rels : [];
      ensureStudentIds();
      persistStudentRelations();
      renderStudentForm();
    },
    setPersistKey: (key) => {
      _persistKey = key || RELMODEL_PERSIST_KEY;
    },
    saveToStorage: (key) => {
      const previous = _persistKey;
      _persistKey = key || previous;
      persistStudentRelations();
      _persistKey = previous;
    },
    loadFromStorage: (key) => {
      const storageKey = key || _persistKey;
      const loaded = loadStudentRelations(storageKey);
      if (!loaded) return false;
      renderStudentForm();
      return true;
    },
    openDrawer: () => {
      if (window.AppTabs?.setDrawerState) window.AppTabs.setDrawerState(true);
    },
    checkAndGetResult: () => {
      const result = pruefenUndFertigeZuklappen();
      // ohne renderAndPersist: das löst die Aufgabenprüfung aus, die hierher zurückführt
      persistStudentRelations();
      renderStudentForm();
      return result;
    },
    triggerCheck: () => {
      const btn = document.getElementById('btn-check');
      if (btn) btn.click();
    },
  };
})();
