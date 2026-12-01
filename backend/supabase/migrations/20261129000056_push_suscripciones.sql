-- Migración 56 · 29/11/2026 · Avisos push al celular y al navegador (Web Push; aprobado por Luis el 29/11).
-- ZONA DE REVISIÓN (RLS).
--
-- Cada persona activa los avisos una vez por dispositivo; el navegador entrega una dirección (endpoint) y dos claves
-- públicas para cifrar el aviso. Igual que las credenciales de Basecamp y Google (migraciones 33 y 55): RLS activa y SIN
-- políticas; solo el backend, con service role, lee y escribe. Sin datos de clientes ni texto de Basecamp.
-- Correr completo, una vez.

begin;

create table if not exists public.push_suscripciones (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  usuario_id    uuid not null references public.usuarios(id) on delete cascade,
  -- Dirección del servicio de push del navegador (Google, Apple, Mozilla). Única: un dispositivo, una fila.
  endpoint      text not null unique,
  p256dh        text not null,
  auth          text not null,
  -- Solo para mostrarle a la persona en qué dispositivos tiene activos los avisos («Chrome en Android»).
  dispositivo   text,
  created_at    timestamptz not null default now(),
  ultimo_envio  timestamptz
);
create index if not exists push_suscripciones_usuario on public.push_suscripciones (tenant_id, usuario_id);

alter table public.push_suscripciones enable row level security;

commit;

-- Control: debe dar 3 filas en true.
select 'tabla' as control, exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'push_suscripciones') as ok
union all select 'RLS activa', (select relrowsecurity from pg_class where oid = 'public.push_suscripciones'::regclass)
union all select 'sin políticas', (select count(*) = 0 from pg_policies where schemaname = 'public' and tablename = 'push_suscripciones');
