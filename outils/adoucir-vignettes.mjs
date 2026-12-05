#!/usr/bin/env node
/* Adoucit le bord des vignettes du ciel profond.
   Les images sont dessinées en mode « screen » : le noir y est rigoureusement invisible.
   On fait donc tendre les bords vers le noir au lieu de poser un canal alpha (qui triplerait
   le poids). Résultat : plus de frontière visible entre le carré de l'image et le ciel,
   et des fichiers plus légers qu'avant.

   Le rayon du fondu s'adapte à la taille de l'objet : une petite galaxie au centre d'un grand
   champ garde tout son fond, tandis qu'une nébuleuse qui remplit le cadre n'est que très
   légèrement assombrie sur ses derniers pixels.

   Usage :
     node outils/adoucir-vignettes.mjs --essai   (5 objets, pour vérifier)
     node outils/adoucir-vignettes.mjs           (toutes celles qui ne le sont pas encore)
     node outils/adoucir-vignettes.mjs --force   (refait tout, depuis les fichiers actuels)
*/
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const RACINE = path.resolve(import.meta.dirname, "..");
const DOSSIER = path.join(RACINE, "data/profond");
const MANIFESTE = path.join(DOSSIER, "index.json");
const CATALOGUE = path.join(RACINE, "data/ciel-profond.json");
const ARGUMENTS = new Set(process.argv.slice(2));
const ESSAI = ARGUMENTS.has("--essai");
const FORCE = ARGUMENTS.has("--force");
const QUALITE = 80;
const COTE = 448;
const MARGE = 1.9, FOV_MIN = 0.12, FOV_MAX = 5;

const sansAccent = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const fichierDe = (nom) => sansAccent(String(nom)).toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const fovDepuisTaille = (maj) =>
  Math.min(FOV_MAX, Math.max(FOV_MIN, (Math.max(maj || 0.4, 0.05) / 60) * MARGE));

/* Rayon (fraction du demi-côté) où commence le fondu.
   `f` = demi-grand axe de l'objet en fraction du demi-côté : on commence juste après,
   pour ne pas éteindre l'objet lui-même. */
function debutFondu(f) {
  if (!(f > 0)) return 0.66;
  if (f >= 0.8) return 0.93;              // objet plus grand que le cadre : fondu limite au bord
  return Math.min(0.82, Math.max(0.62, f * 1.30 + 0.04));
}

/* Expression ffmpeg : multiplie l'image par un dégradé lisse (smoothstep) vers 0 au bord. */
function expression(start) {
  const p = `clip((hypot(X-(W-1)/2,Y-(H-1)/2)/(W/2)-${start.toFixed(3)})/(1-${start.toFixed(3)}),0,1)`;
  return `1-(${p})*(${p})*(3-2*(${p}))`;
}

function adoucir(fichier, start) {
  const source = path.join(RACINE, fichier);
  /* Nom temporaire unique : deux exécutions simultanées ne peuvent pas se marcher dessus. */
  const temporaire = source + "." + process.pid + ".tmp.webp";
  const e = expression(start);
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-i", source,
    "-vf", `format=rgb24,geq=r='r(X,Y)*(${e})':g='g(X,Y)*(${e})':b='b(X,Y)*(${e})'`,
    "-c:v", "libwebp", "-lossless", "0", "-quality", String(QUALITE), "-preset", "picture",
    temporaire,
  ]);
  fs.renameSync(temporaire, source);
}

function principal() {
  if (!fs.existsSync(MANIFESTE)) throw new Error("data/profond/index.json manquant");
  const manifeste = JSON.parse(fs.readFileSync(MANIFESTE, "utf8"));
  const catalogue = new Map(
    JSON.parse(fs.readFileSync(CATALOGUE, "utf8")).objets.map((o) => [o[7], o]));

  let noms = Object.keys(manifeste.objets);
  if (ESSAI) noms = ["M31", "M42", "NGC 7000", "NGC 891", "M51"].filter((n) => noms.includes(n));

  let faits = 0, ignores = 0, echecs = [], avant = 0, apres = 0;
  for (let i = 0; i < noms.length; i++) {
    const nom = noms[i];
    const entree = manifeste.objets[nom];
    const fichier = path.join(RACINE, entree.f);
    if (!fs.existsSync(fichier)) continue;
    if (!FORCE && entree.adouci) { ignores++; continue; }

    const objet = catalogue.get(nom);
    const maj = objet ? objet[4] : entree.t;
    const f = (Math.max(maj || 0.4, 0.05) / 60) / entree.fov;   // demi-carte / demi-côté
    const start = debutFondu(f);

    process.stdout.write(`[${i + 1}/${noms.length}] ${nom} (fondu ${start.toFixed(2)}) … `);
    try {
      const taille = fs.statSync(fichier).size;
      adoucir(entree.f, start);
      entree.adouci = start;
      avant += taille;
      apres += fs.statSync(fichier).size;
      fs.writeFileSync(MANIFESTE, JSON.stringify(manifeste, null, 1));
      faits++;
      process.stdout.write("ok\n");
    } catch (erreur) {
      echecs.push(nom + " (" + erreur.message.split("\n")[0] + ")");
      process.stdout.write("échec\n");
    }
  }

  const poids = (n) => (n / 1048576).toFixed(2) + " Mo";
  console.log(`\nTerminé : ${faits} adoucies, ${ignores} déjà faites, ${echecs.length} échec(s).`);
  if (faits) console.log(`Poids de ces fichiers : ${poids(avant)} → ${poids(apres)}.`);
  if (echecs.length) console.log("Échecs :\n  " + echecs.join("\n  "));
}

principal();
