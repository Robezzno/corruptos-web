/**
 * Corrupción Policial — mapa-agrupar.js: lo puro del mapa vivo (agrupado según el zoom, ventana de tiempo,
 * filtro de casos, estado en la URL y ritmo de la reproducción).
 *
 * Puro (sin DOM): lo usa blog/map.js y lo prueba tests/test_mapa_agrupar.py con node.
 * Todo en píxeles de pantalla, para que los puntos tengan el mismo tamaño legible en cualquier zoom.
 *
 * agrupar(items, op) → grupos que no se pisan:
 *   items: [{x, y, n, id}]  (un lugar: posición en px y número de casos)
 *   op: {tam: {uno, base, paso, max}, hueco, abrir, maxAbrir, sep, foco}
 *   1. Funde los lugares cuyos círculos se tocarían (más «hueco» px), hasta que ninguno pise a otro.
 *   2. Si op.abrir: los grupos de un solo lugar se abren en un girasol de puntos sueltos (uno por caso)
 *      cuando el girasol cabe sin pisar a nadie (los pequeños primero). Con op.foco se abre siempre.
 *   Devuelve [{x, y, n, ids, r, abierto}] (ids: los items fundidos, del más grande al más pequeño).
 */
const MapaAgrupar = (() => {
  const radio = (n, t) => (n <= 1 ? t.uno : Math.min(t.max, t.base + t.paso * Math.sqrt(n - 1)));

  /** Girasol de Vogel: n posiciones alrededor de (0, 0) separadas al menos «sep» px. */
  const PASO_C = 0.65;                 // con r = c·√(k+½), c = sep·0.65 deja ≥ sep entre vecinos (mín. 1,546·c)
  function girasol(n, sep) {
    const out = [], ang = Math.PI * (3 - Math.sqrt(5)), c = sep * PASO_C;
    for (let k = 0; k < n; k++) {
      const r = c * Math.sqrt(k + 0.5);
      out.push([r * Math.cos(k * ang), r * Math.sin(k * ang)]);
    }
    return out;
  }
  const radioGirasol = (n, sep, uno) => (n <= 1 ? uno : sep * PASO_C * Math.sqrt(n - 0.5) + uno);

  function agrupar(items, op) {
    const t = op.tam, hueco = op.hueco ?? 3;
    let gs = items.filter(it => it.n > 0)
      .map(it => ({ x: it.x, y: it.y, n: it.n, ids: [it.id], abierto: false }))
      .sort((a, b) => b.n - a.n);
    // 1. fundir hasta que nadie pise a nadie
    let cambio = true;
    while (cambio) {
      cambio = false;
      for (let i = 0; i < gs.length; i++) {
        const a = gs[i];
        if (!a) continue;
        for (let j = i + 1; j < gs.length; j++) {
          const b = gs[j];
          if (!b) continue;
          if (Math.hypot(a.x - b.x, a.y - b.y) < radio(a.n, t) + radio(b.n, t) + hueco) {
            const n = a.n + b.n;
            a.x = (a.x * a.n + b.x * b.n) / n; a.y = (a.y * a.n + b.y * b.n) / n;
            a.n = n; a.ids = a.ids.concat(b.ids);
            gs[j] = null; cambio = true;
          }
        }
      }
      gs = gs.filter(Boolean);
    }
    gs.forEach(g => { g.r = radio(g.n, t); });
    // 2. abrir en girasol lo que quepa
    if (op.abrir) {
      const sep = op.sep || 14, max = op.foco ? Infinity : (op.maxAbrir || 60);
      const candidatos = gs.filter(g => g.ids.length === 1 && g.n > 1 && g.n <= max).sort((a, b) => a.n - b.n);
      for (const g of candidatos) {
        const R = radioGirasol(g.n, sep, t.uno);
        const choca = !op.foco && gs.some(o => o !== g && Math.hypot(o.x - g.x, o.y - g.y) < R + o.r + hueco);
        if (!choca) { g.abierto = true; g.r = R; }
      }
    }
    return gs;
  }

  /**
   * Ventana de tiempo del mapa según el periodo elegido, sobre el día de cada caso (hechos o, si no constan, noticia; en
   * minutos): '30' = últimos 30 días (90 si en 30 hay menos de «minimo» casos), 'anio' = este año,
   * 'todo' = sin límite. Devuelve {desde, dias, anio, ampliado}.
   */
  function ventana(minutos, ahora, periodo, minimo = 15) {
    if (periodo === 'todo') return { desde: -Infinity, dias: 0, anio: 0, ampliado: false };
    if (periodo === 'anio') {
      const anio = new Date(ahora * 60000).getFullYear();
      return { desde: new Date(anio, 0, 1).getTime() / 60000, dias: 0, anio, ampliado: false };
    }
    const en = dias => minutos.filter(m => m >= ahora - dias * 1440).length;
    const dias = en(30) < minimo ? 90 : 30;
    return { desde: ahora - dias * 1440, dias, anio: 0, ampliado: dias !== 30 };
  }

  /**
   * ¿Pasa un caso los filtros del mapa? c = [slug, lugar, estado, cuerpo, conducta, año, publicado, q, día].
   * f = {cuerpo, conducta, estados: [índices] (vacío = todos), anio, anioMin, anioMax, desde}.
   * Tiempo: con la barra de años en un año (≤ anioMax), el año del caso; si no, el día del caso ≥ desde.
   * conTiempo = false: solo cuerpo, conducta y estados (el fondo gris del mapa).
   */
  function pasa(c, f, conTiempo = true) {
    if (f.cuerpo >= 0 && c[3] !== f.cuerpo) return false;
    if (f.conducta >= 0 && c[4] !== f.conducta) return false;
    if (f.estados && f.estados.length && !f.estados.includes(c[2])) return false;
    if (!conTiempo) return true;
    if (f.anio <= f.anioMax) {
      if (!c[5]) return false;
      return f.anio > f.anioMin ? c[5] <= f.anio : c[5] <= f.anioMin;
    }
    return (c[8] ?? c[6] / 1440) * 1440 >= f.desde;
  }

  /**
   * Estado del mapa ↔ URL (para compartirlo). Con slugs, no con índices, para que un enlace viejo siga valiendo.
   * Parámetros propios (no chocan con los del listado: cuerpo, conducta, estado, ccaa…):
   *   periodo=anio|todo · m-cuerpo · m-conducta · m-estados=a,b · m-ccaa=<slug de la comunidad>
   * ctx = {c: cuerpos, k: conductas, e: estados, r: [[nombre, slug]]}.
   */
  const CLAVES_URL = ['periodo', 'm-cuerpo', 'm-conducta', 'm-estados', 'm-ccaa'];
  function estadoAUrl(st, ctx, base = '') {
    const p = new URLSearchParams(base);
    CLAVES_URL.forEach(k => p.delete(k));
    if (st.periodo && st.periodo !== '30') p.set('periodo', st.periodo);
    if (st.cuerpo >= 0 && ctx.c[st.cuerpo]) p.set('m-cuerpo', ctx.c[st.cuerpo]);
    if (st.conducta >= 0 && ctx.k[st.conducta]) p.set('m-conducta', ctx.k[st.conducta]);
    if (st.estados && st.estados.length) p.set('m-estados', [...st.estados].sort((a, b) => a - b).map(i => ctx.e[i]).join(','));
    if (st.cc >= 0 && ctx.r[st.cc]) p.set('m-ccaa', ctx.r[st.cc][1]);
    return p.toString();
  }
  function urlAEstado(qs, ctx) {
    const p = new URLSearchParams(qs);
    const per = p.get('periodo');
    const estados = (p.get('m-estados') || '').split(',').map(x => ctx.e.indexOf(x)).filter(i => i >= 0);
    return {
      periodo: per === 'anio' || per === 'todo' ? per : '30',
      cuerpo: ctx.c.indexOf(p.get('m-cuerpo')),
      conducta: ctx.k.indexOf(p.get('m-conducta')),
      estados: [...new Set(estados)].sort((a, b) => a - b),
      cc: ctx.r.findIndex(([, slug]) => slug === p.get('m-ccaa')),
    };
  }

  /**
   * Ritmo de la reproducción: ms que dura cada año según los casos nuevos de ese año. Rápido donde hay pocos y
   * lento donde está el grueso (2024-2026), entre «min» y «max».
   */
  function ritmo(nuevos, maxNuevos, min = 320, max = 1500) {
    if (!maxNuevos || nuevos <= 0) return min;
    return Math.round(min + (max - min) * Math.sqrt(Math.min(1, nuevos / maxNuevos)));
  }

  return { agrupar, girasol, radio, radioGirasol, ventana, pasa, estadoAUrl, urlAEstado, ritmo, CLAVES_URL };
})();

if (typeof module !== 'undefined') module.exports = MapaAgrupar;
