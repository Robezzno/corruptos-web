/**
 * Corrupción Policial — traducción de las páginas estáticas (fichas /caso/, cuerpos, territorios,
 * conductas, datos, informes y las páginas escritas a mano: metodología, derechos, denuncia, impunidad).
 *
 * Usa el motor y los diccionarios de i18n.js. El HTML llega en español con las claves marcadas
 * (las pone backend/site_builder.py con backend/textos_web.py):
 *   data-i18n / data-i18n-html / data-i18n-title / data-i18n-aria / data-i18n-placeholder  → i18n.apply()
 *   data-i18n-tpl + data-i18n-vars       plantilla con {variables} (texto plano)
 *   data-i18n-htpl + data-i18n-vars      plantilla con marcado propio (las variables se escapan)
 *   data-i18n-alt                        atributo alt
 *   data-fecha / data-mes / data-mes-solo  fechas en el idioma activo
 *   data-ccaa                            nombre de comunidad autónoma
 *   header[data-caso] + [data-campo]     contenido del caso, de /articles/<slug>.json (campo i18n)
 *   .lc-titulo[data-slug]                titulares de las listas, de /articles/index.json
 *   .bol-lead[data-slug]                 entradillas del boletín, de /articles/index.json
 *   body.pagina-manual main#contenido    se sustituye por /<página>/i18n/<idioma>.html
 */
(function () {
  'use strict';
  if (!window.i18n) return;
  const i18n = window.i18n;
  const ESTATAL = ['Ámbito estatal', 'Estatal'];
  const original = new Map();      // elemento → innerHTML en español (para volver al español)
  const cache = {};

  const esc = s => String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function partes(iso) {
    const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(String(iso || ''));
    if (!m) return null;
    const y = +m[1];
    let mo = m[2] ? +m[2] : 0, d = m[3] ? +m[3] : 0;
    if (mo < 1 || mo > 12) { mo = 0; d = 0; }
    if (d < 1 || d > 31) d = 0;
    return { y, mo, d };
  }

  function fecha(iso) {
    const p = partes(iso);
    if (!p) return '';
    if (!p.mo) return String(p.y);
    const opc = p.d ? { day: 'numeric', month: 'long', year: 'numeric' } : { month: 'long', year: 'numeric' };
    try {
      return new Intl.DateTimeFormat(i18n.locale(), { ...opc, timeZone: 'UTC' })
        .format(new Date(Date.UTC(p.y, p.mo - 1, p.d || 1)));
    } catch (e) { return String(iso); }
  }

  function mesSolo(iso) {
    const p = partes(iso);
    if (!p || !p.mo) return '';
    try {
      const t = new Intl.DateTimeFormat(i18n.locale(), { month: 'long', timeZone: 'UTC' })
        .format(new Date(Date.UTC(p.y, p.mo - 1, 1)));
      return t.charAt(0).toUpperCase() + t.slice(1);
    } catch (e) { return iso; }
  }

  function ccaa(n) { return ESTATAL.includes(n) ? i18n.t('map-estatal') : i18n.ccaa(n); }

  function valor(v) {
    const s = String(v);
    if (s.startsWith('k:')) return i18n.t(s.slice(2));
    if (s.startsWith('ccaa:')) return ccaa(s.slice(5));
    if (s.startsWith('mes:')) return fecha(s.slice(4));
    if (s.startsWith('fecha:')) return fecha(s.slice(6));
    return s;
  }

  function plantilla(el, attr, html) {
    let vars = {};
    try { vars = JSON.parse(el.getAttribute('data-i18n-vars') || '{}'); } catch (e) { /* vacío */ }
    return i18n.t(el.getAttribute(attr)).replace(/\{(\w+)\}/g, (m, k) =>
      (k in vars) ? (html ? esc(valor(vars[k])) : valor(vars[k])) : m);
  }

  function guardar(el) { if (!original.has(el)) original.set(el, el.innerHTML); }
  function restaurar(el) { if (original.has(el)) el.innerHTML = original.get(el); }

  async function json(url) {
    if (!(url in cache)) {
      cache[url] = fetch(url).then(r => (r.ok ? r.json() : null)).catch(() => null);
    }
    return cache[url];
  }

  function parrafos(el, texto) {
    el.textContent = '';
    String(texto).split(/\n\s*\n/).map(t => t.trim()).filter(Boolean).forEach(t => {
      const p = document.createElement('p');
      p.textContent = t;
      el.appendChild(p);
    });
  }

  async function caso(lang) {
    const cab = document.querySelector('header[data-caso]');
    if (!cab) return;
    const campos = document.querySelectorAll('[data-campo]');
    campos.forEach(guardar);
    document.getElementById('aviso-solo-es')?.remove();
    if (lang === 'es') { campos.forEach(restaurar); return; }
    const a = await json(`/articles/${encodeURIComponent(cab.dataset.caso)}.json`);
    if (i18n.currentLang !== lang) return;           // cambió de idioma mientras cargaba
    const tr = a?.i18n?.[lang] || {};
    campos.forEach(el => {
      const c = el.dataset.campo;
      restaurar(el);
      if (!tr[c]) return;
      if (c === 'body' || c === 'critical_analysis') parrafos(el, tr[c]); else el.textContent = tr[c];
    });
    const cuerpo = document.querySelector('[data-campo="body"]');
    if (cuerpo && !tr.body) {
      const p = document.createElement('p');
      p.id = 'aviso-solo-es';
      p.className = 'caso-aviso';
      p.setAttribute('role', 'note');
      p.setAttribute('lang', lang);
      p.textContent = i18n.t('w-solo-es');
      cuerpo.before(p);
    }
  }

  async function listas(lang) {
    const titulos = document.querySelectorAll('.lc-titulo[data-slug], .bol-lead[data-slug]');
    if (!titulos.length) return;
    titulos.forEach(guardar);
    if (lang === 'es') { titulos.forEach(restaurar); return; }
    const idx = await json('/articles/index.json');
    if (i18n.currentLang !== lang || !idx) return;
    const lista = Array.isArray(idx) ? idx : (idx.articles || []);
    const por = new Map(lista.map(e => [e.slug, e]));
    titulos.forEach(el => {
      restaurar(el);
      const t = por.get(el.dataset.slug)?.i18n?.[lang]?.[el.classList.contains('bol-lead') ? 'lead' : 'title'];
      if (t) el.textContent = t;
    });
  }

  async function manual(lang) {
    const main = document.querySelector('body.pagina-manual main#contenido');
    if (!main) return;
    guardar(main);
    if (lang === 'es') { restaurar(main); return; }
    if (!(main.dataset.idiomas || '').split(' ').includes(lang)) { restaurar(main); return; }
    const url = `${location.pathname.replace(/[^/]*$/, '')}i18n/${lang}.html`;
    if (!(url in cache)) cache[url] = fetch(url).then(r => (r.ok ? r.text() : null)).catch(() => null);
    const html = await cache[url];
    if (i18n.currentLang !== lang) return;
    if (html) main.innerHTML = html; else restaurar(main);   // contenido propio del sitio, no de terceros
  }

  let tituloEs = null;
  function titulo(lang) {
    if (tituloEs === null) tituloEs = document.title;
    if (lang === 'es') { document.title = tituloEs; return; }
    const h1 = document.querySelector('main h1, header[data-caso] h1');
    if (h1) document.title = `${h1.textContent.trim()} — Corrupción Policial`;
  }

  function aplicar() {
    const lang = i18n.currentLang;
    document.querySelectorAll('[data-i18n-tpl]').forEach(el => { el.textContent = plantilla(el, 'data-i18n-tpl', false); });
    document.querySelectorAll('[data-i18n-htpl]').forEach(el => { el.innerHTML = plantilla(el, 'data-i18n-htpl', true); });
    document.querySelectorAll('[data-i18n-alt]').forEach(el => { el.alt = i18n.t(el.getAttribute('data-i18n-alt')); });
    document.querySelectorAll('[data-fecha]').forEach(el => { el.textContent = fecha(el.dataset.fecha); });
    document.querySelectorAll('[data-mes]').forEach(el => { el.textContent = fecha(el.dataset.mes); });
    document.querySelectorAll('[data-mes-solo]').forEach(el => { el.textContent = mesSolo(el.dataset.mesSolo); });
    document.querySelectorAll('[data-ccaa]').forEach(el => { el.textContent = ccaa(el.dataset.ccaa); });
    Promise.all([caso(lang), listas(lang), manual(lang)]).then(() => {
      if (i18n.currentLang !== lang) return;
      // el <main> traducido de las páginas a mano también lleva claves y fechas
      if (document.body.classList.contains('pagina-manual') && lang !== 'es') i18n.apply();
      titulo(lang);
    });
  }

  function arrancar() {
    document.querySelectorAll('.lang-select').forEach(sel => {
      sel.addEventListener('change', () => i18n.setLang(sel.value));
    });
    document.addEventListener('langchange', aplicar);
    i18n.init();
    aplicar();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar);
  else arrancar();
})();
