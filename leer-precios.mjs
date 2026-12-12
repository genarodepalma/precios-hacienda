// Ayudante de precios: copia los precios de hacienda que publica deCampoaCampo
// (páginas públicas "Precios de Faena" y "Precios de Invernada") y los guarda en
// datos/precios.json (lo último) y datos/historial.json (un registro por día, para los gráficos).
// Corre solo en GitHub todos los días. Sin librerías externas (Node 20).
import { readFile, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BASE = "https://www.decampoacampo.com/gh_funciones.php?function=";
export const SECCIONES = [
  { clave: "faena", titulo: "Faena", url: `${BASE}getListadoPreciosGordo`, unidad: "kg" },
  { clave: "machos", titulo: "Invernada · Machos", url: `${BASE}getListadoPreciosInvernada&p=1&m=peso`, unidad: "kg" },
  { clave: "hembras", titulo: "Invernada · Hembras", url: `${BASE}getListadoPreciosInvernada&p=2&m=peso`, unidad: "kg" },
  { clave: "vientres", titulo: "Invernada · Vientres", url: `${BASE}getListadoPreciosInvernada&p=3&m=peso`, unidad: "cabeza" },
];

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const rango = (r) => (r && r.desde && r.hasta ? `${r.desde} – ${r.hasta}` : null);

// Convierte la respuesta de deCampoaCampo a nuestro formato. Si la forma cambió, avisa con un error claro.
export function interpretar(seccion, j) {
  if (!j || !Array.isArray(j.data) || !j.data.length) throw new Error(`${seccion.titulo}: la respuesta no trae la lista de precios`);
  const categorias = j.data.map((d) => {
    if (typeof d.categoria !== "string" || num(d.precio_semana_1) === null) throw new Error(`${seccion.titulo}: cambió el formato de los datos`);
    return {
      categoria: d.categoria.trim(),
      precio: num(d.precio_semana_1), precioUsd: num(d.precio_semana_1_usd), cabezas: num(d.cantidad_semana_1),
      precioAnterior: num(d.precio_semana_2), precioAnteriorUsd: num(d.precio_semana_2_usd), cabezasAnterior: num(d.cantidad_semana_2),
    };
  });
  return {
    titulo: seccion.titulo, unidad: seccion.unidad,
    periodoActual: j.hoy ? `Cierre del ${j.hoy}` : rango(j.semana_actual) ? `Semana ${rango(j.semana_actual)}` : null,
    periodoAnterior: rango(j.semana_pasada) ? `Semana ${rango(j.semana_pasada)}` : null,
    dolarActual: num(j.cotizacion_semana_actual), dolarAnterior: num(j.cotizacion_semana_pasada),
    categorias,
  };
}

async function leerJSON(ruta, porDefecto) {
  try { return JSON.parse(await readFile(ruta, "utf8")); } catch { return porDefecto; }
}

async function principal() {
  const secciones = {};
  for (const s of SECCIONES) {
    const r = await fetch(s.url, { headers: { "User-Agent": "precios-ayudante (uso propio)", Accept: "application/json" } });
    if (!r.ok) throw new Error(`${s.titulo}: la página respondió ${r.status}`);
    secciones[s.clave] = interpretar(s, JSON.parse(await r.text()));
    console.log(`${s.titulo}: ${secciones[s.clave].categorias.length} categorías`);
    await new Promise((ok) => setTimeout(ok, 500)); // una consulta a la vez
  }
  const ahora = new Date();
  const hoyAR = new Date(ahora.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10); // fecha argentina (UTC-3)
  await writeFile("datos/precios.json", JSON.stringify({ fuente: "deCampoaCampo", actualizado: ahora.toISOString(), secciones }, null, 1));

  // Historial: un registro por día con el precio de cada categoría (solo las que tuvieron operaciones)
  const historial = await leerJSON("datos/historial.json", { fuente: "deCampoaCampo", registros: [] });
  const precios = {};
  for (const [clave, s] of Object.entries(secciones)) {
    precios[clave] = Object.fromEntries(s.categorias.filter((c) => c.cabezas > 0 && c.precio > 0).map((c) => [c.categoria, c.precio]));
  }
  historial.registros = historial.registros.filter((r) => r.fecha !== hoyAR);
  historial.registros.push({ fecha: hoyAR, periodoFaena: secciones.faena.periodoActual, periodoInvernada: secciones.machos.periodoActual, precios });
  historial.registros.sort((a, b) => a.fecha.localeCompare(b.fecha));
  await writeFile("datos/historial.json", JSON.stringify(historial, null, 1));
  console.log(`Guardado ${hoyAR}. Historial: ${historial.registros.length} días.`);
}

// Corre solo cuando se ejecuta este archivo (no cuando otro lo importa para probarlo)
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) principal().catch((e) => { console.error(e); process.exit(1); });
