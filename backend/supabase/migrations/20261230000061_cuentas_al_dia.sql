-- Migración 61 · 30/12/2026 · Cuentas al día: mapa del cliente, facturas y cobro vigilado. ZONA DE REVISIÓN (RLS).
--
-- Quién decide, aprueba, recibe la factura y paga en cada cliente, sus reemplazos, las reglas de cobro y el recorrido de cada
-- factura hasta que se paga. Diseño: docs/superpowers/specs/2026-12-30-cuentas-al-dia-design.md
--
-- RLS: todo lo leen los roles de gestión del tenant, menos dos tablas:
--   · facturas_montos: solo gerencia, admin y la ejecutiva de esa cuenta.
--   · facturas_enlaces: nadie con su sesión (guarda la huella del enlace que se manda al cliente).
-- NADIE escribe con su sesión: solo el servidor, después de validar a la persona. Un colaborador no ve nada.
-- Correr completo, una vez, DESPUÉS de la 60 y ANTES de desplegar el código.

begin;

-- 1. Personas del cliente. Quien se va no se borra: queda con su fecha de salida.
create table public.cuenta_contactos (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id),
  cliente_id  uuid not null references public.clientes(id),
  nombre      text not null check (length(nombre) between 1 and 120),
  cargo       text check (length(cargo) <= 120),
  correo      text check (length(correo) <= 200),
  telefono    text check (length(telefono) <= 40),
  salio_el    date,
  created_by  uuid references public.usuarios(id),
  updated_by  uuid references public.usuarios(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index cuenta_contactos_cliente on public.cuenta_contactos (tenant_id, cliente_id);

-- 2. Quién paga: razones sociales del cliente, cada una con sus reglas de cobro.
create table public.cuenta_pagadores (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id),
  cliente_id         uuid not null references public.clientes(id),
  nombre             text not null check (length(nombre) between 1 and 160),
  ruc                text check (ruc ~ '^[0-9A-Za-z.-]{5,20}$'),
  dia_tope           smallint check (dia_tope between 1 and 31),
  plazo_dias         smallint check (plazo_dias between 0 and 365),
  plazo_desde        text not null default 'emision' check (plazo_desde in ('emision', 'recepcion', 'tope')),
  entrega_retencion  boolean not null default true,
  factura_mensual    boolean not null default false,
  -- Primer mes que se factura: si se activa después de la fecha tope, el siguiente.
  mensual_desde      date check (extract(day from mensual_desde) = 1),
  -- La que se crea sola con el nombre del cliente. Una por cliente, aunque dos personas guarden a la vez.
  principal          boolean not null default false,
  activo             boolean not null default true,
  created_by         uuid references public.usuarios(id),
  updated_by         uuid references public.usuarios(id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index cuenta_pagadores_cliente on public.cuenta_pagadores (tenant_id, cliente_id);
create unique index cuenta_pagadores_principal_unica on public.cuenta_pagadores (tenant_id, cliente_id) where principal;

-- 3. Papeles. Decide y Aprueba son del cliente; Recibe y Paga, de cada razón social.
create table public.cuenta_papeles (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id),
  cliente_id    uuid not null references public.clientes(id),
  pagador_id    uuid references public.cuenta_pagadores(id),
  papel         text not null check (papel in ('decide', 'aprueba', 'recibe', 'paga')),
  contacto_id   uuid references public.cuenta_contactos(id),
  reemplazo_id  uuid references public.cuenta_contactos(id),
  updated_by    uuid references public.usuarios(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique nulls not distinct (tenant_id, cliente_id, pagador_id, papel),
  check ((papel in ('decide', 'aprueba')) = (pagador_id is null)),
  check (contacto_id is distinct from reemplazo_id or contacto_id is null)
);

-- 4. Última vez que la ejecutiva confirmó que el mapa sigue igual.
create table public.cuenta_mapa (
  cliente_id      uuid primary key references public.clientes(id),
  tenant_id       uuid not null references public.tenants(id),
  confirmado_at   timestamptz not null default now(),
  confirmado_por  uuid references public.usuarios(id)
);

-- 5. Cómo se cobra cada proyecto. Aparte de `proyectos`, que la leen colaboradores y agentes.
create table public.proyectos_cobro (
  proyecto_id           uuid primary key references public.proyectos(id) on delete cascade,
  tenant_id             uuid not null references public.tenants(id),
  modo                  text not null check (modo in ('fee', 'aparte', 'sin_cobro')),
  motivo                text check (length(motivo) <= 300),
  proforma_numero       text check (length(proforma_numero) <= 60),
  proforma_aprobada_el  date,
  updated_by            uuid references public.usuarios(id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (modo <> 'sin_cobro' or length(trim(coalesce(motivo, ''))) > 0)
);

-- 6. Facturas y su recorrido. El estado sale de las fechas: por facturar, enviada, recibida, pagada.
create table public.facturas (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id),
  cliente_id          uuid not null references public.clientes(id),
  pagador_id          uuid not null references public.cuenta_pagadores(id),
  proyecto_id         uuid references public.proyectos(id) on delete set null,
  periodo             date check (extract(day from periodo) = 1),
  concepto            text not null check (length(concepto) between 1 and 200),
  numero              text check (length(numero) <= 60),
  emitida_el          date,
  enviada_el          date,
  enviada_a           uuid references public.cuenta_contactos(id),
  recibida_el         date,
  recibida_medio      text check (recibida_medio in ('correo_backio', 'llamada', 'whatsapp', 'correo', 'retencion', 'otro')),
  recibida_confirmo   text check (length(recibida_confirmo) <= 160),
  pagada_el           date,
  no_corresponde_at   timestamptz,
  rebotado_at         timestamptz,
  anulada_at          timestamptz,
  anulada_motivo      text check (length(anulada_motivo) <= 300),
  created_by          uuid references public.usuarios(id),
  updated_by          uuid references public.usuarios(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (enviada_el is null or (numero is not null and emitida_el is not null)),
  check (recibida_el is null or enviada_el is not null),
  check ((recibida_el is null) = (recibida_medio is null)),
  check (pagada_el is null or enviada_el is not null)
);
create index facturas_cliente on public.facturas (tenant_id, cliente_id);
-- Una sola factura mensual por razón social y mes, aunque la tarea diaria corra dos veces.
create unique index facturas_mensual_unica on public.facturas (tenant_id, pagador_id, periodo)
  where periodo is not null and proyecto_id is null and anulada_at is null;

-- 7. Monto, aparte: lo ve menos gente que la factura.
create table public.facturas_montos (
  factura_id  uuid primary key references public.facturas(id) on delete cascade,
  tenant_id   uuid not null references public.tenants(id),
  monto       numeric(12, 2) not null check (monto >= 0),
  updated_by  uuid references public.usuarios(id),
  updated_at  timestamptz not null default now()
);

-- 8. Enlaces de confirmación enviados al cliente. Solo se guarda la huella: con la base no se puede armar el enlace.
create table public.facturas_enlaces (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id),
  factura_id   uuid not null references public.facturas(id) on delete cascade,
  contacto_id  uuid references public.cuenta_contactos(id),
  token_hash   text not null unique,
  correo_id    text,
  enviado_por  uuid references public.usuarios(id),
  enviado_at   timestamptz not null default now(),
  expira_at    timestamptz not null,
  usado_at     timestamptz,
  respuesta    text check (respuesta in ('recibida', 'no_corresponde'))
);
create index facturas_enlaces_factura on public.facturas_enlaces (factura_id);
create index facturas_enlaces_correo on public.facturas_enlaces (correo_id) where correo_id is not null;

-- 9. Lo que se sabe de cada alerta: hasta qué nivel se avisó, la nota y hasta cuándo se pospuso. La alerta en sí se calcula.
create table public.cuenta_alertas (
  tenant_id       uuid not null references public.tenants(id),
  clave           text not null check (length(clave) <= 200),
  cliente_id      uuid not null references public.clientes(id),
  nivel_avisado   smallint not null default 0,
  avisado_at      timestamptz,
  -- Aviso en curso: aparta la alerta unos minutos. Si el servidor se cae a la mitad, se libera sola.
  reservado_at    timestamptz,
  -- Si el aviso falló para alguien: a quién sí le llegó («nivel:usuario»), para no repetírselo.
  avisados        text[] not null default '{}',
  nota            text check (length(nota) <= 500),
  pospuesta_hasta date,
  -- Nivel que tenía al ponerla en espera: si sube, avisa igual.
  pospuesta_nivel smallint,
  anotado_por     uuid references public.usuarios(id),
  updated_at      timestamptz not null default now(),
  primary key (tenant_id, clave)
);

-- ¿Es la ejecutiva de esta cuenta? La cuenta es la empresa dueña con sus fees. Si la dueña no tiene ejecutiva, valen las de sus
-- fees activos (o las de todos, si ya ninguno está activo y queda por cobrar).
create function public.auth_es_ejecutiva_de(p_cliente uuid) returns boolean
language sql stable security definer set search_path = public as $$
  with yo as (
    select id, tenant_id from usuarios where id = auth.uid() and activo and rol <> 'colaborador'
  ), duena as (
    select d.id, d.tenant_id, d.ejecutiva_id
    from clientes c
    join yo on yo.tenant_id = c.tenant_id
    join clientes d on d.id = coalesce(c.empresa_id, c.id) and d.tenant_id = c.tenant_id
    where c.id = p_cliente
  ), fees as (
    select h.ejecutiva_id, h.activo
    from clientes h join duena d on h.empresa_id = d.id and h.tenant_id = d.tenant_id
    where h.deleted_at is null and not h.es_prueba
  )
  select exists (
    select 1 from yo, duena d
    where d.ejecutiva_id = yo.id
       or (d.ejecutiva_id is null
           and exists (select 1 from fees h where h.ejecutiva_id = yo.id
                         and (h.activo or not exists (select 1 from fees k where k.activo))))
  )
$$;
revoke all on function public.auth_es_ejecutiva_de(uuid) from public, anon;
grant execute on function public.auth_es_ejecutiva_de(uuid) to authenticated;

do $$
declare t text;
begin
  foreach t in array array['cuenta_contactos', 'cuenta_pagadores', 'cuenta_papeles', 'cuenta_mapa', 'proyectos_cobro',
                           'facturas', 'facturas_montos', 'facturas_enlaces', 'cuenta_alertas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  -- Lectura para gestión.
  foreach t in array array['cuenta_contactos', 'cuenta_pagadores', 'cuenta_papeles', 'cuenta_mapa', 'proyectos_cobro',
                           'facturas', 'cuenta_alertas'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (tenant_id = auth_tenant_id() and auth_es_gestion())',
                   t || '_select', t);
  end loop;
  foreach t in array array['cuenta_contactos', 'cuenta_pagadores', 'cuenta_papeles', 'proyectos_cobro', 'facturas', 'facturas_montos'] loop
    execute format('create trigger %I before update on public.%I for each row execute function set_updated_at()',
                   'trg_' || t || '_updated_at', t);
  end loop;
end $$;

grant select on public.facturas_montos to authenticated;
create policy facturas_montos_select on public.facturas_montos for select to authenticated
  using (
    tenant_id = auth_tenant_id()
    and (
      auth_es_gerencia_o_admin()
      or exists (select 1 from public.facturas f where f.id = factura_id and f.tenant_id = auth_tenant_id()
                   and auth_es_ejecutiva_de(f.cliente_id))
    )
  );

commit;

notify pgrst, 'reload schema';

-- Control: debe dar 7 filas en true.
with t(n) as (values ('cuenta_contactos'), ('cuenta_pagadores'), ('cuenta_papeles'), ('cuenta_mapa'), ('proyectos_cobro'),
                     ('facturas'), ('facturas_montos'), ('facturas_enlaces'), ('cuenta_alertas'))
select 'RLS activa en las 9 tablas' as control, (select count(*) = 9 from t join pg_class c on c.oid = ('public.' || t.n)::regclass where c.relrowsecurity) as ok
union all select '8 políticas, todas de lectura', (select count(*) = 8 and bool_and(p.cmd = 'SELECT') from pg_policies p join t on t.n = p.tablename where p.schemaname = 'public')
union all select 'visitantes sin permisos', (select not bool_or(has_table_privilege('anon', 'public.' || n, 'select, insert, update, delete')) from t)
union all select 'el equipo no puede escribir', (select not bool_or(has_table_privilege('authenticated', 'public.' || n, 'insert, update, delete')) from t)
union all select 'nadie lee los enlaces', not has_table_privilege('authenticated', 'public.facturas_enlaces', 'select')
union all select 'factura mensual sin duplicados', exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'facturas_mensual_unica')
union all select 'una razón social principal por cliente', exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'cuenta_pagadores_principal_unica');
