// Distribución de "cartas" (cartas_distribucion: compacta / centrada), direcciones de las landings iguales a
// intursa.com.pe (slug con guion bajo) y redirecciones 301 de sus direcciones anteriores.

import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import type { Express } from 'express';
import { openPglite, setDb } from '../src/db.js';
import { isValidObjectPath, objectPathFor, setStorage, type Storage } from '../src/storage.js';
import { applySchema, configLandings, type ClientConfig } from '../src/seed.js';
import { createApp, LEGACY_REDIRECTS } from '../src/app.js';
import * as repo from '../src/repo.js';
import { runWithLanding } from '../src/context.js';
import { layoutValues, renderPage } from '../src/render.js';
import { DEFAULT_SETTINGS, defaultSettingsFor, isValidSlug, landingSlug, RESERVED_SLUGS, settingsPatch, type Settings } from '../src/validation.js';
import { CARTAS_BUTTONS, CARTAS_SETTINGS, CARTAS_SOCIALS } from './fixtures/cartas-data.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const norm = (s: string) => s.replace(/\r\n/g, '\n');

const cartas = (patch: Partial<Settings> | Record<string, unknown> = {}, { socials = CARTAS_SOCIALS as any, base = true } = {}) =>
  norm(
    renderPage({
      settings: { ...(base ? defaultSettingsFor('cartas') : {}), ...CARTAS_SETTINGS, ...patch } as Settings,
      buttons: CARTAS_BUTTONS as any,
      socials,
      landing: { template: 'cartas' },
    }),
  );

describe('cartas_distribucion: la clave se sigue aceptando (filas antiguas) pero ya no cambia la página', () => {
  it('acepta solo "compacta" y "centrada" (texto exacto), con mensaje en español', () => {
    for (const v of ['compacta', 'centrada']) expect(settingsPatch.safeParse({ cartas_distribucion: v }).success, v).toBe(true);
    for (const v of ['', 'Centrada', 'CENTRADA', 'centrado', 'centrada ', 'compacta;}', 'top', '1', 'centrada; } body { color: red', null, 1, true]) {
      const r = settingsPatch.safeParse({ cartas_distribucion: v });
      expect(r.success, JSON.stringify(v)).toBe(false);
      expect(r.error?.issues[0]?.message, JSON.stringify(v)).toBe('La distribución debe ser «compacta» o «centrada»');
    }
  });

  it('por defecto "compacta" en las dos plantillas', () => {
    expect(DEFAULT_SETTINGS.cartas_distribucion).toBe('compacta');
    expect(defaultSettingsFor('cartas').cartas_distribucion).toBe('compacta');
    expect(defaultSettingsFor('experiencias').cartas_distribucion).toBe('compacta');
  });

  it('layoutValues: dist_centrada siempre vacío (también con "centrada")', () => {
    const v = (value: unknown, t: 'cartas' | 'experiencias' = 'cartas') => layoutValues({ ...defaultSettingsFor(t), cartas_distribucion: value } as Settings, t);
    for (const val of ['centrada', 'compacta', undefined, 'x', 1]) expect(v(val), JSON.stringify(val)).toMatchObject({ dist_centrada: '' });
    expect(v('centrada', 'experiencias')).toMatchObject({ dist_centrada: '' });
  });
});

describe('plantilla "cartas": estructura fija de márgenes (logo arriba, botones debajo)', () => {
  it('"centrada", "compacta", basura o sin la clave producen exactamente el mismo HTML', () => {
    const { cartas_distribucion: _omit, ...sinClave } = defaultSettingsFor('cartas');
    const before = norm(renderPage({ settings: { ...sinClave, ...CARTAS_SETTINGS } as Settings, buttons: CARTAS_BUTTONS as any, socials: CARTAS_SOCIALS as any, landing: { template: 'cartas' } }));
    for (const d of ['centrada', 'compacta', 'cualquier-cosa']) expect(cartas({ cartas_distribucion: d }), d).toBe(before);
    expect(cartas({}, { base: false })).toBe(before); // ajustes antiguos, sin ninguna clave nueva
    expect(before).toContain('\n<body>\n');
    expect(before).not.toContain('dist-');
    expect(before).not.toMatch(/\.logo \{[^}]*margin-top: auto/); // el logo ya no se centra en la pantalla
    // Y coincide con la foto fija del HTML de siempre (mismas reglas que el test de landings).
    const fixture = norm(fs.readFileSync(path.join(here, 'fixtures', 'cartas-publica.html'), 'utf8'));
    expect(fixture.slice(fixture.indexOf('<body>'))).toBe(before.slice(before.indexOf('<body>')));
  });

  it('márgenes fijos: logo a 64 px del borde en celular y 80 px en PC; redes al pie con 48/56 px abajo; 64 px logo-botones; 20 px entre botones', () => {
    const html = cartas();
    expect(html).toContain('padding: 64px 16px 48px;'); // celular: 64 px arriba, 48 px abajo
    expect(html).toContain('    body { padding-top: 80px; padding-bottom: 56px; }'); // PC
    expect(html).toMatch(/\.redes \{[^}]*margin-top: auto;\n    padding-top: 42px;/); // celular: redes al pie, 42 px mínimo con lo de arriba
    // PC: las redes van junto a novedades y la línea (42 px después), no al pie de la pantalla.
    expect(html).toContain('    /* En PC las redes van junto a novedades y la línea (no al pie de la pantalla). */\n    .redes { margin-top: 0; }\n  }');
    expect(html.indexOf('.redes { margin-top: 0; }')).toBeGreaterThan(html.indexOf('@media (min-width: 768px)'));
    expect(html).toMatch(/\.logo \{\n    align-self: center;\n    text-align: center;\n    margin-bottom: 64px;/);
    expect(html).toMatch(/\.menu \{[^}]*gap: 20px;/);
    expect(html).toContain('gap: 20px 16px;'); // PC: 20 px entre filas, 16 px entre columnas
    // PC: un botón solo en la última fila (1 botón o cantidad impar) va centrado con el ancho de una columna.
    expect(html).toContain('    .menu > .boton:last-child:nth-child(odd) {\n      grid-column: 1 / -1;\n      justify-self: center;\n      width: calc((100% - 16px) / 2);\n    }');
  });

  it('sin redes (o con todas ocultas) no aparece el bloque «Síguenos»', () => {
    const ocultas = CARTAS_SOCIALS.map((s) => ({ ...s, active: false }));
    for (const socials of [[], ocultas]) {
      const html = cartas({}, { socials: socials as any });
      expect(html).not.toContain('<footer class="redes">');
      expect(html).not.toContain('Síguenos');
    }
    expect(cartas()).toContain('<h2>Síguenos</h2>'); // con redes visibles, sí
  });

  it('1 o 2 botones: novedades + línea + redes van juntos al pie, en celular y en PC; con más botones, no', () => {
    const regla = '.menu + .novedades, .menu + .linea { margin-top: auto; }';
    const con = (n: number, socials: any = CARTAS_SOCIALS) =>
      norm(renderPage({ settings: { ...defaultSettingsFor('cartas'), ...CARTAS_SETTINGS } as Settings, buttons: CARTAS_BUTTONS.slice(0, n) as any, socials, landing: { template: 'cartas' } }));
    for (const n of [1, 2]) {
      for (const socials of [CARTAS_SOCIALS, []]) {
        const html = con(n, socials);
        expect(html, `${n}`).toContain(regla);
        expect(html).toContain('  .menu + .novedades { padding-top: 32px; }\n  .redes { margin-top: 0; }\n  body { padding-bottom: 88px; }\n  @media (min-width: 768px) {\n    body { padding-bottom: 104px; }\n  }\n');
        // Va después de las reglas de PC: vale igual en celular y en PC (sin @media propio).
        expect(html.indexOf(regla)).toBeGreaterThan(html.indexOf('.redes { margin-top: 0; }\n  }'));
      }
    }
    for (const n of [3, 9]) expect(con(n), `${n}`).not.toContain(regla);
    // Botones ocultos no cuentan: 9 botones con 7 ocultos = 2 visibles.
    const ocultos = CARTAS_BUTTONS.map((b: any, i: number) => (i < 2 ? b : { ...b, active: false }));
    expect(norm(renderPage({ settings: { ...defaultSettingsFor('cartas'), ...CARTAS_SETTINGS } as Settings, buttons: ocultos as any, socials: CARTAS_SOCIALS as any, landing: { template: 'cartas' } }))).toContain(regla);
  });

  it('"experiencias" ignora el ajuste', () => {
    const exp = (over: Partial<Settings>) =>
      norm(renderPage({ settings: { ...defaultSettingsFor('experiencias'), ...over }, buttons: CARTAS_BUTTONS as any, socials: CARTAS_SOCIALS as any, landing: { template: 'experiencias' } }));
    const base = exp({});
    expect(exp({ cartas_distribucion: 'centrada' })).toBe(base);
    expect(base).not.toContain('dist-');
  });
});

/** Las 9 landings con la misma dirección que en intursa.com.pe/<slug>/. */
const FINALES: Record<string, string> = {
  'outlets-tambodelinka': 'Tambo del Inka – Outlets',
  experiencias_palaciodelinka: 'Palacio del Inka – Experiencias',
  experiencias_hotelparacas: 'Hotel Paracas – Experiencias',
  experiencias_tambodelinka: 'Tambo del Inka – Experiencias',
  'outlets-hotelparacas': 'Hotel Paracas – Outlets',
  'palacio-outlets': 'Palacio del Inka – Outlets',
  aquspa: 'Hotel Paracas – Aqu Spa',
  'spa-palaciodelinka': 'Palacio del Inka – Andes Spirit Spa',
  'spa-tambodelinka': 'Tambo del Inka – Kallpa Spa',
  // Hoteles de Lima (misma dirección que en intursa.com.pe).
  'outlets-ac': 'AC Hotel Lima Miraflores – Outlets',
  acminibar: 'AC Hotel Lima Miraflores – Minibar',
  outletsaloft: 'Aloft Lima Miraflores – Outlets',
  aloftminibar: 'Aloft Lima Miraflores – Minibar',
  outletswestin: 'The Westin Lima – Outlets',
  minibarwestin: 'The Westin Lima – Minibar',
};
const SPAS = ['aquspa', 'spa-palaciodelinka', 'spa-tambodelinka'];

/** Direcciones que existieron (producción y las intermedias de los spas) → dirección final. */
const ANTERIORES: Record<string, string> = {
  '/tambo-outlets': '/outlets-tambodelinka',
  '/experiencias-palacio-del-inka': '/experiencias_palaciodelinka',
  '/experiencias-hotel-paracas': '/experiencias_hotelparacas',
  '/experiencias-tambo-del-inka': '/experiencias_tambodelinka',
  '/outlets-hotel-paracas': '/outlets-hotelparacas',
  '/outlets-palacio-del-inka': '/palacio-outlets',
  '/spa-hotel-paracas': '/aquspa',
  '/spa-palacio-del-inka': '/spa-palaciodelinka',
  '/spa-tambo-del-inka': '/spa-tambodelinka',
  '/aqu-spa': '/aquspa',
  '/andes-spirit-spa': '/spa-palaciodelinka',
  '/kallpa-spa': '/spa-tambodelinka',
};

describe('direcciones (slug): guion bajo admitido', () => {
  it('acepta las 9 direcciones finales y otras con guion o guion bajo', () => {
    for (const slug of [...Object.keys(FINALES), 'experiencias_palaciodelinka', 'a_b-c', 'a1_2', 'x']) {
      expect(isValidSlug(slug), slug).toBe(true);
      expect(landingSlug.safeParse(slug).success, slug).toBe(true);
    }
  });

  it('sigue rechazando reservadas, mayúsculas, espacios, rutas y separadores mal puestos', () => {
    for (const slug of ['cms_login', 'cms', 'api', 'go', 'assets', 'uploads', 'admin', 'pdf', 'logo', 'fondo', 'login', 'preview']) {
      expect(isValidSlug(slug), slug).toBe(false);
      const r = landingSlug.safeParse(slug);
      expect(r.success, slug).toBe(false);
      expect(r.error?.issues[0]?.message, slug).toBe('Esa dirección está reservada');
    }
    const bad = ['', 'Aquspa', 'AQUSPA', 'aqu spa', ' aquspa', 'aquspa ', '../aquspa', 'a/b', 'a.b', 'a\\b', 'ñandú', 'a%20b', '_a', 'a_', '-a', 'a-', 'a__b', 'a--b', 'a-_b', 'a_-b', 'a+b', 'a'.repeat(81)];
    for (const slug of bad) {
      expect(isValidSlug(slug), slug).toBe(false);
      const r = landingSlug.safeParse(slug);
      expect(r.success, slug).toBe(false);
    }
    expect(landingSlug.safeParse('Exp_Demo').error?.issues[0]?.message).toBe('Dirección inválida (solo minúsculas, números, guiones y guion bajo)');
  });

  it('las rutas de archivos admiten la carpeta de una landing con guion bajo (sin salir de la carpeta del cliente)', () => {
    const p = objectPathFor('intursa', 'pdf', 'Carta Bar.pdf', 'experiencias_palaciodelinka');
    expect(p).toMatch(/^intursa\/experiencias_palaciodelinka\/pdf\/[a-z0-9]+-Carta-Bar\.pdf$/);
    expect(isValidObjectPath('intursa', p)).toBe(true);
    expect(isValidObjectPath('intursa', 'intursa/outlets-tambodelinka/logo/abc-logo.png')).toBe(true);
    expect(isValidObjectPath('intursa', 'intursa/pdf/abc-carta.pdf')).toBe(true);
    for (const bad of ['intursa/_x/pdf/abc-a.pdf', 'intursa/x_/pdf/abc-a.pdf', 'intursa/a__b/pdf/abc-a.pdf', 'intursa/../pdf/abc-a.pdf', 'otro/x_y/pdf/abc-a.pdf', 'intursa/X_y/pdf/abc-a.pdf']) {
      expect(isValidObjectPath('intursa', bad), bad).toBe(false);
    }
  });
});

describe('landings en client.json: direcciones iguales a intursa.com.pe', () => {
  const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'clients', 'intursa', 'client.json'), 'utf8')) as ClientConfig;
  const bySlug = (slug: string) => config.landings!.find((l) => l.slug === slug);

  it('las 15 landings tienen su dirección final; la por defecto es outlets-tambodelinka', () => {
    expect(() => configLandings(config)).not.toThrow();
    expect(config.landings!.map((l) => l.slug).sort()).toEqual(Object.keys(FINALES).sort());
    for (const [slug, name] of Object.entries(FINALES)) {
      expect(bySlug(slug)?.name, slug).toBe(name);
      expect(isValidSlug(slug), slug).toBe(true);
      expect(RESERVED_SLUGS.has(slug), slug).toBe(false);
    }
    expect(config.landings!.filter((l) => l.is_default).map((l) => l.slug)).toEqual(['outlets-tambodelinka']);
  });

  it('los 3 spas: sin redes, con la misma estructura que los outlets; logos sin cambios', () => {
    for (const slug of SPAS) {
      const l = bySlug(slug)!;
      expect(l.template, slug).toBe('cartas');
      expect(l.socials, slug).toEqual([]);
      expect(l.settings, slug).not.toHaveProperty('cartas_distribucion');
      expect(l.buttons, slug).toHaveLength(2);
    }
    // Aqu Spa usa el logo de Hotel Paracas (decisión del cliente).
    expect(bySlug('aquspa')!.assets?.logo).toBe('logo-hotel-paracas.png');
    expect(bySlug('aquspa')!.settings?.logo_alt).toBe('Hotel Paracas, a Luxury Collection Resort – Paracas');
    expect(bySlug('spa-palaciodelinka')!.assets?.logo).toBe('logo-andes-spirit-spa.png');
    expect(bySlug('spa-tambodelinka')!.assets?.logo).toBe('logo-kallpa-spa.png');
  });

  it('los outlets y las experiencias siguen con sus redes y sin distribución guardada', () => {
    for (const slug of Object.keys(FINALES).filter((s) => !SPAS.includes(s))) {
      const l = bySlug(slug)!;
      expect(l.socials, slug).toHaveLength(2);
      expect(l.settings, slug).not.toHaveProperty('cartas_distribucion');
    }
  });

  it('LEGACY_REDIRECTS: las 12 direcciones anteriores apuntan a la final; ninguna anterior queda en client.json', () => {
    expect(LEGACY_REDIRECTS).toEqual(ANTERIORES);
    for (const target of Object.values(LEGACY_REDIRECTS)) expect(bySlug(target.slice(1)), target).toBeTruthy();
    for (const from of Object.keys(LEGACY_REDIRECTS)) expect(bySlug(from.slice(1)), from).toBeUndefined();
  });
});

describe('redirecciones 301 de las direcciones anteriores (base con las direcciones finales)', () => {
  let app: Express;
  const buttonOf: Record<string, string> = {};

  beforeAll(async () => {
    setStorage({
      mode: 'local',
      createUploadTarget: async (p) => ({ uploadUrl: '', path: p, publicUrl: `/uploads/${p}` }),
      put: async (p) => `/uploads/${p}`,
      remove: async () => {},
      publicUrl: (p) => `/uploads/${p}`,
    } satisfies Storage);
    setDb(await openPglite());
    await applySchema();
    let position = 0;
    for (const [slug, name] of Object.entries(FINALES)) {
      const isDefault = slug === 'outlets-tambodelinka';
      const template = slug.startsWith('experiencias_') ? 'experiencias' : 'cartas';
      const l = await repo.createLanding({ slug, name, hotel: name.split(' – ')[0]!, template, is_default: isDefault, position: position++ });
      await runWithLanding(l, async () => {
        await repo.saveSettings({ titulo_pagina: name, ...(SPAS.includes(slug) ? { cartas_distribucion: 'centrada' as const } : {}) });
        buttonOf[slug] = (await repo.createButton({ label: `Carta ${slug}`, kind: 'pdf', url: `/uploads/${slug}.pdf`, active: true })).id;
      });
    }
    app = createApp();
  }, 60_000);

  it('las 9 direcciones finales responden 200 con su título y su botón', async () => {
    for (const [slug, name] of Object.entries(FINALES)) {
      const r = await request(app).get(`/${slug}`);
      expect(r.status, slug).toBe(200);
      expect(r.text, slug).toContain(`<title>${name}</title>`);
      expect(r.text, slug).toContain(`/go/${buttonOf[slug]}`);
    }
    expect((await request(app).get('/aquspa')).text).toContain('\n<body>\n'); // misma estructura fija que los outlets
  });

  it('/ y /outlets-tambodelinka sirven la misma landing por defecto', async () => {
    const a = await request(app).get('/');
    const b = await request(app).get('/outlets-tambodelinka');
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.text).toContain('<title>Tambo del Inka – Outlets</title>');
    expect(b.text).toBe(a.text);
  });

  it('las 12 direcciones anteriores → 301 a la final (con o sin barra final; se conserva la consulta)', async () => {
    for (const [from, to] of Object.entries(ANTERIORES)) {
      for (const url of [from, `${from}/`]) {
        const r = await request(app).get(url);
        expect(r.status, url).toBe(301);
        expect(r.headers.location, url).toBe(to);
      }
      const q = await request(app).get(`${from}?utm_source=qr&x=1`);
      expect(q.status, from).toBe(301);
      expect(q.headers.location, from).toBe(`${to}?utm_source=qr&x=1`);
    }
  });

  it('nada más cambia: otras rutas parecidas o inexistentes siguen en 404', async () => {
    for (const url of ['/no-existe', '/spa-hotel-paracas-2', '/spa-hotel', '/SPA-HOTEL-PARACAS', '/Tambo-Outlets', '/spa-hotel-paracas/x', '/kallpa', '/aqu_spa', '/Aquspa', '/experiencias-palaciodelinka', '/outlets_tambodelinka']) {
      const r = await request(app).get(url);
      expect(r.status, url).toBe(404);
      expect(r.text, url).toContain('Página no encontrada');
    }
    expect((await request(app).post('/spa-hotel-paracas')).status).toBe(404);
    expect((await request(app).post('/tambo-outlets')).status).toBe(404);
  });
});

describe('direcciones anteriores mientras la base aún las tiene (antes de ejecutar el script)', () => {
  let app: Express;

  beforeAll(async () => {
    setDb(await openPglite());
    await applySchema();
    const add = async (slug: string, name: string, extra: { is_default?: boolean; active?: boolean; template?: 'cartas' | 'experiencias' } = {}) => {
      const l = await repo.createLanding({ slug, name, hotel: 'H', template: extra.template ?? 'cartas', is_default: extra.is_default, active: extra.active });
      await runWithLanding(l, () => repo.saveSettings({ titulo_pagina: name }));
    };
    await add('tambo-outlets', 'Tambo del Inka – Outlets', { is_default: true });
    await add('experiencias-palacio-del-inka', 'Palacio del Inka – Experiencias', { template: 'experiencias' });
    await add('spa-hotel-paracas', 'Hotel Paracas – Aqu Spa');
    await add('andes-spirit-spa', 'Palacio del Inka – Andes Spirit Spa');
    await add('spa-tambo-del-inka', 'Tambo del Inka – Kallpa Spa (inactiva)', { active: false });
    app = createApp();
  }, 60_000);

  it('una landing activa con la dirección anterior se sirve normalmente (200, sin redirigir)', async () => {
    const cases: Record<string, string> = {
      '/tambo-outlets': 'Tambo del Inka – Outlets',
      '/experiencias-palacio-del-inka': 'Palacio del Inka – Experiencias',
      '/spa-hotel-paracas': 'Hotel Paracas – Aqu Spa',
      '/andes-spirit-spa': 'Palacio del Inka – Andes Spirit Spa',
    };
    for (const [url, name] of Object.entries(cases)) {
      for (const u of [url, `${url}/`, `${url}?utm_source=qr`]) {
        const r = await request(app).get(u);
        expect(r.status, u).toBe(200);
        expect(r.text, u).toContain(`<title>${name}</title>`);
      }
    }
    expect((await request(app).get('/')).text).toContain('<title>Tambo del Inka – Outlets</title>');
  });

  it('sin landing (o con la landing inactiva) en la dirección anterior → 301 a la final', async () => {
    for (const [from, to] of [
      ['/spa-tambo-del-inka', '/spa-tambodelinka'], // existe pero inactiva
      ['/outlets-hotel-paracas', '/outlets-hotelparacas'],
      ['/aqu-spa', '/aquspa'],
      ['/kallpa-spa', '/spa-tambodelinka'],
    ]) {
      const r = await request(app).get(from!);
      expect(r.status, from).toBe(301);
      expect(r.headers.location, from).toBe(to);
    }
    // Las finales aún no existen en esta base: 404 (no hay bucle de redirecciones).
    expect((await request(app).get('/outlets-hotelparacas')).status).toBe(404);
  });
});

describe('panel: la distribución es estructura fija, no un ajuste editable', () => {
  const cms = norm(fs.readFileSync(path.join(here, '..', 'templates', 'cms.html'), 'utf8'));
  const js = fs.readFileSync(path.join(here, '..', 'public', 'assets', 'cms', 'cms.js'), 'utf8');

  it('el panel no ofrece cambiarla (se define por landing en client.json y se aplica al cargarla)', () => {
    for (const marca of ['cartas-dist', 'dist-card', 'Distribución', 'cartas_distribucion']) {
      expect(cms, marca).not.toContain(marca);
      expect(js, marca).not.toContain(marca);
    }
  });

  it('ninguna landing de client.json guarda distribución (todas usan los márgenes fijos)', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(here, '..', 'clients', 'intursa', 'client.json'), 'utf8')) as ClientConfig;
    for (const l of cfg.landings!) expect(l.settings, l.slug).not.toHaveProperty('cartas_distribucion');
  });
});
