// Fleet mock-up: pieces the EWD Standards need that aren't about the diary itself. Loaded before
// fleet.js, as window.EWDKit.
//   md5, crc32, zip   the compliance report's container and checksum (EWD Standards s 34)
//   Pdf               a small PDF writer for the compliance report (s 33(3)), standard fonts only
//   device            make, model and operating system of this device (s 26(1)(i)-(j); device
//                     agnostic addendum)
//   ICONS             the standard Compliance View icons (s 26(2)), drawn as SVG
//   DECLARATIONS      the driver declarations, word for word from EWD Standards Schedule A
//   SYSTEM            this EWD system's details (s 28)

(function () {
  'use strict';

  // ---- MD5 (RFC 1321) over bytes ----------------------------------------------------------------

  const K = new Int32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0;
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];

  function md5(bytes) {
    const n = bytes.length;
    const total = ((n + 8) >> 6) + 1;
    const w = new Int32Array(total * 16);
    for (let i = 0; i < n; i++) w[i >> 2] |= bytes[i] << ((i % 4) * 8);
    w[n >> 2] |= 0x80 << ((n % 4) * 8);
    w[total * 16 - 2] = (n * 8) | 0;
    w[total * 16 - 1] = Math.floor(n / 0x20000000);
    let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
    for (let blk = 0; blk < total * 16; blk += 16) {
      let a = a0, b = b0, c = c0, d = d0;
      for (let i = 0; i < 64; i++) {
        let f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        const s = S[(i >> 4) * 4 + (i % 4)];
        const x = (a + f + K[i] + w[blk + g]) | 0;
        a = d; d = c; c = b;
        b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
      }
      a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
    }
    let hex = '';
    for (const v of [a0, b0, c0, d0]) for (let k = 0; k < 4; k++) hex += ((v >>> (k * 8)) & 255).toString(16).padStart(2, '0');
    return hex;
  }

  // ---- ZIP container (ISO/IEC 21320-1: stored entries, no compression) ---------------------------

  const CRC = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC[i] = c >>> 0;
  }
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // files: [{ name, bytes }], date: a Date for the entries' timestamps.
  function zip(files, date) {
    const enc = new TextEncoder();
    const d = date || new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const parts = [];
    const central = [];
    let offset = 0;
    const u16 = (v) => [v & 255, (v >> 8) & 255];
    const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const f of files) {
      const name = enc.encode(f.name);
      const crc = crc32(f.bytes);
      const size = f.bytes.length;
      const common = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(dosTime), ...u16(dosDate), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0)];
      const local = new Uint8Array([...u32(0x04034b50), ...common, ...name]);
      parts.push(local, f.bytes);
      central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]));
      offset += local.length + size;
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
    const all = [...parts, ...central, end];
    const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of all) { out.set(p, at); at += p.length; }
    return out;
  }

  // ---- PDF writer ----------------------------------------------------------------------------------

  // A4 pages, top-left origin in points, Helvetica and Helvetica-Bold (standard fonts, nothing
  // embedded). Text is kept to plain ASCII so every viewer shows it the same.
  const ascii = (s) => String(s ?? '')
    .replace(/[·•]/g, '-').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/¼/g, ' 1/4').replace(/½/g, ' 1/2').replace(/¾/g, ' 3/4').replace(/…/g, '...')
    .replace(/[^\x20-\x7e]/g, '?');
  const pdfStr = (s) => ascii(s).replace(/[\\()]/g, (c) => `\\${c}`);
  // Average Helvetica glyph widths, near enough to fit text in table cells.
  const textWidth = (s, size, bold) => ascii(s).length * size * (bold ? 0.56 : 0.52);

  class Pdf {
    constructor() { this.pages = []; this.W = 595; this.H = 842; }
    page() { this.cur = []; this.pages.push(this.cur); return this; }
    y(v) { return (this.H - v).toFixed(2); }
    text(x, y, s, size = 9, bold = false, maxW) {
      let t = ascii(s);
      if (maxW) while (t.length > 1 && textWidth(t, size, bold) > maxW) t = t.slice(0, -2) + '~';
      this.cur.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${this.y(y)} Td (${pdfStr(t)}) Tj ET`);
      return this;
    }
    // Text turned to read upwards, as the location names on the daily graph are.
    textUp(x, y, s, size = 7, maxW) {
      let t = ascii(s);
      if (maxW) while (t.length > 1 && textWidth(t, size) > maxW) t = t.slice(0, -2) + '~';
      this.cur.push(`BT /F1 ${size} Tf 0 1 -1 0 ${x.toFixed(2)} ${this.y(y)} Tm (${pdfStr(t)}) Tj ET`);
      return this;
    }
    line(x1, y1, x2, y2, w = 0.5, grey = 0, dash) {
      this.cur.push(`${grey} G ${w} w ${dash ? `[${dash}] 0 d` : '[] 0 d'} ${x1.toFixed(2)} ${this.y(y1)} m ${x2.toFixed(2)} ${this.y(y2)} l S`);
      return this;
    }
    rect(x, y, w, h, grey = 0.93) {
      this.cur.push(`${grey} g ${x.toFixed(2)} ${this.y(y + h)} ${w.toFixed(2)} ${h.toFixed(2)} re f 0 g`);
      return this;
    }
    // A small filled star or dot, for the comment and annotation flags.
    dot(x, y, r = 2) {
      const k = 0.5523 * r;
      const Y = (v) => (this.H - v).toFixed(2);
      this.cur.push(`0 g ${(x + r).toFixed(2)} ${Y(y)} m ${(x + r).toFixed(2)} ${Y(y - k)} ${(x + k).toFixed(2)} ${Y(y - r)} ${x.toFixed(2)} ${Y(y - r)} c ${(x - k).toFixed(2)} ${Y(y - r)} ${(x - r).toFixed(2)} ${Y(y - k)} ${(x - r).toFixed(2)} ${Y(y)} c ${(x - r).toFixed(2)} ${Y(y + k)} ${(x - k).toFixed(2)} ${Y(y + r)} ${x.toFixed(2)} ${Y(y + r)} c ${(x + k).toFixed(2)} ${Y(y + r)} ${(x + r).toFixed(2)} ${Y(y + k)} ${(x + r).toFixed(2)} ${Y(y)} c f`);
      return this;
    }
    bytes(info = {}) {
      const objs = [];
      const add = (s) => { objs.push(s); return objs.length; };
      const catalog = add(null);
      const pagesId = add(null);
      const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
      const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
      const kids = this.pages.map((p) => {
        const body = p.join('\n');
        const content = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
        return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`);
      });
      objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
      objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
      const infoId = add(`<< /Title (${pdfStr(info.title || '')}) /Producer (${pdfStr(info.producer || '')}) /CreationDate (D:${info.date || ''}) >>`);
      let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
      const offs = [];
      objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
      const xref = out.length;
      out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
      out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      const b = new Uint8Array(out.length);
      for (let i = 0; i < out.length; i++) b[i] = out.charCodeAt(i) & 255;
      return b;
    }
  }

  // ---- This device ---------------------------------------------------------------------------------

  // Make, model and operating system with version, from the browser. Phones' browsers give the
  // model only to a native app (or Chrome's client hints), so a real build reads it from the
  // phone itself.
  function parseUA(ua) {
    let m;
    if ((m = ua.match(/iPhone OS (\d+[_.]\d+(?:[_.]\d+)?)/))) return { make: 'Apple', model: 'iPhone', os: `iOS ${m[1].replace(/_/g, '.')}` };
    if ((m = ua.match(/iPad.*OS (\d+[_.]\d+)/))) return { make: 'Apple', model: 'iPad', os: `iPadOS ${m[1].replace(/_/g, '.')}` };
    if ((m = ua.match(/Android (\d+(?:\.\d+)*);\s*([^;)]+?)(?:\sBuild|\))/))) {
      const model = m[2].trim();
      const make = /^SM-|Samsung/i.test(model) ? 'Samsung' : /Pixel/i.test(model) ? 'Google' : /^(moto|XT)/i.test(model) ? 'Motorola' : 'Android device';
      return { make, model, os: `Android ${m[1]}` };
    }
    if ((m = ua.match(/Windows NT (\d+\.\d+)/))) return { make: 'Desktop computer', model: 'Windows PC', os: `Windows NT ${m[1]}` };
    if ((m = ua.match(/Mac OS X (\d+[_.]\d+(?:[_.]\d+)?)/))) return { make: 'Apple', model: 'Mac', os: `macOS ${m[1].replace(/_/g, '.')}` };
    if (/CrOS/.test(ua)) return { make: 'Chromebook', model: 'Chromebook', os: 'ChromeOS' };
    if (/Linux/.test(ua)) return { make: 'Desktop computer', model: 'Linux PC', os: 'Linux' };
    return { make: 'Unknown', model: 'Unknown', os: 'Unknown' };
  }
  const device = parseUA((typeof navigator !== 'undefined' && navigator.userAgent) || '');
  device.text = () => `${device.make} ${device.model}`.trim();
  try {
    const uad = navigator.userAgentData;
    if (uad && uad.getHighEntropyValues) {
      uad.getHighEntropyValues(['model', 'platform', 'platformVersion']).then((h) => {
        if (h.model) device.model = h.model;
        if (h.platform && h.platformVersion) device.os = `${h.platform === 'macOS' ? 'macOS' : h.platform} ${h.platformVersion}`;
      }).catch(() => {});
    }
  } catch (e) { /* the user agent string is enough */ }

  // ---- Standard icons (EWD Standards s 26(2)) ------------------------------------------------------

  const svg = (body, label) => `<svg class="cv-ico" viewBox="0 0 32 32" aria-hidden="true"${label ? ` data-label="${label}"` : ''}>${body}</svg>`;
  const ICONS = {
    // A notepad with a spiral top and a pen across it.
    compliance: svg('<path d="M7 6h16v20H7z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 3v5M12 3v5M15 3v5M18 3v5M21 3v5" stroke="currentColor" stroke-width="1.6"/><path d="M10 13h8M10 17h6M10 21h4" stroke="currentColor" stroke-width="1.6"/><path d="M27 11 17 23l-3 1 1-3 10-12z" fill="currentColor"/>'),
    report: svg('<rect x="4" y="8" width="24" height="16" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><path d="m4 9 12 9 12-9M4 24l9-8M28 24l-9-8" fill="none" stroke="currentColor" stroke-width="2"/>'),
    help: svg('<circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12.5 12.5a3.5 3.5 0 1 1 5 3.2c-1 .5-1.5 1.2-1.5 2.3v1" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="16" cy="23" r="1.5" fill="currentColor"/>'),
    investigate: svg('<circle cx="13" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="m19 19 8 8" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>'),
    annotate: svg('<circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" stroke-width="2"/><path d="m21 9 2 2-10 10-3 1 1-3z" fill="currentColor"/>'),
    left: svg('<path d="M20 6v20L8 16z" fill="currentColor"/><path d="M22 6v20" stroke="currentColor" stroke-width="2"/>'),
    right: svg('<path d="M12 6v20l12-10z" fill="currentColor"/><path d="M10 6v20" stroke="currentColor" stroke-width="2"/>'),
    up: svg('<path d="M6 20h20L16 8z" fill="currentColor"/><path d="M6 22h20" stroke="currentColor" stroke-width="2"/>'),
    down: svg('<path d="M6 12h20L16 24z" fill="currentColor"/><path d="M6 10h20" stroke="currentColor" stroke-width="2"/>'),
  };

  // ---- Declarations (EWD Standards Schedule A, November 2022) ---------------------------------------

  const DECLARATIONS = {
    // Schedule A s 2. The driver name is filled in by the EWD.
    twoUp: (name) => [
      `I ${name} confirm that I am engaged in a two-up driver arrangement.`,
      'By submitting this confirmation you are declaring that:',
      ['The two-up driver identification details are not false or misleading.'],
      'If the identification details are not correct, correct these details prior to submitting this confirmation.',
      'A statement that is false or misleading may be used in legal proceedings for an offence against the Heavy Vehicle National Law, or another law of a State or the Commonwealth of Australia.',
      'Making a false or misleading entry in an electronic work diary is an offence punishable by a fine of over $10,000.',
    ],
    // Schedule A s 3.
    confirm: () => [
      'You are about to submit your work and rest record for the day. Once you have submitted it, it cannot be corrected.',
      'By submitting your work and rest record, you are declaring that the entries:',
      ['were made by you personally', 'are not false or misleading'],
      'Confirm that the information in the work and rest record is correct, OR, if you are not sure that the information in the work and rest record is correct, correct it now prior to submitting your work and rest record.',
      'Entries may be used in legal proceedings for an offence against the Heavy Vehicle National Law Act 2012, or another law of a State or the Commonwealth of Australia.',
      'Making a false or misleading entry in an electronic work diary is an offence punishable by a fine of over $10,000.',
    ],
  };

  // ---- This EWD system (EWD Standards s 28) ----------------------------------------------------------

  // Not approved: this is a mock-up. A real build shows the approval holder's name as registered
  // with the NHVR, and the system name and version on the certificate of approval.
  const SYSTEM = {
    holder: 'Not approved: mock-up (approval holder goes here)',
    name: 'Fleet Diary (mock-up)',
    version: '0.2.0',
  };

  window.EWDKit = { md5, crc32, zip, Pdf, ascii, textWidth, device, ICONS, DECLARATIONS, SYSTEM };
})();
