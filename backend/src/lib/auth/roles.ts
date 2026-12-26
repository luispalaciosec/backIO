/**
 * Preguntas de permiso en un solo lugar (auditoría 10/10, §3.6). Antes cada ruta escribía su propia variante de
 * `a.tipo === 'usuario' && a.rol === 'colaborador'`, unas contando los tokens OAuth y otras no.
 */
import { ROLES_INTERNOS_GESTION } from '@backio/shared';
import type { AuthInfo } from './middleware';

/** Persona con rol colaborador, por la UI o por un agente (token OAuth) que actúa en su nombre. */
export const esColaborador = (a: AuthInfo): boolean => a.tipo === 'usuario' && a.rol === 'colaborador';

/** Colaborador con sesión de la UI (no un agente OAuth): el backend le aplica las reglas de «solo lo suyo». */
export const esColaboradorHumano = (a: AuthInfo): boolean => esColaborador(a) && a.perfil !== 'oauth';

/** Persona de gestión (admin, gerencia, operaciones, ejecutiva, líder), por la UI o por OAuth. */
export const esGestion = (a: AuthInfo): boolean => a.tipo === 'usuario' && !!a.rol && ROLES_INTERNOS_GESTION.includes(a.rol);

/** Persona de gestión con sesión de la UI: ni API keys ni agentes OAuth (p. ej. para el RUC, migración 60). */
export const esGestionHumana = (a: AuthInfo): boolean => esGestion(a) && a.perfil !== 'oauth';

/**
 * Sueldos, fees y rentabilidad (migración 41): solo personas de gerencia o admin con sesión de la UI. Ni API keys ni
 * agentes OAuth, aunque actúen en nombre de alguien con ese rol.
 */
export const esGerenciaOAdmin = (a: AuthInfo): boolean =>
  a.tipo === 'usuario' && a.perfil !== 'oauth' && (a.rol === 'admin' || a.rol === 'gerencia');
