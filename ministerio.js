// ministerio.js
// -----------------------------------------------------------------------------
// Lógica de verificación/envío de manifiestos ante el ministerio, portada 1:1
// desde `lib/ministerio.ts` del proyecto elogia-tickets. 100% por HTTP (sin
// navegador embebido): funciona dentro de una extensión de Chrome porque el
// manifest declara `host_permissions` para los dos hosts (no hay bloqueo CORS).
//
// Flujo del negocio (igual que en la app):
//   1) Consulta al webservice del RNDC si el manifiesto YA tiene radicado.
//      Si lo tiene → ya está en el ministerio (COMPLETADO), no se reenvía.
//   2) Si no lo tiene, se ENVÍA por el endpoint público de Silogtran y se leen
//      los layers: éxito (código del ministerio) o errores por apartado.
//
// La configuración (credenciales RNDC, NIT, base, endpoints, timeout) NO está
// quemada aquí: llega en el objeto `cfg` desde chrome.storage (ver app.js).
// -----------------------------------------------------------------------------

(function () {
  "use strict";

  const SIN_INFO = /no\s+hay\s+informacion\s+para\s+enviar/i;
  const RE_CODIGO = /\b(TER|VEH|REM|MAN)\d{3}\b/;

  function escaparXml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function fetchTimeout(url, opts, timeout) {
    return fetch(url, { ...opts, signal: AbortSignal.timeout(timeout) });
  }

  // --- PASO 1: consulta el radicado en el RNDC (SOAP) ------------------------
  // Devuelve { radicado, estado } o null si aún no está. Lanza ante fallo técnico.
  // estado: 'AC' = pendiente por cumplir · 'CE' = cumplido.
  async function consultarRadicado(manifiesto, cfg) {
    const peticion =
      `<?xml version='1.0' encoding='ISO-8859-1' ?>` +
      `<root><acceso><username>${cfg.rndcUser}</username>` +
      `<password>${cfg.rndcPass}</password></acceso>` +
      `<solicitud><tipo>3</tipo><procesoid>4</procesoid></solicitud>` +
      `<variables>ingresoid,estado</variables>` +
      `<documento><NUMNITEMPRESATRANSPORTE>${cfg.rndcNit}</NUMNITEMPRESATRANSPORTE>` +
      `<NUMMANIFIESTOCARGA>${manifiesto}</NUMMANIFIESTOCARGA></documento></root>`;

    const sobre =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"` +
      ` xmlns:xsd="http://www.w3.org/2001/XMLSchema"` +
      ` xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"` +
      ` xmlns:NS1="urn:BPMServicesIntf-IBPMServices">` +
      `<SOAP-ENV:Body><NS1:AtenderMensajeRNDC>` +
      `<Request xsi:type="xsd:string">${escaparXml(peticion)}</Request>` +
      `</NS1:AtenderMensajeRNDC></SOAP-ENV:Body></SOAP-ENV:Envelope>`;

    const r = await fetchTimeout(
      cfg.rndcUrl,
      {
        method: "POST",
        headers: {
          "Content-Type": "text/xml; charset=utf-8",
          SOAPAction: "urn:BPMServicesIntf-IBPMServices#AtenderMensajeRNDC",
        },
        body: sobre,
      },
      cfg.timeout
    );
    if (!r.ok) throw new Error(`RNDC respondió ${r.status}`);

    const bruto = await r.text();
    const m = bruto.match(/<return[^>]*>([\s\S]*?)<\/return>/i);
    const respuesta = (m && m[1] ? m[1] : "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");

    const idM = respuesta.match(/<ingresoid>\s*([^<\s]+)\s*<\/ingresoid>/i);
    const id = idM ? idM[1] : null;
    if (!id || id === "0") return null;
    const estM = respuesta.match(/<estado>\s*([^<\s]+)\s*<\/estado>/i);
    return { radicado: id, estado: estM ? estM[1] : null };
  }

  function etiquetaEstado(estado) {
    if (estado === "AC") return "Manifiesto pendiente por cumplir";
    if (estado === "CE") return "Manifiesto cumplido";
    return null;
  }

  // --- PASO 2: envío por Silogtran + lectura de layers ----------------------
  function nombreLayer(h3) {
    return h3
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^informacion de envio de\s*/i, "");
  }

  function limpiarInformacion(html) {
    let t = html
      .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;/g, "'")
      .replace(/&amp;/g, "&");
    t = t
      .replace(/<\?xml[\s\S]*?\?>/gi, " ")
      .replace(/\?xml[^?]*\?/gi, " ")
      .replace(/\/?\broot\b/gi, " ")
      .replace(/ErrorError/gi, "Error")
      .replace(/\/Error\b/gi, " ");
    const cod = t.match(/((?:TER|VEH|REM|MAN)\d{3}\s*:[\s\S]*)/i);
    if (cod) t = cod[1];
    return t.replace(/\s+/g, " ").trim();
  }

  function esError(msg) {
    if (/registro\s+ingresado/i.test(msg)) return false;
    return (
      RE_CODIGO.test(msg) ||
      /error|no\s+subi[oó]|rechaz|fall|inconsistenc|no\s+se\s+pudo|inv[aá]lid|incorrect|no\s+report|no\s+corresponde/i.test(
        msg
      )
    );
  }

  function campoLi(html, etiqueta) {
    const re = new RegExp(
      `<li>\\s*<b>\\s*${etiqueta}\\s*:\\s*</b>([\\s\\S]*?)</li>`,
      "i"
    );
    const m = html.match(re);
    return m ? m[1] : null;
  }

  function textoSimple(html) {
    if (html == null) return null;
    const t = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return t || null;
  }

  function parsearRegistros(html) {
    const out = [];
    const re = /<h3[^>]*>([\s\S]*?)<\/h3>\s*<div[^>]*>([\s\S]*?)<\/div>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const seccion = nombreLayer(m[1]);
      const div = m[2];
      if (!seccion || SIN_INFO.test(div)) continue;
      const bloques = div.match(/<ul[\s\S]*?<\/ul>/gi) || [div];
      for (const bloque of bloques) {
        const informacion = limpiarInformacion(campoLi(bloque, "Informacion") || bloque);
        if (!informacion || SIN_INFO.test(informacion)) continue;
        const documento = textoSimple(campoLi(bloque, "Documento"));
        out.push({ seccion, documento, informacion });
      }
    }
    return out;
  }

  // Devuelve { caso: 'sin_errores'|'con_errores'|'no_encontrado', codigo?, errores? }
  async function enviarYLeer(manifiesto, cfg) {
    const url =
      `${cfg.minEndpoint}?base=${encodeURIComponent(cfg.minBase)}` +
      `&documento=${encodeURIComponent(manifiesto)}&envio=SI`;
    const r = await fetchTimeout(url, {}, cfg.timeout);
    if (!r.ok) throw new Error(`Envío respondió ${r.status}`);
    const html = new TextDecoder("utf-8").decode(await r.arrayBuffer());

    const registros = parsearRegistros(html);
    const errores = registros.filter((x) => esError(x.informacion));
    if (errores.length) {
      return {
        caso: "con_errores",
        errores: errores.map((x) => ({
          seccion: x.seccion,
          documento: x.documento,
          mensaje: x.informacion,
        })),
      };
    }

    // Éxito real = confirmación explícita ("REGISTRO INGRESADO" / código).
    const man = registros.find((x) => /manifiesto/i.test(x.seccion));
    const fuente = man || registros[registros.length - 1];
    const codM = fuente
      ? fuente.informacion.match(/c[oó]digo\s+del\s+ministerio[:\s]+(\d+)/i)
      : null;
    const codigo = codM ? codM[1] : null;
    const registroIngresado = registros.some((x) =>
      /registro\s+ingresado/i.test(x.informacion)
    );
    if (codigo || registroIngresado) return { caso: "sin_errores", codigo };
    return { caso: "no_encontrado" };
  }

  // --- Orquestación para UN manifiesto --------------------------------------
  // Devuelve { manifiesto, estado: 'COMPLETADO'|'PENDIENTE', detalle }.
  async function procesarManifiesto(manifiesto, cfg) {
    // 1) Verificar radicado en el RNDC (si está habilitado).
    if (cfg.verificarRadicado) {
      try {
        const rad = await consultarRadicado(manifiesto, cfg);
        if (rad) {
          const est = etiquetaEstado(rad.estado);
          return {
            manifiesto,
            estado: "COMPLETADO",
            detalle: `Ya radicado (${rad.radicado})${est ? " · " + est : ""}`,
          };
        }
        // No radicado → continúa al envío.
      } catch (e) {
        // No se pudo verificar: no se envía (evita reenvío a ciegas).
        return {
          manifiesto,
          estado: "PENDIENTE",
          detalle: `No se pudo verificar el radicado en el RNDC: ${e.message}`,
        };
      }
    }

    // 2) Enviar por Silogtran.
    try {
      const res = await enviarYLeer(manifiesto, cfg);
      if (res.caso === "sin_errores") {
        return {
          manifiesto,
          estado: "COMPLETADO",
          detalle: res.codigo ? `Ingresado. Código ${res.codigo}` : "Ingresado con éxito",
        };
      }
      if (res.caso === "con_errores") {
        const det = res.errores
          .map((x) => `${x.seccion}${x.documento ? ` (${x.documento})` : ""}: ${x.mensaje}`)
          .join("  |  ");
        return { manifiesto, estado: "PENDIENTE", detalle: det };
      }
      // no_encontrado
      return {
        manifiesto,
        estado: "PENDIENTE",
        detalle: "No se encontró información (número inexistente o mal digitado en Silogtran).",
      };
    } catch (e) {
      return {
        manifiesto,
        estado: "PENDIENTE",
        detalle: `Error técnico al enviar: ${e.message}`,
      };
    }
  }

  window.MinisterioRNDC = { consultarRadicado, enviarYLeer, procesarManifiesto };
})();
