"use strict";

// -----------------------------------------------------------------------------
// app.js — UI de la extensión: configuración, parseo de la lista, ejecución con
// pool de concurrencia, tabla en vivo y exportación. La lógica de red/parseo
// vive en ministerio.js (window.MinisterioRNDC).
// -----------------------------------------------------------------------------

const DEFAULTS = {
  rndcUser: "",
  rndcPass: "",
  rndcNit: "8190041165",
  minBase: "bd_construproyec",
  rndcUrl: "http://rndcws2.mintransporte.gov.co:8080/soap/IBPMServices",
  minEndpoint: "https://ministerio.colombiasoftware.net/webservice/consumoministerio.php",
  concurrencia: 3,
  timeoutSeg: 25,
  verificarRadicado: true,
};

const $ = (id) => document.getElementById(id);

// Estado en memoria
let resultados = []; // [{ manifiesto, estado: 'PROCESANDO'|'COMPLETADO'|'PENDIENTE', detalle }]
let filas = []; // <tr> por índice
let cancelado = false;
let procesando = false;

// ---------- Almacenamiento ----------------------------------------------------
// Usa chrome.storage.local en la extensión; si no está disponible (p. ej. al
// abrir app.html suelto para previsualizar), cae a localStorage.
const storage = {
  async get(key) {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      const o = await chrome.storage.local.get(key);
      return o[key];
    }
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  },
  async set(key, val) {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      return chrome.storage.local.set({ [key]: val });
    }
    localStorage.setItem(key, JSON.stringify(val));
  },
};

// ---------- Configuración -----------------------------------------------------
async function cargarCfg() {
  const cfg = await storage.get("cfg");
  return { ...DEFAULTS, ...(cfg || {}) };
}

function pintarCfgEnForm(c) {
  $("rndcUser").value = c.rndcUser;
  $("rndcPass").value = c.rndcPass;
  $("rndcNit").value = c.rndcNit;
  $("minBase").value = c.minBase;
  $("rndcUrl").value = c.rndcUrl;
  $("minEndpoint").value = c.minEndpoint;
  $("concurrencia").value = c.concurrencia;
  $("timeoutSeg").value = c.timeoutSeg;
  $("verificarRadicado").checked = !!c.verificarRadicado;
}

function leerCfgDelForm() {
  return {
    rndcUser: $("rndcUser").value.trim(),
    rndcPass: $("rndcPass").value,
    rndcNit: $("rndcNit").value.trim() || DEFAULTS.rndcNit,
    minBase: $("minBase").value.trim() || DEFAULTS.minBase,
    rndcUrl: $("rndcUrl").value.trim() || DEFAULTS.rndcUrl,
    minEndpoint: $("minEndpoint").value.trim() || DEFAULTS.minEndpoint,
    concurrencia: Math.max(1, Math.min(8, parseInt($("concurrencia").value, 10) || 3)),
    timeoutSeg: Math.max(5, Math.min(60, parseInt($("timeoutSeg").value, 10) || 25)),
    verificarRadicado: $("verificarRadicado").checked,
  };
}

async function guardarCfg() {
  const cfg = leerCfgDelForm();
  await storage.set("cfg", cfg);
  pintarCfgEnForm(cfg);
  const msg = $("cfgMsg");
  msg.textContent = "✓ Guardado";
  setTimeout(() => (msg.textContent = ""), 2500);
}

function abrirConfig(forzar) {
  const c = $("config");
  if (forzar) c.classList.remove("oculto");
  else c.classList.toggle("oculto");
}

// ---------- Parseo de la entrada ---------------------------------------------
function parseManifiestos(texto) {
  const nums = texto.match(/\d+/g) || [];
  const vistos = new Set();
  const out = [];
  for (const n of nums) {
    if (!vistos.has(n)) {
      vistos.add(n);
      out.push(n);
    }
  }
  return out;
}

function actualizarContador() {
  const n = parseManifiestos($("entrada").value).length;
  $("contador").textContent = `${n} ${n === 1 ? "manifiesto" : "manifiestos"} detectado${n === 1 ? "" : "s"}`;
}

// ---------- Pool de concurrencia ---------------------------------------------
async function runPool(items, fn, concurrency) {
  let i = 0;
  const n = Math.max(1, Math.min(concurrency, items.length));
  const runners = [];
  for (let k = 0; k < n; k++) {
    runners.push(
      (async () => {
        while (i < items.length) {
          if (cancelado) return;
          const idx = i++;
          await fn(items[idx], idx);
        }
      })()
    );
  }
  await Promise.all(runners);
}

// ---------- Render de la tabla -----------------------------------------------
function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function celdaEstado(r) {
  if (r.estado === "PROCESANDO") return `<span class="badge proc">Procesando…</span>`;
  return `<span class="badge ${r.estado}">${r.estado}</span>`;
}

function pintarFila(idx) {
  const r = resultados[idx];
  const tr = filas[idx];
  tr.innerHTML =
    `<td class="man">${escapeHtml(r.manifiesto)}</td>` +
    `<td>${celdaEstado(r)}</td>` +
    `<td class="det">${escapeHtml(r.detalle)}</td>`;
  aplicarFiltroFila(idx);
}

function construirTabla() {
  const tbody = $("tbody");
  tbody.innerHTML = "";
  filas = resultados.map((_, idx) => {
    const tr = document.createElement("tr");
    tr.dataset.idx = idx;
    tbody.appendChild(tr);
    return tr;
  });
  resultados.forEach((_, idx) => pintarFila(idx));
}

function aplicarFiltroFila(idx) {
  const soloPend = $("soloPend").checked;
  const r = resultados[idx];
  filas[idx].style.display = soloPend && r.estado !== "PENDIENTE" ? "none" : "";
}

function actualizarStats() {
  const total = resultados.length;
  const comp = resultados.filter((r) => r.estado === "COMPLETADO").length;
  const pend = resultados.filter((r) => r.estado === "PENDIENTE").length;
  const proc = comp + pend;
  $("statTotal").textContent = total;
  $("statComp").textContent = comp;
  $("statPend").textContent = pend;
  $("statProc").textContent = proc;
  $("barra").style.width = total ? `${(proc / total) * 100}%` : "0";
}

// ---------- Modo prueba (no envía) -------------------------------------------
async function simular(m) {
  await new Promise((r) => setTimeout(r, 180 + Math.random() * 520));
  if (Math.random() > 0.35) {
    const cod = 7000000 + Math.floor(Math.random() * 999999);
    return { manifiesto: m, estado: "COMPLETADO", detalle: `Ingresado. Código ${cod} (prueba)` };
  }
  return {
    manifiesto: m,
    estado: "PENDIENTE",
    detalle: "Remesa (12345): MAN275: El adquirente no se encuentra registrado (prueba)",
  };
}

// ---------- Ejecución ---------------------------------------------------------
function setProcesandoUI(on) {
  procesando = on;
  $("btnEnviar").classList.toggle("oculto", on);
  $("btnCancelar").classList.toggle("oculto", !on);
  $("btnLimpiar").disabled = on;
  $("entrada").disabled = on;
  $("modoPrueba").disabled = on;
}

async function procesar() {
  const lista = parseManifiestos($("entrada").value);
  if (!lista.length) {
    alert("No hay manifiestos para procesar. Pega la lista arriba.");
    return;
  }

  const cfg = await cargarCfg();
  const prueba = $("modoPrueba").checked;

  if (!prueba) {
    if (cfg.verificarRadicado && (!cfg.rndcUser || !cfg.rndcPass)) {
      alert(
        "Faltan las credenciales del RNDC.\n\nÁbrelas en ⚙ Configuración, o desactiva “Verificar radicado en el RNDC” para usar el modo solo-envío."
      );
      abrirConfig(true);
      return;
    }
    const ok = confirm(
      `Vas a ENVIAR ${lista.length} manifiesto(s) al ministerio.\n\nEsto es un acto formal (no una consulta). ¿Continuar?`
    );
    if (!ok) return;
  }

  cancelado = false;
  resultados = lista.map((m) => ({ manifiesto: m, estado: "PROCESANDO", detalle: "" }));
  $("panelResultados").classList.remove("oculto");
  construirTabla();
  actualizarStats();
  setProcesandoUI(true);

  const runtimeCfg = { ...cfg, timeout: cfg.timeoutSeg * 1000 };
  const worker = prueba
    ? simular
    : (m) => window.MinisterioRNDC.procesarManifiesto(m, runtimeCfg);

  await runPool(
    lista,
    async (m, idx) => {
      let res;
      try {
        res = await worker(m);
      } catch (e) {
        res = { manifiesto: m, estado: "PENDIENTE", detalle: `Error: ${e.message}` };
      }
      if (cancelado) return;
      resultados[idx] = res;
      pintarFila(idx);
      actualizarStats();
    },
    cfg.concurrencia
  );

  // Los que quedaron sin procesar por cancelación → marcar.
  if (cancelado) {
    resultados.forEach((r, idx) => {
      if (r.estado === "PROCESANDO") {
        resultados[idx] = { ...r, estado: "PENDIENTE", detalle: "Cancelado (no procesado)" };
        pintarFila(idx);
      }
    });
    actualizarStats();
  }
  setProcesandoUI(false);
}

// ---------- Exportación -------------------------------------------------------
function finales() {
  return resultados.filter((r) => r.estado === "COMPLETADO" || r.estado === "PENDIENTE");
}

function sello() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

function descargar(nombre, contenido, mime) {
  const blob = new Blob([contenido], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function celdaCsv(v) {
  const s = String(v == null ? "" : v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportarCsv() {
  const rows = finales();
  if (!rows.length) return alert("No hay resultados para exportar.");
  const lineas = ["Manifiesto,Estado,Detalle"];
  for (const r of rows) lineas.push([r.manifiesto, r.estado, r.detalle].map(celdaCsv).join(","));
  // BOM para que Excel respete acentos.
  descargar(`manifiestos_${sello()}.csv`, "﻿" + lineas.join("\r\n"), "text/csv;charset=utf-8");
}

function exportarJson() {
  const rows = finales();
  if (!rows.length) return alert("No hay resultados para exportar.");
  descargar(`manifiestos_${sello()}.json`, JSON.stringify(rows, null, 2), "application/json");
}

async function copiarTabla() {
  const rows = finales();
  if (!rows.length) return alert("No hay resultados para copiar.");
  const tsv = ["Manifiesto\tEstado\tDetalle"]
    .concat(rows.map((r) => `${r.manifiesto}\t${r.estado}\t${(r.detalle || "").replace(/\s+/g, " ")}`))
    .join("\n");
  try {
    await navigator.clipboard.writeText(tsv);
    const b = $("btnCopiar");
    const t = b.textContent;
    b.textContent = "✓ Copiado";
    setTimeout(() => (b.textContent = t), 2000);
  } catch {
    alert("No se pudo copiar automáticamente. Usa Exportar CSV.");
  }
}

// ---------- Wiring ------------------------------------------------------------
// Modo: sin ?full=1 (el popup por defecto) = compacto, sin columna Detalle.
// Con ?full=1 (abierto "en ventana") = vista completa con detalles.
const MODO_FULL = new URLSearchParams(location.search).get("full") === "1";

async function init() {
  $("anio").textContent = new Date().getFullYear();

  if (!MODO_FULL) {
    document.body.classList.add("popup");
    $("btnVentana").classList.remove("oculto");
  }
  $("btnVentana").addEventListener("click", async () => {
    try {
      const url = chrome.runtime.getURL("app.html") + "?full=1";
      await chrome.windows.create({ url, type: "popup", width: 1040, height: 820 });
      window.close();
    } catch {
      window.open("app.html?full=1", "_blank");
    }
  });

  pintarCfgEnForm(await cargarCfg());
  actualizarContador();

  $("entrada").addEventListener("input", actualizarContador);
  $("btnConfig").addEventListener("click", () => abrirConfig(false));
  $("btnGuardar").addEventListener("click", guardarCfg);
  $("btnEnviar").addEventListener("click", () => {
    if (!procesando) procesar();
  });
  $("btnCancelar").addEventListener("click", () => {
    cancelado = true;
  });
  $("btnLimpiar").addEventListener("click", () => {
    $("entrada").value = "";
    actualizarContador();
  });
  $("btnCsv").addEventListener("click", exportarCsv);
  $("btnJson").addEventListener("click", exportarJson);
  $("btnCopiar").addEventListener("click", copiarTabla);
  $("soloPend").addEventListener("change", () => {
    resultados.forEach((_, idx) => aplicarFiltroFila(idx));
  });
}

init();
