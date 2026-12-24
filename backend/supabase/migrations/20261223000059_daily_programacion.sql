-- Migración 59 · 23/12/2026 · apertura del daily programada y feriados (daily flexible). ZONA DE REVISIÓN (RLS).
--
-- Una ejecutiva puede dejar lista la apertura de una mesa para que salga sola a una hora. Hay una por mesa y por día. El
-- mensaje no se guarda: se arma al salir, con las tareas y notas de ese momento.
--
-- RLS: la ven los roles de gestión del tenant. Cualquiera de ellos la crea, le cambia la hora o la cancela, y queda como su
-- autora (programada_por = quien escribe), porque el mensaje sale con su cuenta de Basecamp. Solo pueden dejarla en
-- «programada» o «cancelada»: los demás estados los escribe el servidor. Lo que ya está saliendo, ya salió o quedó por
-- revisar no se puede cambiar. No se borra: cancelar es un estado.
-- Correr completo, una vez, DESPUÉS de la 58.

begin;

create table public.daily_programacion (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id),
  mesa_id        uuid not null references public.mesas(id),
  fecha          date not null,
  hora           time not null,
  programada_por uuid not null references public.usuarios(id),
  estado         text not null default 'programada'
                 check (estado in ('programada', 'publicando', 'publicada', 'cancelada', 'vencida', 'revisar')),
  -- Cuándo se avisó que algo falta, para avisar una sola vez.
  avisada_at     timestamptz,
  -- Motivo del último intento sin publicar. Texto de BackIO, nunca de Basecamp.
  detalle        text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, mesa_id, fecha)
);
create index daily_programacion_pendientes on public.daily_programacion (tenant_id, fecha)
  where estado in ('programada', 'publicando');
create trigger trg_daily_programacion_updated_at
  before update on public.daily_programacion for each row execute function set_updated_at();

alter table public.daily_programacion enable row level security;
revoke all on public.daily_programacion from anon, authenticated;
grant select, insert, update on public.daily_programacion to authenticated;
grant all on public.daily_programacion to service_role;

create policy daily_programacion_select on public.daily_programacion for select to authenticated
  using (tenant_id = auth_tenant_id() and auth_es_gestion());

create policy daily_programacion_insert on public.daily_programacion for insert to authenticated
  with check (
    tenant_id = auth_tenant_id() and auth_es_gestion()
    and programada_por = (select auth.uid())
    and estado = 'programada'
    and fecha >= (now() at time zone 'America/Guayaquil')::date
    and exists (select 1 from public.mesas m where m.id = mesa_id and m.tenant_id = auth_tenant_id())
  );

create policy daily_programacion_update on public.daily_programacion for update to authenticated
  using (
    tenant_id = auth_tenant_id() and auth_es_gestion()
    and estado in ('programada', 'cancelada', 'vencida')
    and fecha >= (now() at time zone 'America/Guayaquil')::date
  )
  with check (
    tenant_id = auth_tenant_id() and auth_es_gestion()
    and programada_por = (select auth.uid())
    and estado in ('programada', 'cancelada')
    and fecha >= (now() at time zone 'America/Guayaquil')::date
    and exists (select 1 from public.mesas m where m.id = mesa_id and m.tenant_id = auth_tenant_id())
  );

-- Feriados que ya se conocen; los demás se cargan en Admin → Feriados. Si ya hay una lista, no se toca.
update public.tenants
set config = config || '{"feriados": ["2026-12-25", "2027-01-01"]}'::jsonb
where slug = 'geeks' and not (config ? 'feriados');

commit;

-- Control: debe dar 4 filas en true.
select 'RLS activa' as control, (select relrowsecurity from pg_class where oid = 'public.daily_programacion'::regclass) as ok
union all select '3 políticas', (select count(*) = 3 from pg_policies where schemaname = 'public' and tablename = 'daily_programacion')
union all select 'feriados cargados', exists (select 1 from public.tenants where slug = 'geeks' and config ? 'feriados')
union all select 'visitantes sin permisos', not has_table_privilege('anon', 'public.daily_programacion', 'select');
