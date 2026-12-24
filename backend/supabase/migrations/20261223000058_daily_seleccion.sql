-- Migración 58 · 23/12/2026 · la selección del daily guarda varios días (daily flexible). ZONA DE REVISIÓN (RLS).
--
-- Hasta hoy cada tarea recordaba un solo día (requerimientos.daily_fecha): elegirla para mañana la sacaba de hoy. Aquí
-- hay una fila por tarea y por día. La columna anterior se conserva una versión, sin uso.
--
-- Mientras no salga el código nuevo, un puente copia aquí lo que el código actual escribe en daily_fecha: lo elegido
-- entre esta migración y el despliegue no se pierde. BackIO sigue funcionando igual al aplicarla.
--
-- RLS: la leen todos los del tenant (igual que las tareas). Eligen y quitan los roles de gestión, y cada colaborador solo
-- en sus tareas; siempre de hoy en adelante: un día pasado no se cambia. Nadie edita una fila: se agrega o se quita.
-- Correr completo, una vez.

begin;

create table public.daily_seleccion (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id),
  requerimiento_id uuid not null references public.requerimientos(id) on delete cascade,
  fecha            date not null,
  elegida_por      uuid references public.usuarios(id) on delete set null,
  created_at       timestamptz not null default now(),
  unique (tenant_id, requerimiento_id, fecha)
);
create index daily_seleccion_dia on public.daily_seleccion (tenant_id, fecha);
create index daily_seleccion_requerimiento on public.daily_seleccion (requerimiento_id);

-- Lo elegido hasta ahora.
insert into public.daily_seleccion (tenant_id, requerimiento_id, fecha)
select tenant_id, id, daily_fecha from public.requerimientos where daily_fecha is not null and deleted_at is null;

-- Puente con el código anterior: marcar agrega el día; quitar (o mover) lo de hoy en adelante lo quita. No escribe días
-- pasados. Con el código nuevo la columna ya no cambia y el puente no hace nada.
create function public.daily_seleccion_puente() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  hoy date := (now() at time zone 'America/Guayaquil')::date;
begin
  if tg_op = 'UPDATE' then
    if new.daily_fecha is not distinct from old.daily_fecha then return null; end if;
    if old.daily_fecha >= hoy then
      delete from daily_seleccion where requerimiento_id = new.id and fecha = old.daily_fecha;
    end if;
  end if;
  if new.daily_fecha >= hoy and new.deleted_at is null and new.estado_operativo <> 'cancelado' then
    insert into daily_seleccion (tenant_id, requerimiento_id, fecha, elegida_por)
    values (new.tenant_id, new.id, new.daily_fecha, (select id from usuarios where id = auth.uid()))
    on conflict do nothing;
  end if;
  return null;
end $$;
create trigger trg_daily_seleccion_puente
  after insert or update of daily_fecha on public.requerimientos
  for each row execute function public.daily_seleccion_puente();

-- Una tarea cancelada o borrada sale de hoy y de los días que vienen. Los días pasados se conservan: son historia.
create function public.daily_seleccion_al_cancelar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.estado_operativo = 'cancelado' and old.estado_operativo is distinct from 'cancelado')
     or (new.deleted_at is not null and old.deleted_at is null) then
    delete from daily_seleccion
    where requerimiento_id = new.id and fecha >= (now() at time zone 'America/Guayaquil')::date;
  end if;
  return null;
end $$;
create trigger trg_daily_seleccion_al_cancelar
  after update of estado_operativo, deleted_at on public.requerimientos
  for each row execute function public.daily_seleccion_al_cancelar();

revoke all on function public.daily_seleccion_puente(), public.daily_seleccion_al_cancelar() from public, anon, authenticated;

alter table public.daily_seleccion enable row level security;
revoke all on public.daily_seleccion from anon, authenticated;
grant select, insert, delete on public.daily_seleccion to authenticated;
grant all on public.daily_seleccion to service_role;

create policy daily_seleccion_select on public.daily_seleccion for select to authenticated
  using (tenant_id = auth_tenant_id());

create policy daily_seleccion_insert on public.daily_seleccion for insert to authenticated
  with check (
    tenant_id = auth_tenant_id()
    and fecha >= (now() at time zone 'America/Guayaquil')::date
    and (elegida_por is null or elegida_por = (select auth.uid()))
    and exists (
      select 1 from public.requerimientos r
      where r.id = requerimiento_id and r.tenant_id = auth_tenant_id() and r.deleted_at is null
        and (auth_es_gestion() or (select auth.uid()) = any(r.owner_agencia))
    )
  );

create policy daily_seleccion_delete on public.daily_seleccion for delete to authenticated
  using (
    tenant_id = auth_tenant_id()
    and fecha >= (now() at time zone 'America/Guayaquil')::date
    and exists (
      select 1 from public.requerimientos r
      where r.id = requerimiento_id and r.tenant_id = auth_tenant_id()
        and (auth_es_gestion() or (select auth.uid()) = any(r.owner_agencia))
    )
  );

commit;

-- Control: debe dar 4 filas en true.
select 'RLS activa' as control, (select relrowsecurity from pg_class where oid = 'public.daily_seleccion'::regclass) as ok
union all select '3 políticas', (select count(*) = 3 from pg_policies where schemaname = 'public' and tablename = 'daily_seleccion')
union all select 'todo lo elegido quedó copiado', not exists (
  select 1 from public.requerimientos r
  where r.daily_fecha is not null and r.deleted_at is null and r.estado_operativo <> 'cancelado'
    and not exists (select 1 from public.daily_seleccion s where s.requerimiento_id = r.id and s.fecha = r.daily_fecha))
union all select 'visitantes sin permisos', not has_table_privilege('anon', 'public.daily_seleccion', 'select');
