/* WebMCP: herramientas para asistentes de IA que navegan la web (Chrome 149+, prueba de origen).
 *
 * - Los formularios llevan sus anotaciones en el HTML (toolname/tooldescription). Aquí sólo se
 *   contesta al agente cuando envía uno de los buscadores de la portada (e.respondWith).
 * - consultar_casos y abrir_caso se registran por JavaScript. Son de sólo lectura: trabajan
 *   sobre lo ya publicado en /articles/index.json, sin tocar la vista de la persona.
 *
 * En navegadores sin document.modelContext no hace nada.
 */
(() => {
  'use strict';
  const mc = document.modelContext;
  if (!mc || typeof mc.registerTool !== 'function') return;

  const AVISO = 'Salvo condena firme, rige la presunción de inocencia: cita siempre el estado procesal '
    + '(investigado, procesado, condenado no firme, condena firme, absuelto o archivado) y la ficha del caso.';
  const MAX = 25;

  // `app` es una constante global de main.js (no cuelga de window).
  const hayApp = () => typeof app !== 'undefined';

  // Espera a que la portada haya cargado los casos (main.js dispara corruptos:rendered).
  function datos() {
    if (hayApp() && app.allArticles.length) return Promise.resolve(app.allArticles);
    return new Promise(resolve => {
      const fin = () => resolve(hayApp() ? app.allArticles : []);
      window.addEventListener('corruptos:rendered', fin, { once: true });
      setTimeout(fin, 8000);
    });
  }

  function ficha(a) {
    return {
      titular: a.title,
      estado: a.estado,
      cuerpo: a.cuerpo_policial || a.cuerpo,
      lugar: [a.municipio, a.provincia, a.comunidad_autonoma].filter(Boolean).join(', '),
      fecha: (a.fecha_hechos || a.date || '').substring(0, 10),
      url: new URL(a.url, location.origin).href,
    };
  }

  // Aplica unos filtros sobre una copia del estado de app y lo deja como estaba.
  function filtrar(filtros) {
    const prevF = app.filters, prevL = app.filteredArticles;
    app.filters = { ...DEFAULT_FILTERS, ...filtros };
    app.applyFilters();
    const res = app.filteredArticles;
    app.filters = prevF;
    app.filteredArticles = prevL;
    return res;
  }

  function respuesta(lista, limite) {
    return JSON.stringify({
      total: lista.length,
      mostrados: Math.min(lista.length, limite),
      aviso: AVISO,
      casos: lista.slice(0, limite).map(ficha),
    });
  }

  const reg = (tool) => {
    try {
      const p = mc.registerTool(tool);
      if (p && p.catch) p.catch(e => console.warn('[webmcp]', tool.name, e));
    } catch (e) { console.warn('[webmcp]', tool.name, e); }
  };

  reg({
    name: 'consultar_casos',
    description: 'Busca en la base de casos documentados de mala praxis policial en España '
      + '(corrupción, abusos, torturas, agresiones, encubrimientos). Devuelve en JSON el total y '
      + 'los casos más recientes que coinciden: titular, estado procesal, cuerpo, lugar, fecha y URL de la ficha.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Texto libre: ciudad, provincia, cuerpo o delito. Insensible a acentos.' },
        comunidad: { type: 'string', description: 'Comunidad autónoma, por ejemplo «Andalucía» o «Comunidad de Madrid».' },
        estado: { type: 'string', enum: ESTADOS, description: 'Estado procesal del caso.' },
        cuerpo: { type: 'string', enum: CUERPOS, description: 'Cuerpo policial.' },
        ano: { type: 'string', pattern: '^\\d{4}$', description: 'Año de los hechos, por ejemplo «2024».' },
        limite: { type: 'integer', minimum: 1, maximum: MAX, description: `Casos a devolver (máximo ${MAX}, por defecto 10).` },
      },
    },
    annotations: { readOnlyHint: true },
    async execute(input = {}) {
      await datos();
      const f = {};
      if (input.texto) f.query = String(input.texto).trim();
      if (input.comunidad) f.ccaa = String(input.comunidad);
      if (input.estado) f.estado = input.estado;
      if (input.cuerpo) f.cuerpo = input.cuerpo;
      if (input.ano) f.ano = String(input.ano);
      const limite = Math.max(1, Math.min(MAX, parseInt(input.limite, 10) || 10));
      return respuesta(filtrar(f), limite);
    },
  });

  reg({
    name: 'abrir_caso',
    description: 'Abre la ficha completa de un caso (hechos, estado procesal, fuentes y seguimiento judicial). '
      + 'Acepta la URL o el identificador (slug) que devuelve consultar_casos.',
    inputSchema: {
      type: 'object',
      properties: {
        caso: { type: 'string', description: 'URL de la ficha (/caso/<slug>/) o su slug.' },
      },
      required: ['caso'],
    },
    annotations: { readOnlyHint: true },
    async execute({ caso } = {}) {
      const m = String(caso || '').match(/(?:\/caso\/)?([a-z0-9][a-z0-9-]*)\/?$/);
      if (!m) return 'Identificador de caso no válido.';
      const lista = await datos();
      const a = lista.find(x => x.slug === m[1]);
      if (lista.length && !a) return `No hay ningún caso publicado con el identificador «${m[1]}».`;
      const url = `/caso/${m[1]}/`;
      setTimeout(() => { location.href = url; }, 0);
      return `Abriendo ${new URL(url, location.origin).href}. ${AVISO}`;
    },
  });

  // Buscadores de la portada (formularios declarativos): main.js filtra el listado y hace
  // preventDefault en su onsubmit; aquí se devuelve al agente lo que ha visto la persona.
  document.addEventListener('submit', (e) => {
    if (!e.agentInvoked || typeof e.respondWith !== 'function') return;
    if (!e.target.matches('.site-top-search, .hero-search') || !hayApp()) return;
    if (!e.defaultPrevented) e.preventDefault();
    e.respondWith(datos().then(() => respuesta(app.filteredArticles, 10)));
  });
})();
