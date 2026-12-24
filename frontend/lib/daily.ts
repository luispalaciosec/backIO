/** Lo elegido el último día con selección antes de `dia`. Una tarea sin día no cuenta: una mesa nueva no trae nada. */
export function delUltimoDaily<T extends { daily_fecha: string | null }>(tareas: T[], dia: string): { dia: string | null; tareas: T[] } {
  const ultimo = tareas.reduce<string | null>((m, { daily_fecha: f }) => (f && f < dia && (!m || f > m) ? f : m), null);
  return { dia: ultimo, tareas: ultimo ? tareas.filter((t) => t.daily_fecha === ultimo) : [] };
}

/** «a 1 persona», «a las 5 personas»; sin el dato, «a las personas». */
export const avisaA = (n: number | null) => (n === null ? 'a las personas' : n === 1 ? 'a 1 persona' : `a las ${n} personas`);
