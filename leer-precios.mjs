// Ayudante de precios:
// - Hacienda: copia los precios que publica deCampoaCampo (páginas públicas "Precios de Faena" e "Invernada").
// - Granos: copia la pizarra de la Cámara Arbitral de Cereales de la Bolsa de Comercio de Rosario,
//   y la cebada forrajera de la Cámara Arbitral de la Bolsa de Cereales y Productos de Bahía Blanca (bcp.org.ar).
// Guarda todo en datos/precios.json (lo último) y datos/historial.json (un registro por día, para los gráficos).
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

const URL_GRANOS = "https://www.bcr.com.ar/es/mercados/mercado-de-granos/cotizaciones/cotizaciones-locales-0";
// Consulta pública de precios de Cámara por día (Puerto 1 = Bahía Blanca, Cereal 9 = Cebada, Unidad 0 = US$/tn)
const URL_CEBADA_BHI = (iso) => { const [a, m, d] = iso.split("-").map(Number); return `https://bcp.org.ar/cotizaciones/precios_dia.asp?Tipo=Dia&DiaPrecio=${d}&MesPrecio=${m}&AnoPrecio=${a}&Puerto=1&Cereal=9&Unidad=0`; };
const URL_DOLAR = "https://dolarapi.com/v1/dolares/mayorista"; // los granos se negocian con el dólar mayorista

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

// "$ 570.000,00" -> 570000 · "S/C" (sin cotización) -> null
const aNumero = (t) => {
  const limpio = String(t).replace(/[$\s]/g, "").replace(/\./g, "").replace(",", ".");
  return limpio === "" || Number.isNaN(Number(limpio)) ? null : Number(limpio);
};
const sinEtiquetas = (h) => h.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const aISO = (ddmmaaaa) => { const [d, m, a] = ddmmaaaa.split("/"); return `${a}-${m}-${d}`; };

// Lee la tabla de la pizarra de Rosario: columnas = días (el primero es el más reciente), filas = granos.
// Devuelve { dias: ["2026-12-10", ...], granos: [{ grano, precios: [570000, ...] }] }
export function interpretarPizarra(html) {
  const tabla = html.match(/<table[\s\S]*?<\/table>/i)?.[0];
  if (!tabla) throw new Error("Granos: no se encontró la tabla de la pizarra");
  const filas = [...tabla.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => sinEtiquetas(c[1])));
  const [encabezado, ...resto] = filas;
  const dias = encabezado.slice(2).filter((t) => /^\d{2}\/\d{2}\/\d{4}$/.test(t)).map(aISO);
  if (!dias.length) throw new Error("Granos: cambió el formato de la pizarra (no hay fechas)");
  const granos = resto.filter((f) => f.length >= 2 + dias.length).map((f) => ({ grano: f[0], precios: f.slice(2, 2 + dias.length).map(aNumero) }));
  if (!granos.length) throw new Error("Granos: cambió el formato de la pizarra (no hay granos)");
  return { dias, granos };
}

// Cebada en Bahía Blanca: la respuesta trae una fila "Bahía Blanca | 10-Diciembre-2026 | Cebada | 183.00 | U$S/ton".
// Devuelve el precio en US$/tn, o null si ese día no hubo cotización.
export function interpretarCebadaBahia(html) {
  const filas = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => sinEtiquetas(c[1])));
  const fila = filas.find((f) => f.length >= 4 && /cebada/i.test(f[2] || "") && /^\d+(\.\d+)?$/.test(f[3] || ""));
  return fila ? Number(fila[3]) : null;
}

const ORDEN_GRANOS = ["Soja", "Maíz", "Trigo", "Girasol", "Sorgo"];
const corta = (iso) => { const [a, m, d] = iso.split("-"); return `${d}/${m}/${a}`; };

// Arma la sección "granos" con el mismo formato que hacienda: último día con precio contra el anterior.
function seccionGranos({ dias, granos }, dolar) {
  const usd = (p) => (p && dolar ? Math.round((p / dolar) * 100) / 100 : null);
  const ordenados = [...granos].sort((a, b) => (ORDEN_GRANOS.indexOf(a.grano) + 99) % 99 - (ORDEN_GRANOS.indexOf(b.grano) + 99) % 99);
  return {
    titulo: "Granos", unidad: "tn",
    periodoActual: `Pizarra del ${corta(dias[0])}`, periodoAnterior: dias[1] ? `Pizarra del ${corta(dias[1])}` : null,
    dolarActual: dolar, dolarAnterior: dolar,
    categorias: ordenados.map((g) => ({
      categoria: g.grano, precio: g.precios[0], precioUsd: usd(g.precios[0]), cabezas: null,
      precioAnterior: g.precios[1] ?? null, precioAnteriorUsd: usd(g.precios[1]), cabezasAnterior: null,
    })),
  };
}

async function leerJSON(ruta, porDefecto) {
  try { return JSON.parse(await readFile(ruta, "utf8")); } catch { return porDefecto; }
}

// Pide una página con paciencia: si no contesta o da error del servidor, espera y prueba de nuevo (hasta 3 veces)
async function traer(url, opciones = {}, intentos = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { ...opciones, signal: AbortSignal.timeout(30000) });
      if (r.status < 500 || i >= intentos) return r;
      console.warn(`${new URL(url).host} respondió ${r.status} (intento ${i} de ${intentos})`);
    } catch (e) {
      if (i >= intentos) throw e;
      console.warn(`${new URL(url).host} no contestó (intento ${i} de ${intentos}): ${e.cause?.code || e.name}`);
    }
    await new Promise((ok) => setTimeout(ok, 60000));
  }
}

async function principal() {
  const secciones = {};
  const anterior = await leerJSON("datos/precios.json", null);
  // Hacienda (si deCampoaCampo falla, se conservan los precios anteriores y se sigue con los granos)
  let haciendaOk = true;
  try {
    for (const s of SECCIONES) {
      const r = await traer(s.url, { headers: { "User-Agent": "precios-ayudante (uso propio)", Accept: "application/json" } });
      if (!r.ok) throw new Error(`${s.titulo}: la página respondió ${r.status}`);
      secciones[s.clave] = interpretar(s, JSON.parse(await r.text()));
      console.log(`${s.titulo}: ${secciones[s.clave].categorias.length} categorías`);
      await new Promise((ok) => setTimeout(ok, 500)); // una consulta a la vez
    }
  } catch (e) {
    haciendaOk = false;
    console.error(`Hacienda: ${e.message}${e.cause?.code ? ` (${e.cause.code})` : ""}. Quedan los precios anteriores.`);
    for (const s of SECCIONES) if (anterior?.secciones?.[s.clave]) secciones[s.clave] = anterior.secciones[s.clave];
    process.exitCode = 1;
  }
  // Granos (si falla, no frena la hacienda: queda el aviso en el registro y se conserva lo anterior)
  let pizarra = null;
  let cebada = null;
  try {
    const r = await traer(URL_GRANOS, { headers: { "User-Agent": "precios-ayudante (uso propio)" } });
    if (!r.ok) throw new Error(`Granos: la página respondió ${r.status}`);
    pizarra = interpretarPizarra(await r.text());
    let dolar = null;
    try { dolar = num((await (await traer(URL_DOLAR)).json()).venta); } catch { console.warn("Granos: no se pudo traer el dólar mayorista"); }
    secciones.granos = seccionGranos(pizarra, dolar);
    console.log(`Granos: ${secciones.granos.categorias.length} granos, ${secciones.granos.periodoActual}`);

    // Cebada forrajera de Bahía Blanca: se consulta cada día de la pizarra (si falla, quedan los demás granos y se avisa)
    try {
      cebada = [];
      for (const dia of pizarra.dias) {
        const rc = await traer(URL_CEBADA_BHI(dia), { headers: { "User-Agent": "precios-ayudante (uso propio)" } });
        if (!rc.ok) throw new Error(`Cebada: la página respondió ${rc.status}`);
        cebada.push({ fecha: dia, usd: interpretarCebadaBahia(new TextDecoder("utf-8").decode(await rc.arrayBuffer())) });
        await new Promise((ok) => setTimeout(ok, 400));
      }
      const conPrecio = cebada.filter((c) => c.usd);
      const [ultima, previa] = conPrecio;
      const aPesos = (u) => (u && dolar ? Math.round(u * dolar) : null);
      secciones.granos.categorias.push({
        categoria: "Cebada forrajera (Bahía Blanca)",
        precio: aPesos(ultima?.usd), precioUsd: ultima?.usd ?? null, cabezas: null,
        precioAnterior: aPesos(previa?.usd), precioAnteriorUsd: previa?.usd ?? null, cabezasAnterior: null,
        nota: ultima ? `Cotiza en US$/tn · cámara de Bahía Blanca del ${corta(ultima.fecha)}` : "Sin cotización en los últimos días",
      });
      console.log(`Cebada Bahía Blanca: ${conPrecio.map((c) => `${c.fecha} US$ ${c.usd}`).join(", ") || "sin cotización"}`);
    } catch (e) {
      cebada = null;
      console.error(e.message);
      process.exitCode = 1;
    }
  } catch (e) {
    console.error(e.message);
    if (anterior?.secciones?.granos) secciones.granos = anterior.secciones.granos;
    process.exitCode = 1; // marca la corrida con error para que GitHub avise por mail
  }

  const ahora = new Date();
  const hoyAR = new Date(ahora.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10); // fecha argentina (UTC-3)
  await writeFile("datos/precios.json", JSON.stringify({ fuente: "deCampoaCampo", actualizado: haciendaOk ? ahora.toISOString() : (anterior?.actualizado ?? ahora.toISOString()), secciones }, null, 1));

  // Historial: un registro por día con el precio de cada categoría (solo las que tuvieron operaciones)
  const historial = await leerJSON("datos/historial.json", { fuente: "deCampoaCampo", registros: [] });
  const precios = {};
  for (const [clave, s] of Object.entries(secciones)) {
    precios[clave] = Object.fromEntries(s.categorias.filter((c) => c.cabezas > 0 && c.precio > 0).map((c) => [c.categoria, c.precio]));
  }
  delete precios.granos; // los granos se guardan con la fecha real de cada pizarra (abajo)
  const previo = historial.registros.find((r) => r.fecha === hoyAR);
  if (haciendaOk && secciones.faena && secciones.machos) {
    historial.registros = historial.registros.filter((r) => r.fecha !== hoyAR);
    historial.registros.push({ ...previo, fecha: hoyAR, periodoFaena: secciones.faena.periodoActual, periodoInvernada: secciones.machos.periodoActual, precios: { ...previo?.precios, ...precios } });
  }
  // Granos: la pizarra trae los últimos 5 días; cada precio va al día en que se negoció
  if (pizarra) {
    pizarra.dias.forEach((dia, i) => {
      let reg = historial.registros.find((r) => r.fecha === dia);
      if (!reg) { reg = { fecha: dia, precios: {} }; historial.registros.push(reg); }
      reg.precios.granos = { ...reg.precios.granos, ...Object.fromEntries(pizarra.granos.filter((g) => g.precios[i]).map((g) => [g.grano, g.precios[i]])) };
    });
  }
  // Cebada: se guarda en pesos (US$ × dólar mayorista de hoy) en el día de cada cotización
  const dolarGranos = secciones.granos?.dolarActual;
  (cebada || []).filter((c) => c.usd && dolarGranos).forEach((c) => {
    let reg = historial.registros.find((r) => r.fecha === c.fecha);
    if (!reg) { reg = { fecha: c.fecha, precios: {} }; historial.registros.push(reg); }
    reg.precios.granos = { ...reg.precios.granos, "Cebada forrajera (Bahía Blanca)": Math.round(c.usd * dolarGranos) };
  });
  historial.registros.sort((a, b) => a.fecha.localeCompare(b.fecha));
  await writeFile("datos/historial.json", JSON.stringify(historial, null, 1));
  console.log(`Guardado ${hoyAR}. Historial: ${historial.registros.length} días.`);
}

// Corre solo cuando se ejecuta este archivo (no cuando otro lo importa para probarlo)
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) principal().catch((e) => { console.error(e); process.exit(1); });
