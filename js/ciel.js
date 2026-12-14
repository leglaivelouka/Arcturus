"use strict";
/* Carte du ciel : étoiles, Soleil, noms, grille, atmosphère, paysage, mode nuit, heure modifiable. */
(function () {
  const RAD = Math.PI / 180;
  const DEUX_PI = Math.PI * 2;
  const CLE_POSITION = "arcturus.position";
  const CLE_REGLAGES = "arcturus.reglages";
  const POSITION_DEFAUT = { nom: "Paris", lat: 48.8566, lon: 2.3522 };
  const FOV_MIN = 0.004; // champ minimal : ~15 secondes d'arc, Mars devient un disque plein écran
  const FOV_MAX = 130;
  const REGLAGES_DEFAUT = {
    paysage: true, constellations: true, atmosphere: true, voieLactee: true, nuit: false, noms: true, lignes: false, grilleEquatoriale: false, ecliptique: false, galaxies: true, nebuleuses: true, amas: true, photos: true, magLimite: 6.5,
  };

  /* Étoiles de démonstration, utilisées seulement si data/etoiles.json est absent : [RA en heures, Dec, mag, B-V]. */
  const ETOILES_DEMO = [
    [6.752, -16.716, -1.46, 0.0], [6.399, -52.696, -0.74, 0.15], [14.261, 19.182, -0.05, 1.23],
    [18.616, 38.784, 0.03, 0.0], [5.278, 45.998, 0.08, 0.8], [5.242, -8.202, 0.13, -0.03],
    [7.655, 5.225, 0.34, 0.42], [5.919, 7.407, 0.42, 1.85], [19.846, 8.868, 0.76, 0.22],
    [4.599, 16.509, 0.85, 1.54], [16.49, -26.432, 1.09, 1.83], [13.42, -11.161, 0.97, -0.23],
    [7.755, 28.026, 1.14, 1.0], [22.961, -29.622, 1.16, 0.09], [20.69, 45.28, 1.25, 0.09],
    [10.14, 11.967, 1.35, -0.11], [2.53, 89.264, 1.98, 0.6], [11.062, 61.751, 1.79, 1.07],
    [13.399, 54.925, 2.23, 0.02], [12.9, 55.96, 1.77, -0.02],
  ];

  const $ = (id) => document.getElementById(id);
  const canvas = $("ciel");
  const canvasPano = $("paysage");
  const canvasVoie = $("voielactee");
  const ctx = canvas.getContext("2d");
  const borner = (v, min, max) => Math.max(min, Math.min(max, v));
  const LUMINOSITE_ETOILES = 0.8; // facteur appliqué à l'opacité des étoiles (1 = rendu d'origine)

  const vue = { az: 0, alt: 40, fov: 80 }; // direction du regard (degrés) et champ vertical
  // Temps simulé : à l'instant réel ancre.reel, l'heure simulée valait ancre.sim ; elle avance ensuite à la vitesse choisie.
  let ancre = { reel: Date.now(), sim: Date.now() };
  let vitesse = 1;                          // secondes simulées par seconde réelle ; négatif = vers le passé, 1 = temps réel
  let limiteAtteinte = false;
  const LIMITE_MIN = Date.UTC(1000, 0, 1);  // au-delà, les formules d'éphémérides ne sont plus fiables
  const LIMITE_MAX = Date.UTC(3000, 0, 1);
  const PUISSANCE_VITESSE_MAX = 6;          // curseur au bout de la course : ×10^6, soit environ 11 jours par seconde
  const tempsSimMs = () => ancre.sim + (Date.now() - ancre.reel) * vitesse;
  const fixerTemps = (ms) => { ancre = { reel: Date.now(), sim: ms }; };
  let largeur = 0;
  let hauteur = 0;
  let ratio = 1;
  let aRedessiner = true;
  /* ---------- Cadence de rendu ----------
     Le ciel ne bouge pas à la même vitesse à l'écran selon le champ et la vitesse du temps :
     à 80° de champ et ×1, il avance de 0,04 px par seconde (1 image/s suffit), tandis qu'à
     0,01° de champ il file de plusieurs centaines de pixels par seconde. On vise donc une
     cadence qui garde un déplacement inférieur à PX_PAR_IMAGE entre deux images, plafonnée
     à la fréquence de l'écran. Aucun calcul astronomique : juste la rotation sidérale. */
  const PX_PAR_IMAGE = 0.22;   // déplacement toléré entre deux images, en pixels
  const CADENCE_MAX = 60;      // plafond : au-delà, l'écran ne suit pas
  const ROTATION_SIDERALE = 15.041 / 3600; // degrés de ciel par seconde simulée
  let cadence = 0;             // images par seconde utiles (0 = pas de rafraîchissement continu)
  let derniereImage = 0;
  let coutImage = 6;           // durée lissée d'une image (ms), pour ne pas viser l'impossible
  const position = lirePosition();
  const reglages = lireReglages();

  const etoiles = { n: 0, x: null, y: null, z: null, mag: null, ci: null, raDeg: null, decDeg: null, couleur: [] };
  const detailsEtoiles = new Map(); // clé "ra_dec" -> [ra, dec, désignation, constellation, type spectral, distance en a.l., hip]
  const nomsParCle = new Map();     // clé "ra_dec" -> nom propre
  const indiceEtoile = new Map();   // clé "ra_dec" -> indice dans les tableaux d'étoiles
  let noms = []; // { vx, vy, vz, nom, mag }
  const profond = { n: 0, x: null, y: null, z: null, mag: null, magConnue: null, raDeg: null, decDeg: null, maj: null, min: null, pa: null, famille: [], nom: [], commun: [] };
  const constellations = { n: 0, x: null, y: null, z: null, sx: null, sy: null, vis: null, polylignes: [], noms: [] };

  /* ---------- Position (la même que sur l'accueil) et réglages mémorisés ---------- */
  function lirePosition() {
    try {
      const p = JSON.parse(localStorage.getItem(CLE_POSITION));
      if (p && Number.isFinite(p.lat) && Number.isFinite(p.lon)) return p;
    } catch { /* stockage indisponible */ }
    return POSITION_DEFAUT;
  }

  function lireReglages() {
    const r = { ...REGLAGES_DEFAUT };
    try {
      const mem = JSON.parse(localStorage.getItem(CLE_REGLAGES));
      if (mem && typeof mem === "object") {
        for (const cle of Object.keys(REGLAGES_DEFAUT)) {
          if (typeof mem[cle] === typeof REGLAGES_DEFAUT[cle]) r[cle] = mem[cle];
        }
        // Ancien réglage unique « ciel profond » : s'il était coupé, les trois catégories le restent.
        if (mem.profond === false && mem.galaxies === undefined) r.galaxies = r.nebuleuses = r.amas = false;
      }
    } catch { /* stockage indisponible */ }
    r.magLimite = borner(r.magLimite, 3, 6.5);
    return r;
  }

  function sauverReglages() {
    try { localStorage.setItem(CLE_REGLAGES, JSON.stringify(reglages)); } catch { /* stockage indisponible */ }
  }

  /* ---------- Chargement des étoiles ---------- */
  /* Vecteur unitaire équatorial (x vers le point vernal, z vers le pôle) à partir de RA et Dec en degrés. */
  function vecteurEquatorial(raDeg, decDeg) {
    const cd = Math.cos(decDeg * RAD);
    return [cd * Math.cos(raDeg * RAD), cd * Math.sin(raDeg * RAD), Math.sin(decDeg * RAD)];
  }

  function preparer(liste) {
    const n = liste.length;
    etoiles.n = n;
    etoiles.x = new Float32Array(n);
    etoiles.y = new Float32Array(n);
    etoiles.z = new Float32Array(n);
    etoiles.mag = new Float32Array(n);
    etoiles.ci = new Float32Array(n);
    etoiles.raDeg = new Float64Array(n);
    etoiles.decDeg = new Float64Array(n);
    etoiles.couleur = new Array(n);
    for (let i = 0; i < n; i++) {
      const [ra, dec, mag, ci] = liste[i];
      const v = vecteurEquatorial(ra, dec);
      etoiles.x[i] = v[0];
      etoiles.y[i] = v[1];
      etoiles.z[i] = v[2];
      etoiles.mag[i] = mag;
      etoiles.ci[i] = Number.isFinite(ci) ? ci : 0.6;
      etoiles.raDeg[i] = ra;
      etoiles.decDeg[i] = dec;
      etoiles.couleur[i] = Astro.couleurBV(ci);
    }
  }

  function preparerNoms(liste, etoilesBrutes) {
    const magParCle = new Map(etoilesBrutes.map((s) => [s[0] + "_" + s[1], s[2]]));
    indiceEtoile.clear();
    etoilesBrutes.forEach((s, i) => indiceEtoile.set(s[0] + "_" + s[1], i));
    noms = liste.map(([ra, dec, nom]) => {
      const v = vecteurEquatorial(ra, dec);
      return { vx: v[0], vy: v[1], vz: v[2], nom, mag: magParCle.has(ra + "_" + dec) ? magParCle.get(ra + "_" + dec) : 3 };
    });
  }

  function ajouterMessage(texte) {
    const m = $("message-ciel");
    m.textContent = m.textContent ? m.textContent + " " + texte : texte;
    m.hidden = false;
  }

  async function chargerEtoiles() {
    try {
      const rep = await fetch("data/etoiles.json");
      if (!rep.ok) throw new Error("HTTP " + rep.status);
      const donnees = await rep.json();
      preparer(donnees.etoiles);
      preparerNoms(donnees.noms || [], donnees.etoiles);
      for (const nom of donnees.noms || []) nomsParCle.set(nom[0] + "_" + nom[1], nom[2]);
      for (const det of donnees.details || []) detailsEtoiles.set(det[0] + "_" + det[1], det);
      oublierIndex();
    } catch {
      preparer(ETOILES_DEMO.map(([ra, dec, mag, ci]) => [ra * 15, dec, mag, ci]));
      ajouterMessage("Catalogue d'étoiles absent : affichage de démonstration (20 étoiles).");
    }
    aRedessiner = true;
  }

  /* Tracés des constellations : points uniques partagés entre les lignes, centre calculé pour le nom. */
  function preparerConstellations(donnees) {
    const cle = new Map();
    const pts = [];
    const indice = (ra, dec) => {
      const k = ra + "_" + dec;
      let i = cle.get(k);
      if (i === undefined) { i = pts.length; cle.set(k, i); pts.push(vecteurEquatorial(ra, dec)); }
      return i;
    };
    const polylignes = [];
    const nomsC = [];
    for (const c of donnees.constellations) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (const ligne of c.lignes) {
        polylignes.push(ligne.map(([ra, dec]) => indice(ra, dec)));
        for (const [ra, dec] of ligne) {
          const v = vecteurEquatorial(ra, dec);
          x += v[0];
          y += v[1];
          z += v[2];
        }
      }
      const norme = Math.hypot(x, y, z);
      if (norme > 1e-6) nomsC.push({ nom: c.nom.toUpperCase(), vx: x / norme, vy: y / norme, vz: z / norme });
    }
    const n = pts.length;
    constellations.n = n;
    constellations.x = Float32Array.from(pts, (v) => v[0]);
    constellations.y = Float32Array.from(pts, (v) => v[1]);
    constellations.z = Float32Array.from(pts, (v) => v[2]);
    constellations.sx = new Float32Array(n);
    constellations.sy = new Float32Array(n);
    constellations.vis = new Uint8Array(n);
    constellations.polylignes = polylignes;
    constellations.noms = nomsC;
  }

  async function chargerConstellations() {
    try {
      const rep = await fetch("data/constellations.json");
      if (!rep.ok) throw new Error("HTTP " + rep.status);
      preparerConstellations(await rep.json());
    } catch {
      ajouterMessage("Tracés des constellations absents : ouvre outils/convertir-constellations.html pour les créer.");
    }
    aRedessiner = true;
  }

  /* Galaxies, nébuleuses, amas (OpenNGC) : [RA, Dec, mag, famille, grand axe ('), petit axe ('), angle, nom, nom commun]. */
  function preparerProfond(objets) {
    const n = objets.length;
    profond.n = n;
    profond.x = new Float32Array(n);
    profond.y = new Float32Array(n);
    profond.z = new Float32Array(n);
    profond.mag = new Float32Array(n);
    profond.magConnue = new Uint8Array(n);
    profond.raDeg = new Float64Array(n);
    profond.decDeg = new Float64Array(n);
    profond.maj = new Float32Array(n);
    profond.min = new Float32Array(n);
    profond.pa = new Float32Array(n);
    profond.famille = new Array(n);
    profond.nom = new Array(n);
    profond.commun = new Array(n);
    objets.forEach(([ra, dec, mag, famille, maj, min, pa, nom, commun], i) => {
      const v = vecteurEquatorial(ra, dec);
      profond.x[i] = v[0];
      profond.y[i] = v[1];
      profond.z[i] = v[2];
      profond.mag[i] = mag === null || mag === undefined ? 10.5 : mag;
      profond.magConnue[i] = mag === null || mag === undefined ? 0 : 1;
      profond.raDeg[i] = ra;
      profond.decDeg[i] = dec;
      profond.maj[i] = maj || 1;
      profond.min[i] = min || maj || 1;
      profond.pa[i] = pa || 0;
      profond.famille[i] = famille;
      profond.nom[i] = nom;
      profond.commun[i] = commun || "";
    });
  }

  async function chargerProfond() {
    try {
      const rep = await fetch("data/ciel-profond.json");
      if (!rep.ok) throw new Error("HTTP " + rep.status);
      preparerProfond((await rep.json()).objets);
      oublierIndex();
    } catch {
      ajouterMessage("Galaxies et nébuleuses absentes : ouvre outils/convertir-profond.html pour les créer.");
    }
    aRedessiner = true;
  }

  /* ---------- Géométrie de l'écran ---------- */
  function ajusterTaille() {
    ratio = window.devicePixelRatio || 1;
    largeur = window.innerWidth;
    hauteur = window.innerHeight;
    canvas.width = Math.round(largeur * ratio);
    canvas.height = Math.round(hauteur * ratio);
    canvas.style.width = largeur + "px";
    canvas.style.height = hauteur + "px";
    canvasVoie.width = canvas.width;
    canvasVoie.height = canvas.height;
    canvasVoie.style.width = largeur + "px";
    canvasVoie.style.height = hauteur + "px";
    canvasPano.width = canvas.width;
    canvasPano.height = canvas.height;
    canvasPano.style.width = largeur + "px";
    canvasPano.style.height = hauteur + "px";
    aRedessiner = true;
  }

  function vecteur(azDeg, altDeg) {
    const a = azDeg * RAD;
    const h = altDeg * RAD;
    return [Math.cos(h) * Math.sin(a), Math.cos(h) * Math.cos(a), Math.sin(h)];
  }

  /* Grille azimut/hauteur : fixe dans le repère de l'horizon, donc calculée une seule fois. */
  const GRILLE = (function () {
    const lignes = [];
    for (let alt = -60; alt <= 75; alt += 15) {
      const pts = [];
      for (let az = 0; az <= 360; az += 3) pts.push(vecteur(az, alt));
      lignes.push({ pts, horizon: alt === 0 });
    }
    for (let az = 0; az < 360; az += 30) {
      const pts = [];
      for (let alt = -87; alt <= 87; alt += 3) pts.push(vecteur(az, alt));
      lignes.push({ pts, horizon: false });
    }
    return lignes;
  })();

  const PAYSAGE = Paysage.construire();
  const POINTS_CARDINAUX = [["N", 0], ["E", 90], ["S", 180], ["O", 270]];

  /* ---------- Dessin ---------- */
  function versEcran(v, base, echelle, cx, cy) {
    const p = Astro.projeter(v, base);
    return p ? [cx + p[0] * echelle, cy - p[1] * echelle] : null;
  }

  function tracerPolyligne(pts, base, echelle, cx, cy) {
    const maxSaut = 4 * Math.max(largeur, hauteur);
    let precedent = null;
    for (const v of pts) {
      const p = versEcran(v, base, echelle, cx, cy);
      if (!p) { precedent = null; continue; }
      if (precedent && Math.hypot(p[0] - precedent[0], p[1] - precedent[1]) < maxSaut) ctx.lineTo(p[0], p[1]);
      else ctx.moveTo(p[0], p[1]);
      precedent = p;
    }
  }

  function dessinerGrille(base, echelle, cx, cy) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(120, 170, 255, 0.28)";
    ctx.beginPath();
    for (const l of GRILLE) if (!l.horizon) tracerPolyligne(l.pts, base, echelle, cx, cy);
    ctx.stroke();
    ctx.strokeStyle = "rgba(170, 205, 255, 0.55)";
    ctx.beginPath();
    for (const l of GRILLE) if (l.horizon) tracerPolyligne(l.pts, base, echelle, cx, cy);
    ctx.stroke();
  }

  /* ---------- Grille équatoriale et écliptique (repère équatorial de la date) ---------- */
  const GRILLE_EQUATORIALE = (function () {
    const lignes = [];
    for (let dec = -75; dec <= 75; dec += 15) {
      const pts = [];
      for (let ra = 0; ra <= 360; ra += 3) pts.push(vecteurEquatorial(ra, dec));
      lignes.push({ pts, equateur: dec === 0 });
    }
    for (let ra = 0; ra < 360; ra += 30) { // un méridien toutes les 2 h d'ascension droite
      const pts = [];
      for (let dec = -87; dec <= 87; dec += 3) pts.push(vecteurEquatorial(ra, dec));
      lignes.push({ pts, equateur: false });
    }
    return lignes;
  })();

  const LONGITUDES_ECLIPTIQUE = Array.from({ length: 361 }, (_, i) => [Math.cos(i * RAD), Math.sin(i * RAD)]);

  /* Points de l'écliptique dans le repère équatorial de la date (l'obliquité varie très lentement). */
  function pointsEcliptique(date) {
    const T = (Astro.jourJulien(date) - 2451545.0) / 36525;
    const eps = (23.439291 - 0.0130042 * T) * RAD;
    const ce = Math.cos(eps);
    const se = Math.sin(eps);
    return LONGITUDES_ECLIPTIQUE.map(([c, sl]) => [c, sl * ce, sl * se]);
  }

  /* Trace une ligne définie par des vecteurs et une matrice de projection ; renvoie le point visible le plus proche du centre. */
  function tracerLigneMatrice(pts, M, echelle, cx, cy) {
    const maxSaut = 4 * Math.max(largeur, hauteur);
    let precedent = null;
    let meilleur = null;
    let distMin = Infinity;
    for (const v of pts) {
      const p = projeterJ2000(M, v[0], v[1], v[2], echelle, cx, cy);
      if (!p) { precedent = null; continue; }
      if (precedent && Math.hypot(p[0] - precedent[0], p[1] - precedent[1]) < maxSaut) ctx.lineTo(p[0], p[1]);
      else ctx.moveTo(p[0], p[1]);
      precedent = p;
      if (p[0] > 40 && p[0] < largeur - 40 && p[1] > 40 && p[1] < hauteur - 40) {
        const d = Math.hypot(p[0] - cx, p[1] - cy);
        if (d < distMin) { distMin = d; meilleur = p; }
      }
    }
    return meilleur;
  }

  function dessinerGrilleEquatoriale(MD, echelle, cx, cy) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(110, 215, 175, 0.3)";
    ctx.beginPath();
    for (const l of GRILLE_EQUATORIALE) if (!l.equateur) tracerLigneMatrice(l.pts, MD, echelle, cx, cy);
    ctx.stroke();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = "rgba(130, 235, 190, 0.65)";
    ctx.beginPath();
    let etiquette = null;
    for (const l of GRILLE_EQUATORIALE) if (l.equateur) etiquette = tracerLigneMatrice(l.pts, MD, echelle, cx, cy);
    ctx.stroke();
    if (reglages.noms && etiquette) {
      ctx.font = "12px Poppins, system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(150, 240, 205, 0.95)";
      ctx.fillText("Équateur céleste", etiquette[0] + 8, etiquette[1] - 7);
    }
  }

  function dessinerEcliptique(MD, date, echelle, cx, cy) {
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "rgba(255, 205, 80, 0.85)";
    ctx.beginPath();
    const etiquette = tracerLigneMatrice(pointsEcliptique(date), MD, echelle, cx, cy);
    ctx.stroke();
    if (reglages.noms && etiquette) {
      ctx.font = "12px Poppins, system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(255, 220, 120, 0.95)";
      ctx.fillText("Écliptique", etiquette[0] + 8, etiquette[1] - 7);
    }
  }

  function dessinerSol(echelle, cx, cy, couleur) {
    const h = Astro.cercleHorizon(vue.alt);
    ctx.fillStyle = couleur;
    ctx.beginPath();
    if (h.mode === "ligne") {
      ctx.rect(-1, cy, largeur + 2, hauteur - cy + 1);
      ctx.fill();
      return;
    }
    const sy = cy - h.centreY * echelle;
    const R = h.rayon * echelle;
    if (h.mode === "exterieur") ctx.rect(-1, -1, largeur + 2, hauteur + 2);
    ctx.moveTo(cx + R, sy);
    ctx.arc(cx, sy, R, 0, DEUX_PI);
    ctx.fill("evenodd");
  }

  /* Couleurs du paysage : sombres la nuit, un peu plus claires et vertes en plein jour. */
  function couleursPaysage(hauteurSoleil) {
    const t = reglages.atmosphere ? borner((hauteurSoleil + 8) / 14, 0, 1) : 0;
    const m = (nuit, jour) => `rgb(${nuit.map((v, i) => Math.round(v + (jour[i] - v) * t)).join(",")})`;
    return {
      sol: m([6, 9, 12], [38, 52, 34]),
      collines: m([9, 14, 20], [46, 66, 58]),
      arbres: m([3, 5, 7], [14, 22, 16]),
    };
  }

  /* Une couche de silhouette : suite de petits quadrilatères entre l'horizon et la hauteur du profil. */
  function dessinerCouche(profil, couleur, C, echelle, cx, cy, saut) {
    const n = PAYSAGE.n;
    const cosB = Math.cos(PAYSAGE.base * RAD);
    const sinB = Math.sin(PAYSAGE.base * RAD);
    ctx.fillStyle = couleur;
    ctx.beginPath();
    let pbx = 0;
    let pby = 0;
    let phx = 0;
    let phy = 0;
    let precedentOk = false;
    for (let i = 0; ; i += saut) {
      const ii = Math.min(i, n);
      const sa = PAYSAGE.sinAz[ii];
      const ca = PAYSAGE.cosAz[ii];
      let ok = false;
      let bx = 0;
      let by = 0;
      let hx = 0;
      let hy = 0;
      let e = cosB * sa;
      let nn = cosB * ca;
      let z = C[6] * e + C[7] * nn + C[8] * sinB;
      if (z >= -0.9) {
        let k = (2 / (1 + z)) * echelle;
        bx = cx + (C[0] * e + C[1] * nn + C[2] * sinB) * k;
        by = cy - (C[3] * e + C[4] * nn + C[5] * sinB) * k;
        e = profil.cos[ii] * sa;
        nn = profil.cos[ii] * ca;
        const u = profil.sin[ii];
        z = C[6] * e + C[7] * nn + C[8] * u;
        if (z >= -0.9) {
          k = (2 / (1 + z)) * echelle;
          hx = cx + (C[0] * e + C[1] * nn + C[2] * u) * k;
          hy = cy - (C[3] * e + C[4] * nn + C[5] * u) * k;
          ok = true;
        }
      }
      if (ok && precedentOk) {
        ctx.moveTo(pbx, pby);
        ctx.lineTo(bx, by);
        ctx.lineTo(hx, hy);
        ctx.lineTo(phx, phy);
        ctx.closePath();
      }
      pbx = bx;
      pby = by;
      phx = hx;
      phy = hy;
      precedentOk = ok;
      if (ii === n) break;
    }
    ctx.fill();
  }

  function dessinerPaysage(hauteurSoleil, base, echelle, cx, cy) {
    const couleurs = couleursPaysage(hauteurSoleil);
    dessinerSol(echelle, cx, cy, couleurs.sol);
    const C = Astro.matriceCamera(base);
    const saut = borner(Math.round(3 / (echelle * 0.1 * RAD)), 1, 12); // moins d'échantillons quand on ne zoome pas
    dessinerCouche(PAYSAGE.collines, couleurs.collines, C, echelle, cx, cy, saut);
    dessinerCouche(PAYSAGE.arbres, couleurs.arbres, C, echelle, cx, cy, saut);
  }

  function dessinerSoleil(v, base, echelle, cx, cy, boost) {
    const p = versEcran(v, base, echelle, cx, cy);
    if (!p || p[0] < -80 || p[0] > largeur + 80 || p[1] < -80 || p[1] > hauteur + 80) return null;
    const rayon = 7 * boost;
    const info = window.PlaneteRendu && window.PlaneteRendu.info("Sun", heureSimulee(), position);
    const rayonReel = info ? Math.tan(info.rayonRad) * echelle : 0;
    if (rayonReel > rayon * 1.6) {
      /* Le disque dépasse la pastille : on passe à la texture (aucun halo : c'est le Soleil). */
      dessinerDisque("Sun", "#fff6d6", p, rayonReel, rayon, heureSimulee());
      return p;
    }
    const halo = ctx.createRadialGradient(p[0], p[1], rayon * 0.6, p[0], p[1], rayon * 5);
    halo.addColorStop(0, "rgba(255, 236, 170, 0.75)");
    halo.addColorStop(1, "rgba(255, 220, 140, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(p[0], p[1], rayon * 5, 0, DEUX_PI);
    ctx.fill();
    ctx.fillStyle = "#fff6d6";
    ctx.beginPath();
    ctx.arc(p[0], p[1], rayon, 0, DEUX_PI);
    ctx.fill();
    return p;
  }

  /* Projette un vecteur équatorial J2000 avec la matrice complète ; renvoie [sx, sy] ou null. */
  function projeterJ2000(M, x, y, z, echelle, cx, cy) {
    const zc = M[6] * x + M[7] * y + M[8] * z;
    if (zc < -0.9) return null;
    const k = (2 / (1 + zc)) * echelle;
    return [cx + (M[0] * x + M[1] * y + M[2] * z) * k, cy - (M[3] * x + M[4] * y + M[5] * z) * k];
  }

  function dessinerConstellations(M, echelle, cx, cy) {
    const c = constellations;
    for (let i = 0; i < c.n; i++) {
      const x = c.x[i];
      const y = c.y[i];
      const z = c.z[i];
      const zc = M[6] * x + M[7] * y + M[8] * z;
      if (zc < -0.9) { c.vis[i] = 0; continue; }
      const k = (2 / (1 + zc)) * echelle;
      c.sx[i] = cx + (M[0] * x + M[1] * y + M[2] * z) * k;
      c.sy[i] = cy - (M[3] * x + M[4] * y + M[5] * z) * k;
      c.vis[i] = 1;
    }

    const maxSaut = 4 * Math.max(largeur, hauteur);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = "rgba(110, 190, 255, 0.75)";
    ctx.beginPath();
    for (const ligne of c.polylignes) {
      let precedent = -1;
      for (const i of ligne) {
        if (!c.vis[i]) { precedent = -1; continue; }
        if (precedent >= 0 && Math.hypot(c.sx[i] - c.sx[precedent], c.sy[i] - c.sy[precedent]) < maxSaut) ctx.lineTo(c.sx[i], c.sy[i]);
        else ctx.moveTo(c.sx[i], c.sy[i]);
        precedent = i;
      }
    }
    ctx.stroke();

    if (vue.fov < 12) return; // trop zoomé : les noms ne serviraient plus à rien
    ctx.font = "600 12px Poppins, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(130, 215, 255, 0.95)";
    if ("letterSpacing" in ctx) ctx.letterSpacing = "1px";
    for (const nom of c.noms) {
      const p = projeterJ2000(M, nom.vx, nom.vy, nom.vz, echelle, cx, cy);
      if (p && p[0] > 20 && p[0] < largeur - 20 && p[1] > 20 && p[1] < hauteur - 20) ctx.fillText(nom.nom, p[0], p[1]);
    }
    if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
  }

  /* ---------- Voie lactée : carte du ciel entier (data/voie-lactee.webp) projetée en WebGL ----------
     Carte équirectangulaire en coordonnées célestes J2000, centrée sur 0 h, ascension droite croissante vers la gauche
     (disposition des cartes « Deep Star Maps » de la NASA). Elle s'ajoute à la lueur du ciel ; elle disparaît quand le jour se lève. */
  const VOIE = { pret: false, gl: null, programme: null, u: {}, visible: null };
  let voieTerminee = false;

  const SOURCE_FRAGMENT_VOIE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;
uniform float uEchelle;
uniform mat3 uMat;      // repère de la caméra -> repère équatorial J2000
uniform mat3 uHor;      // repère de la caméra -> repère de l'horizon [est, nord, haut]
uniform float uAtmo;    // 1 si l'atmosphère est activée
uniform float uGain;
uniform sampler2D uTex;
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uEchelle;
  float r2 = dot(p, p);
  float d = 4.0 + r2;
  vec3 c = vec3(4.0 * p.x / d, 4.0 * p.y / d, (4.0 - r2) / d);
  vec3 v = uMat * c;
  float ra = atan(v.y, v.x);                       // -pi..pi
  float dec = asin(clamp(v.z, -1.0, 1.0));
  vec2 uv = vec2(fract(0.5 - ra / 6.2831853), 0.5 - dec / 3.1415927);
  // Atmosphère : la voie lactée paraît plus pâle à l'œil, et elle s'éteint près de l'horizon (extinction par la masse d'air traversée).
  float s = max((uHor * c).z, 0.02);
  float masse = 1.0 / (s + 0.025 * exp(-11.0 * s));
  float extinction = pow(10.0, -0.4 * 0.25 * (masse - 1.0));
  float atmo = mix(1.0, 0.6 * extinction, uAtmo);
  gl_FragColor = vec4(texture2D(uTex, uv).rgb * uGain * atmo, 1.0);
}`;

  function chargerVoieLactee() {
    try {
      const gl = canvasVoie.getContext("webgl", { alpha: false, antialias: false });
      if (!gl) { voieTerminee = true; return; }
      const prog = gl.createProgram();
      gl.attachShader(prog, compilerShader(gl, gl.VERTEX_SHADER, SOURCE_VERTEX));
      gl.attachShader(prog, compilerShader(gl, gl.FRAGMENT_SHADER, SOURCE_FRAGMENT_VOIE));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("programme");
      gl.useProgram(prog);

      const tampon = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, tampon);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "a");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      const u = {};
      for (const nom of ["uRes", "uEchelle", "uMat", "uHor", "uAtmo", "uGain", "uTex"]) u[nom] = gl.getUniformLocation(prog, nom);

      const image = new Image();
      image.onload = () => {
        try {
          const texture = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.uniform1i(u.uTex, 0);
          VOIE.gl = gl;
          VOIE.programme = prog;
          VOIE.u = u;
          VOIE.pret = true;
        } catch { /* texture refusée : pas de voie lactée */ } finally {
          voieTerminee = true;
          aRedessiner = true;
        }
      };
      image.onerror = () => { voieTerminee = true; };
      // Les appareils anciens n'acceptent pas les textures de 4096 px : ils reçoivent la version 2048.
      image.src = gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096 ? "data/voie-lactee.webp" : "data/voie-lactee-2k.webp"; // absent : pas de voie lactée
    } catch { voieTerminee = true; /* WebGL indisponible */ }
  }

  function dessinerVoieLactee(MJ, echelle, hauteurSoleil, base) {
    // Elle s'efface quand le Soleil se rapproche de l'horizon (invisible au-dessus de -9°, pleine à -18°) et quand la limite de magnitude est basse (ciel pollué).
    const nuit = reglages.atmosphere ? borner((-hauteurSoleil - 9) / 9, 0, 1) : 1;
    const pollution = borner((reglages.magLimite - 3) / 3.5, 0.15, 1);
    const gain = nuit * pollution;
    const actif = reglages.voieLactee && VOIE.pret && gain > 0.01;
    if (VOIE.visible !== actif) { VOIE.visible = actif; canvasVoie.hidden = !actif; }
    if (!actif) return;
    const gl = VOIE.gl;
    gl.viewport(0, 0, canvasVoie.width, canvasVoie.height);
    gl.useProgram(VOIE.programme);
    gl.uniform2f(VOIE.u.uRes, canvasVoie.width, canvasVoie.height);
    gl.uniform1f(VOIE.u.uEchelle, echelle * ratio);
    gl.uniformMatrix3fv(VOIE.u.uMat, false, new Float32Array(MJ)); // MJ est orthonormée : ses lignes lues en colonnes donnent sa transposée (= son inverse)
    gl.uniformMatrix3fv(VOIE.u.uHor, false, new Float32Array(Astro.matriceCamera(base))); // même astuce : lignes lues en colonnes = transposée
    gl.uniform1f(VOIE.u.uAtmo, reglages.atmosphere ? 1 : 0);
    gl.uniform1f(VOIE.u.uGain, gain);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /* ---------- Paysage photographique : panorama équirectangulaire à ciel transparent (data/paysage.webp), rendu en WebGL ----------
     Si le fichier ou WebGL manque, on garde le paysage généré. */
  const PANORAMA = { pret: false, gl: null, programme: null, u: {}, visible: null };
  // Annonce à l'écran de chargement (js/splash.js) que la carte est prête : panorama traité et première image dessinée.
  let panoramaTermine = false;
  let resoudrePret = null;
  window.arcturusPret = new Promise((resolve) => { resoudrePret = resolve; });
  const DECALAGE_AZIMUT_PANORAMA = -0.152; // fraction de tour : place le couchant du panorama à l'ouest

  const SOURCE_VERTEX = "attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }";
  const SOURCE_FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;
uniform float uEchelle;
uniform vec3 uR;
uniform vec3 uU;
uniform vec3 uF;
uniform vec3 uTeinte;
uniform float uDecal;
uniform sampler2D uTex;
void main() {
  // Pixel -> plan de la projection stéréographique -> direction dans le repère de la caméra.
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uEchelle;
  float r2 = dot(p, p);
  float d = 4.0 + r2;
  vec3 c = vec3(4.0 * p.x / d, 4.0 * p.y / d, (4.0 - r2) / d);
  vec3 v = c.x * uR + c.y * uU + c.z * uF;               // [est, nord, haut]
  float az = atan(v.x, v.y);                              // 0 = nord, positif vers l'est
  float alt = asin(clamp(v.z, -1.0, 1.0));
  vec2 uv = vec2(fract(az / 6.2831853 + uDecal), 0.5 - alt / 3.1415927);
  vec4 t = texture2D(uTex, uv);                           // couleurs déjà multipliées par l'opacité
  gl_FragColor = vec4(t.rgb * uTeinte, t.a);
}`;

  function compilerShader(gl, type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader");
    return sh;
  }

  function chargerPanorama() {
    try {
      const gl = canvasPano.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
      if (!gl) { panoramaTermine = true; return; }
      const prog = gl.createProgram();
      gl.attachShader(prog, compilerShader(gl, gl.VERTEX_SHADER, SOURCE_VERTEX));
      gl.attachShader(prog, compilerShader(gl, gl.FRAGMENT_SHADER, SOURCE_FRAGMENT));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("programme");
      gl.useProgram(prog);

      const tampon = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, tampon);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "a");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      const u = {};
      for (const nom of ["uRes", "uEchelle", "uR", "uU", "uF", "uTeinte", "uDecal", "uTex"]) u[nom] = gl.getUniformLocation(prog, nom);

      const image = new Image();
      image.onload = () => {
        try {
          const texture = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.uniform1i(u.uTex, 0);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          PANORAMA.gl = gl;
          PANORAMA.programme = prog;
          PANORAMA.u = u;
          PANORAMA.pret = true;
          aRedessiner = true;
        } catch { /* texture refusée : on garde le paysage généré */ } finally {
          panoramaTermine = true;
          aRedessiner = true;
        }
      };
      image.onerror = () => { panoramaTermine = true; };
      image.src = "data/paysage.webp"; // absent : pas d'erreur visible, le paysage généré reste affiché
    } catch { panoramaTermine = true; /* WebGL indisponible : on garde le paysage généré */ }
  }

  function dessinerPanorama(base, echelle, hauteurSoleil) {
    const gl = PANORAMA.gl;
    const u = PANORAMA.u;
    gl.viewport(0, 0, canvasPano.width, canvasPano.height);
    gl.useProgram(PANORAMA.programme);
    gl.uniform2f(u.uRes, canvasPano.width, canvasPano.height);
    gl.uniform1f(u.uEchelle, echelle * ratio);
    gl.uniform3fv(u.uR, base.r);
    gl.uniform3fv(u.uU, base.u);
    gl.uniform3fv(u.uF, base.f);
    gl.uniform1f(u.uDecal, DECALAGE_AZIMUT_PANORAMA);
    // La photo est prise au coucher du soleil : on l'assombrit la nuit et on l'éclaire le jour.
    const t = reglages.atmosphere ? borner((hauteurSoleil + 8) / 14, 0, 1) : 0;
    const m = (nuit, jour) => nuit + (jour - nuit) * t;
    gl.uniform3f(u.uTeinte, m(0.09, 1), m(0.105, 1), m(0.15, 1));
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /* Symboles du ciel profond : galaxie = ellipse, amas ouvert = cercle pointillé, amas globulaire = cercle croisé,
     nébuleuse planétaire = cercle à repères, nébuleuse = carré, rémanent de supernova = losange. */
  // Chaque famille d'objets dépend d'une case à cocher : galaxies, nébuleuses (dont planétaires et rémanents de supernova) ou amas.
  const REGLAGE_DE_FAMILLE = { G: "galaxies", N: "nebuleuses", PN: "nebuleuses", SNR: "nebuleuses", OC: "amas", GC: "amas" };
  const COULEURS_PROFOND = { G: "#ffb070", OC: "#ffe08a", GC: "#ffe08a", PN: "#7fffd4", N: "#7fd0ff", SNR: "#d0a8ff" };

  function angleGalaxie(M, i, echelle, cx, cy, px, py) {
    // Direction du grand axe à l'écran : on projette un point voisin, dans la direction de l'angle de position (nord vers l'est).
    const x = profond.x[i];
    const y = profond.y[i];
    const z = profond.z[i];
    const alpha = Math.atan2(y, x);
    const delta = Math.asin(z);
    const th = profond.pa[i] * RAD;
    const nx = -Math.sin(delta) * Math.cos(alpha);
    const ny = -Math.sin(delta) * Math.sin(alpha);
    const nz = Math.cos(delta);
    const ex = -Math.sin(alpha);
    const ey = Math.cos(alpha);
    const eps = 0.003;
    const tx = Math.cos(th) * nx + Math.sin(th) * ex;
    const ty = Math.cos(th) * ny + Math.sin(th) * ey;
    const tz = Math.cos(th) * nz;
    const q = projeterJ2000(M, x + eps * tx, y + eps * ty, z + eps * tz, echelle, cx, cy);
    return q ? Math.atan2(q[1] - py, q[0] - px) : 0;
  }

  /* Seuil de magnitude des objets du ciel profond, commun aux images et aux symboles :
     ils disparaissent ensemble en plein jour et au crépuscule clair. */
  function limiteProfond(limite) {
    return Math.min(12, limite + 4.5);
  }

  /* Opacité d'une galaxie ou d'une nébuleuse, en fonction de la magnitude choisie.
     - La magnitude limite du réglage (3 à 6,5) règle l'intensité d'ensemble : à 6,5 le ciel
       profond garde toute sa présence, à 3 il devient un souffle, à peine devinable.
     - Chaque objet s'efface aussi à l'approche de sa propre limite de visibilité (magMax),
       pour une disparition progressive plutôt qu'une coupure nette.
     Le produit des deux donne un ciel très estompé dès que la magnitude est basse. */
  function opaciteProfond(mag, magMax) {
    /* magMax vaut la magnitude du réglage + 4,5 : de 7,5 (réglage 3) à 11 (réglage 6,5). */
    const douceur = borner((magMax - 7.5) / 3.5, 0, 1);
    const marge = borner((magMax - mag) / 2, 0, 1);
    const base = 0.2 + 0.8 * Math.pow(douceur, 1.3);
    return base * (0.4 + 0.6 * Math.sqrt(marge));
  }

  /* Photos réelles des galaxies et nébuleuses. Indépendantes des cases galaxies/nébuleuses/amas :
     ce sont des images du ciel, pas des repères de détection. Réglage propre : `photos`. */
  function dessinerPhotos(M, echelle, cx, cy, limite) {
    if (!reglages.photos || !window.ProfondImages || profond.n === 0) return;
    const magMax = limiteProfond(limite);
    if (magMax < 4) return;
    const aPreparer = [];
    for (let i = 0; i < profond.n; i++) {
      /* Les amas (OC, GC) n'ont pas de vignette : ils gardent leur symbole et ne sont jamais
         demandés au module, sinon chaque tentative compterait comme une image introuvable. */
      const famille = profond.famille[i];
      if (!window.ProfondImages.aPhoto(famille)) continue;
      const mag = profond.mag[i];
      if (mag > magMax) continue;

      /* Hors champ ou derrière l'observateur : inutile de réclamer son image. */
      const x = profond.x[i], y = profond.y[i], z = profond.z[i];
      const zc = M[6] * x + M[7] * y + M[8] * z;
      if (zc < -0.9) continue;
      const k = (2 / (1 + zc)) * echelle;
      const sx = cx + (M[0] * x + M[1] * y + M[2] * z) * k;
      const sy = cy - (M[3] * x + M[4] * y + M[5] * z) * k;
      if (sx < -80 || sx > largeur + 80 || sy < -80 || sy > hauteur + 80) continue;

      const opacite = opaciteProfond(mag, magMax);
      const dessinee = window.ProfondImages.dessiner(ctx, M, profond, i, echelle, cx, cy, opacite, largeur);
      /* Pas encore chargée : on la met en file, pour qu'elle apparaisse même quand les cases de
         détection sont décochées (aucun symbole ne la demanderait alors). */
      if (!dessinee) aPreparer.push({ nom: profond.nom[i], maj: profond.maj[i], famille });
    }
    if (aPreparer.length) window.ProfondImages.preparerVisibles(aPreparer);
  }

  /* Symboles de repérage (ellipse, cercle, croix…) : ils suivent, eux, les cases de détection. */
  function dessinerProfond(M, echelle, cx, cy, limite) {
    const magMax = limiteProfond(limite); // devient invisible en plein jour ou en crépuscule clair
    if (profond.n === 0 || magMax < 4) return;
    const seuilNom = borner(7 + 2.2 * Math.log2(80 / vue.fov), 5.5, 12);
    ctx.lineWidth = 1.2;
    ctx.font = "12px Poppins, system-ui, sans-serif";
    ctx.textAlign = "left";

    for (let i = 0; i < profond.n; i++) {
      const mag = profond.mag[i];
      if (mag > magMax) continue;
      const x = profond.x[i];
      const y = profond.y[i];
      const z = profond.z[i];
      const zc = M[6] * x + M[7] * y + M[8] * z;
      if (zc < -0.9) continue;
      const k = (2 / (1 + zc)) * echelle;
      const sx = cx + (M[0] * x + M[1] * y + M[2] * z) * k;
      const sy = cy - (M[3] * x + M[4] * y + M[5] * z) * k;
      if (sx < -60 || sx > largeur + 60 || sy < -60 || sy > hauteur + 60) continue;

      const famille = profond.famille[i];
      if (!reglages[REGLAGE_DE_FAMILLE[famille]]) continue;
      const a = Math.min(1500, Math.max(5, ((profond.maj[i] / 120) * RAD) * k)); // demi grand axe en pixels, 5 px minimum
      const couleur = COULEURS_PROFOND[famille] || "#ffffff";
      ctx.strokeStyle = couleur;
      const opacite = opaciteProfond(mag, magMax);
      /* Photo déjà posée dessous : le repère reste discret pour ne pas la masquer. */
      const avecPhoto = reglages.photos && window.ProfondImages && window.ProfondImages.chargee(profond.nom[i]);
      ctx.globalAlpha = avecPhoto ? borner(opacite * 0.75, 0.05, 0.9) : opacite;

      ctx.beginPath();
      if (famille === "G") {
        const b = Math.max(3.5, a * (profond.min[i] / profond.maj[i]));
        const angle = a > 6 ? angleGalaxie(M, i, echelle, cx, cy, sx, sy) : 0;
        ctx.ellipse(sx, sy, a, b, angle, 0, DEUX_PI);
      } else if (famille === "OC") {
        ctx.setLineDash([3, 3]);
        ctx.arc(sx, sy, a, 0, DEUX_PI);
      } else if (famille === "GC") {
        ctx.arc(sx, sy, a, 0, DEUX_PI);
        ctx.moveTo(sx - a, sy);
        ctx.lineTo(sx + a, sy);
        ctx.moveTo(sx, sy - a);
        ctx.lineTo(sx, sy + a);
      } else if (famille === "PN") {
        ctx.arc(sx, sy, a * 0.6, 0, DEUX_PI);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          ctx.moveTo(sx + dx * a * 0.6, sy + dy * a * 0.6);
          ctx.lineTo(sx + dx * a * 1.2, sy + dy * a * 1.2);
        }
      } else if (famille === "SNR") {
        ctx.moveTo(sx, sy - a);
        ctx.lineTo(sx + a, sy);
        ctx.lineTo(sx, sy + a);
        ctx.lineTo(sx - a, sy);
        ctx.closePath();
      } else {
        ctx.rect(sx - a, sy - a, 2 * a, 2 * a);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      if (reglages.noms && mag <= seuilNom) {
        /* Étiquette discrète elle aussi : à magnitude basse, elle s'estompe avec l'objet. */
        ctx.globalAlpha = 0.35 + 0.65 * opacite;
        ctx.fillStyle = couleur;
        const texte = vue.fov < 35 && profond.commun[i] ? `${profond.nom[i]} (${profond.commun[i]})` : profond.nom[i];
        ctx.fillText(texte, sx + Math.min(a, 40) + 4, sy - 3);
      }
    }
    ctx.globalAlpha = 1;
  }

  /* ---------- Planètes et Lune (bibliothèque Astronomy Engine, js/astronomy.browser.min.js) ---------- */
  const CORPS = [
    { id: "Mercury", nom: "Mercure", couleur: "#cfc9c0" },
    { id: "Venus", nom: "Vénus", couleur: "#fff5d6" },
    { id: "Mars", nom: "Mars", couleur: "#ff8f66" },
    { id: "Jupiter", nom: "Jupiter", couleur: "#f5e6c6" },
    { id: "Saturn", nom: "Saturne", couleur: "#eedba5" },
    { id: "Uranus", nom: "Uranus", couleur: "#a5eaf0" },
    { id: "Neptune", nom: "Neptune", couleur: "#86a1ff" },
  ];
  const RAYON_LUNE_UA = 1.1614e-5; // rayon de la Lune en unités astronomiques
  let astronomieOk = typeof Astronomy !== "undefined";
  let cacheCorps = { cle: null, planetes: [], lune: null };

  function calculerCorps(date) {
    const cle = Math.floor(date.getTime() / 1000);
    if (cacheCorps.cle === cle) return cacheCorps;
    const observateur = new Astronomy.Observer(position.lat, position.lon, 0);
    const planetes = CORPS.map((c) => {
      const corps = Astronomy.Body[c.id];
      const eq = Astronomy.Equator(corps, date, observateur, true, true);
      const ill = Astronomy.Illumination(corps, date);
      return { ...c, ra: eq.ra * 15, dec: eq.dec, mag: ill.mag, dist: eq.dist, helio: ill.helio_dist, fraction: ill.phase_fraction };
    });
    const eqLune = Astronomy.Equator(Astronomy.Body.Moon, date, observateur, true, true);
    const phase = Astronomy.Illumination(Astronomy.Body.Moon, date).phase_angle; // 0 = pleine, 180 = nouvelle
    cacheCorps = { cle, planetes, lune: { ra: eqLune.ra * 15, dec: eqLune.dec, dist: eqLune.dist, phase } };
    return cacheCorps;
  }

  /* Dessine la Lune avec sa phase ; theta = direction du Soleil à l'écran (radians). */
  function dessinerLune(x, y, rayon, phaseDeg, theta) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(theta);
    ctx.fillStyle = "#2b2f3b"; // partie dans l'ombre
    ctx.beginPath();
    ctx.arc(0, 0, rayon, 0, DEUX_PI);
    ctx.fill();
    const c = Math.cos(phaseDeg * RAD);
    const rx = Math.abs(c) * rayon;
    ctx.fillStyle = "#f4f0e2"; // partie éclairée : demi-disque côté Soleil, borné par le terminateur
    ctx.beginPath();
    ctx.arc(0, 0, rayon, -Math.PI / 2, Math.PI / 2, false);
    if (c >= 0) ctx.ellipse(0, 0, rx, rayon, 0, Math.PI / 2, Math.PI * 1.5, false);
    else ctx.ellipse(0, 0, rx, rayon, 0, Math.PI / 2, -Math.PI / 2, true);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /* Disque d'une planète : simple pastille de loin, vraie texture calculée dès qu'il devient gros.
     Renvoie le rayon dessiné, en pixels CSS. */
  function dessinerDisque(id, couleur, p, rayonReel, rayonMin, date, adoucir) {
    const rendu = window.PlaneteRendu;
    /* Sous ~3 px, le calcul de texture n'apporterait rien : la pastille suffit. */
    if (rendu && rayonReel >= 3) {
      const sprite = rendu.image(id, date, position, rayonReel, ratio, adoucir ? { adoucir: true } : null);
      if (sprite) {
        const r = sprite.rayonCss * sprite.marge;
        ctx.drawImage(sprite.canvas, p[0] - r, p[1] - r, r * 2, r * 2);
        return sprite.rayonCss;
      }
    }
    const rayon = Math.max(rayonMin, rayonReel);
    if (couleur) ctx.fillStyle = couleur;
    ctx.beginPath();
    ctx.arc(p[0], p[1], rayon, 0, DEUX_PI);
    ctx.fill();
    return rayon;
  }

  /* Rayon à l'écran d'un corps, en pixels CSS (taille apparente réelle). */
  function rayonCorps(id, v, base, echelle) {
    if (!window.PlaneteRendu) return 0;
    const info = window.PlaneteRendu.info(id, heureSimulee(), position);
    if (!info) return 0;
    const zc = v[0] * base.f[0] + v[1] * base.f[1] + v[2] * base.f[2];
    return Math.tan(info.rayonRad) * echelle * (2 / (1 + zc));
  }

  /* L'air diffuse la lumière de la Lune : halo d'autant plus large et dense que l'astre est bas
     sur l'horizon et la phase forte. Atmosphère décochée : aucun halo, disque net. */
  function dessinerHaloLune(p, rayon, phaseDeg, hauteurDeg) {
    const phase = (1 + Math.cos(phaseDeg * RAD)) / 2;   // 0 = nouvelle, 1 = pleine
    const air = borner((20 - hauteurDeg) / 20, 0, 1);   // 1 au ras de l'horizon
    const portee = rayon * (1.8 + 1.4 * air);
    const opacite = (0.12 + 0.26 * air) * (0.35 + 0.65 * phase);
    const halo = ctx.createRadialGradient(p[0], p[1], rayon * 0.82, p[0], p[1], portee);
    halo.addColorStop(0, `rgba(255, 246, 226, ${opacite})`);
    halo.addColorStop(0.35, `rgba(255, 240, 214, ${opacite * 0.45})`);
    halo.addColorStop(1, "rgba(255, 238, 210, 0)");
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(p[0], p[1], portee, 0, DEUX_PI);
    ctx.fill();
    ctx.restore();
  }

  /* Éclat d'une planète quand le jour monte. Le ciel diurne écrase tout : les planètes perdent
     leur lumière au point de disparaître, sauf les plus brillantes (Vénus reste devinable en
     plein jour, comme dans la réalité). Renvoie 1 la nuit, et aussi atmosphère décochée puisque
     le fond reste alors noir. */
  function facteurJour(hauteurSoleil, mag) {
    if (!reglages.atmosphere) return 1;
    /* 0 tant que le Soleil est sous −6° (fin du crépuscule civil), 1 dès qu'il atteint l'horizon. */
    const jour = borner((hauteurSoleil + 6) / 6, 0, 1);
    if (jour <= 0) return 1;
    /* Magnitude encore devinable dans ce ciel : 4,6 au crépuscule, −2,4 en plein jour. */
    const seuil = 4.6 - 7 * jour;
    const marge = borner((seuil - mag) / 2.5, 0, 1);   // 1 : nettement plus brillante que le fond
    const reste = 0.02 + 0.12 * marge * marge;
    return 1 - jour * (1 - reste);
  }

  function dessinerCorps(corps, lstDeg, vSoleil, base, echelle, cx, cy, boost, limite, hauteurSoleil) {
    ctx.font = "12px Poppins, system-ui, sans-serif";
    ctx.textAlign = "left";
    const surEcran = (p) => p && p[0] > -30 && p[0] < largeur + 30 && p[1] > -30 && p[1] < hauteur + 30;

    for (const pl of corps.planetes) {
      if (pl.mag > limite) continue;
      const vp = Astro.versHorizon(pl.ra, pl.dec, position.lat, lstDeg);
      const p = versEcran(vp, base, echelle, cx, cy);
      if (!surEcran(p)) continue;
      const eclat = facteurJour(hauteurSoleil, pl.mag);
      /* En plein jour, une planète éteinte n'a plus rien à montrer : on l'omet, nom compris. */
      if (eclat < 0.01) continue;
      const zc = vp[0] * base.f[0] + vp[1] * base.f[1] + vp[2] * base.f[2];
      const info = window.PlaneteRendu && window.PlaneteRendu.info(pl.id, heureSimulee(), position);
      const rayonReel = info ? Math.tan(info.rayonRad) * echelle * (2 / (1 + zc)) : 0;
      ctx.save();
      ctx.globalAlpha = eclat;
      const rayon = dessinerDisque(pl.id, pl.couleur, p, rayonReel, borner(3.6 - 0.5 * pl.mag, 2, 6.5) * boost, heureSimulee());
      if (reglages.noms) {
        ctx.fillStyle = "rgba(255, 236, 190, 0.95)";
        ctx.fillText(pl.nom, p[0] + rayon + 5, p[1] - 5);
      }
      ctx.restore();
    }

    const l = corps.lune;
    const vLune = Astro.versHorizon(l.ra, l.dec, position.lat, lstDeg);
    const p = versEcran(vLune, base, echelle, cx, cy);
    if (!surEcran(p)) return;
    const zc = vLune[0] * base.f[0] + vLune[1] * base.f[1] + vLune[2] * base.f[2];
    const rayonReel = (RAYON_LUNE_UA / l.dist) * echelle * (2 / (1 + zc));

    // Direction du Soleil à l'écran : on projette un point voisin de la Lune, sur le grand cercle Lune -> Soleil.
    const ps = vSoleil[0] * vLune[0] + vSoleil[1] * vLune[1] + vSoleil[2] * vLune[2];
    const t = [vSoleil[0] - ps * vLune[0], vSoleil[1] - ps * vLune[1], vSoleil[2] - ps * vLune[2]];
    const nt = Math.hypot(t[0], t[1], t[2]) || 1;
    const voisin = [vLune[0] + (0.01 * t[0]) / nt, vLune[1] + (0.01 * t[1]) / nt, vLune[2] + (0.01 * t[2]) / nt];
    const pv = versEcran(voisin, base, echelle, cx, cy);
    const theta = pv ? Math.atan2(pv[1] - p[1], pv[0] - p[0]) : 0;

    /* La Lune garde toujours sa vraie carte, même dézoomée : un plancher de 9 px la rend
       repérable, mais on ne retombe jamais sur le disque blanc uni d'autrefois. */
    const rayonAffiche = Math.max(9, rayonReel);
    if (window.PlaneteRendu) {
      const sprite = window.PlaneteRendu.image("Moon", heureSimulee(), position, rayonAffiche, ratio,
        { adoucir: reglages.atmosphere, minimumCss: 9 });
      if (sprite) {
        if (reglages.atmosphere) dessinerHaloLune(p, sprite.rayonCss, l.phase, Astro.azimutHauteur(vLune).alt);
        const r = sprite.rayonCss * sprite.marge;
        ctx.drawImage(sprite.canvas, p[0] - r, p[1] - r, r * 2, r * 2);
        if (reglages.noms) {
          ctx.fillStyle = "rgba(255, 236, 190, 0.95)";
          ctx.fillText("Lune", p[0] + sprite.rayonCss + 5, p[1] - 5);
        }
        return;
      }
    }
    /* Module de rendu absent : ancien disque dessiné, pour que la Lune reste visible. */
    dessinerLune(p[0], p[1], rayonAffiche, l.phase, theta);
    if (reglages.noms) {
      ctx.fillStyle = "rgba(255, 236, 190, 0.95)";
      ctx.fillText("Lune", p[0] + rayonAffiche + 5, p[1] - 5);
    }
  }

  /* Un sprite par teinte : halo de la couleur de l'étoile, plus la couleur du centre lumineux. */
  const spritesEtoiles = new Map();
  function aspectEtoile(couleur) {
    const deja = spritesEtoiles.get(couleur);
    if (deja) return deja;
    const m = couleur.match(/\d+/g);
    const r = +m[0], g = +m[1], b = +m[2];
    const melange = (k) => [(r + (255 - r) * k) | 0, (g + (255 - g) * k) | 0, (b + (255 - b) * k) | 0];
    const S = 64;
    const c = document.createElement("canvas");
    c.width = c.height = S;
    const g2 = c.getContext("2d");
    const o = S / 2;
    const grad = g2.createRadialGradient(o, o, 0, o, o, o);
    const clair = melange(0.72);
    grad.addColorStop(0, `rgba(${clair[0]},${clair[1]},${clair[2]},1)`);
    grad.addColorStop(0.22, `rgba(${r},${g},${b},0.95)`);
    grad.addColorStop(0.45, `rgba(${r},${g},${b},0.55)`);
    grad.addColorStop(0.75, `rgba(${r},${g},${b},0.16)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    g2.fillStyle = grad;
    g2.beginPath();
    g2.arc(o, o, o, 0, DEUX_PI);
    g2.fill();
    const coeur = melange(0.88);
    const aspect = { sprite: c, coeur: `rgb(${coeur[0]},${coeur[1]},${coeur[2]})` };
    spritesEtoiles.set(couleur, aspect);
    return aspect;
  }

  function dessiner() {
    /* Un seul instant pour toute l'image, même si dessiner() est appelé hors de la boucle
       (redimensionnement, retour au premier plan...). */
    if (instantImage === null) return aInstantFige(dessinerImage);
    return dessinerImage();
  }

  function dessinerImage() {
    aRedessiner = false;
    if (astreSuivi && !animation && !centrage) suivreAstre();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    const maintenant = heureSimulee();
    const lstDeg = Astro.tempsSideralLocal(maintenant, position.lon);
    const soleil = Astro.positionSoleil(maintenant);
    const vSoleil = Astro.versHorizon(soleil.ra, soleil.dec, position.lat, lstDeg);
    const hauteurSoleil = Astro.azimutHauteur(vSoleil).alt;

    const base = Astro.baseCamera(vue.az, vue.alt);
    const echelle = (hauteur / 2) / (2 * Math.tan((vue.fov * RAD) / 4));
    const cx = largeur / 2;
    const cy = hauteur / 2;
    const boost = Math.min(3, Math.pow(80 / vue.fov, 0.3));

    /* Matrice des objets au catalogue J2000 (précession incluse), de l'équatorial vers l'écran. */
    const Hz = Astro.matriceHorizon(position.lat, lstDeg);
    const MH = Astro.mulMat(Hz, Astro.matricePrecession(maintenant));
    const MJ = Astro.mulMat(Astro.matriceCamera(base), MH);
    const MD = Astro.mulMat(Astro.matriceCamera(base), Hz); // pour ce qui est défini dans le repère équatorial de la date

    /* Fond : dégradé de l'atmosphère ancré sur l'horizon, ou espace noir. */
    if (reglages.atmosphere) {
      const couleurs = Astro.couleursCiel(hauteurSoleil);
      const yHorizon = cy + 2 * Math.tan((vue.alt * RAD) / 2) * echelle;
      const hautPx = Math.max(60, 2 * Math.tan((35 * RAD)) * echelle);
      const fond = ctx.createLinearGradient(0, yHorizon - hautPx, 0, yHorizon);
      fond.addColorStop(0, couleurs.haut);
      fond.addColorStop(1, couleurs.bas);
      ctx.fillStyle = fond;
    } else {
      ctx.fillStyle = "#02040a";
    }
    ctx.fillRect(0, 0, largeur, hauteur);

    dessinerVoieLactee(MJ, echelle, hauteurSoleil, base);

    if (reglages.lignes) dessinerGrille(base, echelle, cx, cy);
    if (reglages.grilleEquatoriale) dessinerGrilleEquatoriale(MD, echelle, cx, cy);
    if (reglages.ecliptique) dessinerEcliptique(MD, maintenant, echelle, cx, cy);

    /* Étoiles : même teinte qu'avant, mais un centre éclairci et un halo qui s'éteint. */
    const limite = reglages.atmosphere ? Astro.magnitudeLimite(hauteurSoleil, reglages.magLimite) : reglages.magLimite;
    /* La Lune et les planètes restent visibles dans un ciel de jour ou au crépuscule : la limite
       de magnitude du fond étoilé (qui tombe à −99 en plein jour) ne les concerne pas. */
    const limiteCorps = reglages.magLimite;
    dessinerPhotos(MJ, echelle, cx, cy, limite);
    if (reglages.galaxies || reglages.nebuleuses || reglages.amas) dessinerProfond(MJ, echelle, cx, cy, limite);
    let couleur = "";
    let aspect = null;
    for (let i = 0; i < etoiles.n; i++) {
      const mag = etoiles.mag[i];
      if (mag > limite) continue;
      const x = etoiles.x[i];
      const y = etoiles.y[i];
      const z = etoiles.z[i];
      const zc = MJ[6] * x + MJ[7] * y + MJ[8] * z;
      if (zc < -0.9) continue;
      const k = (2 / (1 + zc)) * echelle;
      const sx = cx + (MJ[0] * x + MJ[1] * y + MJ[2] * z) * k;
      const sy = cy - (MJ[3] * x + MJ[4] * y + MJ[5] * z) * k;
      if (sx < -28 || sx > largeur + 28 || sy < -28 || sy > hauteur + 28) continue;

      const rayon = Math.max(0.45, Math.min(4.2, 3.4 - 0.46 * mag)) * boost;
      ctx.globalAlpha = Math.min(borner(1.25 - 0.13 * mag, 0.5, 1), borner(limite - mag + 0.5, 0, 1)) * LUMINOSITE_ETOILES;
      if (etoiles.couleur[i] !== couleur) {
        couleur = etoiles.couleur[i];
        aspect = aspectEtoile(couleur);
      }
      const d = rayon * 3.2;
      ctx.drawImage(aspect.sprite, sx - d, sy - d, d * 2, d * 2);
      if (vue.fov > 1) {
        ctx.fillStyle = aspect.coeur;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.55, rayon * 0.38), 0, DEUX_PI);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    /* Constellations : lignes et noms */
    if (reglages.constellations && constellations.n > 0) dessinerConstellations(MJ, echelle, cx, cy);

    /* Soleil, planètes, Lune */
    const pSoleil = dessinerSoleil(vSoleil, base, echelle, cx, cy, boost);
    let corps = null;
    if (astronomieOk) {
      try {
        corps = calculerCorps(maintenant);
        dessinerCorps(corps, lstDeg, vSoleil, base, echelle, cx, cy, boost, limiteCorps, hauteurSoleil);
      } catch (erreur) {
        astronomieOk = false;
        ajouterMessage("Planètes et Lune indisponibles : " + erreur.message);
      }
    }

    /* Noms des étoiles et du Soleil */
    if (reglages.noms) {
      ctx.font = "12px Poppins, system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(185, 218, 255, 0.92)";
      const seuil = borner(2.2 + 2.5 * Math.log2(80 / vue.fov), 1.6, 6.5);
      for (const s of noms) {
        if (s.mag > seuil || s.mag > limite) continue;
        const p = projeterJ2000(MJ, s.vx, s.vy, s.vz, echelle, cx, cy);
        if (!p || p[0] < 0 || p[0] > largeur || p[1] < 0 || p[1] > hauteur) continue;
        ctx.fillText(s.nom, p[0] + 7, p[1] - 6);
      }
      if (pSoleil) ctx.fillText("Soleil", pSoleil[0] + 12, pSoleil[1] - 10);
    }

    /* Mémorise la vue (pour retrouver l'astre touché) et repère l'astre sélectionné */
    derniereVue = { maintenant, lstDeg, vSoleil, base, echelle, cx, cy, MJ, MH, limite, limiteCorps, corps };
    dessinerSelection(derniereVue);

    /* Sol (paysage) et points cardinaux */
    const panoramaActif = reglages.paysage && PANORAMA.pret;
    if (reglages.paysage && !PANORAMA.pret) dessinerPaysage(hauteurSoleil, base, echelle, cx, cy);
    if (PANORAMA.visible !== panoramaActif) { PANORAMA.visible = panoramaActif; canvasPano.hidden = !panoramaActif; }
    if (panoramaActif) dessinerPanorama(base, echelle, hauteurSoleil);

    if (reglages.lignes || reglages.paysage) {
      ctx.font = "700 15px Poppins, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
      for (const [lettre, az] of POINTS_CARDINAUX) {
        const p = versEcran(vecteur(az, 2), base, echelle, cx, cy);
        if (p && p[0] > 10 && p[0] < largeur - 10 && p[1] > 10 && p[1] < hauteur - 10) ctx.fillText(lettre, p[0], p[1]);
      }
    }
  }

  /* ---------- Heure et date ---------- */
  const curseurHeure = $("curseur-heure");
  let glisseHeure = false; // vrai tant que l'utilisateur manipule le curseur

  /* Instant figé pendant le calcul d'une image. À grande vitesse du temps, deux appels
     successifs à Date.now() tombent sur deux instants différents : la caméra visait alors
     l'astre à l'instant T et le ciel était dessiné à T + quelques dixièmes de ms, ce qui
     suffisait à faire dériver l'astre de plusieurs degrés. Une seule heure par image règle ça. */
  let instantImage = null;
  function heureSimulee() { return new Date(instantImage !== null ? instantImage : tempsSimMs()); }

  /* Exécute fn avec une heure simulée figée (celle de l'image en cours s'il y en a une). */
  function aInstantFige(fn) {
    if (instantImage !== null) return fn();
    instantImage = tempsSimMs();
    try { return fn(); } finally { instantImage = null; }
  }

  function majHorloge() {
    const d = heureSimulee();
    const heure = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    const date = d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
    $("ciel-heure").textContent = heure;
    $("ciel-date").textContent = date;
    $("reg-heure").textContent = heure;
    $("reg-date").textContent = date;
    if (!glisseHeure) {
      curseurHeure.value = String(d.getHours() * 60 + d.getMinutes());
      curseurHeure.setAttribute("aria-valuetext", heure);
    }
    aRedessiner = true; // le ciel tourne : on rafraîchit chaque seconde
    rafraichirFiche();
  }

  function decalerMinutes(minutes) { fixerTemps(tempsSimMs() + minutes * 60000); majHorloge(); }

  function decalerJours(jours) {
    const d = heureSimulee();
    d.setDate(d.getDate() + jours); // garde la même heure locale, même au changement d'heure
    fixerTemps(d.getTime());
    majHorloge();
  }

  function revenirAMaintenant() {
    fixerTemps(Date.now());
    vitesse = 1;
    limiteAtteinte = false;
    curseurVitesse.value = "0";
    afficherVitesse();
    majHorloge();
  }

  /* ---- Vitesse d'écoulement du temps : curseur au centre = temps réel, à droite = futur, à gauche = passé ---- */
  const curseurVitesse = $("curseur-vitesse");

  function vitesseDepuisCurseur(s) {
    if (s === 0) return 1; // centre : temps réel
    const a = Math.pow(10, (Math.abs(s) / 100) * PUISSANCE_VITESSE_MAX); // de ×1,5 à ×1 000 000, de plus en plus vite vers les bords
    return s > 0 ? a : -a;
  }

  function texteVitesse() {
    if (limiteAtteinte) return "limite atteinte (années 1000 à 3000)";
    if (vitesse === 1) return "×1 (temps réel)";
    const a = Math.abs(vitesse);
    const signe = vitesse < 0 ? "−" : "";
    let base = `${signe}×${a < 10 ? nf(a, 1) : Math.round(a).toLocaleString("fr-FR")}`;
    if (a >= 60) {
      const [valeur, unite] = a >= 31557600 ? [a / 31557600, "an"] : a >= 86400 ? [a / 86400, "j"] : a >= 3600 ? [a / 3600, "h"] : [a / 60, "min"];
      base += ` (≈ ${valeur < 10 ? nf(valeur, 1) : Math.round(valeur).toLocaleString("fr-FR")} ${unite}/s)`;
    }
    return base;
  }

  function afficherVitesse() {
    const t = texteVitesse();
    $("vitesse-valeur").textContent = t;
    curseurVitesse.setAttribute("aria-valuetext", t);
  }

  curseurVitesse.addEventListener("input", () => {
    let s = Number(curseurVitesse.value);
    if (Math.abs(s) < 3) { s = 0; curseurVitesse.value = "0"; } // zone d'accroche au centre
    fixerTemps(tempsSimMs()); // le temps repart de l'heure affichée, à la nouvelle vitesse
    vitesse = vitesseDepuisCurseur(s);
    limiteAtteinte = false;
    afficherVitesse();
  });

  /* Le temps simulé ne dépasse pas les années 1000 à 3000 : on s'arrête à la limite. */
  function verifierLimites() {
    if (vitesse === 0) return;
    const t = tempsSimMs();
    if (t > LIMITE_MAX || t < LIMITE_MIN) {
      fixerTemps(t > LIMITE_MAX ? LIMITE_MAX : LIMITE_MIN);
      vitesse = 0;
      limiteAtteinte = true;
      afficherVitesse();
      majHorloge();
    }
  }

  /* Curseur : règle l'heure de la journée affichée (de 0 h 00 à 23 h 59), la date ne change pas. */
  function fixerMinutesDuJour(minutes) {
    const d = heureSimulee();
    d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    fixerTemps(d.getTime());
    majHorloge();
  }

  curseurHeure.addEventListener("pointerdown", () => { glisseHeure = true; });
  curseurHeure.addEventListener("input", () => {
    glisseHeure = true;
    fixerMinutesDuJour(Number(curseurHeure.value));
  });
  ["pointerup", "pointercancel", "change", "blur"].forEach((t) => {
    curseurHeure.addEventListener(t, () => { glisseHeure = false; majHorloge(); });
  });

  /* Appui maintenu : répète l'action, puis accélère. */
  function lierRepetition(bouton, action) {
    let delai = null;
    let intervalle = null;
    let compte = 0;
    const arreter = () => { clearTimeout(delai); clearInterval(intervalle); delai = null; intervalle = null; };
    bouton.addEventListener("pointerdown", () => {
      arreter();
      compte = 0;
      action(1);
      delai = setTimeout(() => {
        intervalle = setInterval(() => { compte++; action(compte > 12 ? 6 : 1); }, 110);
      }, 450);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach((t) => bouton.addEventListener(t, arreter));
    bouton.addEventListener("click", (e) => { if (e.detail === 0) action(1); }); // clavier
  }

  lierRepetition($("h-moins"), (m) => decalerMinutes(-10 * m));
  lierRepetition($("h-plus"), (m) => decalerMinutes(10 * m));
  lierRepetition($("d-moins"), (m) => decalerJours(-m));
  lierRepetition($("d-plus"), (m) => decalerJours(m));
  $("h-reset").addEventListener("click", revenirAMaintenant);
  $("d-reset").addEventListener("click", revenirAMaintenant);

  /* ---------- Gestes : glisser pour tourner, pincer ou molette pour zoomer ---------- */
  const pointeurs = new Map();
  let distancePrecedente = 0;
  let debutAppui = null;

  canvas.addEventListener("pointerdown", (e) => {
    animation = null;
    centrage = null;
    canvas.setPointerCapture(e.pointerId);
    pointeurs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    debutAppui = pointeurs.size === 1 ? { x: e.clientX, y: e.clientY } : null;
    distancePrecedente = 0;
  });

  canvas.addEventListener("pointermove", (e) => {
    const avant = pointeurs.get(e.pointerId);
    if (!avant) return;
    const apres = { x: e.clientX, y: e.clientY };

    if (pointeurs.size === 1) {
      const degParPixel = vue.fov / hauteur;
      const facteur = Math.max(0.2, Math.cos(vue.alt * RAD));
      vue.az = (((vue.az - ((apres.x - avant.x) * degParPixel) / facteur) % 360) + 360) % 360;
      vue.alt = borner(vue.alt + (apres.y - avant.y) * degParPixel, -90, 90);
    } else if (pointeurs.size === 2) {
      pointeurs.set(e.pointerId, apres);
      const [a, b] = [...pointeurs.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distancePrecedente > 0 && distance > 0) {
        const facteur = Math.pow(distancePrecedente / distance, 0.75);
        vue.fov = borner(vue.fov * facteur, FOV_MIN, FOV_MAX);
      }
      distancePrecedente = distance;
    }
    pointeurs.set(e.pointerId, apres);
    aRedessiner = true;
  });

  function relacher(e) {
    // Un simple appui (sans glisser) sur le ciel referme le panneau.
    if (e.type === "pointerup" && debutAppui && pointeurs.size === 1
        && Math.hypot(e.clientX - debutAppui.x, e.clientY - debutAppui.y) < 6) {
      if (!panneau.hidden) {
        fermerPanneau();
      } else {
        const objet = trouverObjet(e.clientX, e.clientY);
        arreterSuivi(); // un appui sur le ciel rend la main à la vue libre
        if (objet) ouvrirFiche(objet);
        else fermerFiche();
      }
    }
    pointeurs.delete(e.pointerId);
    distancePrecedente = 0;
    debutAppui = null;
  }
  canvas.addEventListener("pointerup", relacher);
  canvas.addEventListener("pointercancel", relacher);

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    animation = null;
    centrage = null;
    /* Sur une plage aussi large, un facteur constant par cran reste régulier.
       On garde le point sous le curseur à peu près fixe en tournant légèrement la vue. */
    const avant = vue.fov;
    vue.fov = borner(avant * Math.exp(borner(e.deltaY, -180, 180) * 0.0018), FOV_MIN, FOV_MAX);
    /* Le point du ciel sous le curseur ne bouge pas : le centre se décale d'autant.
       Astre suivi : on zoome sur lui, sans décalage — suivreAstre recadre à l'image suivante. */
    const delta = astreSuivi ? 0 : (avant - vue.fov) / hauteur;
    if (delta && e.clientX !== undefined) {
      const fact = Math.max(0.05, Math.cos(vue.alt * RAD));
      vue.az = (((vue.az + ((e.clientX - largeur / 2) * delta) / fact) % 360) + 360) % 360;
      vue.alt = borner(vue.alt - (e.clientY - hauteur / 2) * delta, -90, 90);
    }
    aRedessiner = true;
  }, { passive: false });

  /* ---------- Panneau de réglages ---------- */
  const boutonMenu = $("btn-menu");
  const panneau = $("panneau");
  const horloge = $("horloge");

  function ouvrirPanneau() {
    fermerFiche();
    $("message-ciel").style.visibility = "hidden"; // les messages d'installation passeraient sous le panneau
    panneau.hidden = false;
    boutonMenu.hidden = true;
    horloge.hidden = true; // l'heure est alors affichée dans le panneau
    boutonMenu.setAttribute("aria-expanded", "true");
  }

  function fermerPanneau() {
    if (panneau.hidden) return;
    panneau.hidden = true;
    $("message-ciel").style.visibility = "";
    boutonMenu.hidden = false;
    horloge.hidden = false;
    boutonMenu.setAttribute("aria-expanded", "false");
  }

  boutonMenu.addEventListener("click", ouvrirPanneau);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fermerPanneau(); });

  /* État des photos réelles : nombre d'images chargées, et la première erreur rencontrée.
     C'est le moyen le plus direct de voir, sur le site publié, ce qui ne se charge pas. */
  function majEtatPhotos(e) {
    const zone = $("etat-photos");
    if (!zone) return;
    if (!e.demandees) { zone.textContent = ""; return; }
    if (e.erreurs) {
      zone.textContent = `${e.pretes} photo(s) chargée(s), ${e.erreurs} introuvable(s). Première : ${e.premierEchec}`;
    } else {
      zone.textContent = `${e.pretes} photo(s) chargée(s) sur ${e.demandees} demandée(s).`;
    }
  }

  const interrupteurs = document.querySelectorAll("[data-reglage]");

  function appliquerReglages() {
    for (const b of interrupteurs) b.checked = Boolean(reglages[b.dataset.reglage]);
    $("voile").hidden = !reglages.nuit;
    document.body.classList.toggle("nuit", reglages.nuit);
    $("mag-limite").value = String(reglages.magLimite);
    $("mag-valeur").textContent = reglages.magLimite.toFixed(1).replace(".", ",");
    aRedessiner = true;
  }

  for (const b of interrupteurs) {
    b.addEventListener("change", () => {
      reglages[b.dataset.reglage] = b.checked;
      sauverReglages();
      appliquerReglages();
    });
  }

  const dialogueCarte = $("dialogue-carte");
  $("btn-reglages").addEventListener("click", () => dialogueCarte.showModal());
  $("btn-fermer-carte").addEventListener("click", () => dialogueCarte.close());
  dialogueCarte.addEventListener("click", (e) => { // un clic à côté du panneau le referme
    const r = dialogueCarte.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialogueCarte.close();
  });
  $("mag-limite").addEventListener("input", (e) => {
    reglages.magLimite = borner(parseFloat(e.target.value), 3, 6.5);
    sauverReglages();
    appliquerReglages();
  });

  /* ---------- Fiche d'information : toucher un astre pour en savoir plus ---------- */
  const GREC = {
    Alp: "α", Bet: "β", Gam: "γ", Del: "δ", Eps: "ε", Zet: "ζ", Eta: "η", The: "θ", Iot: "ι", Kap: "κ", Lam: "λ", Mu: "μ",
    Nu: "ν", Xi: "ξ", Omi: "ο", Pi: "π", Rho: "ρ", Sig: "σ", Tau: "τ", Ups: "υ", Phi: "φ", Chi: "χ", Psi: "ψ", Ome: "ω",
  };
  const CONSTELLATIONS_FR = {
    And: "Andromède", Ant: "Machine pneumatique", Aps: "Oiseau de paradis", Aqr: "Verseau", Aql: "Aigle", Ara: "Autel",
    Ari: "Bélier", Aur: "Cocher", Boo: "Bouvier", Cae: "Burin", Cam: "Girafe", Cnc: "Cancer", CVn: "Chiens de chasse",
    CMa: "Grand Chien", CMi: "Petit Chien", Cap: "Capricorne", Car: "Carène", Cas: "Cassiopée", Cen: "Centaure",
    Cep: "Céphée", Cet: "Baleine", Cha: "Caméléon", Cir: "Compas", Col: "Colombe", Com: "Chevelure de Bérénice",
    CrA: "Couronne australe", CrB: "Couronne boréale", Crv: "Corbeau", Crt: "Coupe", Cru: "Croix du Sud", Cyg: "Cygne",
    Del: "Dauphin", Dor: "Dorade", Dra: "Dragon", Equ: "Petit Cheval", Eri: "Éridan", For: "Fourneau", Gem: "Gémeaux",
    Gru: "Grue", Her: "Hercule", Hor: "Horloge", Hya: "Hydre", Hyi: "Hydre mâle", Ind: "Indien", Lac: "Lézard",
    Leo: "Lion", LMi: "Petit Lion", Lep: "Lièvre", Lib: "Balance", Lup: "Loup", Lyn: "Lynx", Lyr: "Lyre", Men: "Table",
    Mic: "Microscope", Mon: "Licorne", Mus: "Mouche", Nor: "Règle", Oct: "Octant", Oph: "Ophiuchus", Ori: "Orion",
    Pav: "Paon", Peg: "Pégase", Per: "Persée", Phe: "Phénix", Pic: "Peintre", Psc: "Poissons", PsA: "Poisson austral",
    Pup: "Poupe", Pyx: "Boussole", Ret: "Réticule", Sge: "Flèche", Sgr: "Sagittaire", Sco: "Scorpion", Scl: "Sculpteur",
    Sct: "Écu de Sobieski", Ser: "Serpent", Sex: "Sextant", Tau: "Taureau", Tel: "Télescope", Tri: "Triangle",
    TrA: "Triangle austral", Tuc: "Toucan", UMa: "Grande Ourse", UMi: "Petite Ourse", Vel: "Voiles", Vir: "Vierge",
    Vol: "Poisson volant", Vul: "Petit Renard",
  };
  const FAMILLES_FR = { G: "Galaxie", OC: "Amas ouvert", GC: "Amas globulaire", PN: "Nébuleuse planétaire", N: "Nébuleuse", SNR: "Rémanent de supernova" };
  /* Noms français des objets les plus connus : OpenNGC ne fournit que les noms anglais
     (« Andromeda Galaxy »), et on tape naturellement « andromède » dans la recherche. */
  const NOMS_FR = {
    "M1": "Nébuleuse du Crabe", "M8": "Nébuleuse de la Lagune", "M13": "Grand amas d'Hercule",
    "M16": "Nébuleuse de l'Aigle", "M17": "Nébuleuse Oméga", "M20": "Nébuleuse Trifide",
    "M27": "Nébuleuse de l'Haltère", "M31": "Galaxie d'Andromède", "M33": "Galaxie du Triangle",
    "M42": "Nébuleuse d'Orion", "M44": "Amas de la Crèche", "M45": "Les Pléiades",
    "M51": "Galaxie du Tourbillon", "M57": "Nébuleuse de l'Anneau", "M63": "Galaxie du Tournesol",
    "M64": "Galaxie de l'Œil noir", "M76": "Petit Haltère", "M81": "Galaxie de Bode",
    "M82": "Galaxie du Cigare", "M83": "Galaxie du Moulinet austral", "M97": "Nébuleuse du Hibou",
    "M101": "Galaxie du Moulinet", "M104": "Galaxie du Sombrero",
    "NGC 7000": "Nébuleuse Amérique du Nord", "NGC 6960": "Dentelles du Cygne",
    "NGC 7293": "Nébuleuse de l'Hélice",
  };
  const TYPES_PLANETES = {
    Mercury: "Planète tellurique", Venus: "Planète tellurique", Mars: "Planète tellurique", Jupiter: "Planète géante gazeuse",
    Saturn: "Planète géante gazeuse, avec anneaux", Uranus: "Planète géante de glaces", Neptune: "Planète géante de glaces",
  };
  const CLASSES_SPECTRALES = { O: "bleue, très chaude", B: "bleu-blanc", A: "blanche", F: "blanc-jaune", G: "jaune", K: "orange", M: "rouge" };
  // Noms dont l'article français porte un autre titre (la recherche Wikipédia gère déjà la plupart des variantes).
  const WIKI_NOMS = { Polaris: "Étoile polaire", Vega: "Véga" };
  const WIKI_PLANETES = {
    Mercury: "Mercure (planète)", Venus: "Vénus (planète)", Mars: "Mars (planète)", Jupiter: "Jupiter (planète)",
    Saturn: "Saturne (planète)", Uranus: "Uranus (planète)", Neptune: "Neptune (planète)",
  };
  const POINTS_16 = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
  const UA_EN_KM = 149597870.7;

  let derniereVue = null;      // paramètres de la dernière image dessinée, pour retrouver ce que le doigt touche
  let selection = null;        // astre sélectionné : { genre, ... }
  let ficheCourante = null;
  let animation = null;        // animation de zoom ("Zoomer sur l'astre")
  let centrage = null;         // glissement vers l'astre centré, cible recalculée à chaque image

  const nf = (v, d) => v.toFixed(d === undefined ? 1 : d).replace(".", ",").replace("-", "−");
  const fmtHeure = (d) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const fmtJour = (d) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "long" });

  function fmtAD(raDeg) {
    const total = Math.round((((raDeg % 360) + 360) % 360) / 15 * 60) % 1440;
    return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")} min`;
  }

  function fmtDec(decDeg) {
    const total = Math.round(Math.abs(decDeg) * 60);
    return `${decDeg < 0 ? "−" : "+"}${Math.floor(total / 60)}° ${String(total % 60).padStart(2, "0")}′`;
  }

  function hauteurAzimut(raDeg, decDeg, date) {
    const lst = Astro.tempsSideralLocal(date, position.lon);
    return Astro.azimutHauteur(Astro.versHorizon(raDeg, decDeg, position.lat, lst));
  }

  /* Lever, culmination et coucher sur la journée affichée, par échantillonnage toutes les 10 minutes. */
  function evenementsJour(positionAt, seuil) {
    const debut = heureSimulee();
    debut.setHours(0, 0, 0, 0);
    const pas = 10 * 60000;
    const alts = [];
    let lever = null;
    let coucher = null;
    for (let i = 0; i <= 144; i++) {
      const t = new Date(debut.getTime() + i * pas);
      const p = positionAt(t);
      alts.push(hauteurAzimut(p.ra, p.dec, t).alt);
      if (i > 0) {
        const a0 = alts[i - 1];
        const a1 = alts[i];
        const f = (seuil - a0) / (a1 - a0);
        if (a0 < seuil && a1 >= seuil && !lever) lever = new Date(debut.getTime() + (i - 1 + f) * pas);
        if (a0 >= seuil && a1 < seuil && !coucher) coucher = new Date(debut.getTime() + (i - 1 + f) * pas);
      }
    }
    let imax = 0;
    alts.forEach((a, i) => { if (a > alts[imax]) imax = i; });
    let culmination = null;
    if (imax > 0 && imax < 144) {
      const [a, b, c] = [alts[imax - 1], alts[imax], alts[imax + 1]];
      const denom = a - 2 * b + c;
      const decalage = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
      culmination = { t: new Date(debut.getTime() + (imax + decalage) * pas), alt: b - 0.25 * (a - c) * decalage };
    }
    return { lever, coucher, culmination, toujoursAuDessus: alts.every((a) => a >= seuil), toujoursEnDessous: alts.every((a) => a < seuil) };
  }

  function lignesHoraires(ev) {
    if (ev.toujoursAuDessus) return [["Aujourd'hui", "toujours au-dessus de l'horizon"]];
    if (ev.toujoursEnDessous) return [["Aujourd'hui", "reste sous l'horizon"]];
    return [
      ["Lever", ev.lever ? fmtHeure(ev.lever) : "pas aujourd'hui"],
      ["Culmination", ev.culmination ? `${fmtHeure(ev.culmination.t)}, à ${nf(ev.culmination.alt, 0)}°` : "pas aujourd'hui"],
      ["Coucher", ev.coucher ? fmtHeure(ev.coucher) : "pas aujourd'hui"],
    ];
  }

  function vecteurHorizonJ2000(x, y, z, date) {
    const lst = Astro.tempsSideralLocal(date, position.lon);
    const M = Astro.mulMat(Astro.matriceHorizon(position.lat, lst), Astro.matricePrecession(date));
    return [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z];
  }

  /* Coordonnées de la date d'un point fixe défini en J2000 (pour calculer son lever et son coucher). */
  function equatorialDeLaDate(x, y, z, date) {
    const P = Astro.matricePrecession(date);
    const v = [P[0] * x + P[1] * y + P[2] * z, P[3] * x + P[4] * y + P[5] * z, P[6] * x + P[7] * y + P[8] * z];
    return { ra: ((Math.atan2(v[1], v[0]) / RAD) + 360) % 360, dec: Math.asin(Math.max(-1, Math.min(1, v[2]))) / RAD };
  }

  function classeCouleur(ci) {
    if (ci < 0) return "bleue";
    if (ci < 0.3) return "blanche";
    if (ci < 0.6) return "blanc-jaune";
    if (ci < 0.8) return "jaune";
    if (ci < 1.4) return "orange";
    return "rouge";
  }

  /* "9Alp CMa" -> "α CMa" : la lettre grecque suffit, le numéro de Flamsteed n'apporte rien au lecteur. */
  function nomBayer(bf) {
    return bf.trim().split(/\s+/).map((mot) => {
      const m = /^(\d*)([A-Z][a-z]{2})(\d*)$/.exec(mot);
      return m && GREC[m[2]] ? `${GREC[m[2]]}${m[3]}` : mot;
    }).join(" ");
  }

  /* Recherche sur Wikipédia en français : ouvre directement l'article quand le titre existe, sinon la liste des résultats. */
  function urlWikipedia(requete) {
    return "https://fr.wikipedia.org/w/index.php?title=Sp%C3%A9cial:Recherche&go=Go&search=" + encodeURIComponent(requete);
  }

  function jourCle() { return heureSimulee().toDateString(); }

  function decrireEtoile(i) {
    const cle = etoiles.raDeg[i] + "_" + etoiles.decDeg[i];
    const proprio = nomsParCle.get(cle);
    const det = detailsEtoiles.get(cle); // [ra, dec, désignation, constellation, type spectral, distance en a.l., hip]
    const bayer = det && det[2] ? nomBayer(det[2]) : "";
    const lignes = [["Magnitude", nf(etoiles.mag[i], 2)]];
    if (bayer && proprio) lignes.push(["Désignation", bayer]);
    if (det && det[3]) lignes.push(["Constellation", CONSTELLATIONS_FR[det[3]] || det[3]]);
    const classe = det && det[4] ? CLASSES_SPECTRALES[det[4].trim().charAt(0).toUpperCase()] : null;
    lignes.push(["Type", det && det[4] ? `${det[4].replace(/\.+/g, "")}${classe ? ` (étoile ${classe})` : ""}` : `étoile ${classeCouleur(etoiles.ci[i])}`]);
    if (det && det[5]) lignes.push(["Distance", `${det[5] < 100 ? nf(det[5], 1) : Math.round(det[5]).toLocaleString("fr-FR")} années-lumière`]);
    if (det && det[6]) lignes.push(["Catalogue Hipparcos", "HIP " + det[6]]);
    lignes.push(["Coordonnées (J2000)", `${fmtAD(etoiles.raDeg[i])}, ${fmtDec(etoiles.decDeg[i])}`]);
    const [x, y, z] = [etoiles.x[i], etoiles.y[i], etoiles.z[i]];
    return {
      titre: proprio || bayer || "Étoile sans nom",
      sous: "Étoile",
      wiki: proprio ? (WIKI_NOMS[proprio] || proprio) : det && det[6] ? "HIP " + det[6] : null,
      statique: lignes,
      position: (date) => vecteurHorizonJ2000(x, y, z, date),
      ephem: { positionAt: () => equatorialDeLaDate(x, y, z, heureSimulee()), seuil: -0.57 },
      extra: [],
    };
  }

  function decrireProfond(i) {
    const [x, y, z] = [profond.x[i], profond.y[i], profond.z[i]];
    const maj = profond.maj[i];
    const min = profond.min[i];
    const taille = maj >= 60 ? `${nf(maj / 60)}° × ${nf(min / 60)}°` : `${nf(maj)}′ × ${nf(min)}′`;
    const lignes = [["Magnitude", profond.magConnue[i] ? nf(profond.mag[i], 1) : "non mesurée"], ["Taille apparente", taille]];
    const nomCourant = NOMS_FR[profond.nom[i]] || profond.commun[i];
    if (nomCourant) lignes.push(["Nom courant", nomCourant]);
    lignes.push(["Coordonnées (J2000)", `${fmtAD(profond.raDeg[i])}, ${fmtDec(profond.decDeg[i])}`]);
    return {
      titre: profond.nom[i],
      sous: FAMILLES_FR[profond.famille[i]] || "Objet du ciel profond",
      wiki: profond.nom[i].replace(/^M(\d+)$/, "Messier $1"),
      statique: lignes,
      position: (date) => vecteurHorizonJ2000(x, y, z, date),
      ephem: { positionAt: () => equatorialDeLaDate(x, y, z, heureSimulee()), seuil: -0.57 },
      extra: [],
    };
  }

  function decrirePlanete(id) {
    const corps = calculerCorps(heureSimulee());
    const p = corps.planetes.find((c) => c.id === id);
    const observateur = new Astronomy.Observer(position.lat, position.lon, 0);
    const minutesLumiere = p.dist * 8.3167;
    const lignes = [["Magnitude", nf(p.mag, 1)]];
    lignes.push(["Distance à la Terre", `${nf(p.dist, 2)} UA (lumière en ${nf(minutesLumiere, minutesLumiere < 60 ? 1 : 0)} min)`]);
    lignes.push(["Distance au Soleil", `${nf(p.helio, 2)} UA`]);
    if (Number.isFinite(p.fraction)) lignes.push(["Partie éclairée", `${Math.round(p.fraction * 100)} %`]);
    return {
      titre: p.nom,
      sous: TYPES_PLANETES[id] || "Planète",
      wiki: WIKI_PLANETES[id] || p.nom,
      statique: lignes,
      position: (date) => {
        const eq = Astronomy.Equator(Astronomy.Body[id], date, observateur, true, true);
        return Astro.versHorizon(eq.ra * 15, eq.dec, position.lat, Astro.tempsSideralLocal(date, position.lon));
      },
      ephem: {
        positionAt: (t) => { const eq = Astronomy.Equator(Astronomy.Body[id], t, observateur, true, true); return { ra: eq.ra * 15, dec: eq.dec }; },
        seuil: -0.57,
      },
      extra: [],
    };
  }

  function nomPhaseLune(angle) {
    const a = ((angle % 360) + 360) % 360;
    if (a < 6.5 || a >= 353.5) return "Nouvelle Lune";
    if (a < 83.5) return "Premier croissant";
    if (a < 96.5) return "Premier quartier";
    if (a < 173.5) return "Gibbeuse croissante";
    if (a < 186.5) return "Pleine Lune";
    if (a < 263.5) return "Gibbeuse décroissante";
    if (a < 276.5) return "Dernier quartier";
    return "Dernier croissant";
  }

  function decrireLune() {
    const date = heureSimulee();
    const corps = calculerCorps(date);
    const l = corps.lune;
    const observateur = new Astronomy.Observer(position.lat, position.lon, 0);
    const lignes = [["Partie éclairée", `${Math.round(((1 + Math.cos(l.phase * RAD)) / 2) * 100)} %`]];
    lignes.push(["Distance à la Terre", `${Math.round(l.dist * UA_EN_KM).toLocaleString("fr-FR")} km`]);
    let sous = "Satellite naturel de la Terre";
    try {
      sous = nomPhaseLune(Astronomy.MoonPhase(date));
      const pleine = Astronomy.SearchMoonPhase(180, date, 40);
      const nouvelle = Astronomy.SearchMoonPhase(0, date, 40);
      if (pleine) lignes.push(["Prochaine pleine Lune", fmtJour(pleine.date)]);
      if (nouvelle) lignes.push(["Prochaine nouvelle Lune", fmtJour(nouvelle.date)]);
    } catch { /* la phase détaillée reste facultative */ }
    return {
      titre: "Lune",
      sous,
      wiki: "Lune",
      statique: lignes,
      position: (d) => {
        const eq = Astronomy.Equator(Astronomy.Body.Moon, d, observateur, true, true);
        return Astro.versHorizon(eq.ra * 15, eq.dec, position.lat, Astro.tempsSideralLocal(d, position.lon));
      },
      ephem: {
        positionAt: (t) => { const eq = Astronomy.Equator(Astronomy.Body.Moon, t, observateur, true, true); return { ra: eq.ra * 15, dec: eq.dec }; },
        seuil: -0.3,
      },
      extra: [],
    };
  }

  function decrireSoleil() {
    const d = heureSimulee();
    const n = Astro.jourJulien(d) - 2451545.0;
    const g = (357.528 + 0.9856003 * n) * RAD;
    const distance = 1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g); // en UA
    return {
      titre: "Soleil",
      sous: "Notre étoile",
      wiki: "Soleil",
      statique: [
        ["Magnitude", "−26,7"],
        ["Distance à la Terre", `${nf(distance, 3)} UA (lumière en ${Math.floor(distance * 8.3167)} min ${Math.round(((distance * 8.3167) % 1) * 60)} s)`],
        ["Type", "naine jaune (type G2)"],
      ],
      position: (date) => {
        const s = Astro.positionSoleil(date);
        return Astro.versHorizon(s.ra, s.dec, position.lat, Astro.tempsSideralLocal(date, position.lon));
      },
      ephem: { positionAt: (t) => Astro.positionSoleil(t), seuil: -0.83 },
      extra: [],
      note: "Ne regarde jamais le Soleil sans filtre solaire certifié.",
    };
  }

  function decrire(obj) {
    if (obj.genre === "etoile") return decrireEtoile(obj.i);
    if (obj.genre === "profond") return decrireProfond(obj.i);
    if (obj.genre === "planete") return decrirePlanete(obj.id);
    if (obj.genre === "lune") return decrireLune();
    return decrireSoleil();
  }

  function calculerHoraires(fiche) {
    if (!fiche.ephem) return [];
    try {
      const ev = evenementsJour(fiche.ephem.positionAt, fiche.ephem.seuil);
      const lignes = lignesHoraires(ev);
      if (fiche.titre === "Soleil" && ev.lever && ev.coucher) {
        const minutes = Math.round((ev.coucher - ev.lever) / 60000);
        lignes.push(["Durée du jour", `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`]);
      }
      return lignes;
    } catch {
      return [];
    }
  }

  /* Photo réelle du corps (Soleil, Lune, planète). Les autres astres n'en ont pas :
     la figure est alors masquée et la fiche garde sa mise en page habituelle. */
  function afficherPhotoFiche(id) {
    const figure = $("fiche-figure");
    const img = $("fiche-photo");
    const credit = $("fiche-credit");
    if (!figure || !img) return;
    const p = id && window.CorpsImages ? window.CorpsImages.photo(id) : null;
    if (!p) {
      figure.hidden = true;
      img.alt = "";
      credit.textContent = "";
      return;
    }
    img.src = p.src;
    img.alt = p.legende;
    credit.textContent = window.CorpsImages.credit(id);
    figure.hidden = false;
  }

  /* Identifiant du corps dont on peut montrer la photo, ou null. */
  function idCorps(obj) {
    if (!obj) return null;
    if (obj.genre === "lune") return "Moon";
    if (obj.genre === "soleil") return "Sun";
    if (obj.genre === "planete") return obj.id;
    return null;
  }

  function rendreFiche() {
    const f = ficheCourante;
    if (!f) return;
    const ah = Astro.azimutHauteur(f.position(heureSimulee()));
    const alt = `${ah.alt < 0 ? "−" : "+"}${nf(Math.abs(ah.alt), 1)}°`;
    const lignes = [
      ["Hauteur", ah.alt < 0 ? `${alt} (sous l'horizon)` : alt],
      ["Azimut", `${Math.round(ah.az) % 360}° (${POINTS_16[Math.round(ah.az / 22.5) % 16]})`],
      ...f.statique,
      ...f.horaires,
      ...f.extra,
    ];
    $("fiche-lignes").replaceChildren(...lignes.flatMap(([libelle, valeur]) => {
      const dt = document.createElement("dt");
      dt.textContent = libelle;
      const dd = document.createElement("dd");
      dd.textContent = valeur;
      return [dt, dd];
    }));
    $("fiche-note").textContent = f.note || "";
    $("fiche-note").hidden = !f.note;
  }

  function ouvrirFiche(obj) {
    let fiche;
    try {
      fiche = decrire(obj);
      fiche.jourCle = jourCle();
      fiche.horaires = calculerHoraires(fiche);
    } catch {
      return; // un échec de calcul ne doit jamais bloquer la carte
    }
    ficheCourante = fiche;
    selection = obj;
    $("fiche-titre").textContent = fiche.titre;
    $("fiche-sous").textContent = fiche.sous;
    afficherPhotoFiche(idCorps(obj));
    $("fiche-detail").hidden = !(obj && (obj.genre === "planete" || obj.genre === "lune" || obj.genre === "soleil"));
    const lien = $("fiche-savoir");
    lien.hidden = !fiche.wiki; // pas de lien pour une étoile faible sans nom ni numéro
    if (fiche.wiki) lien.href = urlWikipedia(fiche.wiki);
    rendreFiche();
    $("fiche").hidden = false;
    $("horloge").hidden = true; // l'heure serait cachée sous la fiche
    aRedessiner = true;
    // Si l'astre se trouve sous la fiche, on fait glisser la vue pour qu'il reste visible.
    const p = derniereVue && positionSelection(derniereVue);
    if (p && p[1] > $("fiche").getBoundingClientRect().top - 24) centrerSurSelection();
  }

  function fermerFiche() {
    if (!ficheCourante && !selection) return;
    ficheCourante = null;
    selection = null;
    $("fiche").hidden = true;
    $("fiche-detail").hidden = true;
    const figure = $("fiche-figure");
    if (figure) figure.hidden = true; // la prochaine fiche choisira sa propre photo
    $("horloge").hidden = !$("panneau").hidden; // l'heure revient, sauf si le panneau est ouvert
    aRedessiner = true;
  }

  function rafraichirFiche() {
    if (!ficheCourante) return;
    try {
      const cle = jourCle();
      if (cle !== ficheCourante.jourCle && Math.abs(vitesse) < 5000) {
        ficheCourante.jourCle = cle;
        ficheCourante.horaires = calculerHoraires(ficheCourante);
      }
      rendreFiche();
    } catch { /* on garde l'affichage précédent */ }
  }

  /* Retrouve l'astre touché : le plus proche du doigt, avec une préférence pour les plus brillants. */
  function trouverObjet(px, py) {
    const v = derniereVue;
    if (!v) return null;
    const { MJ, MH, echelle, cx, cy, base, lstDeg, limite } = v;
    const limiteCorps = v.limiteCorps ?? limite;
    const cacheParSol = reglages.paysage; // sous l'horizon, le paysage cache l'astre
    let meilleur = null;
    let score = Infinity;
    const essayer = (sx, sy, mag, rayonMax, objet) => {
      const d = Math.hypot(sx - px, sy - py);
      if (d > rayonMax) return;
      const s = d + 2 * Math.max(0, mag + 2);
      if (s < score) { score = s; meilleur = objet; }
    };

    const pSoleil = versEcran(v.vSoleil, base, echelle, cx, cy);
    if (pSoleil && !(cacheParSol && v.vSoleil[2] < -0.01)) essayer(pSoleil[0], pSoleil[1], -26, 30, { genre: "soleil" });

    if (v.corps) {
      const vl = Astro.versHorizon(v.corps.lune.ra, v.corps.lune.dec, position.lat, lstDeg);
      const pl = versEcran(vl, base, echelle, cx, cy);
      if (pl && !(cacheParSol && vl[2] < -0.01)) essayer(pl[0], pl[1], -12, 30, { genre: "lune" });
      for (const pt of v.corps.planetes) {
        if (pt.mag > limiteCorps) continue;
        const vp = Astro.versHorizon(pt.ra, pt.dec, position.lat, lstDeg);
        const pp = versEcran(vp, base, echelle, cx, cy);
        if (!pp || (cacheParSol && vp[2] < -0.01)) continue;
        const rayon = rayonCorps(pt.id, vp, base, echelle);
        essayer(pp[0], pp[1], pt.mag, Math.max(26, rayon * 1.35), { genre: "planete", id: pt.id });
      }
    }

    const magMax = Math.min(12, limite + 4.5);
    if ((reglages.galaxies || reglages.nebuleuses || reglages.amas) && profond.n > 0 && magMax >= 4) {
      for (let i = 0; i < profond.n; i++) {
        if (profond.mag[i] > magMax || !reglages[REGLAGE_DE_FAMILLE[profond.famille[i]]]) continue;
        const [x, y, z] = [profond.x[i], profond.y[i], profond.z[i]];
        const zc = MJ[6] * x + MJ[7] * y + MJ[8] * z;
        if (zc < -0.9 || (cacheParSol && MH[6] * x + MH[7] * y + MH[8] * z < -0.01)) continue;
        const k = (2 / (1 + zc)) * echelle;
        const sx = cx + (MJ[0] * x + MJ[1] * y + MJ[2] * z) * k;
        const sy = cy - (MJ[3] * x + MJ[4] * y + MJ[5] * z) * k;
        const a = Math.min(1500, Math.max(5, ((profond.maj[i] / 120) * RAD) * k));
        essayer(sx, sy, profond.mag[i], Math.max(22, a), { genre: "profond", i });
      }
    }

    for (let i = 0; i < etoiles.n; i++) {
      const mag = etoiles.mag[i];
      if (mag > limite) continue;
      const [x, y, z] = [etoiles.x[i], etoiles.y[i], etoiles.z[i]];
      const zc = MJ[6] * x + MJ[7] * y + MJ[8] * z;
      if (zc < -0.9 || (cacheParSol && MH[6] * x + MH[7] * y + MH[8] * z < -0.01)) continue;
      const k = (2 / (1 + zc)) * echelle;
      essayer(cx + (MJ[0] * x + MJ[1] * y + MJ[2] * z) * k, cy - (MJ[3] * x + MJ[4] * y + MJ[5] * z) * k, mag, 22, { genre: "etoile", i });
    }
    return meilleur;
  }

  /* Position à l'écran de l'astre sélectionné (et rayon de l'anneau de repérage), ou null s'il n'est pas visible. */
  function positionSelection(v) {
    const s = selection;
    if (!s) return null;
    const { MJ, echelle, cx, cy, base, lstDeg } = v;
    if (s.genre === "etoile") {
      const p = projeterJ2000(MJ, etoiles.x[s.i], etoiles.y[s.i], etoiles.z[s.i], echelle, cx, cy);
      return p && [p[0], p[1], 13];
    }
    if (s.genre === "profond") {
      const p = projeterJ2000(MJ, profond.x[s.i], profond.y[s.i], profond.z[s.i], echelle, cx, cy);
      return p && [p[0], p[1], Math.max(14, Math.min(300, ((profond.maj[s.i] / 120) * RAD) * echelle) + 6)];
    }
    if (s.genre === "soleil") {
      const p = versEcran(v.vSoleil, base, echelle, cx, cy);
      return p && [p[0], p[1], 26];
    }
    if (!v.corps) return null;
    if (s.genre === "lune") {
      const l = v.corps.lune;
      const vl = Astro.versHorizon(l.ra, l.dec, position.lat, lstDeg);
      const p = versEcran(vl, base, echelle, cx, cy);
      if (!p) return null;
      const rayon = Math.max(11, rayonCorps("Moon", vl, base, echelle));
      return [p[0], p[1], Math.max(22, rayon * 1.2)];
    }
    const pt = v.corps.planetes.find((c) => c.id === s.id);
    if (!pt) return null;
    const vp = Astro.versHorizon(pt.ra, pt.dec, position.lat, lstDeg);
    const p = versEcran(vp, base, echelle, cx, cy);
    if (!p) return null;
    const rayon = rayonCorps(pt.id, vp, base, echelle);
    return [p[0], p[1], Math.max(14, rayon * 1.25)];
  }

  function dessinerSelection(v) {
    const p = positionSelection(v);
    if (!p) return;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let q = 0; q < 4; q++) ctx.arc(p[0], p[1], p[2], q * (Math.PI / 2) + 0.25, q * (Math.PI / 2) + Math.PI / 2 - 0.25);
    ctx.stroke();
  }

  /* "Centrer" : la vue glisse vers l'astre sans changer le champ, puis le suit.
     Le champ (fov) n'est jamais modifié ici : seul « Zoomer sur l'astre » zoome. */
  function centrerSurSelection() {
    if (!ficheCourante) return;
    suivreSelection();
    centrage = {
      t0: performance.now(), duree: 450,
      az0: vue.az, alt0: vue.alt,
    };
    aRedessiner = true;
  }

  /* « Zoomer sur l'astre » : cadre le corps à environ la moitié de l'écran, sur la carte elle-même.
     Les étoiles visibles à ce champ minuscule n'apportent rien : on les masque pour la lisibilité. */
  function zoomerSurSelection() {
    if (!selection) return;
    const id = selection.genre === "lune" ? "Moon" : selection.genre === "planete" ? selection.id : selection.genre === "soleil" ? "Sun" : null;
    if (!id || !window.PlaneteRendu) return;
    const fiche = ficheCourante;
    if (!fiche) return;
    const date = heureSimulee();
    const info = window.PlaneteRendu.info(id, date, position);
    if (!info) return;

    const ah = Astro.azimutHauteur(fiche.position(date));
    const d = ((ah.az - vue.az + 540) % 360) - 180;
    /* La fiche se ferme : tout l'écran sert au disque, qui occupe ~70 % de la hauteur.
       Le facteur ne dépend pas du corps : le champ est proportionnel à sa taille apparente. */
    const champ = (info.rayonRad / RAD) * info.marge * 2.86;
    const fov1 = borner(champ, FOV_MIN, 130);
    suivreSelection();
    fermerFiche();
    animation = {
      t0: performance.now(), duree: 700,
      az0: vue.az, dAz: d, alt0: vue.alt, alt1: borner(ah.alt, -10, 89),
      fov0: vue.fov, fov1,
    };
    aRedessiner = true;
  }

  function avancerAnimation() {
    if (animation) {
      const k = Math.min(1, (performance.now() - animation.t0) / animation.duree);
      const e = 1 - Math.pow(1 - k, 3);
      vue.az = (((animation.az0 + animation.dAz * e) % 360) + 360) % 360;
      vue.alt = animation.alt0 + (animation.alt1 - animation.alt0) * e;
      vue.fov = animation.fov0 + (animation.fov1 - animation.fov0) * e;
      aRedessiner = true;
      if (k >= 1) animation = null;
    }
    /* Glissement vers l'astre : la cible est relue à chaque image, donc elle suit le ciel
       même à grande vitesse. À la fin, on s'aligne exactement — sans saut visible. */
    if (centrage) {
      const c = cibleCentrage();
      if (!c) { centrage = null; return; }
      const k = Math.min(1, (performance.now() - centrage.t0) / centrage.duree);
      const e = 1 - Math.pow(1 - k, 3);
      const dAz = ((c.az - centrage.az0 + 540) % 360) - 180;
      vue.az = k >= 1 ? c.az : (((centrage.az0 + dAz * e) % 360) + 360) % 360;
      vue.alt = centrage.alt0 + (c.alt - centrage.alt0) * e;
      aRedessiner = true;
      if (k >= 1) centrage = null;
    }
  }

  /* ---------- Astre suivi : reste au centre de l'écran jusqu'à un clic ailleurs ---------- */
  let astreSuivi = null; // { genre, id } ou null

  function cibleSuivie() {
    if (!astreSuivi) return null;
    const date = heureSimulee();
    const lst = Astro.tempsSideralLocal(date, position.lon);
    if (astreSuivi.genre === "lune") {
      const l = calculerCorps(date).lune;
      return l ? Astro.versHorizon(l.ra, l.dec, position.lat, lst) : null;
    }
    if (astreSuivi.genre === "planete") {
      const p = calculerCorps(date).planetes.find((c) => c.id === astreSuivi.id);
      return p ? Astro.versHorizon(p.ra, p.dec, position.lat, lst) : null;
    }
    if (astreSuivi.genre === "soleil") {
      const s = Astro.positionSoleil(date);
      return s ? Astro.versHorizon(s.ra, s.dec, position.lat, lst) : null;
    }
    /* Étoile ou objet du ciel profond : la fiche garde la fonction de position, qui dépend
       de l'heure. Elle reste valable après la fermeture, et l'objet tourne avec le ciel. */
    if (astreSuivi.fiche) return astreSuivi.fiche.position(date);
    return null;
  }

  /* Position de la vue pour que l'astre suivi tombe au milieu de la zone dégagée
     (au-dessus de la fiche quand elle est ouverte, sinon au milieu de l'écran).
     La projection est stéréographique : un écart angulaire d décale de 2·tan(d/2) à l'écran,
     d'où la conversion inverse. Aucun saut : la cible est recalculée à chaque image. */
  function cibleCentrage() {
    const v = cibleSuivie();
    if (!v) return null;
    const ah = Astro.azimutHauteur(v);
    const fiche = $("fiche");
    let hautDegage = hauteur;
    if (!fiche.hidden) {
      const haut = fiche.getBoundingClientRect().top;
      if (haut > 0 && haut < hauteur) hautDegage = haut;
    }
    const echelle = (hauteur / 2) / (2 * Math.tan((vue.fov * RAD) / 4));
    const Y = (hauteur / 2 - hautDegage / 2) / echelle; // visée à l'écran, en unités de projection
    const d = (2 * Math.atan(Y / 2)) / RAD;
    return { az: ah.az, alt: borner(ah.alt - d, -90, 90) };
  }

  function suivreAstre() {
    const c = cibleCentrage();
    if (!c) return false;
    vue.az = c.az;
    vue.alt = c.alt;
    return true;
  }

  function arreterSuivi() { astreSuivi = null; }

  /* Mémorise l'astre cliqué pour le garder au centre de l'écran.
     Pour une étoile ou un objet du ciel profond, on garde la fiche elle-même : sa fonction
     position(date) survit à la fermeture de la fiche et suit la rotation du ciel. */
  function suivreSelection() {
    if (!selection) { astreSuivi = null; return; }
    astreSuivi = { genre: selection.genre, id: selection.id || null };
    if (selection.genre === "etoile" || selection.genre === "profond") {
      astreSuivi.fiche = ficheCourante;
    }
  }

  /* ---------- Recherche d'un astre ----------
     Le catalogue déjà chargé sert d'index : étoiles nommées, objets du ciel profond, planètes,
     Lune et Soleil. Aucune requête supplémentaire. */
  const normaliserNom = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  let indexRecherche = null;   // construit au premier usage, après le chargement des données
  let resultatsRecherche = []; // objets affichés dans la liste
  let actifRecherche = -1;     // ligne sélectionnée au clavier

  function construireIndex() {
    if (indexRecherche) return indexRecherche;
    const liste = [];

    /* Étoiles ayant un nom propre (le même jeu que la page catalogue). */
    for (const [cle, nom] of nomsParCle) {
      const i = indiceEtoile.get(cle);
      if (i === undefined) continue;
      const det = detailsEtoiles.get(cle);
      const parties = ["Étoile"];
      if (det && det[3]) parties.push(CONSTELLATIONS_FR[det[3]] || det[3]);
      liste.push({ genre: "etoile", i, nom, detail: parties.join(" · "), mag: etoiles.mag[i] });
    }

    /* Objets du ciel profond : désignation, nom français, nom courant anglais, « Messier 31 ». */
    for (let i = 0; i < profond.n; i++) {
      const nom = profond.nom[i];
      if (!nom) continue;
      const francais = NOMS_FR[nom] || "";
      const commun = profond.commun[i] || "";
      const parties = [FAMILLES_FR[profond.famille[i]] || "Objet du ciel profond"];
      if (francais || commun) parties.push(francais || commun);
      if (profond.magConnue[i]) parties.push("magnitude " + nf(profond.mag[i], 1));
      const alias = [];
      const messier = /^M(\d+)$/.exec(nom);
      if (messier) alias.push("Messier " + messier[1]);
      if (francais) alias.push(francais);
      if (commun && normaliserNom(commun) !== normaliserNom(nom)) alias.push(commun);
      liste.push({ genre: "profond", i, nom, detail: parties.join(" · "), mag: profond.mag[i], alias });
    }

    /* Planètes, Lune et Soleil. */
    for (const c of CORPS) liste.push({ genre: "planete", id: c.id, nom: c.nom, detail: TYPES_PLANETES[c.id] || "Planète", mag: -2 });
    liste.push({ genre: "lune", nom: "Lune", detail: "Satellite naturel de la Terre", mag: -12 });
    liste.push({ genre: "soleil", nom: "Soleil", detail: "Étoile", mag: -26 });

    for (const e of liste) e.cibles = [e.nom, ...(e.alias || [])].map(normaliserNom);
    indexRecherche = liste;
    return liste;
  }

  /* Chaque mot de la recherche doit commencer un mot du nom. Un mot d'une seule lettre doit
     être un mot entier, sinon « m 31 » accrocherait « MWSC 3171 ». */
  function motsCorrespondent(nomNormalise, mots) {
    const decoupes = nomNormalise.split(" ").filter(Boolean);
    return mots.every((m) => decoupes.some((w) => (m.length === 1 ? w === m : w.startsWith(m))));
  }

  /* Résultats classés : nom exact, puis début de nom, puis mots reconnus, puis contenu ;
     à égalité, l'astre le plus brillant d'abord. */
  function chercherAstres(texte) {
    const q = normaliserNom(texte);
    if (!q) return [];
    const mots = q.split(" ");
    const trouves = [];
    for (const e of construireIndex()) {
      const qCompact = q.replace(/ /g, "");
      let score = Infinity;
      for (const c of e.cibles) {
        if (c === q || c.replace(/ /g, "") === qCompact) score = Math.min(score, 0);
        else if (c.startsWith(q)) score = Math.min(score, 1);
        else if (motsCorrespondent(c, mots)) score = Math.min(score, 2);
        else if (c.includes(q)) score = Math.min(score, 3);
      }
      if (score < Infinity) trouves.push({ e, score });
    }
    trouves.sort((a, b) => a.score - b.score || (a.e.mag ?? 99) - (b.e.mag ?? 99));
    return trouves.slice(0, 12).map((t) => t.e);
  }

  /* Position à l'horizon d'un résultat, pour savoir s'il est visible maintenant. */
  function horizonDeLObjet(o, date) {
    try {
      return horizonDeLObjetSansGarde(o, date);
    } catch {
      return null; // bibliothèque d'éphémérides absente : on affiche le résultat sans hauteur
    }
  }

  function horizonDeLObjetSansGarde(o, date) {
    const lst = Astro.tempsSideralLocal(date, position.lon);
    if (o.genre === "etoile") return vecteurHorizonJ2000(etoiles.x[o.i], etoiles.y[o.i], etoiles.z[o.i], date);
    if (o.genre === "profond") return vecteurHorizonJ2000(profond.x[o.i], profond.y[o.i], profond.z[o.i], date);
    if (o.genre === "soleil") {
      const s = Astro.positionSoleil(date);
      return s ? Astro.versHorizon(s.ra, s.dec, position.lat, lst) : null;
    }
    if (o.genre === "lune") {
      const l = calculerCorps(date) ? calculerCorps(date).lune : null;
      return l ? Astro.versHorizon(l.ra, l.dec, position.lat, lst) : null;
    }
    const p = calculerCorps(date).planetes.find((c) => c.id === o.id);
    return p ? Astro.versHorizon(p.ra, p.dec, position.lat, lst) : null;
  }

  function dessinerResultats() {
    const liste = $("recherche-resultats");
    const compte = $("recherche-compte");
    liste.replaceChildren();
    actifRecherche = -1;
    if (!resultatsRecherche.length) {
      const texte = $("champ-recherche").value.trim();
      compte.textContent = texte ? "Aucun astre ne correspond." : "Écris le nom d'un astre : Véga, M31, Jupiter…";
      return;
    }
    compte.textContent = resultatsRecherche.length === 1 ? "1 astre" : resultatsRecherche.length + " astres";
    const date = heureSimulee();
    const fragment = document.createDocumentFragment();
    resultatsRecherche.forEach((o, rang) => {
      const li = document.createElement("li");
      const bouton = document.createElement("button");
      bouton.type = "button";
      bouton.className = "resultat";
      bouton.dataset.rang = String(rang);

      const nom = document.createElement("span");
      nom.className = "nom";
      nom.textContent = o.nom;
      const precision = document.createElement("span");
      precision.className = "precision";
      const v = horizonDeLObjet(o, date);
      const alt = v ? Astro.azimutHauteur(v).alt : null;
      precision.textContent = alt !== null && alt < 0 ? o.detail + " · " : o.detail;
      if (alt !== null && alt < 0) {
        const bas = document.createElement("span");
        bas.className = "sous-horizon";
        bas.textContent = "sous l'horizon";
        precision.append(bas);
      }
      bouton.append(nom, precision);
      bouton.addEventListener("click", () => localiserAstre(o));
      li.append(bouton);
      fragment.append(li);
    });
    liste.append(fragment);
  }

  function surlignerResultat(rang) {
    const boutons = $("recherche-resultats").querySelectorAll(".resultat");
    if (!boutons.length) return;
    actifRecherche = (rang + boutons.length) % boutons.length;
    boutons.forEach((b, i) => b.classList.toggle("actif", i === actifRecherche));
    boutons[actifRecherche].scrollIntoView({ block: "nearest" });
  }

  /* Centre la carte sur l'astre et ouvre sa fiche. */
  function localiserAstre(o) {
    fermerRecherche();
    if (!panneau.hidden) fermerPanneau();
    if (o.genre === "etoile" || o.genre === "profond" || o.genre === "planete"
        || o.genre === "lune" || o.genre === "soleil") {
      ouvrirFiche(o);
    }
    /* Sous l'horizon, le paysage masque l'astre : on le dit, et on donne l'heure de son lever.
       Sans cette phrase, la carte semblerait ne rien avoir fait. */
    const v = horizonDeLObjet(o, heureSimulee());
    const hauteurAstre = v ? Astro.azimutHauteur(v).alt : null;
    if (hauteurAstre !== null && hauteurAstre < -0.5 && ficheCourante) {
      const lever = (ficheCourante.horaires || []).find(([libelle]) => libelle === "Lever");
      const quand = lever && lever[1] !== "pas aujourd'hui" ? ` Il se lève à ${lever[1]}.` : "";
      ficheCourante.note = (ficheCourante.note ? ficheCourante.note + " " : "")
        + "Sous l'horizon à cette heure." + quand + " Avance l'heure pour le voir.";
      rendreFiche();
    }
    suivreSelection();
    /* Champ ramené à une valeur lisible : à 120° de champ, une galaxie reste invisible. */
    const champVise = o.genre === "etoile" || o.genre === "profond" ? Math.min(vue.fov, 40) : Math.min(vue.fov, 20);
    centrage = { t0: performance.now(), duree: 650, az0: vue.az, alt0: vue.alt };
    if (champVise < vue.fov) {
      animation = { t0: performance.now(), duree: 650, az0: vue.az, dAz: 0, alt0: vue.alt, alt1: vue.alt, fov0: vue.fov, fov1: champVise };
    }
    aRedessiner = true;
  }

  function ouvrirRecherche() {
    const dialogue = $("dialogue-recherche");
    if (!dialogue || dialogue.open) return;
    $("champ-recherche").value = "";
    resultatsRecherche = [];
    dessinerResultats();
    dialogue.showModal();
    $("champ-recherche").focus();
  }

  function fermerRecherche() {
    const dialogue = $("dialogue-recherche");
    if (dialogue && dialogue.open) dialogue.close();
  }

  $("btn-recherche").addEventListener("click", ouvrirRecherche);
  $("btn-fermer-recherche").addEventListener("click", fermerRecherche);

  $("champ-recherche").addEventListener("input", (e) => {
    resultatsRecherche = chercherAstres(e.target.value);
    dessinerResultats();
  });

  $("champ-recherche").addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); surlignerResultat(actifRecherche + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); surlignerResultat(actifRecherche - 1); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const o = resultatsRecherche[actifRecherche >= 0 ? actifRecherche : 0];
      if (o) localiserAstre(o);
    } else if (e.key === "Escape") {
      e.stopPropagation(); // sinon la touche refermerait aussi le panneau des réglages
      fermerRecherche();
    }
  });

  /* Le catalogue arrive après l'ouverture de la page : on jette l'index périmé. */
  function oublierIndex() { indexRecherche = null; }

  $("fiche-fermer").addEventListener("click", fermerFiche);
  $("fiche-centrer").addEventListener("click", centrerSurSelection);
  $("fiche-detail").addEventListener("click", zoomerSurSelection);

  /* Vue de départ facultative dans l'adresse, par exemple ciel.html?az=180&alt=30&fov=60 */
  if (typeof location !== "undefined" && typeof URLSearchParams !== "undefined") {
    const params = new URLSearchParams(location.search);
    for (const [cle, min, max] of [["az", 0, 360], ["alt", -90, 90], ["fov", FOV_MIN, FOV_MAX]]) {
      const v = parseFloat(params.get(cle));
      if (Number.isFinite(v)) vue[cle] = borner(v, min, max);
    }
  }

  /* ---------- Démarrage ---------- */
  window.addEventListener("resize", ajusterTaille);
  ajusterTaille();
  appliquerReglages();
  afficherVitesse();
  majHorloge();
  setInterval(majHorloge, 1000);
  if (!astronomieOk) ajouterMessage("Planètes et Lune absentes : ouvre outils/telecharger-astronomy.html pour ajouter la bibliothèque.");
  chargerEtoiles();
  chargerConstellations();
  chargerProfond();
  /* La carte lunaire arrive après la première image : on redessine aussitôt pour que le disque
     passe de la vue d'artiste à la vraie surface sans attendre la prochaine cadence. */
  window.addEventListener("arcturus-texture-lune", () => { aRedessiner = true; });
  if (window.ProfondImages) {
    window.ProfondImages.surPrise(() => { aRedessiner = true; });
    window.ProfondImages.surEtat((e) => majEtatPhotos(e));
    window.ProfondImages.charger();
  } else {
    ajouterMessage("Module des photos du ciel profond absent (js/profond-images.js).");
  }
  chargerPanorama();
  chargerVoieLactee();
  /* Combien d'images par seconde faut-il pour que le défilement du ciel reste fluide ?
     On convertit la rotation sidérale en pixels d'écran, puis on borne à la fréquence utile. */
  function cadenceUtile() {
    if (!hauteur || !vitesse) return 0;
    const echelle = (hauteur / 2) / (2 * Math.tan((vue.fov * RAD) / 4));
    const pxParSeconde = ROTATION_SIDERALE * Math.abs(vitesse) * RAD * echelle;
    if (pxParSeconde <= PX_PAR_IMAGE) return 0;
    /* Sur une machine lente, viser 60 images par seconde ne produirait que des saccades :
       on plafonne aussi la cadence à ce que le temps de tracé permet réellement. */
    const parCout = Math.max(1, Math.floor(1000 / (coutImage * 1.6)));
    return borner(Math.ceil(pxParSeconde / PX_PAR_IMAGE), 1, Math.min(CADENCE_MAX, parCout));
  }

  let dernierRythme = 0;
  (function boucle() {
    /* Une seule heure simulée pour toute l'image : voir aInstantFige. */
    aInstantFige(() => {
      avancerAnimation();
      /* L'astre suivi est recalé à chaque image : la caméra reste exactement sur lui, sans
         qu'il soit besoin de redessiner plus souvent que l'écran ne le justifie (cadence). */
      if (astreSuivi && !animation && !centrage) suivreAstre();
      verifierLimites();

      const maintenantReel = performance.now();
      /* Cadence nécessaire pour que le défilement du ciel reste fluide, plafonnée à l'écran. */
      cadence = cadenceUtile();
      /* Le seuil est légèrement en dessous de l'intervalle voulu : la gigue de l'écran ne doit
         pas faire sauter une image et retomber à la moitié de la cadence. */
      if (cadence > 0 && maintenantReel - derniereImage >= (1000 / cadence) * 0.9) aRedessiner = true;
      if (Math.abs(vitesse) >= 30) { // le ciel file : l'horloge suit sans attendre la seconde pleine
        if (maintenantReel - dernierRythme > 80) { dernierRythme = maintenantReel; majHorloge(); }
      }
      if (aRedessiner) {
        dessiner();
        derniereImage = maintenantReel;
        const duree = performance.now() - maintenantReel;
        if (duree > 0 && duree < 200) coutImage = coutImage * 0.8 + duree * 0.2;
      }
      if (resoudrePret && panoramaTermine && voieTerminee && etoiles.n > 0) { resoudrePret(); resoudrePret = null; }
    });
    requestAnimationFrame(boucle);
  })();
})();
