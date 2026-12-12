"use strict";
/* Rendu rapproché des planètes, de la Lune et du Soleil, réutilisé par la carte du ciel.
   Taille apparente, phase, axe de rotation et ouverture des anneaux sont calculés (bibliothèque Astronomy).
   Les bandes, taches et cratères des planètes sont une texture procédurale : une vue d'artiste.
   La Lune, elle, porte une vraie carte d'albédo (NASA/LRO) projetée sur la sphère, orientée par
   le pôle et le méridien du modèle IAU : la face visible, la libration et le terminateur tombent juste. */
(function () {
  const RAD = Math.PI / 180;
  const AU_KM = 1.495978707e8;

  /* Rayons équatoriaux moyens, en kilomètres. */
  const RAYONS_KM = {
    Mercury: 2439.7, Venus: 6051.8, Mars: 3389.5, Jupiter: 69911,
    Saturn: 58232, Uranus: 25362, Neptune: 24622, Moon: 1737.4, Sun: 696340,
  };

  const borner = (v, min, max) => Math.max(min, Math.min(max, v));
  const scalaire = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const produit = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norme = (v) => Math.hypot(v[0], v[1], v[2]);
  const normaliser = (v) => {
    const n = norme(v) || 1;
    return [v[0] / n, v[1] / n, v[2] / n];
  };

  function vecteurEquatorial(raDeg, decDeg) {
    const ra = raDeg * RAD;
    const dec = decDeg * RAD;
    return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  }

  /* ---------- Palettes par latitude (degrés) : [latitude, [r, g, b]] ---------- */
  const PALETTES = {
    Mercury: [[90, [150, 146, 142]], [30, [142, 138, 134]], [-20, [126, 122, 118]], [-90, [112, 108, 104]]],
    Venus: [[90, [236, 222, 180]], [0, [250, 236, 196]], [-90, [222, 204, 164]]],
    Mars: [[90, [246, 246, 240]], [80, [216, 204, 190]], [58, [192, 118, 78]], [30, [204, 132, 90]],
      [10, [186, 108, 70]], [-15, [168, 92, 58]], [-40, [190, 116, 76]], [-70, [206, 150, 112]],
      [-82, [232, 228, 222]], [-90, [246, 246, 242]]],
    Jupiter: [[90, [98, 94, 106]], [74, [124, 110, 98]], [62, [184, 156, 118]], [52, [228, 206, 170]],
      [44, [166, 112, 78]], [36, [226, 202, 166]], [26, [176, 108, 74]], [18, [238, 222, 192]],
      [10, [206, 176, 142]], [2, [232, 214, 182]], [-6, [212, 184, 150]], [-14, [164, 112, 88]],
      [-24, [226, 204, 170]], [-34, [184, 132, 96]], [-46, [216, 198, 170]], [-58, [176, 146, 112]],
      [-70, [136, 122, 112]], [-90, [92, 94, 110]]],
    Saturn: [[90, [166, 150, 118]], [64, [204, 184, 140]], [40, [230, 210, 162]], [18, [240, 224, 180]],
      [0, [232, 214, 170]], [-18, [234, 214, 170]], [-42, [214, 190, 146]], [-68, [176, 158, 126]],
      [-90, [140, 128, 110]]],
    Uranus: [[90, [176, 226, 232]], [0, [160, 220, 228]], [-90, [146, 204, 216]]],
    Neptune: [[90, [112, 148, 238]], [0, [92, 126, 222]], [-90, [78, 108, 198]]],
    Moon: [[90, [196, 192, 186]], [0, [176, 172, 166]], [-90, [154, 150, 146]]],
    Sun: [[90, [255, 250, 232]], [0, [255, 244, 214]], [-90, [255, 250, 232]]],
  };

  /* Anneaux de Saturne, en rayons planétaires : [interne, externe, teinte, opacité]. */
  const ANNEAUX = [
    [1.24, 1.53, [92, 86, 80], 0.32],
    [1.53, 1.95, [216, 200, 162], 0.9],
    [1.95, 2.03, [40, 38, 36], 0.04],
    [2.03, 2.27, [190, 174, 142], 0.62],
    [2.27, 2.35, [150, 140, 120], 0.16],
  ];

  /* Taches sombres de Mars : [longitude (rad), latitude (rad), rayon (rad), assombrissement]. */
  const TACHES_MARS = [
    [-1.1, 0.15, 0.55, 0.3], [-0.5, -0.05, 0.4, 0.26], [0.9, -0.35, 0.5, 0.22],
    [1.6, 0.3, 0.35, 0.2], [-2.2, -0.4, 0.4, 0.24], [2.4, 0.05, 0.3, 0.18],
    [0.2, 0.5, 0.35, 0.16], [-1.8, 0.45, 0.3, 0.14],
  ];

  /* Générateur pseudo-aléatoire reproductible (mulberry32). */
  function hasard(graine) {
    let a = graine >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Cratères : directions unitaires dans le repère tournant de l'astre. */
  const cratères = new Map();
  function cratèresDe(id) {
    if (cratères.has(id)) return cratères.get(id);
    const nombre = id === "Moon" ? 70 : id === "Mercury" ? 55 : id === "Mars" ? 22 : 0;
    const liste = [];
    if (nombre) {
      const rnd = hasard(id === "Moon" ? 7 : id === "Mercury" ? 11 : 23);
      for (let i = 0; i < nombre; i++) {
        const z = 2 * rnd() - 1;
        const phi = 2 * Math.PI * rnd();
        const r = Math.sqrt(1 - z * z);
        liste.push({
          v: [r * Math.cos(phi), r * Math.sin(phi), z],
          r: 0.012 + Math.pow(rnd(), 2.4) * (id === "Moon" ? 0.2 : 0.12),
          creux: 0.18 + rnd() * 0.22,
          clair: rnd() > 0.55 ? 0.1 + rnd() * 0.12 : 0,
        });
      }
      /* Mers lunaires : grandes zones sombres. */
      if (id === "Moon") {
        for (let i = 0; i < 6; i++) {
          const z = 0.55 + rnd() * 0.35;
          const phi = rnd() * Math.PI * 2;
          const r = Math.sqrt(1 - z * z);
          liste.push({ v: [r * Math.cos(phi), r * Math.sin(phi), z], r: 0.28 + rnd() * 0.22, creux: 0.2 + rnd() * 0.12, clair: 0, mer: true });
        }
      }
    }
    cratères.set(id, liste);
    return liste;
  }

  /* Couleur de base selon la latitude, avec des bandes légèrement ondulées. */
  function couleurLatitude(id, lat) {
    const pal = PALETTES[id] || PALETTES.Mercury;
    if (lat >= pal[0][0]) return pal[0][1];
    for (let i = 1; i < pal.length; i++) {
      const [latHaut, cHaut] = pal[i - 1];
      const [latBas, cBas] = pal[i];
      if (lat >= latBas) {
        const k = (latHaut - lat) / (latHaut - latBas || 1);
        return [cHaut[0] + (cBas[0] - cHaut[0]) * k, cHaut[1] + (cBas[1] - cHaut[1]) * k, cHaut[2] + (cBas[2] - cHaut[2]) * k];
      }
    }
    return pal[pal.length - 1][1];
  }

  /* Grandeurs brutes : tout ce qui sert au dessin du disque. Mise en cache par tranche de 20 s. */
  let cacheInfo = new Map();
  function info(id, date, lieu) {
    const cle = `${id}|${Math.round(date.getTime() / 20000)}|${lieu.lat.toFixed(2)}|${lieu.lon.toFixed(2)}`;
    const connu = cacheInfo.get(cle);
    if (connu) return connu;
    const résultat = calculerInfo(id, date, lieu);
    if (cacheInfo.size > 200) cacheInfo = new Map();
    cacheInfo.set(cle, résultat);
    return résultat;
  }

  /* Repère sélénographique du modèle IAU : x vers le méridien 0 (centre de la face visible),
     y vers l'est, z vers le pôle nord. `north` est le pôle (vecteur ICRF) ; `spin` est l'angle W.
     La formule est celle de l'UAI : x = Rz(α0 + 90°) · Rx(90° − δ0) · (cos W, sin W, 0). */
  function repereLune(n, spinDeg) {
    const W = spinDeg * RAD;
    const d0 = Math.asin(borner(n[2], -1, 1));
    const a0 = Math.atan2(n[1], n[0]);
    const x1 = Math.cos(W);
    const y1 = Math.sin(W) * Math.sin(d0);
    const z1 = Math.sin(W) * Math.cos(d0);
    const ca = Math.cos(a0 + Math.PI / 2);
    const sa = Math.sin(a0 + Math.PI / 2);
    const x = [x1 * ca - y1 * sa, x1 * sa + y1 * ca, z1];
    const z = n.slice();
    return [x, produit(z, x), z];
  }

  function calculerInfo(id, date, lieu) {
    const corps = Astronomy.Body[id];
    const observateur = new Astronomy.Observer(lieu.lat, lieu.lon, 0);
    let eq, ill;
    try {
      eq = Astronomy.Equator(corps, date, observateur, true, true);
      ill = Astronomy.Illumination(corps, date);
    } catch {
      return null;
    }
    const distKm = id === "Sun" ? eq.dist * AU_KM : ill.geo_dist * AU_KM;
    const rayonRad = Math.atan(RAYONS_KM[id] / distKm);
    const v = vecteurEquatorial(eq.ra * 15, eq.dec);

    /* Pôle nord de rotation. */
    let n = [0, 0, 1];
    let spin = 0;
    let lune = null;
    try {
      const axe = Astronomy.RotationAxis(corps, date);
      /* Le champ `ra` de RotationAxis est en heures, pas en degrés : on prend le vecteur
         `north`, qui porte aussi la libration lunaire (±6,7° autour du plan orbital). */
      n = axe.north
        ? normaliser([axe.north.x, axe.north.y, axe.north.z])
        : vecteurEquatorial(axe.ra * 15, axe.dec);
      spin = (axe.spin * RAD) % (Math.PI * 2);
      if (id === "Moon") lune = repereLune(n, axe.spin);
    } catch { /* certains corps n'ont pas d'axe : on garde le pôle céleste */ }

    const s = id === "Sun" ? v.slice() : normaliser([-ill.hc.x, -ill.hc.y, -ill.hc.z]);
    const e1 = normaliser(Math.abs(n[0]) < 0.9 ? produit(n, [1, 0, 0]) : produit(n, [0, 1, 0]));

    return {
      id,
      distKm,
      rayonRad,
      diametreArcsec: (2 * rayonRad / RAD) * 3600,
      mag: ill.mag,
      fraction: id === "Sun" ? 1 : ill.phase_fraction,
      anglePhase: ill.phase_angle,
      ringTilt: Number.isFinite(ill.ring_tilt) ? ill.ring_tilt : null,
      v, n, s, spin, lune, e1, e2: produit(n, e1),
      marge: id === "Saturn" ? 2.55 : 1.06,
    };
  }

  /* Teinte d'un point du disque, avant éclairage. lat et lon en radians. */
  function teinte(id, lat, lon, local, données) {
    let base;
    if (id === "Jupiter" || id === "Saturn") {
      /* Ceintures ondulées : la latitude de référence ondule avec la longitude. */
      const amplitude = id === "Jupiter" ? 0.055 : 0.03;
      const latB = lat + amplitude * Math.sin(lon * 5 + (id === "Jupiter" ? 0.7 : 1.9))
        + amplitude * 0.5 * Math.sin(lon * 11 + 2.2);
      base = couleurLatitude(id, (latB / RAD));
    } else if (id === "Mars" || id === "Venus") {
      base = couleurLatitude(id, lat / RAD);
    } else {
      base = couleurLatitude(id, lat / RAD);
    }
    let r = base[0], g = base[1], b = base[2];

    if (id === "Jupiter") {
      /* Grande tache rouge, un peu ovale et tourbillonnante. */
      const dLat = lat + 0.38, dLon = ((lon - 0.55 + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      const d = (dLat / 0.1) ** 2 + (dLon / 0.22) ** 2;
      if (d < 1) {
        const k = Math.pow(1 - d, 0.6);
        r = r * (1 - 0.42 * k) + 168 * 0.5 * k;
        g = g * (1 - 0.55 * k) + 74 * 0.5 * k;
        b = b * (1 - 0.55 * k) + 52 * 0.5 * k;
      }
      /* Turbulences dans les ceintures. */
      const tourbillon = Math.sin(lon * 9 + lat * 14) * Math.sin(lon * 3 - lat * 6);
      r *= 1 + 0.05 * tourbillon;
      g *= 1 + 0.05 * tourbillon;
      b *= 1 + 0.05 * tourbillon;
    } else if (id === "Saturn") {
      const onde = Math.sin(lon * 7 + lat * 3) * 0.04 + Math.sin(lon * 17 - lat * 5) * 0.02;
      r *= 1 + onde; g *= 1 + onde; b *= 1 + onde;
      /* Calotte polaire un peu plus sombre, teintée. */
      const pôle = Math.max(0, Math.abs(lat) / RAD - 72) / 18;
      if (pôle > 0) { r *= 1 - 0.18 * pôle; g *= 1 - 0.2 * pôle; b *= 1 - 0.16 * pôle; }
    } else if (id === "Mars") {
      /* Taches sombres (Syrtis Major et compagnie). */
      for (const [lonT, latT, ray, force] of TACHES_MARS) {
        let dl = lon - lonT;
        dl = ((dl + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
        const d = (dl / ray) ** 2 + ((lat - latT) / (ray * 0.62)) ** 2;
        if (d < 1) {
          const k = Math.pow(1 - d, 0.5) * force;
          r *= 1 - k; g *= 1 - k * 1.05; b *= 1 - k * 0.95;
        }
      }
      /* Calottes polaires. */
      const pôle = Math.abs(lat) / RAD;
      if (pôle > 76) {
        const k = borner((pôle - 76) / 8, 0, 1) * 0.85;
        r += (246 - r) * k; g += (242 - g) * k; b += (236 - b) * k;
      }
    } else if (id === "Venus") {
      /* Tourbillons nuageux, très peu contrastés. */
      const nuage = Math.sin(lon * 4 + lat * 7.5) * 0.5 + Math.sin(lon * 9 - lat * 3) * 0.3;
      r *= 1 + 0.035 * nuage; g *= 1 + 0.03 * nuage; b *= 1 + 0.025 * nuage;
    } else if (id === "Neptune") {
      const dLat = lat + 0.42, dLon = lon - 0.9;
      const d = (dLat / 0.09) ** 2 + (dLon / 0.16) ** 2;
      if (d < 1) {
        const k = Math.pow(1 - d, 0.6);
        r *= 1 - 0.3 * k; g *= 1 - 0.3 * k; b *= 1 - 0.16 * k;
      }
    } else if (id === "Uranus") {
      const bandes = Math.sin(lat * 18) * 0.02;
      r *= 1 + bandes; g *= 1 + bandes; b *= 1 + bandes;
    }

    /* Cratères (Mercure, Lune, Mars). */
    if (id === "Moon" || id === "Mercury" || id === "Mars") {
      for (const c of cratèresDe(id)) {
        const angle = Math.acos(borner(scalaire(local, c.v), -1, 1));
        if (angle > c.r) continue;
        const x = angle / c.r; // 0 au centre, 1 au bord
        if (c.mer) {
          const k = (1 - x * x) * c.creux;
          r *= 1 - k; g *= 1 - k; b *= 1 - k;
          continue;
        }
        /* Fond sombre, rebord clair. */
        const fond = x < 0.72 ? (1 - x / 0.72) * c.creux : 0;
        const bord = Math.exp(-((x - 0.85) ** 2) / 0.006) * c.clair;
        r *= 1 - fond + bord; g *= 1 - fond + bord; b *= 1 - fond + bord;
        /* Un peu d'ombre portée à l'intérieur. */
        const ombre = Math.max(0, (local[0] * c.v[0] + local[1] * c.v[1]) * 0.12) * (1 - x);
        r *= 1 - ombre; g *= 1 - ombre; b *= 1 - ombre;
      }
    }

    return [r, g, b];
  }

  /* ---------- Sprites ---------- */
  let cache = new Map();

  /* ---------- Carte réelle de la Lune ----------
     Carte d'albédo équirectangulaire NASA/LRO (domaine public) : méridien 0 au centre, nord en
     haut, est à droite. Chargée sans bloquer le premier dessin ; tant qu'elle n'est pas décodée,
     la vue d'artiste procédurale reste affichée. */
  const TEXTURE_LUNE = {
    chemin: "data/corps/lune-carte.webp",
    pixels: null, largeur: 0, hauteur: 0, demandee: false, echec: false,
  };

  function chargerTextureLune() {
    if (TEXTURE_LUNE.demandee || typeof Image === "undefined") return;
    TEXTURE_LUNE.demandee = true;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      try {
        const toile = document.createElement("canvas");
        toile.width = img.naturalWidth || img.width;
        toile.height = img.naturalHeight || img.height;
        const c = toile.getContext("2d", { willReadFrequently: true });
        c.drawImage(img, 0, 0);
        TEXTURE_LUNE.pixels = c.getImageData(0, 0, toile.width, toile.height);
        TEXTURE_LUNE.largeur = toile.width;
        TEXTURE_LUNE.hauteur = toile.height;
        cache = new Map(); // les disques déjà calculés repasseront par la vraie carte
        window.dispatchEvent(new Event("arcturus-texture-lune"));
      } catch {
        TEXTURE_LUNE.echec = true; // toile non lisible (page ouverte en fichier local)
      }
    };
    img.onerror = () => { TEXTURE_LUNE.echec = true; };
    img.src = TEXTURE_LUNE.chemin;
  }

  /* Couleur d'un point de la Lune : échantillon bilinéaire de la carte.
     P est la direction du point, `repere` = [méridien 0, est, pôle nord]. */
  function teinteLune(P, repere) {
    const lat = Math.asin(borner(scalaire(P, repere[2]), -1, 1));
    const lon = Math.atan2(scalaire(P, repere[1]), scalaire(P, repere[0]));
    const L = TEXTURE_LUNE.largeur, H = TEXTURE_LUNE.hauteur;
    const tx = (lon / (Math.PI * 2) + 0.5) * (L - 1);
    const ty = (0.5 - lat / Math.PI) * (H - 1);
    let x0 = tx | 0, y0 = ty | 0;
    if (x0 < 0) x0 = 0; else if (x0 > L - 2) x0 = L - 2;
    if (y0 < 0) y0 = 0; else if (y0 > H - 2) y0 = H - 2;
    const fx = tx - x0, fy = ty - y0;
    const d = TEXTURE_LUNE.pixels.data;
    const i00 = (y0 * L + x0) * 4, i10 = i00 + 4, i01 = i00 + L * 4, i11 = i01 + 4;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    return [
      d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11,
      d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11,
      d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11,
    ];
  }

  /* Sprite pour un rayon à l'écran donné (en pixels CSS). Le calcul se fait en pixels physiques,
     plafonné pour rester fluide : au-delà, l'image est agrandie sans perte visible. */
  function image(id, date, lieu, rayonCss, ratio, options) {
    const données = info(id, date, lieu);
    if (!données) return null;
    const doux = !!(options && options.adoucir); // limbe estompé (atmosphère)
    /* `minimumCss` : plancher en pixels CSS, pour qu'un astre minuscule garde une vraie image
       (la Lune dézoomée) au lieu d'une simple pastille. */
    const minimumCss = (options && options.minimumCss) || 0;
    const marge = données.marge;
    const rayonCible = Math.min(420, Math.max(8, Math.max(rayonCss, minimumCss) * ratio));
    /* Taille arrondie : le sprite est réutilisé pendant un zoom continu. */
    const pas = rayonCible > 200 ? 16 : rayonCible > 60 ? 6 : 2;
    const rayonArrondi = Math.ceil(rayonCible / pas) * pas;
    const cle = `${id}|${Math.round(date.getTime() / 20000)}|${rayonArrondi}|${marge}|${doux ? "doux" : ""}`;
    const connu = cache.get(cle);
    if (connu) return connu;

    const cote = Math.ceil(rayonArrondi * marge * 2) + 2;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = cote;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(cote, cote);
    const d = img.data;

    /* Repère du sprite : nord céleste en haut, est à gauche. */
    const v = données.v;
    const nord = [0, 0, 1];
    const pn = scalaire(nord, v);
    let haut = [nord[0] - pn * v[0], nord[1] - pn * v[1], nord[2] - pn * v[2]];
    haut = norme(haut) > 0.05 ? normaliser(haut) : [0, 1, 0];
    const droite = normaliser(produit(v, haut));
    const { n, s, spin, e1, e2 } = données;

    const nx = scalaire(n, droite), ny = scalaire(n, haut);
    const sx = scalaire(s, droite), sy = scalaire(s, haut), sz = scalaire(s, v);
    const avecAnneaux = id === "Saturn" && Number.isFinite(données.ringTilt);
    const avecCarte = id === "Moon" && !!données.lune && !!TEXTURE_LUNE.pixels;
    /* Largeur du fondu de bord, en pixels : net d'ordinaire, ~4 px avec l'atmosphère. */
    const fonduBord = doux ? borner(rayonArrondi * 0.035, 1.6, 4.5) : 1.1;
    const vn = scalaire(v, n);
    const demi = cote / 2;

    for (let py = 0; py < cote; py++) {
      const yr = (demi - py) / rayonArrondi;
      for (let px = 0; px < cote; px++) {
        const xr = (px - demi) / rayonArrondi;
        const r2 = xr * xr + yr * yr;
        if (r2 > 6.6) continue;

        let rouge = 0, vert = 0, bleu = 0, alpha = 0;
        let devant = -1;

        if (r2 <= 1) {
          const z = Math.sqrt(1 - r2);
          const P = [
            droite[0] * xr + haut[0] * yr - v[0] * z,
            droite[1] * xr + haut[1] * yr - v[1] * z,
            droite[2] * xr + haut[2] * yr - v[2] * z,
          ];
          let c;
          if (avecCarte) {
            /* Vraie carte lunaire : la projection sur la sphère donne le terminateur et la
               libration par la seule orientation du repère sélénographique. */
            c = teinteLune(P, données.lune);
          } else {
            const local = [scalaire(P, e1), scalaire(P, e2), scalaire(P, n)];
            const lat = Math.asin(borner(local[2], -1, 1));
            let lon = Math.atan2(local[1], local[0]) - spin;
            lon = ((lon + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
            c = teinte(id, lat, lon, local, données);
            if (id === "Sun") {
              /* Granulation légère. */
              const grain = 1 + 0.05 * Math.sin(lon * 40 + lat * 33) * Math.sin(lon * 17 - lat * 61);
              c = [c[0] * grain, c[1] * grain, c[2] * grain];
            }
          }

          /* Éclairage : mu = cos(angle entre la normale et la direction du Soleil). */
          const mu = scalaire(P, s);
          let facteur;
          if (id === "Sun") facteur = (0.55 + 0.55 * Math.pow(z, 0.5)) * (0.74 + 0.26 * Math.pow(z, 0.5));
          else if (avecCarte) {
            /* La carte est un albédo déjà lumineux : éclairage lambertien doux. La lumière
               cendrée (Terre qui éclaire la face nuit) garde le disque repérable même à la
               nouvelle Lune, sans concurrencer le croissant. */
            facteur = 1.45 * (0.17 + Math.pow(Math.max(0, mu), 0.82)) * (0.9 + 0.1 * Math.sqrt(z));
          } else facteur = (0.05 + 1.5 * Math.max(0, mu)) * (0.74 + 0.26 * Math.pow(z, 0.5));
          /* Un liseré d'un pixel évite une occlusion nette ; l'atmosphère l'élargit. */
          const bord = 1 - Math.sqrt(r2);
          rouge = c[0] * facteur;
          vert = c[1] * facteur;
          bleu = c[2] * facteur;
          alpha = 255 * borner((bord * rayonArrondi) / fonduBord, 0, 1);
          devant = z;
        }

        /* Anneaux de Saturne : intersection du rayon avec le plan équatorial. */
        if (avecAnneaux && Math.abs(vn) > 0.012) {
          const t = (nx * xr + ny * yr) / vn;
          const Q = [
            droite[0] * xr + haut[0] * yr - v[0] * t,
            droite[1] * xr + haut[1] * yr - v[1] * t,
            droite[2] * xr + haut[2] * yr - v[2] * t,
          ];
          const rayon = norme(Q);
          for (const [r0, r1, c, opacite] of ANNEAUX) {
            if (rayon < r0 || rayon > r1) continue;
            if (t <= devant + 0.004) break; // masqué par la planète ou un anneau plus proche
            const bord = Math.min(rayon - r0, r1 - rayon) * rayonArrondi;
            const eclat = 0.45 + 0.55 * Math.abs(scalaire(s, n));
            const a = opacite * eclat * borner(bord, 0, 1) * 255;
            if (a < 2) break;
            const k = a / 255;
            rouge = c[0] * eclat * k + rouge * (1 - k);
            vert = c[1] * eclat * k + vert * (1 - k);
            bleu = c[2] * eclat * k + bleu * (1 - k);
            alpha = Math.max(alpha, a);
            devant = t;
            break;
          }
        }

        if (alpha <= 1) continue;
        const o = (py * cote + px) * 4;
        d[o] = borner(rouge, 0, 255);
        d[o + 1] = borner(vert, 0, 255);
        d[o + 2] = borner(bleu, 0, 255);
        d[o + 3] = alpha;
      }
    }

    /* Anneaux plus sombres que la planète : ils dépassent la boîte du disque (marge de 2,55).
       On les rabote au bord de l'image pour éviter un liseré droit. */
    if (avecAnneaux) {
      const rayons = ANNEAUX[ANNEAUX.length - 1][1] * rayonArrondi + 2;
      const zone = Math.min(demi, rayons);
      for (let py = 0; py < cote; py++) {
        const dy = Math.abs(py - demi);
        for (let px = 0; px < cote; px++) {
          const dx = Math.abs(px - demi);
          if (Math.max(dx, dy) < zone) continue;
          const o = (py * cote + px) * 4;
          const attenuation = borner((zone - Math.max(dx, dy)) / 2, 0, 1);
          d[o + 3] *= attenuation;
        }
      }
    }

    ctx.putImageData(img, 0, 0);
    const resultat = {
      canvas,
      rayonPhysique: rayonArrondi,
      rayonCss: rayonArrondi / ratio,
      marge,
      info: données,
    };
    if (cache.size > 48) cache = new Map();
    cache.set(cle, resultat);
    return resultat;
  }

  chargerTextureLune();

  window.PlaneteRendu = {
    info, image, RAYONS_KM,
    etatTextureLune: () => ({
      demandee: TEXTURE_LUNE.demandee,
      prete: !!TEXTURE_LUNE.pixels,
      echec: TEXTURE_LUNE.echec,
      largeur: TEXTURE_LUNE.largeur,
      hauteur: TEXTURE_LUNE.hauteur,
    }),
  };
})();
