-- Migración 60 · 26/12/2026 · RUC de los clientes que manda PrometIO. ZONA DE REVISIÓN (RLS).
--
-- Va en una tabla aparte y no en `clientes`: esa la lee todo el equipo y muchas consultas traen todas sus columnas, así
-- que un RUC guardado ahí llegaría a colaboradores y agentes.
--
-- RLS: lo leen los roles de gestión del tenant. Nadie lo escribe con su sesión: solo el servidor, con el webhook de PrometIO.
--
-- Datos: los borradores de cotización ya traían el RUC dentro de `payload`. Se pasa a la tabla el más reciente de cada
-- cliente y se quita de los borradores. El resto se completa cuando PrometIO reenvíe la empresa.
-- Correr completo, una vez, DESPUÉS de la 59.

begin;

create table public.clientes_datos_fiscales (
  cliente_id uuid primary key references public.clientes(id) on delete cascade,
  tenant_id  uuid not null references public.tenants(id),
  ruc        text not null check (ruc ~ '^[0-9A-Za-z.-]{5,20}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index clientes_datos_fiscales_tenant on public.clientes_datos_fiscales (tenant_id);
create trigger trg_clientes_datos_fiscales_updated_at
  before update on public.clientes_datos_fiscales for each row execute function set_updated_at();

alter table public.clientes_datos_fiscales enable row level security;
revoke all on public.clientes_datos_fiscales from anon, authenticated;
grant select on public.clientes_datos_fiscales to authenticated;
grant all on public.clientes_datos_fiscales to service_role;

create policy clientes_datos_fiscales_select on public.clientes_datos_fiscales for select to authenticated
  using (tenant_id = auth_tenant_id() and auth_es_gestion());

insert into public.clientes_datos_fiscales (cliente_id, tenant_id, ruc)
select distinct on (x.cliente_id) x.cliente_id, x.tenant_id, x.ruc
from (
  select c.id as cliente_id, c.tenant_id, b.created_at,
         regexp_replace(b.payload #>> '{empresa,ruc}', '\s', '', 'g') as ruc
  from public.proyecto_borradores b
  join public.clientes c on c.id = b.cliente_id and c.tenant_id = b.tenant_id
) x
where x.ruc ~ '^[0-9A-Za-z.-]{5,20}$'
order by x.cliente_id, x.created_at desc;

update public.proyecto_borradores set payload = payload #- '{empresa,ruc}'
where payload #> '{empresa,ruc}' is not null;

commit;

notify pgrst, 'reload schema';

-- Control: debe dar 5 filas en true.
select 'RLS activa' as control, (select relrowsecurity from pg_class where oid = 'public.clientes_datos_fiscales'::regclass) as ok
union all select '1 política, solo de lectura', (select count(*) = 1 and bool_and(cmd = 'SELECT') from pg_policies where schemaname = 'public' and tablename = 'clientes_datos_fiscales')
union all select 'visitantes sin permisos', not has_table_privilege('anon', 'public.clientes_datos_fiscales', 'select')
union all select 'el equipo no puede escribir', not has_table_privilege('authenticated', 'public.clientes_datos_fiscales', 'insert, update, delete')
union all select 'borradores sin RUC', not exists (select 1 from public.proyecto_borradores where payload #> '{empresa,ruc}' is not null);
