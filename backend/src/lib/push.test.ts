import { describe, expect, it } from 'vitest';

process.env.SUPABASE_URL ??= 'https://prueba.supabase.co';
process.env.SUPABASE_ANON_KEY ??= 'anon-prueba';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'service-prueba';
const { enHorarioDeAvisos } = await import('./push');
const { endpointPermitido } = await import('../routes/v1/push');
const { personasSinHoras } = await import('./avisos_push');

// docs/24 · Avisos push.
describe('horario de los avisos', () => {
  it('lunes a viernes de 8:00 a 19:00 en Guayaquil (UTC−5)', () => {
    expect(enHorarioDeAvisos(new Date('2026-11-30T13:00:00Z'))).toBe(true); // lunes 8:00
    expect(enHorarioDeAvisos(new Date('2026-11-30T12:59:00Z'))).toBe(false); // lunes 7:59
    expect(enHorarioDeAvisos(new Date('2026-12-04T23:59:00Z'))).toBe(true); // viernes 18:59
    expect(enHorarioDeAvisos(new Date('2026-12-05T00:00:00Z'))).toBe(false); // viernes 19:00
    expect(enHorarioDeAvisos(new Date('2026-11-28T15:00:00Z'))).toBe(false); // sábado 10:00
  });
});

describe('direcciones de push', () => {
  it('solo los servicios de push de los navegadores, por https', () => {
    expect(endpointPermitido('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(endpointPermitido('https://web.push.apple.com/QGx')).toBe(true);
    expect(endpointPermitido('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(endpointPermitido('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(endpointPermitido('http://fcm.googleapis.com/x')).toBe(false);
    expect(endpointPermitido('https://169.254.169.254/latest')).toBe(false);
    expect(endpointPermitido('https://fcm.googleapis.com.evil.com/x')).toBe(false);
    expect(endpointPermitido('no es url')).toBe(false);
  });
});

describe('no has puesto horas hoy', () => {
  const hoy = '2026-11-30';
  const activas = [
    { owner_agencia: ['ana', 'beto'], estado_operativo: 'en_ejecucion', daily_fecha: null },
    { owner_agencia: ['carla'], estado_operativo: 'priorizado', daily_fecha: hoy },
    { owner_agencia: ['dani'], estado_operativo: 'priorizado', daily_fecha: '2026-11-27' }, // no está en curso hoy
    { owner_agencia: ['eva'], estado_operativo: 'en_ejecucion', daily_fecha: null }, // sin Basecamp: no hay timesheet
  ];
  it('avisa a quien tiene tareas en curso hoy y ninguna hora; no a quien ya puso o no tiene timesheet', () => {
    const r = personasSinHoras(activas, [{ usuario_id: 'beto', horas: 1.5 }], new Set(['ana', 'beto', 'carla', 'dani']), hoy);
    expect(Object.fromEntries(r)).toEqual({ ana: 1, carla: 1 });
  });
});
