-- Migración 62 · 31/12/2026 · Novedades para el cliente. ZONA DE REVISIÓN (RLS).
--
-- Cada semana BackIO propone las novedades de una empresa, su ejecutiva las aprueba y el cliente las recibe por correo y las ve
-- en su página. Diseño: docs/superpowers/specs/2026-12-31-vista-cliente-design.md
--
-- Aquí viven las frases que una persona aprobó. No tocan `requerimientos`: `visible_cliente` y `etiqueta_cliente` siguen igual.
--
-- RLS: leen los roles de gestión del tenant, menos novedades_enlaces, que nadie lee con su sesión (guarda la huella del enlace
-- personal). NADIE escribe con su sesión: solo el servidor, después de validar a la persona. Un colaborador no ve nada.
-- Correr completo, una vez, DESPUÉS de la 61 y ANTES de desplegar el código.

begin;

-- 1. Quién recibe novedades. Nadie, hasta que la ejecutiva lo marque.
alter table public.cuenta_contactos
  add column recibe_novedades  boolean not null default false,
  -- La persona pidió no recibirlas. Solo se quita si el equipo la vuelve a marcar.
  add column novedades_baja_at timestamptz;

-- 2. Qué empresas las tienen activas. Sin fila = apagado.
create table public.novedades_cuenta (
  cliente_id  uuid primary key references public.clientes(id),
  tenant_id   uuid not null references public.tenants(id),
  activa      boolean not null default false,
  frecuencia  text not null default 'semanal' check (frecuencia in ('semanal', 'quincenal')),
  updated_by  uuid references public.usuarios(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 3. Las novedades de una semana. `periodo` es el lunes.
create table public.novedades (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id),
  cliente_id      uuid not null references public.clientes(id),
  periodo         date not null check (extract(isodow from periodo) = 1),
  estado          text not null default 'borrador' check (estado in ('borrador', 'enviada', 'omitida')),
  asunto          text not null default '' check (length(asunto) <= 120),
  nota            text not null default '' check (length(nota) <= 600),
  -- false: la IA no respondió y el texto lo escribe la ejecutiva.
  redactada       boolean not null default true,
  motivo_omision  text check (length(motivo_omision) <= 200),
  -- Exactamente lo que se envió.
  contenido       jsonb,
  -- A quiénes se aprobó enviarlo. Se guarda en el mismo paso que la aprobación: si anotar los envíos falla, se sabe quién falta.
  destinatarios   uuid[] not null default '{}',
  cerrada_por     uuid references public.usuarios(id),
  cerrada_at      timestamptz,
  created_by      uuid references public.usuarios(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, cliente_id, periodo),
  check ((estado = 'borrador') = (cerrada_at is null)),
  check (estado <> 'enviada' or (contenido is not null and cerrada_por is not null and cardinality(destinatarios) > 0)),
  check (estado <> 'omitida' or motivo_omision is not null)
);

-- 4. Sus líneas: la frase para el cliente y las tareas que cubre. El título interno no se copia aquí.
create table public.novedades_lineas (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id),
  novedad_id         uuid not null references public.novedades(id) on delete cascade,
  proyecto_id        uuid not null references public.proyectos(id),
  seccion            text not null check (seccion in ('entregamos', 'estamos', 'necesitamos')),
  requerimiento_ids  uuid[] not null check (cardinality(requerimiento_ids) between 1 and 60),
  frase              text not null default '' check (length(frase) <= 160),
  -- Entrega prevista, día en que se terminó o desde cuándo se espera al cliente, según la sección.
  fecha              date,
  incluida           boolean not null default false,
  -- Por qué conviene mirarla dos veces.
  revisar            text check (length(revisar) <= 200),
  orden              smallint not null default 0,
  updated_at         timestamptz not null default now(),
  check (not incluida or length(btrim(frase)) > 0)
);
create index novedades_lineas_novedad on public.novedades_lineas (novedad_id);

-- 5. A quién se le envió y si le llegó.
create table public.novedades_envios (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id),
  novedad_id   uuid not null references public.novedades(id) on delete cascade,
  contacto_id  uuid not null references public.cuenta_contactos(id),
  estado       text not null default 'enviando' check (estado in ('enviando', 'enviado', 'fallo', 'rebotado')),
  correo_id    text,
  -- Cuándo se tomó para enviar: si el servidor se cae a la mitad, se puede reintentar.
  tomado_at    timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (novedad_id, contacto_id)
);
create index novedades_envios_correo on public.novedades_envios (correo_id) where correo_id is not null;

-- 6. Enlace personal a la página de la empresa. Solo la huella: con la base no se puede armar el enlace.
create table public.novedades_enlaces (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id),
  cliente_id   uuid not null references public.clientes(id),
  contacto_id  uuid not null references public.cuenta_contactos(id),
  token_hash   text not null unique,
  expira_at    timestamptz not null,
  visto_at     timestamptz,
  created_by   uuid references public.usuarios(id),
  created_at   timestamptz not null default now()
);
create index novedades_enlaces_contacto on public.novedades_enlaces (contacto_id);

-- Una línea solo cambia mientras sus novedades estén en borrador: lo aprobado no se toca. Cada cambio mueve también la hora de
-- las novedades, y así quien aprueba sabe si algo cambió después de que lo leyó.
create function public.novedades_lineas_en_borrador() returns trigger
language plpgsql set search_path = public as $$
begin
  update novedades set updated_at = clock_timestamp() where id = new.novedad_id and estado = 'borrador';
  if not found then
    raise exception 'Estas novedades ya se cerraron' using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke all on function public.novedades_lineas_en_borrador() from public, anon, authenticated;
create trigger trg_novedades_lineas_en_borrador before insert or update on public.novedades_lineas
  for each row execute function public.novedades_lineas_en_borrador();

-- Lo enviado u omitido queda como está: ni se cambia ni se borra.
create function public.novedades_cerradas() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.estado <> 'borrador' then
    raise exception 'Estas novedades ya se cerraron' using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.novedades_cerradas() from public, anon, authenticated;
create trigger trg_novedades_cerradas before update or delete on public.novedades
  for each row execute function public.novedades_cerradas();

do $$
declare t text;
begin
  foreach t in array array['novedades_cuenta', 'novedades', 'novedades_lineas', 'novedades_envios', 'novedades_enlaces'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array array['novedades_cuenta', 'novedades', 'novedades_lineas', 'novedades_envios'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (tenant_id = auth_tenant_id() and auth_es_gestion())',
                   t || '_select', t);
    execute format('create trigger %I before update on public.%I for each row execute function set_updated_at()',
                   'trg_' || t || '_updated_at', t);
  end loop;
end $$;

-- 7. Logos de los clientes. El espacio es público para leer (el correo y la página los muestran); sin políticas de escritura,
-- solo el servidor sube. SVG no: puede llevar código y los correos no lo muestran.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 1048576, array['image/png', 'image/jpeg', 'image/webp']);

commit;

notify pgrst, 'reload schema';

-- Control: debe dar 8 filas en true.
with t(n) as (values ('novedades_cuenta'), ('novedades'), ('novedades_lineas'), ('novedades_envios'), ('novedades_enlaces'))
select 'RLS activa en las 5 tablas' as control, (select count(*) = 5 from t join pg_class c on c.oid = ('public.' || t.n)::regclass where c.relrowsecurity) as ok
union all select '4 políticas, todas de lectura', (select count(*) = 4 and bool_and(p.cmd = 'SELECT') from pg_policies p join t on t.n = p.tablename where p.schemaname = 'public')
union all select 'visitantes sin permisos', (select not bool_or(has_table_privilege('anon', 'public.' || n, 'select, insert, update, delete')) from t)
union all select 'el equipo no puede escribir', (select not bool_or(has_table_privilege('authenticated', 'public.' || n, 'insert, update, delete')) from t)
union all select 'nadie lee los enlaces', not has_table_privilege('authenticated', 'public.novedades_enlaces', 'select')
union all select 'nadie recibe novedades todavía', not exists (select 1 from public.cuenta_contactos where recibe_novedades)
union all select 'lo aprobado no se puede cambiar', (select count(*) = 2 from pg_trigger where tgname in ('trg_novedades_lineas_en_borrador', 'trg_novedades_cerradas') and tgenabled = 'O')
union all select 'espacio de logos sin SVG', exists (select 1 from storage.buckets where id = 'logos' and public and not ('image/svg+xml' = any (allowed_mime_types)));
