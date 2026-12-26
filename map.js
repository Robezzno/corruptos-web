/**
 * Corrupción Policial — map.js: el mapa vivo de la portada.
 *
 * Un punto por caso en su municipio (datos: /datos/mapa.json, lo genera backend/mapa_vivo.py con la
 * misma proyección que /map-es.svg). Sin teselas, sin terceros, sin rastreo.
 *
 * - Zoom por comunidad: en escritorio basta con dejar el ratón encima (~200 ms; vuelve al sacarlo del
 *   mapa); el clic, el toque o Intro lo fijan. Dentro, los grupos se abren en municipios y estos en un
 *   girasol de puntos sueltos (uno por caso); una ciudad con muchos casos se amplía a su vez (foco).
 *   El zoom mueve el grupo .mv-mundo con transform; los puntos se repintan a tamaño fijo de pantalla.
 * - Agrupado según el zoom (blog/mapa-agrupar.js): ningún grupo pisa a otro.
 * - Entrada animada (los casos recientes «saltan») y latido periódico con rótulo; se pausa al
 *   interactuar, con la pestaña oculta o fuera de pantalla. Con prefers-reduced-motion: nada se anima.
 * - Filtros por cuerpo y conducta y línea de tiempo por año de los hechos (con reproducción).
 * - Pulso: casos registrados por la web en los últimos 7 días (published_at), calculado aquí.
 * - Alternativa accesible: lista de lugares con enlaces; comunidades con foco de teclado.
 */

const mapaVivo = {
  W: 1000, H: 820,
  SMAX: 40,             // zoom máximo (al abrir una ciudad)
  datos: null,
  lugares: [],          // [{x, y, nombre, q, cc, casos: [idx]}]
  visibles: [],         // lugares de la vista con casos tras los filtros: [{i, casos: [...]}]
  items: [],            // lo pintado: [{tipo: 'caso'|'grupo', X, Y, R, casos, lugares}] (unidades del viewBox)
  posCaso: new Map(),   // caso → [X, Y] donde se ve ahora
  pila: [],             // vistas de zoom (vacía = España)
  fijado: false,        // zoom fijado por clic/teclado (si no, es de ratón y se va al salir)
  filtro: { cuerpo: -1, conducta: -1, anio: null, periodo: '30', estados: [] },   // periodo: '30' | 'anio' | 'todo'; estados: índices (vacío = todos)
  ventana: { desde: -Infinity, dias: 0, anio: 0, ampliado: false },
  anios: [], anioMin: 0, anioMax: 0,
  porSlug: null,
  reducido: window.matchMedia('(prefers-reduced-motion: reduce)'),
  conRaton: window.matchMedia('(hover: hover) and (pointer: fine)'),
  pausadoHasta: 0, enPantalla: true, timer: null, play: null, recientes: [], ixVivo: 0,

  async init() {
    const lienzo = document.getElementById('map-canvas');
    if (!lienzo) return;
    this.lienzo = lienzo;
    i18nTpl();
    try {
      const [svg, datos] = await Promise.all([
        fetch('/map-es.svg', { priority: 'low' }).then(r => r.ok ? r.text() : Promise.reject(r.status)),
        fetch('/datos/mapa.json?v=3', { priority: 'low' }).then(r => r.ok ? r.json() : Promise.reject(r.status)),
      ]);
      lienzo.insertAdjacentHTML('afterbegin', svg);
      this.datos = datos;
    } catch (e) {
      console.error('Mapa no disponible:', e);
      return;
    }
    this.svg = lienzo.querySelector('svg');
    this.svg.setAttribute('role', 'group');
    const NS = 'http://www.w3.org/2000/svg';
    this.mundo = document.createElementNS(NS, 'g');
    this.mundo.setAttribute('class', 'mv-mundo');
    [...this.svg.children].forEach(n => this.mundo.appendChild(n));
    this.svg.appendChild(this.mundo);
    // fondo: los casos fuera del periodo, en gris y en un único <path> (sin eventos ni foco)
    this.svg.insertAdjacentHTML('beforeend', '<path class="mv-fondo-capa" id="mv-fondo-capa" d="" aria-hidden="true"/><g class="mv-puntos" id="mv-puntos"></g>');
    this.capaFondo = this.svg.querySelector('#mv-fondo-capa');
    this.capaPuntos = this.svg.querySelector('#mv-puntos');
    this.capa = document.getElementById('mv-capa');
    this.preparar();
    this.montarControles();
    this.pintar();
    this.pintarPulso();
    this.eventos();
    this.textos();
    if (this.ccInicial >= 0) this.zoomCcaa(this.ccInicial, true);     // enlace compartido con una comunidad ampliada
    if (this.reducido.matches) this.lienzo.classList.add('mv-listo');
    else this.cuandoSeVea(() => this.entrada());
    window.addEventListener('corruptos:rendered', () => { this.porSlug = null; });
    document.addEventListener('langchange', () => {
      this.textos(); this.pintarPulso(); this.montarControles(true); i18nTpl(); this.rotuloZoom(); this.etiquetasCcaa(); this.rotuloPeriodo(); this.pintarTiempo();
    });
  },

  preparar() {
    const d = this.datos;
    d.r = d.r || [];
    this.ccPorNombre = new Map(d.r.map(([n], i) => [n, i]));
    this.lugares = d.l.map(([x, y, nombre, q, cc]) => ({ x, y, nombre, q, cc: cc ?? -1, casos: [] }));
    d.a.forEach((c, i) => { if (c[1] >= 0) this.lugares[c[1]].casos.push(i); });
    const anios = d.a.map(c => c[5]).filter(a => a > 1900);
    const ahora = new Date().getFullYear();
    this.anioMax = Math.max(ahora, ...anios);
    // primer fotograma: todo lo anterior (hay casos sueltos de los 70); después, año a año
    this.anioMin = Math.max(Math.min(...anios), this.anioMax - 18);
    this.filtro.anio = this.anioMax + 1;            // «Todos los años» (incluye los sin fecha)
    // periodo por defecto: casos con HECHOS en los últimos 30 días (c[8] = día del caso: fecha_hechos y, si no
    // consta, la de la noticia; published_at no sirve, porque el archivo se publicó de golpe en noviembre)
    // estado del enlace (?periodo, m-cuerpo, m-conducta, m-estados, m-ccaa: ver MapaAgrupar.urlAEstado)
    this.ctxUrl = { c: d.c, k: d.k, e: d.e, r: d.r };
    const st = MapaAgrupar.urlAEstado(location.search, this.ctxUrl);
    Object.assign(this.filtro, { periodo: st.periodo, cuerpo: st.cuerpo, conducta: st.conducta, estados: st.estados });
    this.ccInicial = st.cc;
    this.calcVentana();
    // recientes para la entrada y el latido: últimos 30 días; si son pocos, los 30 últimos (máx. 40)
    const conPunto = d.a.map((c, i) => [c[6], i]).filter(([m, i]) => m > 0 && d.a[i][1] >= 0).sort((a, b) => b[0] - a[0]);
    const hace30 = Date.now() / 60000 - 30 * 24 * 60;
    let rec = conPunto.filter(([m]) => m >= hace30);
    if (rec.length < 30) rec = conPunto.slice(0, 30);
    this.recientes = rec.slice(0, 40).map(([, i]) => i);
    // las comunidades con casos se pueden ampliar con el teclado
    this.mundo.querySelectorAll('[data-ccaa]').forEach(el => {
      const cc = this.ccPorNombre.get(el.dataset.ccaa);
      if (cc === undefined) return;
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', 'button');
      el.classList.add('mv-ampliable');
    });
    this.etiquetasCcaa();
  },
  etiquetasCcaa() {
    this.mundo?.querySelectorAll('.mv-ampliable').forEach(el => {
      el.setAttribute('aria-label', i18n.t('mv-ampliar-ccaa').replace('{l}', i18n.ccaa(el.dataset.ccaa)));
    });
  },

  // ─── datos auxiliares ───
  titulo(i) {
    const slug = this.datos.a[i][0];
    if (!this.porSlug && typeof app !== 'undefined' && app.allArticles?.length) {
      this.porSlug = new Map(app.allArticles.map(a => [a.slug, a]));
    }
    const a = this.porSlug?.get(slug);
    if (a) return i18n.field(a, 'title');
    return this.datos.t[slug] || slug.replace(/-/g, ' ');
  },
  estado(i) { return this.datos.e[this.datos.a[i][2]]; },
  /** Filtros como los entiende MapaAgrupar.pasa (cuerpo, conducta, estados y tiempo). */
  fz() { return { ...this.filtro, anioMin: this.anioMin, anioMax: this.anioMax, desde: this.ventana.desde }; },
  pasaFiltro(c, conTiempo = true) { return MapaAgrupar.pasa(c, this.fz(), conTiempo); },
  /** Solo el tiempo (para los recuentos de los selectores de cuerpo y conducta). */
  pasaTiempo(c) { return MapaAgrupar.pasa(c, { ...this.fz(), cuerpo: -1, conducta: -1, estados: [] }); },
  /** Escribe el estado en la URL (replaceState): el enlace compartido lo restaura. La comunidad, solo si el zoom está fijado. */
  syncUrl() {
    const v = this.pila[0];
    const qs = MapaAgrupar.estadoAUrl({ ...this.filtro, cc: v && this.fijado ? v.cc : -1 }, this.ctxUrl, location.search);
    const url = location.pathname + (qs ? '?' + qs : '') + location.hash;
    if (url !== location.pathname + location.search + location.hash) {
      try { history.replaceState(history.state, '', url); } catch (e) { /* sin historial */ }
    }
  },
  calcVentana() {
    const ahora = Date.now() / 60000;
    const mins = this.datos.a.filter(c => c[1] >= 0 && c[8] > 0).map(c => c[8] * 1440);
    this.ventana = MapaAgrupar.ventana(mins, ahora, this.filtro.periodo);
  },
  /** Cambio de periodo (selector): vuelve la barra a «todos los años» y lo recuerda en la URL (no en localStorage). */
  cambiarPeriodo(p) {
    this.filtro.periodo = p;
    this.calcVentana();
    this.pararPlay();
    this.filtro.anio = this.anioMax + 1;
    const r = document.getElementById('mv-anio');
    if (r) r.value = this.filtro.anio;
    this.syncUrl();
    this.montarControles(true);
    this.cerrarLugar();
    this.pintar();
    this.cuentaGrande();
  },
  /** Rótulo sobre el mapa: qué se cuenta y cuántos casos hay en él. */
  rotuloPeriodo() {
    const el = document.getElementById('mv-periodo-txt');
    if (!el || !this.datos) return;
    const n = this.datos.a.reduce((t, c) => t + (c[1] >= 0 && this.pasaFiltro(c) ? 1 : 0), 0).toLocaleString(i18n.locale());
    const f = this.filtro, v = this.ventana;
    let txt;
    if (f.anio <= this.anioMax) txt = i18n.t('mv-rot-hechos').replace('{t}', this.textoAnioCorto());
    else if (f.periodo === 'todo') txt = i18n.t('mv-rot-todo');
    else if (f.periodo === 'anio') txt = i18n.t('mv-rot-anio').replace('{a}', v.anio);
    else txt = i18n.t('mv-rot-dias').replace('{d}', v.dias) + (v.ampliado ? ' ' + i18n.t('mv-rot-ampliado') : '');
    el.textContent = txt.replace('{n}', n);
    // el fondo gris: cuántos casos quedan fuera de lo mostrado (pasan cuerpo, conducta y estados, no el tiempo)
    const gris = this.datos.a.reduce((t, c) => t + (c[1] >= 0 && this.pasaFiltro(c, false) && !this.pasaFiltro(c) ? 1 : 0), 0);
    if (gris) {
      const sp = document.createElement('span');
      sp.className = 'mv-gris';
      sp.innerHTML = `<i aria-hidden="true"></i>${escapeHTML(i18n.t('mv-rot-gris').replace('{n}', gris.toLocaleString(i18n.locale())))}`;
      el.append(' ', sp);
    }
  },
  /** Unidades del viewBox por píxel de pantalla (los puntos se dibujan en px). */
  k() {
    const w = this.svg?.getBoundingClientRect().width;
    return w ? this.W / w : this.W / 600;
  },
  nombreCc(cc) { return cc >= 0 ? i18n.ccaa(this.datos.r[cc][0]) : i18n.t('mv-espana'); },

  // ─── vistas y zoom ───
  vista() { return this.pila[this.pila.length - 1] || { nivel: 0, cc: -1, s: 1, tx: 0, ty: 0, foco: -1 }; },
  centrar(wx, wy, s, y = this.H * 0.57) { return { s, tx: this.W / 2 - wx * s, ty: y - wy * s }; },
  /** Centro del hueco libre bajo el rótulo del zoom (en unidades del viewBox), para el girasol de una ciudad. */
  centroFoco() {
    const caja = document.getElementById('mv-zoom'), k = this.k();
    const arriba = caja && !caja.hidden ? (caja.offsetHeight + 6) * k : this.H * 0.14;
    return (arriba + this.H) / 2;
  },

  vistaCcaa(cc) {
    const nombre = this.datos.r[cc][0];
    const el = this.mundo.querySelector(`[data-ccaa="${CSS.escape(nombre)}"]`);
    let bb = el ? el.getBBox() : null;
    if (!bb) {                       // sin territorio en el SVG: el recuadro de sus lugares
      const ls = this.lugares.filter(l => l.cc === cc);
      const xs = ls.map(l => l.x), ys = ls.map(l => l.y);
      bb = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    }
    const bw = Math.max(bb.width, 50), bh = Math.max(bb.height, 50);
    // franja de arriba libre para el rótulo del zoom (en móvil ocupa más parte del mapa)
    const arriba = Math.min(this.H * 0.3, (this.conRaton.matches ? 84 : 96) * this.k());
    const s = Math.min(this.W * 0.9 / bw, (this.H - arriba) * 0.9 / bh, 10);
    return { nivel: 1, cc, foco: -1, ...this.centrar(bb.x + bb.width / 2, bb.y + bb.height / 2, s, (arriba + this.H) / 2) };
  },

  zoomCcaa(cc, fijar) {
    if (cc < 0) return;
    this.fijado = !!fijar;
    const v = this.vista();
    if (v.nivel === 1 && v.cc === cc && this.pila.length === 1) return;
    this.pila = [this.vistaCcaa(cc)];
    this.aplicarVista();
    this.syncUrl();
  },
  /** Más zoom sobre un grupo (varios municipios juntos) o foco en una ciudad (sus casos en girasol). */
  acercar(hit, foco) {
    const v = this.vista();
    const wx = (hit.X - v.tx) / v.s, wy = (hit.Y - v.ty) / v.s;
    const s = Math.min(this.SMAX, v.s * (foco ? 2 : 2.5));
    this.fijado = true;
    this.pila.push({ nivel: 2, cc: v.cc, foco: foco ? hit.lugares[0] : -1, ...this.centrar(wx, wy, s, foco ? this.centroFoco() : undefined) });
    this.aplicarVista();
  },
  volver() {
    this.pila.pop();
    if (!this.pila.length) this.fijado = false;
    this.hoverBloqueado = this.sobreMapa;          // no volver a ampliar hasta que el ratón salga
    this.aplicarVista();
    this.syncUrl();
  },
  espana() {
    if (!this.pila.length) return;
    this.pila = []; this.fijado = false;
    this.aplicarVista();
    this.syncUrl();
  },

  aplicarVista() {
    const v = this.vista();
    clearTimeout(this.tHover); this.cerrarLugar(); this.ocultarTip(); this.quitarRotulo();
    this.mundo.style.transform = v.nivel ? `matrix(${v.s},0,0,${v.s},${v.tx.toFixed(2)},${v.ty.toFixed(2)})` : '';
    const activa = v.cc >= 0 ? this.datos.r[v.cc][0] : null;
    this.mundo.querySelectorAll('[data-ccaa]').forEach(el => el.classList.toggle('mv-activa', el.dataset.ccaa === activa));
    this.mundo.querySelector('.canary-box')?.classList.toggle('mv-activa', activa === 'Canarias');
    this.lienzo.classList.toggle('mv-ampliado', v.nivel > 0);
    this.lienzo.classList.toggle('mv-foco', v.foco >= 0);
    const dur = this.reducido.matches ? 0 : 560;
    const token = this.token = (this.token || 0) + 1;
    if (!dur) { this.pintar(); this.rotuloZoom(); return; }
    this.moviendo = true;
    this.lienzo.classList.add('mv-moviendo');
    this.rotuloZoom();
    setTimeout(() => {
      if (token !== this.token) return;
      this.moviendo = false;
      this.pintar();
      this.lienzo.classList.remove('mv-moviendo');
    }, dur);
  },

  /** Rótulo de la vista ampliada: volver, nombre, número de casos y enlace a la página de la comunidad. */
  rotuloZoom() {
    const caja = document.getElementById('mv-zoom');
    if (!caja || !this.datos) return;
    const v = this.vista();
    if (!v.nivel) { caja.hidden = true; return; }
    const atras = this.pila.length > 1 ? this.nombreCc(v.cc) : i18n.t('mv-espana');
    let n = 0;                          // los casos de la vista de destino (los puntos aún pueden ser los de antes)
    this.lugares.forEach((l, i) => {
      if (l.cc !== v.cc || (v.foco >= 0 && i !== v.foco)) return;
      n += l.casos.filter(ci => this.pasaFiltro(this.datos.a[ci])).length;
    });
    const nombre = v.foco >= 0 ? this.nombreLugar(this.lugares[v.foco]) : this.nombreCc(v.cc);
    const [, slug] = this.datos.r[v.cc];
    caja.innerHTML = `<button type="button" class="mv-volver" aria-label="${escapeHTML(i18n.t('mv-volver-a').replace('{l}', atras))}">← ${escapeHTML(atras)}</button>
      <p class="mv-zoom-t"><strong>${escapeHTML(nombre)}</strong> <span>${escapeHTML((n === 1 ? i18n.t('mv-1-caso') : i18n.t('mv-n-casos')).replace('{n}', n.toLocaleString(i18n.locale())))}</span></p>
      ${v.foco >= 0 && !this.lugares[v.foco].q
        ? `<a class="mv-zoom-ver" href="/?q=${encodeURIComponent(this.lugares[v.foco].nombre)}#casos">${escapeHTML(i18n.t('mv-ver-todos'))}</a>`
        : `<a class="mv-zoom-ver" href="/ccaa/${encodeURIComponent(slug)}/">${escapeHTML(i18n.t('mv-ver-ccaa').replace('{l}', this.nombreCc(v.cc)))}</a>`}`;
    caja.hidden = false;
    caja.querySelector('.mv-volver').addEventListener('click', ev => { ev.stopPropagation(); this.volver(); });
  },

  // ─── pintado (SVG, en px de pantalla: el tamaño no cambia con el zoom) ───
  tamanos() {
    const v = this.vista(), tactil = !this.conRaton.matches;
    if (!v.nivel) return { tam: { uno: tactil ? 4 : 3.6, base: 7, paso: 1.5, max: 24 }, hueco: 3, sep: 0 };
    return { tam: { uno: tactil ? 6.5 : 5.5, base: 9, paso: 1.8, max: 28 }, hueco: 2.5, sep: tactil ? 16 : 14 };
  },

  pintar(crecen) {
    const d = this.datos, v = this.vista(), k = this.k();
    this.visibles = [];
    this.lugares.forEach((l, i) => {
      if (v.cc >= 0 && l.cc !== v.cc) return;
      if (v.foco >= 0 && i !== v.foco) return;
      const casos = l.casos.filter(ci => this.pasaFiltro(d.a[ci]));
      if (casos.length) this.visibles.push({ i, casos });
    });
    let { tam, hueco, sep } = this.tamanos();
    // foco en una ciudad: el girasol tiene que caber en el hueco libre (si no, puntos y separación más pequeños)
    if (v.foco >= 0 && this.visibles.length) {
      const n = this.visibles[0].casos.length;
      const cy = this.centroFoco();
      const libre = Math.min(this.W / 2, this.H - cy) / k - 6;
      const cabe = (libre - tam.uno) / (0.65 * Math.sqrt(Math.max(0.5, n - 0.5)));
      if (cabe < sep) {
        sep = Math.max(7, cabe);
        tam = { ...tam, uno: Math.max(3, Math.min(tam.uno, (sep - 1.5) / 2)) };
      }
    }
    const items = this.visibles.map((vv, id) => {
      const l = this.lugares[vv.i];
      return { x: (l.x * v.s + v.tx) / k, y: (l.y * v.s + v.ty) / k, n: vv.casos.length, id };
    });
    const grupos = MapaAgrupar.agrupar(items, { tam, hueco, sep, abrir: v.nivel > 0, maxAbrir: 60, foco: v.foco >= 0 });
    const antes = this.cuentaAntes || new Map();
    const ahora = new Map();
    this.items = []; this.posCaso = new Map();
    let html = '';
    const uno = tam.uno * k;
    for (const g of grupos) {
      const vis = g.ids.map(id => this.visibles[id]);
      const lugares = vis.map(x => x.i);
      const casos = vis.flatMap(x => x.casos);
      const X = g.x * k, Y = g.y * k;
      const aprox = vis.every(x => this.lugares[x.i].q) ? ' mv-aprox' : '';
      const clave = lugares.join(',');
      ahora.set(clave, casos.length);
      const crece = crecen && (antes.get(clave) || 0) < casos.length ? ' mv-crece' : '';
      if (g.n === 1 || g.abierto) {
        const offs = g.n === 1 ? [[0, 0]] : MapaAgrupar.girasol(g.n, sep);
        const orden = g.n === 1 ? casos : [...casos].sort((a, b) => d.a[a][2] - d.a[b][2] || d.a[b][6] - d.a[a][6]);
        if (g.abierto) html += `<circle class="mv-girasol" cx="${X.toFixed(1)}" cy="${Y.toFixed(1)}" r="${(g.r * k + 3 * k).toFixed(1)}"/>`;
        orden.forEach((ci, j) => {
          const px = X + offs[j][0] * k, py = Y + offs[j][1] * k;
          html += `<circle class="mv-p${aprox}${crece} estado-${this.estado(ci)}" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${uno.toFixed(2)}"/>`;
          this.items.push({ tipo: 'caso', X: px, Y: py, R: uno, casos: [ci], lugares });
          this.posCaso.set(ci, [px, py]);
        });
        continue;
      }
      // grupo: anillo con el reparto por estado + número
      const r = g.r * k;
      const cuenta = {};
      casos.forEach(ci => { const e = this.estado(ci); cuenta[e] = (cuenta[e] || 0) + 1; });
      const w = Math.max(2.4, g.r * 0.34) * k, ra = r - w / 2;
      let acc = 0, arcos = '';
      d.e.forEach(e => {
        if (!cuenta[e]) return;
        const p = cuenta[e] * 100 / casos.length;
        arcos += `<circle class="estado-${e}" r="${ra.toFixed(2)}" pathLength="100" stroke-width="${w.toFixed(2)}" stroke-dasharray="${p.toFixed(2)} ${(100 - p).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}"/>`;
        acc += p;
      });
      const fs = Math.max(8, Math.min((g.r - w / k) * 1.25, 22)) * k;
      const num = casos.length >= 2 ? `<text dy="0.36em" font-size="${fs.toFixed(1)}">${casos.length}</text>` : '';
      html += `<g class="mv-p${aprox}${crece} mv-grupo" transform="translate(${X.toFixed(1)} ${Y.toFixed(1)})"><circle class="mv-fondo" r="${r.toFixed(2)}"/><g transform="rotate(-90)">${arcos}</g>${num}</g>`;
      this.items.push({ tipo: 'grupo', X, Y, R: r, casos, lugares });
      casos.forEach(ci => this.posCaso.set(ci, [X, Y]));
    }
    this.cuentaAntes = ahora;
    this.capaPuntos.innerHTML = html;
    this.pintarFondo(v, k);
    const total = this.visibles.reduce((s, x) => s + x.casos.length, 0);
    this.svg.setAttribute('aria-label', `${i18n.t('mv-aria')}${v.nivel ? ' · ' + this.nombreCc(v.cc) : ''}: ${total.toLocaleString(i18n.locale())} ${i18n.t('map-cases')}`);
    if (this.listaAbierta) this.pintarListaAlt();
    if (v.nivel && !this.moviendo) this.rotuloZoom();
    this.rotuloPeriodo();
  },

  /** Fondo gris: un círculo pequeño por lugar con los casos que no entran en el periodo (un solo <path>). */
  pintarFondo(v, k) {
    if (!this.capaFondo) return;
    let d = '';
    if (v.foco < 0) {
      for (const l of this.lugares) {
        if (v.cc >= 0 && l.cc !== v.cc) continue;
        let n = 0;
        for (const ci of l.casos) { const c = this.datos.a[ci]; if (this.pasaFiltro(c, false) && !this.pasaFiltro(c)) n++; }
        if (!n) continue;
        const r = Math.min(8, 2.1 + 0.62 * Math.sqrt(n - 1)) * k;
        const X = l.x * v.s + v.tx, Y = l.y * v.s + v.ty;
        if (X < -20 || Y < -20 || X > this.W + 20 || Y > this.H + 20) continue;
        d += `M${(X - r).toFixed(1)} ${Y.toFixed(1)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(2 * r).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-2 * r).toFixed(2)} 0`;
      }
    }
    this.capaFondo.setAttribute('d', d);
  },

  // ─── controles: filtros, tiempo, leyenda ───
  montarControles(soloTextos) {
    const d = this.datos;
    const sel = (id, lista, pref, todos) => {
      const el = document.getElementById(id);
      if (!el) return;
      const val = String(this.filtro[id === 'mv-f-cuerpo' ? 'cuerpo' : 'conducta']);   // el filtro manda (enlace compartido)
      const n = {};
      d.a.forEach(c => { if (!this.pasaTiempo(c)) return; const k = c[id === 'mv-f-cuerpo' ? 3 : 4]; n[k] = (n[k] || 0) + 1; });
      el.innerHTML = `<option value="-1">${escapeHTML(i18n.t(todos))}</option>` + lista.map((k, i) => n[i] || String(i) === val
        ? `<option value="${i}">${escapeHTML(i18n.t(pref + k))} (${n[i] || 0})</option>` : '').join('');
      el.value = val;
    };
    sel('mv-f-cuerpo', d.c, 'cuerpo-', 'mv-todos');
    sel('mv-f-conducta', d.k, 'conducta-', 'mv-todas');
    const rango = document.getElementById('mv-anio');
    if (rango && !soloTextos) {
      rango.min = this.anioMin; rango.max = this.anioMax + 1; rango.step = 1; rango.value = this.filtro.anio;
    }
    this.textoAnio();
    this.pintarTiempo();
    this.pintarLeyenda();
    const est = document.getElementById('map-estatal-count');
    if (est) est.textContent = `(${d.a.filter(c => c[7] === 3).length})`;
  },

  /** Botones de periodo: marcado el elegido; ninguno mientras se ve un año (reproducción o barra). La barra de años solo entonces. */
  pintarTiempo() {
    const enAnio = !!this.play || this.filtro.anio <= this.anioMax;
    document.querySelectorAll('#mv-seg button').forEach(b => b.setAttribute('aria-pressed', String(!enAnio && b.dataset.periodo === this.filtro.periodo)));
    const anios = document.getElementById('mv-anios');
    if (anios) anios.hidden = !enAnio;
    const ayuda = document.getElementById('mv-play-txt');
    if (ayuda) ayuda.hidden = enAnio;
    document.getElementById('mv-seg')?.setAttribute('aria-label', i18n.t('mv-periodo'));
  },
  /** Leyenda pulsable: cada estado conmuta (aria-pressed); con alguno activo, el mapa muestra solo esos. */
  pintarLeyenda() {
    const sel = this.filtro.estados;
    const ul = document.getElementById('mv-leyenda');
    ul?.classList.toggle('mv-filtrando', sel.length > 0);
    ul?.querySelectorAll('button[data-estado]').forEach(b => {
      b.setAttribute('aria-pressed', String(sel.includes(this.datos.e.indexOf(b.dataset.estado))));
    });
  },
  conmutarEstado(nombre) {
    const i = this.datos.e.indexOf(nombre);
    if (i < 0) return;
    const sel = this.filtro.estados;
    this.filtro.estados = sel.includes(i) ? sel.filter(x => x !== i) : [...sel, i].sort((a, b) => a - b);
    this.pintarLeyenda();
    this.syncUrl();
    this.cerrarLugar();
    this.pintar();
  },

  textoAnioCorto() {
    const a = this.filtro.anio;
    return a <= this.anioMin ? i18n.t('mv-hasta').replace('{a}', a) : String(a);
  },
  textoAnio() {
    const out = document.getElementById('mv-anio-txt');
    const a = this.filtro.anio, v = this.ventana, p = this.filtro.periodo;
    const txt = a <= this.anioMax ? this.textoAnioCorto()
      : p === 'todo' ? i18n.t('mv-todos-anios') : p === 'anio' ? String(v.anio) : i18n.t(v.dias === 30 ? 'mv-p-30' : 'mv-p-90');
    if (out) out.textContent = txt;
    const grande = document.getElementById('mv-anio-grande');
    if (grande) grande.textContent = a > this.anioMax ? '' : String(a);
  },

  textos() {
    const b = document.getElementById('mv-play');
    if (b) {
      const t = i18n.t(this.play ? 'mv-pausa' : 'mv-play');
      b.setAttribute('aria-label', t); b.title = t;
    }
    this.svg?.setAttribute('aria-label', i18n.t('mv-aria'));
  },

  // ─── pulso: casos del mapa con hechos en los últimos 7 días (mismo criterio que el periodo: c[8]) y última ficha ───
  pintarPulso() {
    const el = document.getElementById('mv-pulso');
    if (!el || !this.datos) return;
    const ahora = Date.now() / 60000;
    const mins = this.datos.a.map(c => c[6]).filter(m => m > 0 && m <= ahora + 5);
    const hoy = Math.floor(ahora / 1440);
    const n = this.datos.a.filter(c => c[1] >= 0 && c[8] > 0 && c[8] >= hoy - 7 && c[8] <= hoy + 1).length;
    const ultimo = Math.max(...mins);
    const dif = Math.max(1, Math.round(ahora - ultimo));
    const hace = dif < 60 ? i18n.t('mv-min').replace('{n}', dif)
      : dif < 48 * 60 ? i18n.t('mv-horas').replace('{n}', Math.round(dif / 60))
      : i18n.t('mv-dias').replace('{n}', Math.round(dif / 1440));
    const frase = n === 0 ? i18n.t('mv-pulso-0') : n === 1 ? i18n.t('mv-pulso-1') : i18n.t('mv-pulso-n');
    const partes = frase.split('{n}');
    el.querySelector('.mv-pulso-txt').innerHTML = partes.length > 1
      ? `${escapeHTML(partes[0])}<b>${n.toLocaleString(i18n.locale())}</b>${escapeHTML(partes[1])}` : escapeHTML(frase);
    el.querySelector('.mv-pulso-ult').textContent = i18n.t('mv-ultimo').replace('{t}', hace);
    el.querySelector('.mv-pulso-nota').textContent = i18n.t('mv-pulso-nota');
  },

  // ─── interacción ───
  eventos() {
    const lienzo = this.lienzo;
    const quieto = () => { this.pausadoHasta = Date.now() + 9000; this.quitarRotulo(); };
    const enCapa = t => t.closest?.('.mv-lugar, .mv-rotulo, .mv-zoom');
    lienzo.addEventListener('pointerenter', e => {
      if (e.pointerType !== 'mouse') return;
      this.sobreMapa = true; clearTimeout(this.tSalir);
    });
    lienzo.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse') return;
      this.sobreMapa = true; clearTimeout(this.tSalir);
      if (this.moviendo) return;
      const hit = enCapa(e.target) ? null : this.buscar(e);
      const v = this.vista();
      const hover = this.conRaton.matches && !this.hoverBloqueado;
      // España con ratón: dejarlo quieto ~200 ms sobre una comunidad (o un grupo) la amplía. Cada
      // movimiento de más de 8 px reinicia la cuenta, así que cruzar el mapa no amplía nada.
      if (!v.nivel && hover) {
        const cc = enCapa(e.target) ? -1 : hit ? this.ccDe(hit) : this.ccDeNodo(e.target);
        this.lienzo.classList.toggle('mv-sobre', cc >= 0);
        const a = this.ancla;
        if (cc !== this.hoverCc || !a || Math.hypot(e.clientX - a[0], e.clientY - a[1]) > 8) {
          this.hoverCc = cc; this.ancla = [e.clientX, e.clientY];
          clearTimeout(this.tHover);
          if (cc >= 0) this.tHover = setTimeout(() => {
            if (!this.vista().nivel && this.hoverCc === cc && this.sobreMapa && !this.hoverBloqueado) this.zoomCcaa(cc, false);
          }, 200);
        }
        return;
      }
      this.lienzo.classList.toggle('mv-sobre', !!hit);
      if (hit) { quieto(); this.mostrarTip(hit); } else this.ocultarTip();
    });
    lienzo.addEventListener('pointerleave', e => {
      if (e.pointerType !== 'mouse') return;
      this.sobreMapa = false; this.hoverBloqueado = false; this.hoverCc = -1; this.ancla = null;
      clearTimeout(this.tHover); this.ocultarTip();
      // zoom de ratón (no fijado): vuelve a España al salir del mapa, con margen por si solo lo roza
      if (this.vista().nivel && !this.fijado) {
        clearTimeout(this.tSalir);
        this.tSalir = setTimeout(() => { if (!this.fijado && !this.sobreMapa) this.espana(); }, 380);
      }
    });
    lienzo.addEventListener('click', e => {
      if (enCapa(e.target)) return;
      if (this.moviendo) return;
      const hit = this.buscar(e);
      const v = this.vista();
      quieto();
      if (hit) {
        if (hit.tipo === 'caso') {
          if (v.nivel) this.fijado = true;
          if (e.pointerType === 'mouse') { location.href = `/caso/${encodeURIComponent(this.datos.a[hit.casos[0]][0])}/`; return; }
          this.abrirLugar(hit);
          return;
        }
        if (!v.nivel) { this.zoomCcaa(this.ccDe(hit), true); return; }
        this.fijado = true;
        if (hit.lugares.length === 1) { this.acercar(hit, true); return; }
        if (v.s < this.SMAX * 0.99) this.acercar(hit, false); else this.abrirLugar(hit);
        return;
      }
      if (!document.getElementById('mv-lugar')?.hidden) { this.cerrarLugar(); return; }
      const cc = this.ccDeNodo(e.target);
      if (!v.nivel) { if (cc >= 0) this.zoomCcaa(cc, true); return; }
      if (cc === v.cc && this.pila.length === 1) { this.fijado = true; return; }   // su territorio: fija el zoom
      if (cc >= 0 && cc !== v.cc) { this.zoomCcaa(cc, true); return; }             // otra comunidad: cambia
      this.volver();                                                                // fuera (el mar): atrás
    });
    lienzo.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const cc = this.ccDeNodo(e.target);
      if (cc < 0 || !e.target.classList?.contains('mv-ampliable')) return;
      e.preventDefault();
      this.zoomCcaa(cc, true);
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!document.getElementById('mv-lugar')?.hidden) { this.cerrarLugar(); return; }
      if (this.vista().nivel) this.volver();
    });
    const cambio = (campo, valor) => { this.filtro[campo] = valor; this.pararPlay(); this.cerrarLugar(); this.syncUrl(); this.pintar(); quieto(); };
    document.getElementById('mv-f-cuerpo')?.addEventListener('change', e => cambio('cuerpo', +e.target.value));
    document.getElementById('mv-f-conducta')?.addEventListener('change', e => cambio('conducta', +e.target.value));
    document.getElementById('mv-anio')?.addEventListener('input', e => {
      this.filtro.anio = +e.target.value; this.pararPlay(); this.textoAnio(); this.montarControles(true); this.cerrarLugar(); this.pintar(); this.cuentaGrande(); quieto();
    });
    document.getElementById('mv-play')?.addEventListener('click', () => { quieto(); this.play ? this.pararPlay(true) : this.reproducir(); });
    document.querySelectorAll('#mv-seg button').forEach(b => b.addEventListener('click', () => { this.cambiarPeriodo(b.dataset.periodo); quieto(); }));
    document.getElementById('mv-leyenda')?.addEventListener('click', e => {
      const b = e.target.closest('button[data-estado]');
      if (b) { this.conmutarEstado(b.dataset.estado); quieto(); }
    });
    document.getElementById('mv-compartir')?.addEventListener('click', e => this.compartir(e.currentTarget));
    const bImg = document.getElementById('mv-imagen');
    if (bImg) {
      if (!HTMLCanvasElement.prototype.toBlob) bImg.hidden = true;
      else bImg.addEventListener('click', () => this.imagen(bImg));
    }
    document.getElementById('mv-panel')?.addEventListener('pointerdown', quieto);
    const lista = document.getElementById('mv-lista');
    lista?.addEventListener('toggle', () => { this.listaAbierta = lista.open; if (lista.open) this.pintarListaAlt(); });
    // en escritorio los filtros van abiertos; en móvil, plegados bajo el botón
    const det = document.getElementById('mv-filtros');
    const mq = window.matchMedia('(min-width: 641px)');
    const ajusta = () => { if (det) det.open = mq.matches; };
    ajusta(); mq.addEventListener?.('change', ajusta);
    // pausa fuera de pantalla y con la pestaña oculta
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(es => { this.enPantalla = es[0].isIntersecting; }).observe(lienzo);
    }
    // el tamaño de los puntos va en px: al cambiar el ancho se reagrupa
    if ('ResizeObserver' in window) {
      let ancho = 0, raf = 0;
      new ResizeObserver(es => {
        const w = Math.round(es[0].contentRect.width);
        if (!ancho) { ancho = w; return; }
        if (w === ancho) return;
        ancho = w; cancelAnimationFrame(raf); raf = requestAnimationFrame(() => this.pintar());
      }).observe(lienzo);
    }
    this.reducido.addEventListener?.('change', () => { if (this.reducido.matches) { this.pararVivo(); this.lienzo.classList.add('mv-listo'); } });
  },

  /** Comunidad de un nodo del SVG (territorio, punto de Ceuta/Melilla o recuadro de Canarias). */
  ccDeNodo(nodo) {
    const el = nodo?.closest?.('[data-ccaa], .canary-box');
    if (!el) return -1;
    const nombre = el.classList.contains('canary-box') ? 'Canarias' : el.dataset.ccaa;
    return this.ccPorNombre.get(nombre) ?? -1;
  },
  /** Comunidad con más casos de un grupo pintado. */
  ccDe(hit) {
    const n = new Map();
    hit.lugares.forEach(i => { const l = this.lugares[i]; n.set(l.cc, (n.get(l.cc) || 0) + l.casos.length); });
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
  },

  /** Elemento pintado más cercano al puntero (en unidades del viewBox), con margen para el dedo. */
  buscar(e) {
    const rect = this.svg.getBoundingClientRect();
    if (!rect.width) return null;
    const k = this.W / rect.width;
    const x = (e.clientX - rect.left) * k, y = (e.clientY - rect.top) * k;
    const margen = (e.pointerType === 'mouse' ? 3 : 8) * k;
    let mejor = null, dmin = Infinity;
    for (const it of this.items) {
      const dd = Math.hypot(it.X - x, it.Y - y) - it.R;
      if (dd < margen && dd < dmin) { dmin = dd; mejor = it; }
    }
    return mejor;
  },

  pos(X, Y) { return `left:${(X / this.W * 100).toFixed(2)}%;top:${(Y / this.H * 100).toFixed(2)}%`; },
  /** Rótulos y fichas se abren a la izquierda del punto cuando a la derecha no caben dentro del mapa (250 px + margen). */
  lado(X) {
    const w = this.lienzo?.clientWidth || 0;
    const corte = w >= 540 ? Math.min(0.58, 1 - 275 / w) : 0.58;
    return X > this.W * corte ? ' mv-izq' : '';
  },
  nombreLugar(l) { return l.q === 2 ? i18n.ccaa(l.nombre) : l.nombre; },
  /** Nombre de lo pintado: el lugar, o los dos con más casos si el grupo junta varios. */
  nombreHit(hit) {
    const ls = [...hit.lugares].sort((a, b) => this.lugares[b].casos.length - this.lugares[a].casos.length);
    const nombres = ls.slice(0, 2).map(i => this.nombreLugar(this.lugares[i]));
    return nombres.join(', ') + (ls.length > 2 ? '…' : '');
  },
  aproxHit(hit) { return hit.lugares.every(i => this.lugares[i].q); },

  mostrarTip(hit) {
    const tip = document.getElementById('mv-tip');
    if (!tip) return;
    const n = hit.casos.length;
    const aprox = this.aproxHit(hit);
    let html;
    if (hit.tipo === 'caso') {
      const ci = hit.casos[0], e = this.estado(ci);
      html = `<span class="status-badge estado-${e}">${escapeHTML(i18n.t('estado-' + e))}</span>
        <strong>${escapeHTML(this.titulo(ci))}</strong><small>${escapeHTML(this.nombreHit(hit))}${aprox ? ' · ' + escapeHTML(i18n.t('mv-aprox')) : ''}</small>`;
    } else {
      const amplia = hit.lugares.length === 1 || this.vista().s < this.SMAX * 0.99;
      html = `<strong>${escapeHTML(i18n.t('mv-en').replace('{n}', n).replace('{l}', this.nombreHit(hit)))}</strong>
        ${aprox ? `<small>${escapeHTML(i18n.t('mv-aprox'))}</small>` : ''}${this.reparto(hit.casos)}
        ${amplia ? `<small>${escapeHTML(i18n.t('mv-ampliar'))}</small>` : ''}`;
    }
    tip.innerHTML = html;
    tip.className = 'mv-tip' + this.lado(hit.X) + (hit.Y > this.H * 0.7 ? ' mv-arriba' : '');
    tip.style.cssText = this.pos(hit.X + (this.lado(hit.X) ? -hit.R : hit.R), hit.Y);
    tip.hidden = false;
  },
  ocultarTip() { const t = document.getElementById('mv-tip'); if (t) t.hidden = true; this.lienzo.classList.remove('mv-sobre'); },

  reparto(casos) {
    const c = {};
    casos.forEach(ci => { const e = this.estado(ci); c[e] = (c[e] || 0) + 1; });
    return '<ul class="mv-reparto">' + this.datos.e.filter(e => c[e]).map(e =>
      `<li class="estado-${e}"><i aria-hidden="true"></i>${escapeHTML(i18n.t('estado-' + e))} <b>${c[e]}</b></li>`).join('') + '</ul>';
  },

  /** Lista de los casos de lo pulsado (un caso al tocar en móvil, o un grupo que ya no se puede ampliar). */
  abrirLugar(hit) {
    this.ocultarTip();
    const caja = document.getElementById('mv-lugar');
    if (!caja) return;
    const casos = [...hit.casos].sort((a, b) => this.datos.a[b][6] - this.datos.a[a][6]);
    const nombre = this.nombreHit(hit);
    const titulo = casos.length === 1 ? nombre : i18n.t('mv-en').replace('{n}', casos.length).replace('{l}', nombre);
    const l = hit.lugares.length === 1 ? this.lugares[hit.lugares[0]] : null;
    caja.innerHTML = `<div class="mv-lugar-cab"><strong>${escapeHTML(titulo)}</strong>
        <button type="button" class="mv-cerrar" aria-label="${escapeHTML(i18n.t('w-bol-pop-cerrar'))}">×</button></div>
      ${this.aproxHit(hit) ? `<p class="mv-lugar-aprox">${escapeHTML(i18n.t('mv-aprox'))}</p>` : ''}
      <ol>${casos.slice(0, 60).map(ci => {
        const e = this.estado(ci);
        return `<li class="estado-${e}"><a href="/caso/${encodeURIComponent(this.datos.a[ci][0])}/"><i aria-hidden="true"></i><span>${escapeHTML(this.titulo(ci))}</span></a></li>`;
      }).join('')}</ol>
      ${casos.length > 1 && l && l.q === 0 ? `<a class="mv-ver-todos" href="/?q=${encodeURIComponent(l.nombre)}#casos">${escapeHTML(i18n.t('mv-ver-todos'))}</a>` : ''}`;
    caja.className = 'mv-lugar' + this.lado(hit.X) + (hit.Y > this.H * 0.55 ? ' mv-arriba' : '');
    caja.style.cssText = this.pos(hit.X, hit.Y);
    caja.hidden = false;
    caja.querySelector('.mv-cerrar').addEventListener('click', ev => { ev.stopPropagation(); this.cerrarLugar(); });
    caja.querySelector('a')?.focus({ preventScroll: true });
    // el enlace «ver todos» filtra el listado sin recargar
    caja.querySelector('.mv-ver-todos')?.addEventListener('click', ev => {
      if (typeof app === 'undefined') return;
      ev.preventDefault();
      app.filters.query = l.nombre; app.syncSearchInputs?.(); app.refreshAfterFilter?.(); app.renderAll?.();
      document.getElementById('casos')?.scrollIntoView({ behavior: this.reducido.matches ? 'auto' : 'smooth' });
      this.cerrarLugar();
    });
  },
  cerrarLugar() { const c = document.getElementById('mv-lugar'); if (c && !c.hidden) { c.hidden = true; c.innerHTML = ''; } },

  // ─── línea de tiempo ───
  /** Casos del mapa (con los filtros, sin el tiempo) con hechos hasta el año a (el primero acumula lo anterior). */
  acumulado(a) {
    return this.datos.a.reduce((t, c) => t + (c[1] >= 0 && c[5] && c[5] <= a && this.pasaFiltro(c, false) ? 1 : 0), 0);
  },
  /** Contador grande junto al año: sube con una animación corta (sin animación con reduced-motion). */
  cuentaGrande(total, dur = 600) {
    const el = document.getElementById('mv-cuenta-grande');
    if (!el) return;
    const a = this.filtro.anio;
    if (a > this.anioMax && total === undefined) { el.textContent = ''; this.cuentaVal = 0; return; }
    const meta = total ?? this.acumulado(a);
    const fmt = n => (total !== undefined ? i18n.t('mv-total') : i18n.t('mv-n-casos')).replace('{n}', Math.round(n).toLocaleString(i18n.locale()));
    cancelAnimationFrame(this.cuentaRaf);
    const desde = this.cuentaVal || 0;
    this.cuentaVal = meta;
    if (this.reducido.matches || !this.play || meta === desde) { el.textContent = fmt(meta); return; }
    const t0 = performance.now();
    const paso = t => {
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = fmt(desde + (meta - desde) * (1 - (1 - p) ** 3));
      if (p < 1) this.cuentaRaf = requestAnimationFrame(paso);
    };
    this.cuentaRaf = requestAnimationFrame(paso);
  },
  /**
   * Reproducción año a año (año de los hechos) con un contador de casos acumulados. Ritmo variable
   * (MapaAgrupar.ritmo): rápida en los años con pocos casos y lenta donde está el grueso; al final, una pausa
   * con el total y vuelta al periodo elegido.
   */
  reproducir() {
    this.cerrarLugar(); this.quitarRotulo();
    const nuevos = {};
    for (let a = this.anioMin; a <= this.anioMax; a++) nuevos[a] = this.acumulado(a) - (a > this.anioMin ? this.acumulado(a - 1) : 0);
    const maxN = Math.max(1, ...Object.values(nuevos));
    this.cuentaVal = 0;
    this.filtro.anio = this.anioMin;
    this.play = true;
    const paso = () => {
      if (!this.play) return;
      const a = this.filtro.anio;
      const r = document.getElementById('mv-anio');
      if (r) r.value = a;
      this.textoAnio();
      this.pintarTiempo();
      const dur = this.reducido.matches ? 720 : MapaAgrupar.ritmo(nuevos[a], maxN);
      this.pintar(!this.reducido.matches);
      this.cuentaGrande(undefined, Math.min(dur * 0.85, 1100));
      if (a >= this.anioMax) {
        // final: pausa con el total y vuelta al periodo elegido
        this.playT = setTimeout(() => {
          if (!this.play) return;
          this.cuentaGrande(this.acumulado(this.anioMax));
          this.playT = setTimeout(() => this.pararPlay(true), 2600);
        }, dur);
        return;
      }
      this.playT = setTimeout(() => { this.filtro.anio++; paso(); }, dur);
    };
    this.lienzo.classList.add('mv-reproduciendo');
    document.getElementById('mv-play')?.setAttribute('aria-pressed', 'true');
    this.textos();
    paso();
  },
  /** volver: al pausar con el botón (o al terminar), el mapa vuelve al periodo elegido. */
  pararPlay(volver) {
    if (!this.play) return;
    clearTimeout(this.playT); this.play = null;
    cancelAnimationFrame(this.cuentaRaf);
    if (volver && this.filtro.anio <= this.anioMax) {
      this.filtro.anio = this.anioMax + 1;
      const r = document.getElementById('mv-anio');
      if (r) r.value = this.filtro.anio;
      this.textoAnio(); this.pintar();
    }
    this.cuentaGrande();
    this.lienzo.classList.remove('mv-reproduciendo');
    document.getElementById('mv-play')?.setAttribute('aria-pressed', 'false');
    this.pintarTiempo();
    this.textos();
  },

  // ─── entrada animada y latido ───
  /** En móvil el mapa queda bajo la primera pantalla: la entrada espera a que se vea. */
  cuandoSeVea(fn) {
    if (!('IntersectionObserver' in window)) { fn(); return; }
    const io = new IntersectionObserver(es => {
      if (es.some(e => e.isIntersecting)) { io.disconnect(); fn(); }
    }, { threshold: 0.35 });
    io.observe(this.lienzo);
  },

  entrada() {
    const capa = this.capa;
    if (!capa || this.vista().nivel) { this.lienzo.classList.add('mv-listo'); this.vivo(); return; }
    const total = Math.min(3200, Math.max(1800, this.recientes.length * 75));
    const paso = total / Math.max(1, this.recientes.length);
    const orden = [...this.recientes].reverse();       // del más antiguo al más nuevo: el último en saltar es el de hoy
    let html = '';
    orden.forEach((ci, k) => {
      const p = this.posCaso.get(ci);
      if (p) html += `<span class="mv-salto estado-${this.estado(ci)}" style="${this.pos(p[0], p[1])};--d:${Math.round(300 + k * paso)}ms"><i></i></span>`;
    });
    capa.insertAdjacentHTML('beforeend', html);
    setTimeout(() => this.lienzo.classList.add('mv-listo'), 250);
    setTimeout(() => {
      capa.querySelectorAll('.mv-salto').forEach(s => s.remove());
      this.vivo();
    }, total + 1500);
  },

  vivo() {
    if (this.reducido.matches || !this.recientes.length || this.timer) return;
    this.timer = setInterval(() => {
      if (document.hidden || !this.enPantalla || this.play || this.moviendo || Date.now() < this.pausadoHasta) return;
      if (this.filtro.cuerpo >= 0 || this.filtro.conducta >= 0 || this.filtro.anio <= this.anioMax) return;
      const lugarAbierto = !document.getElementById('mv-lugar')?.hidden;
      if (lugarAbierto) return;
      // solo late lo que se ve en la vista actual (en una comunidad ampliada, lo de esa comunidad)
      const aqui = this.recientes.filter(ci => this.posCaso.has(ci)).slice(0, 12);
      if (!aqui.length) return;
      this.latido(aqui[this.ixVivo++ % aqui.length]);
    }, 4200);
  },
  pararVivo() { clearInterval(this.timer); this.timer = null; this.quitarRotulo(); },

  latido(ci) {
    const [X, Y] = this.posCaso.get(ci);
    const l = this.lugares[this.datos.a[ci][1]];
    const e = this.estado(ci);
    this.quitarRotulo();
    const slug = encodeURIComponent(this.datos.a[ci][0]);
    const t = this.titulo(ci);
    this.capa.insertAdjacentHTML('beforeend',
      `<span class="mv-latido-p estado-${e}" style="${this.pos(X, Y)}"><i></i></span>
       <a class="mv-rotulo estado-${e}${this.lado(X)}${Y > this.H * 0.72 ? ' mv-arriba' : ''}" style="${this.pos(X, Y)}" href="/caso/${slug}/">
         <em>${escapeHTML(i18n.t('mv-nuevo'))} · ${escapeHTML(this.nombreLugar(l))}</em>
         <span>${escapeHTML(t.length > 90 ? t.slice(0, 88) + '…' : t)}</span>
         <span class="status-badge estado-${e}">${escapeHTML(i18n.t('estado-' + e))}</span></a>`);
    this.rotuloTimer = setTimeout(() => this.quitarRotulo(), 3600);
  },
  quitarRotulo() {
    clearTimeout(this.rotuloTimer);
    this.capa?.querySelectorAll('.mv-rotulo, .mv-latido-p').forEach(n => n.remove());
  },

  // ─── alternativa accesible: lugares con sus casos (los de la vista actual) ───
  pintarListaAlt() {
    const ul = document.getElementById('mv-lista-ul');
    if (!ul) return;
    const vis = [...this.visibles].sort((a, b) => b.casos.length - a.casos.length || this.lugares[a.i].nombre.localeCompare(this.lugares[b.i].nombre));
    ul.innerHTML = vis.map(v => {
      const l = this.lugares[v.i];
      const enlace = v.casos.length === 1 ? `/caso/${encodeURIComponent(this.datos.a[v.casos[0]][0])}/`
        : `/?q=${encodeURIComponent(l.nombre)}#casos`;
      return `<li><a href="${enlace}">${escapeHTML(this.nombreLugar(l))}${l.q ? ' (' + escapeHTML(i18n.t('mv-aprox')) + ')' : ''}</a> <b>${v.casos.length}</b></li>`;
    }).join('');
  },

  // ─── compartir: enlace con el estado y PNG del mapa hecho en el navegador ───
  avisar(btn, clave) {
    const o = btn.dataset.txt || btn.textContent;
    btn.dataset.txt = o;
    btn.textContent = i18n.t(clave);
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = o; }, 2000);
  },
  async compartir(btn) {
    this.syncUrl();
    const url = location.origin + location.pathname + location.search + '#map-widget';
    const titulo = `${i18n.t('mv-h1')} ${i18n.t('mv-h2')} · Corrupción Policial`;
    if (navigator.share && !this.conRaton.matches) {
      try { await navigator.share({ title: titulo, text: document.getElementById('mv-periodo-txt')?.firstChild?.textContent || '', url }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); this.avisar(btn, 'share-copied'); }
    catch (e) { window.prompt(i18n.t('mv-compartir'), url); }
  },

  /** PNG 1200×675 del mapa tal como se ve (vista, filtros, fondo gris y puntos) con título, rótulo y leyenda. */
  async imagen(btn) {
    try {
      if (document.fonts?.load) await Promise.all([document.fonts.load('64px "Bebas Neue"'), document.fonts.load('24px "EB Garamond"')]);
      const W = 1200, H = 675, cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const g = cv.getContext('2d');
      const css = getComputedStyle(document.documentElement);
      const rojo = css.getPropertyValue('--red').trim() || '#d71e1e', oscuro = css.getPropertyValue('--dark').trim() || '#111';
      const color = e => getComputedStyle(document.querySelector(`#mv-leyenda .estado-${e}`) || document.body).getPropertyValue('--estado').trim() || '#fff';
      const DISP = '"Bebas Neue", Impact, sans-serif', TXT = '"EB Garamond", Georgia, serif';
      g.fillStyle = rojo; g.fillRect(0, 0, W, H);
      // mapa a la izquierda: viewBox 1000×820 → 610×500
      const m = 0.61, ox = 28, oy = 150, v = this.vista();
      g.save(); g.beginPath(); g.rect(ox, oy, 1000 * m, 820 * m); g.clip();
      g.translate(ox, oy); g.scale(m, m);
      g.save(); g.translate(v.tx, v.ty); g.scale(v.s, v.s);
      const activa = v.cc >= 0 ? this.datos.r[v.cc][0] : null;
      this.mundo.querySelectorAll('.canary-box').forEach(r => {
        g.globalAlpha = activa && activa !== 'Canarias' ? 0.32 : 1;
        g.fillStyle = 'rgba(0,0,0,.16)';
        g.fillRect(+r.getAttribute('x'), +r.getAttribute('y'), +r.getAttribute('width'), +r.getAttribute('height'));
      });
      this.mundo.querySelectorAll('[data-ccaa]').forEach(el => {
        g.globalAlpha = activa && el.dataset.ccaa !== activa ? 0.32 : 1;
        const p = el.tagName.toLowerCase() === 'path' ? new Path2D(el.getAttribute('d')) : (() => {
          const q = new Path2D(); q.arc(+el.getAttribute('cx'), +el.getAttribute('cy'), +el.getAttribute('r'), 0, Math.PI * 2); return q;
        })();
        g.fillStyle = oscuro; g.fill(p);
        if (el.tagName.toLowerCase() === 'path') { g.strokeStyle = rojo; g.lineWidth = 1.4 / v.s; g.stroke(p); }
      });
      g.restore(); g.globalAlpha = 1;
      // fondo gris y puntos (ya están en unidades del viewBox de la vista actual)
      const fondo = this.capaFondo?.getAttribute('d');
      if (fondo) { g.fillStyle = 'rgba(255,255,255,.3)'; g.fill(new Path2D(fondo)); }
      const k = this.k();
      for (const it of this.items) {
        if (it.tipo === 'caso') {
          g.beginPath(); g.arc(it.X, it.Y, it.R, 0, Math.PI * 2);
          g.fillStyle = color(this.estado(it.casos[0])); g.fill();
          g.lineWidth = 1.5 * k; g.strokeStyle = oscuro; g.stroke();
          continue;
        }
        const n = it.casos.length, cuenta = {};
        it.casos.forEach(ci => { const e = this.estado(ci); cuenta[e] = (cuenta[e] || 0) + 1; });
        g.beginPath(); g.arc(it.X, it.Y, it.R, 0, Math.PI * 2); g.fillStyle = oscuro; g.fill();
        const w = Math.max(2.4 * k, it.R * 0.34), ra = it.R - w / 2;
        let ang = -Math.PI / 2;
        this.datos.e.forEach(e => {
          if (!cuenta[e]) return;
          const d = cuenta[e] / n * Math.PI * 2;
          g.beginPath(); g.arc(it.X, it.Y, ra, ang, ang + d); g.lineWidth = w; g.strokeStyle = color(e); g.stroke();
          ang += d;
        });
        if (n >= 2) {
          g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.font = `${Math.max(8 * k, Math.min((it.R - w) * 1.25, 22 * k)).toFixed(1)}px ${DISP}`;
          g.fillText(String(n), it.X, it.Y + 1);
        }
      }
      g.restore();
      // textos
      g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff';
      g.font = `76px ${DISP}`;
      g.fillText(`${i18n.t('mv-h1')} ${i18n.t('mv-h2')}`.toUpperCase(), ox, 92);
      const rot = document.getElementById('mv-periodo-txt');
      const periodo = rot?.firstChild?.textContent?.trim() || '', gris = rot?.querySelector('.mv-gris')?.textContent?.trim() || '';
      g.font = `26px ${TXT}`;
      g.fillText(periodo, ox, 130);
      // a la derecha: la comunidad ampliada, la leyenda (solo los estados que se ven) y el gris
      let y = 190; const lx = 690;
      if (v.nivel) {
        const zt = document.querySelector('.mv-zoom-t');
        g.font = `48px ${DISP}`; g.fillText((zt?.querySelector('strong')?.textContent || '').toUpperCase(), lx, y);
        g.font = `25px ${TXT}`; g.fillText(zt?.querySelector('span')?.textContent || '', lx, y + 32); y += 82;
      }
      const vistos = new Set(this.items.flatMap(it => it.casos.map(ci => this.estado(ci))));
      if (vistos.size) {
        g.font = `30px ${DISP}`; g.fillText(i18n.t('mv-leyenda').toUpperCase(), lx, y); y += 40;
        g.font = `25px ${TXT}`;
        this.datos.e.filter(e => vistos.has(e)).forEach(e => {
          g.fillStyle = color(e); g.fillRect(lx, y - 18, 20, 20);
          g.lineWidth = 2; g.strokeStyle = oscuro; g.strokeRect(lx, y - 18, 20, 20);
          g.fillStyle = '#fff'; g.fillText(i18n.t('estado-' + e), lx + 32, y); y += 34;
        });
      }
      if (gris) {
        y += 6;
        g.fillStyle = oscuro; g.fillRect(lx, y - 18, 20, 20);
        g.fillStyle = 'rgba(255,255,255,.45)'; g.beginPath(); g.arc(lx + 10, y - 8, 5, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#fff'; g.font = `25px ${TXT}`;
        this.partirTexto(g, gris, 440).forEach(l => { g.fillText(l, lx + 32, y); y += 30; });
      }
      g.fillStyle = oscuro; g.fillRect(lx, H - 92, 482, 60);
      g.fillStyle = '#fff'; g.font = `42px ${DISP}`; g.fillText('CORRUPCIONPOLICIAL.COM', lx + 16, H - 47);
      const blob = await new Promise((ok, ko) => cv.toBlob(b => (b ? ok(b) : ko(new Error('sin imagen'))), 'image/png'));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'mapa-corrupcion-policial.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      this.ultimaImagen = cv;                 // para las pruebas
    } catch (e) {
      console.error('Imagen del mapa:', e);
      this.avisar(btn, 'mv-imagen-error');
      setTimeout(() => { btn.hidden = true; }, 2200);   // queda el enlace
    }
  },
  partirTexto(g, t, ancho) {
    const out = []; let l = '';
    t.split(' ').forEach(p => { const x = l ? l + ' ' + p : p; if (g.measureText(x).width > ancho && l) { out.push(l); l = p; } else l = x; });
    if (l) out.push(l);
    return out;
  },

  /** Filtro «Ámbito estatal» del listado (los casos estatales no tienen punto). */
  estatal() {
    if (typeof app === 'undefined') return;
    app.setFilter('ccaa', app.filters.ccaa === 'estatal' ? 'all' : 'estatal');
    if (app.filters.ccaa === 'estatal') document.getElementById('casos')?.scrollIntoView({ behavior: this.reducido.matches ? 'auto' : 'smooth' });
  },
};

/** Plantillas con variables del build (data-i18n-tpl + data-i18n-vars) en la portada. */
function i18nTpl() {
  if (typeof i18n === 'undefined') return;
  document.querySelectorAll('[data-i18n-tpl]').forEach(el => {
    let vars = {};
    try { vars = JSON.parse(el.dataset.i18nVars || '{}'); } catch (e) { /* sin variables */ }
    el.textContent = i18n.t(el.dataset.i18nTpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  });
}

/** Copiar el enlace de un bloque (incidencia por cuerpo) para compartirlo. */
function copiarEnlace(btn, hash) {
  const url = location.origin + '/' + hash;
  const ok = () => { const o = btn.textContent; btn.textContent = i18n.t('share-copied'); setTimeout(() => { btn.textContent = o; }, 1800); };
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(ok, () => {});
}

document.addEventListener('DOMContentLoaded', () => mapaVivo.init());
