/**
 * Corrupción Policial — formulario del boletín semanal.
 *
 * Los formularios .boletin-form (portada, fichas y /boletin/) funcionan sin JS: POST normal al
 * Worker de Cloudflare (workers/newsletter_api.js), que redirige a /boletin/revisa/. Con JS se
 * envían con fetch y el mensaje sale en el idioma activo (claves w-bol-* de i18n.js).
 * En /boletin/baja/ muestra el botón de baja cuando el enlace del correo trae ?token=.
 *
 * Aviso de suscripción (en todas las páginas salvo /boletin/* y el panel): nunca al cargar.
 *   Escritorio: ventana modal (<dialog>) tras leer media página, 45 s de lectura o intención de salida.
 *   Móvil: barra pequeña abajo (no tapa el contenido: Google penaliza los intersticiales en móvil)
 *   tras leer el 60 % de la página o 60 s. Se cierra con Esc, clic fuera, la X o «Ahora no».
 *   No vuelve en 30 días tras cerrarlo, en 3 días si se ignora y nunca tras suscribirse (localStorage,
 *   sin cookies). Idioma: el activo de la web (i18n.js: el elegido, si no el del navegador, si no ES).
 *   ?boletin-aviso=1 lo enseña al momento (para probarlo).
 *
 * Antibots (dic-2026, un bot metía correos ajenos): Turnstile de Cloudflare, gratis. Su script sólo se
 * carga cuando alguien toca el formulario (no en cada visita); casi siempre es invisible y, si duda,
 * pide un clic. El token va en `ts` y el Worker lo comprueba (TURNSTILE_SECRET).
 */
(function () {
  'use strict';
  const t = k => (window.i18n ? window.i18n.t(k) : k);
  const lang = () => (window.i18n && window.i18n.currentLang) || 'es';
  const params = new URLSearchParams(location.search);

  function mensaje(form, clave, ok) {
    const p = form.querySelector('.boletin-msg');
    if (!p) return;
    p.dataset.i18n = clave;           // si cambia el idioma, i18n.apply() lo vuelve a traducir
    p.textContent = t(clave);
    p.classList.toggle('ok', !!ok);
    p.classList.toggle('error', !ok);
  }

  const SITEKEY = '0x4AAAAAAGvDcKXDE5rljdQk';
  let tsCarga = null;
  function cargarTs() {
    if (window.turnstile) return Promise.resolve();
    if (!tsCarga) tsCarga = new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = ok;
      s.onerror = () => { tsCarga = null; mal(new Error('turnstile')); };
      document.head.appendChild(s);
    });
    return tsCarga;
  }
  async function tokenTs(form) {
    await cargarTs();
    let caja = form.querySelector('.boletin-ts');
    if (!caja) {
      caja = document.createElement('div');
      caja.className = 'boletin-ts';
      form.querySelector('.boletin-msg').before(caja);
    }
    return new Promise((ok, mal) => {
      if (caja.dataset.id) window.turnstile.remove(caja.dataset.id);
      caja.dataset.id = window.turnstile.render(caja, {
        sitekey: SITEKEY, action: 'boletin', appearance: 'interaction-only',
        'before-interactive-callback': () => { const m = form.querySelector('.boletin-msg'); if (m) m.textContent = ''; },
        callback: ok, 'error-callback': () => mal(new Error('turnstile')), 'expired-callback': () => mal(new Error('turnstile')),
      });
    });
  }

  async function enviar(ev) {
    const form = ev.currentTarget;
    ev.preventDefault();
    const boton = form.querySelector('button[type="submit"]');
    const email = form.elements.email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { mensaje(form, 'w-bol-error-email', false); return; }
    boton.disabled = true;
    mensaje(form, 'w-bol-enviando', true);
    try {
      const ts = await tokenTs(form);
      const r = await fetch(form.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ email, language: lang(), web: form.elements.web ? form.elements.web.value : '', ts }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.ok) {
        mensaje(form, 'w-bol-ok', true); form.reset(); recordar('suscrito');
        const no = form.closest('.bol-aviso')?.querySelector('.bol-aviso-no');
        if (no) no.hidden = true;   // en el aviso ya no tiene sentido «Ahora no»: queda la X
      }
      else if (d.error === 'email') mensaje(form, 'w-bol-error-email', false);
      else if (r.status === 429) mensaje(form, 'w-bol-error-limite', false);
      else mensaje(form, 'w-bol-error', false);
    } catch (e) {
      mensaje(form, 'w-bol-error', false);
    } finally {
      boton.disabled = false;
    }
  }

  function arrancar() {
    const forms = document.querySelectorAll('form.boletin-form');
    forms.forEach(f => {
      f.addEventListener('submit', enviar);
      f.addEventListener('focusin', () => cargarTs().catch(() => {}), { once: true });
      f.addEventListener('formdata', () => { if (f.elements.language) f.elements.language.value = lang(); });
    });
    // vuelta del Worker sin JS o enlace caducado: /boletin/?e=email|limite|error|enlace
    const e = params.get('e');
    const claves = { email: 'w-bol-error-email', limite: 'w-bol-error-limite', error: 'w-bol-error', enlace: 'w-bol-enlace-caducado', robot: 'w-bol-error' };
    if (e && claves[e] && forms[0]) mensaje(forms[0], claves[e], false);

    // /boletin/baja/
    const estados = document.querySelectorAll('.bol-estado');
    if (estados.length) {
      const token = params.get('token') || '';
      const estado = params.get('hecho') ? 'hecho' : (/^[a-f0-9]{32,128}$/.test(token) ? 'token' : 'sin-token');
      estados.forEach(el => { el.hidden = el.dataset.estado !== estado; });
      const form = document.querySelector('.bol-baja-form');
      if (form && estado === 'token') form.elements.token.value = token;
    }
    prepararAviso();
  }


  // ── aviso de suscripción ────────────────────────────────────────────────
  const API = 'https://corruptos-newsletter-api.robezzno.workers.dev/api/newsletter/subscribe';
  const CLAVE = 'corruptos-boletin-aviso';
  const DIA = 86400000;
  const ESPERA = { cerrado: 30 * DIA, visto: 3 * DIA };

  function recordar(estado) {
    try {
      localStorage.setItem(CLAVE, JSON.stringify(
        estado === 'suscrito' ? { suscrito: true } : { hasta: Date.now() + ESPERA[estado] }));
    } catch (e) { /* sin almacenamiento */ }
  }

  function tocaAviso() {
    if (/^\/(boletin\/|admin)/.test(location.pathname)) return false;
    if (document.body.classList.contains('admin')) return false;
    try {
      const v = JSON.parse(localStorage.getItem(CLAVE) || '{}');
      if (params.get('boletin-aviso') === '1') return true;
      return !v.suscrito && !(v.hasta > Date.now());
    } catch (e) {
      return false;   // sin localStorage no se puede recordar el cierre: mejor no molestar
    }
  }

  function crearAviso(movil) {
    const d = document.createElement('dialog');
    d.className = 'bol-aviso' + (movil ? ' bol-aviso-barra' : '');
    d.setAttribute('aria-labelledby', 'bol-aviso-h');
    d.innerHTML = `
      <button type="button" class="bol-aviso-x" data-i18n-aria="w-bol-pop-cerrar" aria-label=""><span aria-hidden="true">×</span></button>
      <h2 id="bol-aviso-h" data-i18n="w-bol-h"></h2>
      <p class="bol-aviso-p" data-i18n="w-bol-cta-p"></p>
      <form class="boletin-form" action="${API}" method="post">
        <label for="bol-email-aviso" class="${movil ? 'visually-hidden' : ''}" data-i18n="w-bol-form-label"></label>
        <div class="boletin-fila">
          <input type="email" id="bol-email-aviso" name="email" required maxlength="254" autocomplete="email" inputmode="email" data-i18n-placeholder="w-bol-form-ph">
          <button class="btn" type="submit" data-i18n="w-bol-form-btn"></button>
        </div>
        <input type="hidden" name="language" value="es">
        <div class="boletin-trampa" aria-hidden="true"><label>Web <input type="text" name="web" tabindex="-1" autocomplete="off"></label></div>
        <p class="boletin-nota"><span data-i18n="w-bol-form-nota"></span> <a class="link-u" href="/boletin/" data-i18n="w-bol-que-h"></a></p>
        <p class="boletin-msg" role="status" aria-live="polite"></p>
      </form>
      <button type="button" class="bol-aviso-no" data-i18n="w-bol-pop-no"></button>`;
    // textos en el idioma activo (y data-i18n para que i18n.apply() los cambie si cambia el idioma)
    d.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    d.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    d.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
    const form = d.querySelector('form');
    form.addEventListener('submit', enviar);
    form.addEventListener('focusin', () => cargarTs().catch(() => {}), { once: true });
    form.addEventListener('formdata', () => { form.elements.language.value = lang(); });
    return d;
  }

  function prepararAviso() {
    if (!tocaAviso() || typeof HTMLDialogElement !== 'function') return;
    const movil = matchMedia('(max-width: 700px), (pointer: coarse)').matches;
    const inicio = Date.now();
    let lectura = 0, ultimo = Date.now(), mostrado = false, reloj = null;

    function cerrar(d, estado) {
      if (!d.open) return;
      if (estado) recordar(estado);
      d.classList.add('saliendo');
      const fin = () => { d.close(); d.remove(); };
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) fin(); else setTimeout(fin, 180);
    }

    function mostrar() {
      if (mostrado || document.querySelector('dialog[open]')) return;
      // el bloque del boletín ya está a la vista: no hace falta el aviso
      const cta = [...document.querySelectorAll('.boletin-cta')].some(el => {
        const r = el.getBoundingClientRect();
        return r.top < innerHeight && r.bottom > 0;
      });
      if (cta) return;
      mostrado = true;
      quitar();
      recordar('visto');
      const d = crearAviso(movil);
      document.body.appendChild(d);
      const cierre = () => { if (!d.querySelector('.boletin-msg.ok')) recordar('cerrado'); };
      d.querySelector('.bol-aviso-x').addEventListener('click', () => { cierre(); cerrar(d); });
      d.querySelector('.bol-aviso-no').addEventListener('click', () => { cierre(); cerrar(d); });
      d.addEventListener('cancel', ev => { ev.preventDefault(); cierre(); cerrar(d); });   // Esc (modal)
      if (movil) {
        d.show();   // no modal: no bloquea la página
        if (d.contains(document.activeElement)) document.activeElement.blur();   // sin foco: ni teclado ni anillo
        document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && d.open) { cierre(); cerrar(d); } });
        setTimeout(() => document.addEventListener('click', ev => {
          if (d.open && !d.contains(ev.target)) { cierre(); cerrar(d); }
        }), 0);
      } else {
        d.showModal();
        d.querySelector('input[type=email]').focus();
        d.addEventListener('click', ev => {   // clic en el fondo (fuera del recuadro)
          if (ev.target !== d) return;
          const r = d.getBoundingClientRect();
          if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) { cierre(); cerrar(d); }
        });
      }
    }

    function porScroll() {
      const alto = document.documentElement.scrollHeight - innerHeight;
      if (alto <= 0 || scrollY < 400 || Date.now() - inicio < 8000) return;
      if (scrollY / alto >= (movil ? 0.6 : 0.5)) mostrar();
    }
    function porTiempo() {
      if (document.visibilityState !== 'visible') { ultimo = Date.now(); return; }
      lectura += Date.now() - ultimo;
      ultimo = Date.now();
      if (lectura >= (movil ? 60000 : 45000)) mostrar();
    }
    function porSalida(ev) {   // el ratón sale por arriba de la ventana (hacia las pestañas o la barra)
      if (!ev.relatedTarget && ev.clientY <= 0 && Date.now() - inicio > 10000) mostrar();
    }
    function quitar() {
      removeEventListener('scroll', porScroll);
      document.removeEventListener('mouseout', porSalida);
      clearInterval(reloj);
    }

    if (params.get('boletin-aviso') === '1') { setTimeout(mostrar, 300); return; }
    addEventListener('scroll', porScroll, { passive: true });
    if (!movil) document.addEventListener('mouseout', porSalida);
    reloj = setInterval(porTiempo, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar);
  else arrancar();
})();
