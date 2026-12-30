/* ============================================================================
   Test de fumée — LOT 34 : NOTER UNE ABSENCE À L'AVANCE, ANNULER UNE
   CLÔTURE.

   Monte le vrai `index.html`, le vrai moteur et la vraie couche `db.js` sur le
   décor fictif partagé (`test/fixtures/faux-supabase-390.js`). Les écritures
   sont interceptées à la frontière de `DB` et APPLIQUÉES au décor : l'écran
   relit ce qu'il vient d'écrire, comme en base.

   Chaque application est montée dans SA fenêtre, à partir des fichiers servis.
   C'est ce qui permet aux mutations de prouver que les tests mordent : on
   remonte l'application avec le défaut remis dans une COPIE du fichier, et la
   même vérification doit tomber.

   Lancement : node test/lot34.smoke.js
   ========================================================================= */
'use strict';

var fs = require('fs');
var path = require('path');
var JSDOM = require('jsdom').JSDOM;

var racine = path.join(__dirname, '..');
function lire(f) { return fs.readFileSync(path.join(racine, f), 'utf8'); }
var SOURCE_INDEX = lire('index.html');
var FAUX = lire('test/fixtures/faux-supabase-390.js');
var SCRIPTS = (SOURCE_INDEX.match(/<script src="(?:config\.js|js\/[^"?]+)/g) || [])
  .map(function (m) { return m.replace('<script src="', ''); });

var echecs = 0, reussis = 0;
function assert(cond, msg) {
  if (!cond) { echecs++; console.error('FAIL ' + msg); } else { reussis++; console.log('ok   ' + msg); }
}
function egal(obtenu, attendu, msg) {
  assert(obtenu === attendu, msg + (obtenu === attendu ? '' :
    ' (attendu ' + JSON.stringify(attendu) + ', obtenu ' + JSON.stringify(obtenu) + ')'));
}
function pause(ms) { return new Promise(function (r) { setTimeout(r, ms || 80); }); }
function txt(el) { return el ? String(el.textContent).replace(/[\u00a0\u202f\u2009]/g, ' ') : ''; }

/* Monte l'application au jour `iso`. `mutations` : { fichier: [[avant, après]] }.
   Un morceau introuvable est une erreur : une mutation qui ne mute rien ne
   prouverait rien. */
async function monter(iso, mutations) {
  var dom = new JSDOM(SOURCE_INDEX, { url: 'https://exemple.test/', runScripts: 'outside-only' });
  var w = dom.window;
  w.__AUJ_MESURES__ = iso;
  w.eval(FAUX);
  SCRIPTS.forEach(function (f) {
    var s = lire(f);
    ((mutations || {})[f] || []).forEach(function (p) {
      if (s.split(p[0]).length !== 2) throw new Error('mutation introuvable dans ' + f + ' : ' + p[0]);
      s = s.replace(p[0], function () { return p[1]; });
    });
    w.eval(s);
  });
  var F = w.__FAUX__;
  var A = { w: w, d: w.document, F: F, journal: [], iso: iso };
  F.CONTRATS.forEach(function (c) { c.famille = { id: 'f1', nom: 'Aubépine' }; });

  w.App.aujourdhui = function () { return A.iso; };
  w.App.moisCourant = function () { return { annee: +A.iso.slice(0, 4), mois: +A.iso.slice(5, 7) }; };

  function retirer(c, j) {
    for (var i = F.JOURNEES.length - 1; i >= 0; i--) {
      if (F.JOURNEES[i].contrat_id === c && F.JOURNEES[i].jour === j) return F.JOURNEES.splice(i, 1)[0];
    }
    return null;
  }
  function poser(l) {
    var avant = retirer(l.contrat_id, l.jour) || { id: 'n' + Math.random() };
    var neuf = Object.assign({}, avant, l);
    F.JOURNEES.push(neuf);
    return neuf;
  }
  w.DB.enregistrerJournee = function (l) { A.journal.push(['enregistrer', l]); return Promise.resolve(poser(l)); };
  w.DB.supprimerJournee = function (c, j) { A.journal.push(['supprimer', c, j]); retirer(c, j); return Promise.resolve(true); };
  w.DB.marquerJournees = function (c, js, t) {
    A.journal.push(['marquer', c, js.slice(), t]);
    js.forEach(function (j) { poser({ contrat_id: c, jour: j, type: t }); });
    return Promise.resolve([]);
  };
  w.DB.supprimerJournees = function (c, js) {
    A.journal.push(['supprimerN', c, js.slice()]); js.forEach(function (j) { retirer(c, j); }); return Promise.resolve(true);
  };

  /* La clôture et la réouverture, avec la règle de la base : `null` quand il
     n'y a rien à changer, un événement écrit à chaque changement de statut. */
  A.evenements = [];
  function recap(c, a, m) { return F.RECAPS.filter(function (r) { return r.contrat_id === c && r.annee === a && r.mois === m; })[0] || null; }
  A.recap = recap;
  w.DB.recloturerRecap = function (c, a, m, donnees) {
    A.journal.push(['cloturer', c, a, m]);
    if (A.clotureCassee) return Promise.reject(new Error('Failed to fetch'));
    var r = recap(c, a, m);
    if (r && r.statut === 'fige') return Promise.resolve(null);
    if (!r) { r = { id: 'r' + c + m, contrat_id: c, annee: a, mois: m, transmis_le: null, audit_note: null }; F.RECAPS.push(r); }
    r.statut = 'fige'; r.fige_le = A.iso + 'T10:00:00Z'; r.donnees = donnees;
    A.evenements.push([r.id, 'cloture', null]);
    return Promise.resolve(r);
  };
  w.DB.rouvrirRecap = function (c, a, m, motif) {
    A.journal.push(['rouvrir', c, a, m, motif]);
    if (A.reouvertureCassee) return Promise.reject(new Error('Failed to fetch'));
    var r = recap(c, a, m);
    if (!r || r.statut !== 'fige') return Promise.resolve(null);
    r.statut = 'brouillon'; r.fige_le = null; r.audit_note = motif;
    A.evenements.push([r.id, 'reouverture', motif]);
    return Promise.resolve(r);
  };
  w.DB.listEvenementsRecap = function (id) {
    return Promise.resolve(A.evenements.filter(function (e) { return e[0] === id; }).map(function (e, i) {
      return { id: 'e' + i, recap_id: id, type: e[1], motif: e[2], survenu_le: '2026-12-22T10:0' + i + ':00Z' }; }));
  };

  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  await pause(250);

  A.corps = A.d.getElementById('corps');
  A.sheet = A.d.getElementById('sheet');
  A.jour = function (j) { A.iso = j; w.App.invalider(); };
  A.aller = async function (e, p) { w.Kit.fermerFeuille(); w.App.aller(e, p || {}, true); await pause(150); };
  A.enfant = function (id, annee, mois) {
    return A.aller('enfant', { contratId: id || 'c1', annee: annee || +A.iso.slice(0, 4), mois: mois || +A.iso.slice(5, 7) });
  };
  A.caseDu = function (n) {
    return Array.prototype.filter.call(A.corps.querySelectorAll('table.cal td'), function (t) {
      return t.querySelector('.num') && txt(t.querySelector('.num')).trim() === String(n);
    })[0] || null;
  };
  A.bouton = function (zone, libelle) {
    return Array.prototype.filter.call(zone.querySelectorAll('button'), function (b) { return txt(b).trim() === libelle; })[0] || null;
  };
  A.ouverte = function () { return w.Kit.feuilleEstOuverte(); };
  A.choix = function () {
    return Array.prototype.map.call(A.sheet.querySelectorAll('.liste-choix .tx'), function (t) { return txt(t).trim(); });
  };
  A.toucher = async function (n) { var t = A.caseDu(n); if (t) t.click(); await pause(60); };
  A.choisir = async function (libelle) {
    var t = Array.prototype.filter.call(A.sheet.querySelectorAll('.liste-choix button'), function (b) {
      return txt(b.querySelector('.tx')).trim() === libelle; })[0];
    if (t) t.click(); await pause(20); return !!t;
  };
  A.enregistrer = async function () { var b = A.bouton(A.sheet, 'Enregistrer'); if (b) b.click(); await pause(200); };
  A.lignes = function (c, j) { return F.JOURNEES.filter(function (l) { return l.contrat_id === c && l.jour === j; }); };
  A.mois = async function (id) {
    var c = w.App.contratParId(id || 'c1'), m = w.App.moisCourant();
    return w.App.moisDe(await w.App.serie(c, m), m.annee, m.mois);
  };
  A.toast = function () { return txt(A.d.getElementById('toast')); };
  A.fermer = function () { dom.window.close(); };
  return A;
}


/* Une vérification qui MORD : vraie sur l'application livrée, fausse sur la
   copie où le défaut est remis. */
async function mord(iso, verif, mutations, msg) {
  var A = await monter(iso); var bon = await verif(A); A.fermer();
  var M = await monter(iso, mutations); var mauvais = await verif(M); M.fermer();
  assert(bon === true && mauvais === false, 'la mesure mord : ' + msg +
    (bon === true && mauvais === false ? '' : ' (livré ' + bon + ', défaut remis ' + mauvais + ')'));
}

async function absence31(A) {
  await A.enfant(); await A.toucher(31);
  await A.choisir('Absence de Alouette'); await A.enregistrer();
}

(async function () {
  /* ================================================================== */
  console.log('\n--- §1.2 à §1.5 : noter l’absence du 31, le 22 décembre ---');
  var A = await monter('2026-12-22');
  await A.enfant();
  var avant = (await A.mois()).resultat;
  var td = A.caseDu(31);
  egal(td.getAttribute('role'), 'button', '§1.7 : le 31, à venir, est un vrai bouton');
  egal(td.getAttribute('tabindex'), '0', '§1.7 : … atteignable au clavier');
  egal(td.getAttribute('aria-label'), 'Jeudi 31 décembre, à venir, toucher pour noter une absence', '§1.7 : … et il dit ce qu’il fait');
  assert(td.classList.contains('futur'), '§1.7 : il garde ses pointillés de jour à venir');
  td.dispatchEvent(new A.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await pause(60);
  assert(A.ouverte(), '§1.7 : la touche Entrée ouvre la feuille');
  A.w.Kit.fermerFeuille();

  await A.toucher(31);
  assert(txt(A.sheet).indexOf('Jeudi 31 décembre') !== -1 && txt(A.sheet).indexOf('Alouette — famille Aubépine') !== -1,
    '§1.2 : la feuille dit le jour, le prénom et la famille');
  egal(A.choix().join(' | '), 'Absence de Alouette', '§1.4 : elle ne propose QUE l’absence');
  assert(txt(A.sheet).indexOf('Un parent') === -1, '§1.4 : … ni choix ni phrase sur les horaires');
  egal(A.bouton(A.sheet, 'Enregistrer').disabled, true, '§1.2 : rien n’est choisi d’avance, « Enregistrer » attend');
  await A.choisir('Absence de Alouette');
  assert(/entretien/i.test(txt(A.sheet.querySelector('.detail-choix'))), '§1.2 : l’effet chiffré habituel s’affiche');
  await A.enregistrer();
  egal(A.journal.length, 1, '§1.5 : une seule écriture');
  var l = A.journal[0][1];
  egal([A.journal[0][0], l.contrat_id, l.jour, l.type].join('|'), 'enregistrer|c1|2026-12-31|absence_enfant',
    '§1.5 : … une ligne `absence_enfant`, ce contrat, ce jour');
  egal(A.lignes('c2', '2026-12-31').length, 0, '§1.5 : l’autre enfant n’est pas touché');
  assert(A.toast().indexOf('Alouette notée absente') !== -1, '§1.2 : le message habituel confirme');
  td = A.caseDu(31);
  assert(txt(td).indexOf('abs.') !== -1 && td.classList.contains('ab') && td.classList.contains('futur'),
    '§1.2 : la case dit « abs. » et garde ses pointillés');

  var apres = (await A.mois()).resultat;
  egal(apres.totalAVerserCentimes, avant.totalAVerserCentimes - 550, '§1.6 : le mois baisse d’UNE indemnité d’entretien (5,50 €)');
  egal(apres.salaireNetCentimes, avant.salaireNetCentimes, '§1.5 : le salaire est maintenu');
  await A.aller('accueil');
  var ligneAl = A.corps.querySelector('.tm-l[data-contrat="c1"]');
  assert(txt(ligneAl).indexOf(txt({ textContent: A.w.Kit.eur(apres.totalAVerserCentimes) })) !== -1, '§1.6 : la ligne d’Alouette en bas de « Mes enfants » suit');
  assert(txt(A.corps.querySelector('.cart3 .etg3')).indexOf(txt({ textContent: A.w.Kit.eur(apres.totalAVerserCentimes) })) !== -1,
    '§1.6 : le montant de sa carte aussi');
  var autre = (await A.mois('c2')).resultat.totalAVerserCentimes;
  egal(+A.corps.querySelector('.totmois').getAttribute('data-total-centimes'), apres.totalAVerserCentimes + autre,
    '§1.6 : le total du mois baisse d’autant, au centime');

  console.log('\n--- §1.2 : revenir en arrière ---');
  A.journal.length = 0;
  await A.enfant(); await A.toucher(31);
  egal(A.choix().join(' | '), 'Absence de Alouette | Finalement, rien de particulier ce jour-là', '§1.4 : absence notée — le retour est proposé, rien d’autre');
  egal(A.sheet.querySelector('.liste-choix [aria-checked="true"] .tx').textContent, 'Absence de Alouette', '§1.2 : l’absence est cochée à l’ouverture');
  await A.choisir('Finalement, rien de particulier ce jour-là'); await A.enregistrer();
  egal(JSON.stringify(A.journal), '[["supprimer","c1","2026-12-31"]]', '§1.5 : le retour SUPPRIME la ligne, sans écrire « présence »');
  egal((await A.mois()).resultat.totalAVerserCentimes, avant.totalAVerserCentimes, '§1.2 : le total revient');

  /* Une note déjà présente survit, à l'aller comme au retour. */
  A.F.JOURNEES.push({ id: 'n30', contrat_id: 'c1', jour: '2026-12-30', type: 'absence_enfant', commentaire: 'NOTE FICTIVE' });
  A.w.App.invalider(); A.journal.length = 0;
  await A.enfant(); await A.toucher(30);
  egal(A.choix().length, 2, '§1.4 : une absence annotée garde la liste réduite');
  await A.choisir('Finalement, rien de particulier ce jour-là'); await A.enregistrer();
  egal((A.lignes('c1', '2026-12-30')[0] || {}).commentaire, 'NOTE FICTIVE', '§1.5 : la note déjà présente est conservée');
  A.F.JOURNEES.splice(A.F.JOURNEES.indexOf(A.lignes('c1', '2026-12-30')[0]), 1);
  A.fermer();

  /* ================================================================== */
  console.log('\n--- §1.5 : d’avance ou après coup, le même résultat du moteur ---');
  async function resultatAu31(jourDeSaisie) {
    var B = await monter(jourDeSaisie);
    await absence31(B);
    var ecrite = Object.assign({}, B.journal[0][1]);
    B.jour('2026-12-31');
    var r = JSON.stringify((await B.mois()).resultat);
    B.fermer();
    return { ligne: JSON.stringify(ecrite), resultat: r };
  }
  var davance = await resultatAu31('2026-12-22'), apresCoup = await resultatAu31('2026-12-31');
  egal(davance.ligne, apresCoup.ligne, '§1.5 : la ligne écrite est la même, colonne pour colonne');
  assert(davance.resultat === apresCoup.resultat && /"totalAVerserCentimes":\d+/.test(davance.resultat),
    '§1.5 : tout le résultat du mois est identique, au centime et à la minute');

  /* ================================================================== */
  console.log('\n--- §1.3 : les jours qui restent bloqués, ou gardent leur comportement ---');
  A = await monter('2026-12-22');
  async function muet(n) { await A.toucher(n); var o = A.ouverte(); A.w.Kit.fermerFeuille(); return !o && A.caseDu(n).getAttribute('role') !== 'button'; }
  A.jour('2026-12-01'); await A.enfant(); await A.toucher(31);
  assert(A.ouverte(), '§1.3 : le 1er décembre aussi, le 31 s’ouvre — plus de seuil au 25');
  A.jour('2026-12-22'); await A.enfant();
  assert(await muet(25), '§1.3 : le 25, férié, reste inerte');
  assert(await muet(26), '§1.3 : le samedi 26 reste inerte');
  await A.enfant('c1', 2027, 1);
  assert(await muet(5), '§1.3 : un jour de janvier reste bloqué');
  var c1 = A.w.App.contratParId('c1'), av1 = A.F.AVENANTS[0];
  av1.jours_planning = [1, 2, 3, 5]; A.w.App.invalider(); await A.enfant();
  assert(await muet(31), '§1.3 : un jeudi hors du planning en vigueur reste inerte');
  av1.jours_planning = [1, 2, 3, 4, 5];
  c1.date_fin = '2026-12-29'; A.w.App.invalider(); await A.enfant();
  assert(await muet(31), '§1.3 : après la fin du contrat, inerte');
  await A.toucher(29); assert(A.ouverte(), '§1.3 : … et le dernier jour du contrat s’ouvre');
  c1.date_fin = null;
  c1.archive = true; A.w.App.invalider(); await A.enfant();
  assert(await muet(31), '§1.3 : contrat rangé, inerte');
  c1.archive = false;

  A.w.App.invalider(); A.jour('2026-08-21'); await A.enfant('c2');
  await A.toucher(24);
  assert(A.ouverte() && /familiarisation/i.test(txt(A.sheet)) && txt(A.sheet).indexOf('Absence de') === -1,
    '§1.3 : un jour à venir en familiarisation garde sa propre feuille, sans l’absence');
  A.jour('2026-12-22');

  A.F.JOURNEES.push({ id: 'cg', contrat_id: 'c1', jour: '2026-12-30', type: 'conge_maria' },
    { id: 'nt', contrat_id: 'c1', jour: '2026-12-29', type: 'presence', commentaire: 'NOTE FICTIVE' });
  A.w.App.invalider(); await A.enfant(); await A.toucher(30);
  assert(txt(A.sheet).indexOf('Congé posé sur ce jour') !== -1, '§1.3 : un congé de Maria à venir s’ouvre comme avant');
  await A.enfant(); await A.toucher(29);
  assert(A.choix().indexOf('Un parent est venu en retard') !== -1 && A.choix().indexOf('Autre cas…') === -1
    && txt(A.sheet).indexOf('Autre cas…') !== -1,
    '§1.3 : une journée à venir qui porte une autre saisie garde sa feuille complète');
  A.F.JOURNEES.splice(-2, 2);

  /* Mois en cours clôturé : réponse d'Adrien du 22 décembre, « ne rien ouvrir ». */
  var clos = { id: 'r12', contrat_id: 'c1', annee: 2026, mois: 12, statut: 'fige', fige_le: '2026-12-28T10:00:00Z',
    transmis_le: null, audit_note: null, donnees: A.F.RECAPS[0].donnees };
  A.F.RECAPS.push(clos); A.jour('2026-12-28'); await A.enfant();
  assert(await muet(31), '§1.3 : mois en cours clôturé — un jour ordinaire à venir ne réagit pas (décision du 22 décembre)');
  await A.toucher(22);
  assert(txt(A.sheet).indexOf('Ce mois est clôturé') !== -1, '§1.3 : … un jour passé propose toujours de rouvrir');
  A.F.JOURNEES.push({ id: 'ab', contrat_id: 'c1', jour: '2026-12-31', type: 'absence_enfant' });
  A.w.App.invalider(); await A.enfant(); await A.toucher(31);
  assert(txt(A.sheet).indexOf('Ce mois est clôturé') !== -1, '§1.3 : … un jour à venir déjà noté absent aussi, comme avant');
  A.fermer();

  /* ================================================================== */
  console.log('\n--- §1.8 : plusieurs jours d’un coup ---');
  A = await monter('2026-12-22');
  async function selection(jours) {
    A.w.Kit.fermerFeuille(); await A.enfant();
    A.d.querySelector('#barre button[aria-label="Marquer plusieurs jours"]').click(); await pause(60);
    for (var i = 0; i < jours.length; i++) await A.toucher(jours[i]);
  }
  await selection([29, 30, 31]);
  egal(A.caseDu(31).getAttribute('aria-checked'), 'true', '§1.8 : un jour à venir se coche');
  assert(A.caseDu(31).classList.contains('sel'), '§1.8 : … et la case porte le cadre de sélection');
  assert(A.caseDu(25).getAttribute('role') !== 'checkbox' && A.caseDu(26).getAttribute('role') !== 'checkbox',
    '§1.8 : un jour bloqué ne se coche pas');
  assert(/16,50/.test(txt(A.corps.querySelector('.sb-ef'))), '§1.8 : l’effet chiffré compte les trois jours (16,50 €)');
  A.bouton(A.corps, 'Valider').click(); await pause(200);
  egal(JSON.stringify(A.journal), '[["marquer","c1",["2026-12-29","2026-12-30","2026-12-31"],"absence_enfant"]]',
    '§1.8 : un seul appel à `marquerJournees`, ces trois jours, ce contrat');
  egal([29, 30, 31].map(function (n) { return A.caseDu(n).classList.contains('ab'); }).join(), 'true,true,true', '§1.8 : les trois cases disent « abs. »');
  A.journal.length = 0;
  await selection([29, 30, 31]); A.bouton(A.corps, 'Présence').click(); await pause(30);
  A.bouton(A.corps, 'Valider').click(); await pause(200);
  egal(JSON.stringify(A.journal), '[["supprimerN","c1",["2026-12-29","2026-12-30","2026-12-31"]]]', '§1.8 : « Présence » les défait, en supprimant les lignes');
  A.journal.length = 0;
  await selection([21, 31]); A.bouton(A.corps, 'Valider').click(); await pause(200);
  egal(A.journal.length === 1 && A.journal[0][2].join(), '2026-12-21,2026-12-31', '§1.8 : un jour passé et un jour à venir partent ensemble');
  A.fermer();

  /* ================================================================== */
  console.log('\n--- §1.6 et §1.9 : le récap, avant et après une absence notée ---');
  A = await monter('2026-12-25');
  var R = A.w.UiRecap;
  async function ctx() {
    var c = A.w.App.contratParId('c1');
    return { contrat: c, entree: await A.mois(), journees: await A.w.App.journees('c1', 2026, 12), annee: 2026, mois: 12,
      aujourdhui: A.iso, nomEmettrice: null, envois: A.F.ENVOIS.slice() };
  }
  async function envoyer(quand) {
    A.w.navigator.canShare = function () { return true; };
    A.w.navigator.share = function () { return Promise.resolve(); };
    await A.aller('document', { contratId: 'c1', annee: 2026, mois: 12 });
    A.bouton(A.corps.querySelector('.rc-bloc'), 'Envoyer aux parents').click(); await pause(200);
    var e = A.F.ENVOIS[A.F.ENVOIS.length - 1];
    if (e) e.envoye_le = quand;
    A.w.App.invalider();
  }
  A.w.HTMLCanvasElement.prototype.getContext = function () {
    var g = { measureText: function (t) { return { width: String(t).length * 6 }; } };
    ['fillRect', 'beginPath', 'rect', 'roundRect', 'fill', 'stroke', 'moveTo', 'lineTo', 'scale', 'fillText'].forEach(function (k) { g[k] = function () {}; });
    return g;
  };
  A.w.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new A.w.Blob(['x'], { type: 'image/png' })); };
  async function ligneCarte() { await A.aller('accueil'); return A.corps.querySelector('.cart3 .etg-rc'); }

  var M0 = R.modele(await ctx());
  egal(M0.joursAVenir.length, 4, '§1.6 : (décor) le 25, quatre journées restent');
  await envoyer('2026-12-25T17:00:00.000Z');
  egal(A.F.ENVOIS.length, 1, '§1.9 : le premier envoi est noté');
  var premier = JSON.stringify(A.F.ENVOIS[0]);
  A.jour('2026-12-27');
  var carteAvant = txt(await ligneCarte()), alertesAvant = A.corps.querySelectorAll('.card.warn').length;
  await absence31(A);
  var carteApres = txt(await ligneCarte());
  egal(carteApres, carteAvant, '§1.9 : une absence notée après un envoi ne change pas un mot de la carte');
  egal(A.corps.querySelectorAll('.card.warn').length, alertesAvant, '§1.9 : … ni alerte de plus');
  assert(!/récap|renvoy/i.test(A.toast()), '§1.9 : … ni relance dans le message');

  await A.aller('preparer', { contratId: 'c1', annee: 2026, mois: 12 });
  assert(txt(A.corps.querySelector('.rc-j[data-jour="2026-12-31"]')).indexOf('Alouette absente · pas d’entretien') !== -1,
    '§1.6 : « Préparer le récap » montre la journée absente');
  A.bouton(A.corps.querySelector('.rc-j[data-jour="2026-12-31"]'), 'Modifier').click(); await pause(200);
  assert(A.choix().indexOf('J’ai libéré plus tôt') !== -1, '§1.4 : depuis « Préparer le récap », la feuille reste complète');
  var M1 = R.modele(await ctx());
  egal(M1.joursAVenir.join(), '2026-12-28,2026-12-29,2026-12-30', '§1.6 : l’image ne compte plus le 31 dans les journées à venir');
  egal(parseInt(M1.lignes[0].valeur, 10), parseInt(M0.lignes[0].valeur, 10) - 1, '§1.6 : … ni dans les jours de présence');
  egal(M1.libelleEtat, 'Prévisionnel', '§1.9 : refaite, l’image reste « Prévisionnel »');
  function n(M, cle) { return M.lignes.filter(function (x) { return x.cle === cle; })[0].n; }
  egal(n(M1, 'total'), n(M0, 'total') - 550, '§1.9 : … avec le nouveau total');

  await A.aller('document', { contratId: 'c1', annee: 2026, mois: 12 });
  A.bouton(A.corps, 'Clôturer le mois').click(); await pause(150);
  assert(txt(A.sheet).indexOf('3 journées sont encore à venir') !== -1, '§1.6 : l’avertissement de clôture ne la compte plus (3 journées)');
  A.w.Kit.fermerFeuille();

  await envoyer('2026-12-27T17:00:00.000Z');
  egal(A.F.ENVOIS.map(function (e) { return e.nature; }).join(), 'previsionnel,previsionnel', '§1.9 : le second envoi est un prévisionnel de plus');
  egal(JSON.stringify(A.F.ENVOIS[0]), premier, '§1.9 : le premier est intact');

  /* Le définitif : une absence de plus après le second envoi. */
  async function definitif(envois) {
    var c = await ctx();
    c.entree = Object.assign({}, c.entree, { fige: true, recap: { statut: 'fige', fige_le: '2026-12-31T18:00:00.000Z' } });
    c.envois = envois; return R.modele(c);
  }
  A.jour('2026-12-31');
  var D1 = await definitif([A.F.ENVOIS[0]]);
  egal(D1.lignes[0].sous, 'Alouette absente le jeudi 31', '§1.6 : l’image définitive nomme la journée');
  assert(/^au lieu de /.test(D1.lignes.filter(function (x) { return x.cle === 'total'; })[0].ancien || ''), '§1.6 : … et affiche « au lieu de »');
  var D2 = await definitif(A.F.ENVOIS.slice());
  egal(D2.libelleEtat, 'Définitif', '§1.9 : comparé au SECOND envoi, rien n’a changé');
  egal(D2.reference && D2.reference.envoi.envoye_le, '2026-12-27T17:00:00.000Z', '§1.9 : … c’est bien lui la référence');
  A.fermer();

  /* Le trou du §1.9 : l'absence de la dernière journée, notée la veille. */
  console.log('\n--- §1.9 : la carte garde « Voir » jusqu’au dernier jour de garde ---');
  async function carteLe30(B) {
    B.F.ENVOIS.push({ id: 'p25', contrat_id: 'c1', annee: 2026, mois: 12, nature: 'previsionnel', envoye_le: '2026-12-25T17:00:00.000Z', donnees: {} });
    B.w.App.invalider(); await absence31(B); await B.aller('accueil');
    var b = B.corps.querySelector('.cart3 .etg-rc button'); return b ? txt(b) : null;
  }
  A = await monter('2026-12-30');
  egal(await carteLe30(A), 'Voir', '§1.9 : le 30, absence du 31 notée — « Voir », pas « Confirmer »');
  assert(A.w.Kit.joursTravaillesRestants(A.w.App.contratParId('c1'), [1, 2, 3, 4, 5], 2026, 12, '2026-12-30',
    await A.w.App.journees('c1', 2026, 12)) === 0, '§1.9 : le décompte des journées restantes, lui, ne change pas');
  A.corps.querySelector('.cart3 .etg-rc button').click(); await pause(150);
  A.bouton(A.corps, 'Voir l’image à envoyer').click(); await pause(200);
  assert(!!A.bouton(A.corps, 'Envoyer aux parents'), '§1.9 : « Voir » mène bien à l’image, prête à renvoyer');
  A.jour('2026-12-31'); await A.aller('accueil');
  egal(txt(A.corps.querySelector('.cart3 .etg-rc button')), 'Confirmer', '§1.9 : le 31, dernier jour de garde — « Confirmer »');
  assert(txt(A.corps.querySelector('.cart3 .etg2')).indexOf('Aujourd’hui : absente') !== -1 && !!A.bouton(A.corps.querySelector('.cart3 .etg2'), 'Corriger'),
    '§1.5 : le jour venu, la carte dit « Aujourd’hui : absente », avec « Corriger »');
  /* Un congé de Maria garde le comportement du lot 33. */
  A.jour('2026-12-30'); A.lignes('c1', '2026-12-31')[0].type = 'conge_maria'; A.w.App.invalider(); await A.aller('accueil');
  egal(txt(A.corps.querySelector('.cart3 .etg-rc button')), 'Confirmer', '§1.9 : un congé de Maria le 31 garde le comportement du lot 33');
  A.fermer();

  /* ================================================================== */
  console.log('\n--- les mesures mordent ---');
  async function ouvre(B, n, y, m) { await B.enfant('c1', y, m); await B.toucher(n); return B.ouverte(); }
  await mord('2026-12-22', function (B) { return ouvre(B, 31); },
    { 'js/ui-enfant.js': [['touchable = touchable && jourAVenirOuvrable(d);', 'touchable = false;']] }, 'le gel du lot 7 remis');
  await mord('2026-12-22', async function (B) { return !(await ouvre(B, 5, 2027, 1)); },
    { 'js/ui-enfant.js': [['d.slice(0, 7) === auj.slice(0, 7) &&\n      !!vue.entree', '!!vue.entree']] }, 'le mois suivant ouvert');
  await mord('2026-12-28', async function (B) {
    B.F.RECAPS.push(clos); B.w.App.invalider(); return !(await ouvre(B, 31)); },
    { 'js/ui-enfant.js': [['!!vue.entree && !vue.lectureSeule &&', '!!vue.entree &&']] }, 'un mois clôturé ouvert à l’avenir');
  await mord('2026-12-22', async function (B) { await ouvre(B, 31); return B.choix().length === 1; },
    { 'js/ui-enfant.js': [['var reduite = !complete && d > vue.aujourdhui &&', 'var reduite = false &&']] }, 'la feuille complète sur un jour à venir');
  await mord('2026-12-25', async function (B) {
    await B.w.UiEnfant.modifierJourAVenir(B.w.App.contratParId('c1'), '2026-12-31'); return B.choix().length > 1; },
    { 'js/ui-enfant.js': [['ouvrirJour(jour, true);', 'ouvrirJour(jour);']] }, '« Préparer le récap » réduit à l’absence');
  await mord('2026-12-30', async function (B) { return (await carteLe30(B)) === 'Voir'; },
    { 'js/ui-accueil.js': [['f.restants + f.absencesAVenir', 'f.restants']] }, 'la carte qui passe à « Confirmer » trop tôt');
  await mord('2026-12-22', async function (B) {
    await absence31(B); await B.toucher(31); await B.choisir('Finalement, rien de particulier ce jour-là'); await B.enregistrer();
    return B.lignes('c1', '2026-12-31').length === 0; },
    { 'js/ui-enfant.js': [["if (type === 'absence_enfant') {\n              poser('retour'", "if (false) {\n              poser('retour'"]] }, 'le retour à la normale retiré');

  /* ================================================================== */
  console.log('\n--- §2 : « Annuler », depuis le document du mois ---');
  /* Le décor porte des mois en retard ; on travaille sur novembre. */
  function annuler(B) { return B.d.querySelector('#toast.on .tact'); }
  function rouvertures(B) { return JSON.stringify(B.journal.filter(function (x) { return x[0] === 'rouvrir'; })); }
  var ATTENDU_C1 = '[["rouvrir","c1",2026,11,"Clôture annulée"]]';
  async function cloturerDocument(B, cid) {
    await B.aller('document', { contratId: cid || 'c1', annee: 2026, mois: 11 });
    B.bouton(B.corps, 'Clôturer le mois').click(); await pause(100);
    B.bouton(B.sheet, 'Oui, clôturer le mois').click(); await pause(200);
  }
  A = await monter('2026-12-22');
  var delais = [], vraiMinuteur = A.w.setTimeout;
  A.w.setTimeout = function (f, ms) { delais.push(ms); return vraiMinuteur.apply(A.w, arguments); };
  await cloturerDocument(A);
  egal(A.recap('c1', 2026, 11).statut, 'fige', '§2.1 : (décor) novembre est clôturé');
  assert(A.toast().indexOf('Mois de Alouette clôturé') === 0 && !!annuler(A), '§2.1 : « Mois de Alouette clôturé », avec « Annuler »');
  assert(delais.indexOf(8000) !== -1, '§2.1 : le message reste 8 secondes');
  A.w.setTimeout = vraiMinuteur;
  var bt = annuler(A); bt.click(); bt.click(); await pause(250);
  egal(rouvertures(A), ATTENDU_C1, '§2.3 : UN appel à `rouvrirRecap`, bon contrat, bon mois, motif « Clôture annulée » (même en double appui)');
  egal(A.toast(), 'Clôture annulée. Novembre est de nouveau ouvert.', '§2.1 : le message, mot pour mot');
  assert(!annuler(A), '§2.1 : … sans bouton');
  assert(!A.ouverte(), '§2.1 : ni confirmation ni motif demandés');
  assert(!!A.bouton(A.corps, 'Clôturer le mois') || !!A.bouton(A.corps, 'Reclôturer novembre'), '§2.2 : l’écran s’est rafraîchi, le mois est ouvert');
  assert(txt(A.corps).indexOf('à clôturer à nouveau') !== -1, '§2.3 : il prend l’état « rouvert » existant');
  egal(A.evenements.map(function (e) { return e[1] + ':' + e[2]; }).join(' | '), 'cloture:null | reouverture:Clôture annulée', '§2.3 : l’historique garde les deux événements');
  egal(A.F.ENVOIS.length + '|' + A.recap('c1', 2026, 11).transmis_le, '0|null', '§2.3 : rien dans `recap_envoi`, `transmis_le` ne bouge pas');

  /* « Reclôturer » hérite du bouton. */
  A.journal.length = 0;
  (A.bouton(A.corps, 'Reclôturer novembre') || A.bouton(A.corps, 'Clôturer le mois')).click(); await pause(100);
  A.bouton(A.sheet, 'Oui, clôturer le mois').click(); await pause(200);
  assert(!!annuler(A), '§2.2 : « Reclôturer » porte aussi « Annuler »');

  /* Maria a changé d'écran, pour le document d'un AUTRE enfant. */
  await A.aller('document', { contratId: 'c2', annee: 2026, mois: 10 });
  annuler(A).click(); await pause(250);
  egal(rouvertures(A), ATTENDU_C1, '§2.3 : écran changé entre-temps — c’est toujours novembre d’Alouette qui est rouvert');
  assert(txt(A.d.getElementById('barre')).indexOf('Aigrette') !== -1, '§2.2 : … et Maria reste où elle est');

  console.log('\n--- §2.4 : les cas particuliers ---');
  await cloturerDocument(A);
  A.recap('c1', 2026, 11).statut = 'brouillon'; annuler(A).click(); await pause(250);
  egal(A.toast(), 'Ce mois était déjà rouvert.', '§2.4 : déjà rouvert ailleurs — on le dit');
  assert(!!A.bouton(A.corps, 'Clôturer le mois') || !!A.bouton(A.corps, 'Reclôturer novembre'), '§2.4 : … et l’écran se rafraîchit');
  await cloturerDocument(A);
  A.reouvertureCassee = true; annuler(A).click(); await pause(250); A.reouvertureCassee = false;
  egal(A.toast(), 'Annulation impossible : ' + txt({ textContent: A.w.Kit.messageErreur(new Error('Failed to fetch')) }) + ' Le mois reste clôturé.',
    '§2.4 : l’annulation échoue — la raison, et ce qui reste vrai');
  egal(A.recap('c1', 2026, 11).statut, 'fige', '§2.4 : … le mois est bien resté clôturé');
  await A.aller('document', { contratId: 'c2', annee: 2026, mois: 11 });
  A.bouton(A.corps, 'Clôturer le mois').click(); await pause(100);
  A.F.RECAPS.push({ id: 'rx', contrat_id: 'c2', annee: 2026, mois: 11, statut: 'fige', donnees: {}, transmis_le: null });
  A.bouton(A.sheet, 'Oui, clôturer le mois').click(); await pause(200);
  assert(A.toast().indexOf('Ce mois était déjà clôturé') === 0 && !annuler(A), '§2.4 : déjà clôturé ailleurs — message actuel, sans « Annuler »');
  A.F.RECAPS.splice(A.F.RECAPS.length - 1, 1); A.w.App.invalider();
  A.clotureCassee = true; await cloturerDocument(A, 'c2'); A.clotureCassee = false;
  assert(A.toast().indexOf('Clôture impossible') === 0 && !annuler(A), '§2.4 : la clôture échoue — message d’erreur, sans « Annuler »');
  A.fermer();

  /* « Oui, clôturer le mois » (lot 33) : la demande de clôture ne se rejoue pas. */
  async function parConfirmer(B) {
    B.F.ENVOIS.push({ id: 'p', contrat_id: 'c1', annee: 2026, mois: 11, nature: 'previsionnel', envoye_le: '2026-11-25T17:00:00.000Z',
      donnees: { lignes: [], jours: B.w.UiRecap.etatsDesJours({ contrat: B.w.App.contratParId('c1'), journees: {}, annee: 2026, mois: 11,
        entree: B.w.App.moisDe(await B.w.App.serie(B.w.App.contratParId('c1'), { annee: 2026, mois: 11 }), 2026, 11) }), joursAVenir: [] } });
    B.w.App.invalider();
    await B.aller('confirmer', { contratId: 'c1', annee: 2026, mois: 11 });
    B.bouton(B.corps, 'Oui, clôturer le mois').click(); await pause(250);
    B.bouton(B.sheet, 'Oui, clôturer le mois').click(); await pause(250);
    if (!annuler(B)) return null;
    annuler(B).click(); await pause(300);
    return B.recap('c1', 2026, 11).statut === 'brouillon' && !B.ouverte();
  }
  A = await monter('2026-12-22');
  egal(await parConfirmer(A), true, '§2.2 : par « Oui, clôturer le mois », « Annuler » rouvre et la feuille de clôture ne resurgit pas');
  A.fermer();

  /* ================================================================== */
  console.log('\n--- §2.2 : la fin de mois guidée ---');
  async function guidee(B) {
    var l = [['c1', 11], ['c2', 11], ['c1', 10]].map(function (x) {
      return { contrat: B.w.App.contratParId(x[0]), annee: 2026, mois: x[1], echu: true }; });
    await B.aller('finDeMois', { liste: l });
  }
  async function clo(B) { B.bouton(B.corps, 'Clôturer et continuer').click(); await pause(250); }
  function etape(B) { var t = B.corps.querySelector('.etape-tt .tt'); return t ? txt(t) : ''; }
  A = await monter('2026-12-22');
  await guidee(A); await clo(A);
  egal(etape(A), 'Novembre 2026 — Aigrette', '§2.2 : (décor) la clôture passe à l’enfant suivant');
  assert(A.toast().indexOf('est clôturé pour Alouette') !== -1 && !!annuler(A), '§2.2 : le message porte « Annuler »');
  annuler(A).click(); await pause(300);
  egal(rouvertures(A), ATTENDU_C1, '§2.2 : le mois rouvert est celui qui vient d’être clôturé, pas celui affiché');
  egal(etape(A), 'Novembre 2026 — Alouette', '§2.2 : retour à l’étape du mois annulé');
  assert(!!A.bouton(A.corps, 'Clôturer et continuer'), '§2.2 : … sur des données relues, à clôturer de nouveau');
  egal(A.corps.querySelectorAll('.etapes .fait').length, 0, '§2.2 : … l’étape n’est plus cochée');
  await clo(A); await clo(A);
  egal(etape(A), 'Octobre 2026 — Alouette', '§2.2 : (décor) deux clôtures à la suite');
  A.journal.length = 0; annuler(A).click(); await pause(300);
  egal(rouvertures(A), '[["rouvrir","c2",2026,11,"Clôture annulée"]]', '§2.2 : seule la dernière s’annule');
  /* Passer l'étape pendant que le message est là, puis annuler. */
  await clo(A);
  A.bouton(A.corps, 'Passer pour l’instant').click(); await pause(150);
  egal(etape(A), '2 mois clôturés sur 3', '§2.2 : (décor) le bilan avant l’annulation');
  annuler(A).click(); await pause(300);
  egal(etape(A), 'Novembre 2026 — Aigrette', '§2.2 : depuis le bilan, « Annuler » ramène à l’étape');
  A.bouton(A.corps, 'Passer pour l’instant').click(); await pause(150);
  A.bouton(A.corps, 'Passer pour l’instant').click(); await pause(150);
  egal(etape(A), '1 mois clôturé sur 3', '§2.2 : le bilan reste juste');
  assert(txt(A.corps).indexOf('Vous avez passé le mois de Aigrette et Alouette.') !== -1, '§2.2 : … et chaque étape passée n’y figure qu’une fois');
  A.fermer();

  /* Parcours quitté. */
  A = await monter('2026-12-22');
  await guidee(A); await clo(A);
  A.bouton(A.corps, 'Arrêter ici').click(); await pause(250);
  annuler(A).click(); await pause(300);
  egal(A.recap('c1', 2026, 11).statut, 'brouillon', '§2.2 : parcours quitté — le mois est rouvert');
  egal(txt(A.d.querySelector('#barre h1')), 'Mes enfants', '§2.2 : … Maria reste sur l’accueil');
  egal(A.toast(), 'Clôture annulée. Novembre est de nouveau ouvert.', '§2.2 : … sans erreur');
  /* Quitter PENDANT la clôture : l'étape ne s'écrit pas sur l'autre écran. */
  await guidee(A); A.bouton(A.corps, 'Clôturer et continuer').click(); A.w.App.aller('menu', {}, true); await pause(400);
  assert(A.recap('c1', 2026, 11).statut === 'fige' && !etape(A) && A.toast().indexOf('n’a pas été clôturé') === -1,
    '§2.2 : écran quitté pendant la clôture — il n’est pas recouvert, et rien ne dit que la clôture a échoué');
  A.reouvertureCassee = false; A.clotureCassee = true;
  await guidee(A); A.bouton(A.corps, 'Passer pour l’instant').click(); await pause(150); await clo(A);
  assert(A.toast().indexOf('n’a pas été clôturé') !== -1 && !annuler(A), '§2.4 : clôture en échec dans le parcours — sans « Annuler »');
  A.fermer();

  console.log('\n--- §2 : les mesures mordent ---');
  await mord('2026-12-22', async function (B) { return (await parConfirmer(B)) === true; },
    { 'js/ui-document.js': [['delete ctx.params.cloturer;', '']] }, 'la feuille de clôture qui resurgit après « Annuler »');
  await mord('2026-12-22', async function (B) {
    await cloturerDocument(B); await B.aller('document', { contratId: 'c2', annee: 2026, mois: 10 });
    annuler(B).click(); await pause(250); return rouvertures(B) === ATTENDU_C1; },
    { 'js/ui-document.js': [['global.UiReouverture.actionAnnulerCloture(cible)',
      "{ libelle: 'Annuler', onclick: function () { global.UiReouverture.actionAnnulerCloture({ contrat: vue.contrat, annee: vue.annee, mois: vue.mois }).onclick(); } }"]] },
    'le mois relu à l’appui au lieu d’être capturé');
  await mord('2026-12-22', async function (B) {
    await guidee(B); await clo(B); annuler(B).click(); await pause(300); return etape(B) === 'Novembre 2026 — Alouette'; },
    { 'js/ui-accueil.js': [['reculerParcours(p, rang);', '']] }, 'le parcours qui ne revient pas à l’étape');
  await mord('2026-12-22', async function (B) {
    await cloturerDocument(B); var b = annuler(B); b.click(); b.click(); await pause(250); return rouvertures(B) === ATTENDU_C1; },
    { 'js/ui-reouverture.js': [['if (fait) return;', '']] }, 'le double appui');

  /* ================================================================== */
  /* CORRECTIF — « Finalement, rien de particulier » sur une journée qui ne
     porte QU'UNE déclaration d'horaire, sans note. Le geste fermait la feuille
     sans rien écrire : la ligne est de type `presence`, et l'écran en
     concluait qu'il n'y avait rien à défaire. */
  console.log('\n--- Correctif : retirer une déclaration d’horaire ---');
  var DECLARATIONS = [
    ['un retard', { ecart_evenement: 'retard_parent', ecart_minutes: 30, ecart_heure_reelle: '18:30', ecart_impute_sur: null, entretien_du: true }],
    ['un départ anticipé', { ecart_evenement: 'liberation_anticipee', ecart_minutes: -60, ecart_heure_reelle: '17:00', ecart_impute_sur: 'recuperation', entretien_du: true }],
    ['une arrivée plus tardive', { ecart_evenement: 'arrivee_decalee', ecart_minutes: -60, ecart_heure_reelle: '09:30', ecart_impute_sur: 'recuperation', entretien_du: true }],
    ['un départ anticipé sans entretien', { ecart_evenement: 'liberation_anticipee', ecart_minutes: -60, ecart_heure_reelle: '17:00', ecart_impute_sur: 'recuperation', entretien_du: false }]
  ];
  async function retirerDeclaration(B, champs) {
    for (var i = B.F.JOURNEES.length - 1; i >= 0; i--) {
      if (B.F.JOURNEES[i].contrat_id === 'c1' && B.F.JOURNEES[i].jour === '2026-12-22') B.F.JOURNEES.splice(i, 1);
    }
    B.jour(B.iso); await B.enfant();
    var ordinaire = JSON.stringify((await B.mois()).resultat);
    B.F.JOURNEES.push(Object.assign({ id: 'decl', contrat_id: 'c1', jour: '2026-12-22', type: 'presence' }, champs));
    B.jour(B.iso); await B.enfant();
    var declare = JSON.stringify((await B.mois()).resultat);
    await B.toucher(22);
    await B.choisir('Finalement, rien de particulier ce jour-là'); await B.enregistrer();
    return B.lignes('c1', '2026-12-22').length === 0 && declare !== ordinaire &&
      JSON.stringify((await B.mois()).resultat) === ordinaire;
  }
  for (var n = 0; n < DECLARATIONS.length; n++) {
    var R = await monter('2026-12-30');
    assert(await retirerDeclaration(R, DECLARATIONS[n][1]), DECLARATIONS[n][0] + ' : la ligne part, le mois retrouve ses chiffres');
    var an = R.bouton(R.d.getElementById('toast'), 'Annuler');
    assert(!!an, DECLARATIONS[n][0] + ' : le message confirme et propose « Annuler »');
    if (an) { an.click(); await pause(250); }
    var rendue = R.lignes('c1', '2026-12-22')[0] || {};
    assert(Object.keys(DECLARATIONS[n][1]).every(function (k) { return rendue[k] === DECLARATIONS[n][1][k]; }),
      DECLARATIONS[n][0] + ' : « Annuler » rend la déclaration entière');
    await R.toucher(23);
    egal(R.choix().length, 7, DECLARATIONS[n][0] + ' : une autre journée s’ouvre ensuite, en entier');
    R.fermer();
  }
  await mord('2026-12-30', function (B) { return retirerDeclaration(B, DECLARATIONS[1][1]); },
    { 'js/ui-enfant.js': [["if (!(vue.journees || {})[d]) { Kit.fermerFeuille(); return; }",
      "if (Kit.typeDuJour(vue.journees, d) === 'presence') { Kit.fermerFeuille(); return; }"]] },
    'la déclaration d’horaire qui ne se retire pas');

  console.log('\n' + reussis + ' réussi(s), ' + echecs + ' échec(s)');
  if (echecs) { console.log('lot 34 : ÉCHEC'); process.exit(1); }
  console.log('lot 34 : tout est vert');
  process.exit(0);
})().catch(function (e) { console.error(e); process.exit(1); });
