# Precios de hacienda

Ayudante del sistema ganadero. Todos los días a las 19:00 (hora argentina) GitHub corre
`leer-precios.mjs`, que copia los precios públicos de **deCampoaCampo** (Faena e Invernada:
machos, hembras y vientres) y la **pizarra de granos de la Bolsa de Comercio de Rosario**
(soja, maíz, trigo, girasol, sorgo) más la **cebada forrajera de Bahía Blanca** (Cámara Arbitral de la
Bolsa de Cereales y Productos de Bahía Blanca). Los dólares se convierten con el mayorista de DolarAPI. Todo se guarda en:

- `datos/precios.json`: los últimos precios (período actual y anterior, en pesos y dólares).
- `datos/historial.json`: un registro por día, para los gráficos de evolución.

El sistema ganadero lee esos dos archivos (ver `src/modulos/precios/fuentes.js`).

- Para correrlo a mano: pestaña **Actions** → "Leer precios de hacienda" → **Run workflow**.
- Si deCampoaCampo cambia el formato, el ayudante falla con un mensaje claro y no guarda nada;
  GitHub manda un aviso por mail.
