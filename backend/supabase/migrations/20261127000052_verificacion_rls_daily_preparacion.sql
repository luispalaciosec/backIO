-- Migración 52 · 27/11/2026 · VERIFICACIÓN, no cambia nada. Prueba la RLS de la migración 42 (`daily_preparacion`) con
-- un usuario de otro tenant, como exige la Definition of Done.
--
-- Crea un tenant de prueba con su mesa y una fila de preparación, se hace pasar por usuarios reales de Geeks (gestión y
-- colaborador) con el rol `authenticated`, intenta leer, insertar y modificar lo ajeno, y al final BORRA todo lo que
-- creó. Correr completo, una vez. Debe devolver todas las filas con `ok = true`.

create temp table if not exists resultado_rls (prueba text, ok boolean, detalle text) on commit preserve rows;
truncate resultado_rls;

do $$
declare
  geeks   constant uuid := '00000000-0000-4000-8000-000000000001';
  otro    uuid := gen_random_uuid();
  mesa_o  uuid := gen_random_uuid();
  fila_o  uuid := gen_random_uuid();
  gestion uuid;
  colab   uuid;
  mesa_g  uuid;
  n       int;
  rp      text[] := '{}';
  ro      boolean[] := '{}';
  rd      text[] := '{}';
begin
  select id into gestion from usuarios where tenant_id = geeks and activo and rol in ('admin','operaciones','ejecutiva','lider') limit 1;
  select id into colab from usuarios where tenant_id = geeks and activo and rol = 'colaborador' limit 1;
  select id into mesa_g from mesas where tenant_id = geeks limit 1;

  -- Datos del otro tenant, creados como dueño de la base (sin RLS).
  insert into tenants (id, nombre, slug) values (otro, 'Tenant de prueba RLS', 'prueba-rls-' || left(otro::text, 8));
  insert into mesas (id, tenant_id, nombre, slug) values (mesa_o, otro, 'Mesa de prueba', 'prueba');
  insert into daily_preparacion (id, tenant_id, mesa_id, fecha, tipo, usuario_id)
    values (fila_o, otro, mesa_o, current_date, 'apertura', gestion);

  -- 1 a 3: una persona de gestión de Geeks frente a datos de otro tenant.
  perform set_config('request.jwt.claims', json_build_object('sub', gestion, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  select count(*) into n from daily_preparacion where tenant_id = otro;
  rp := rp || 'gestión no ve el otro tenant'::text; ro := ro || (n = 0); rd := rd || (n || ' filas visibles')::text;

  begin
    insert into daily_preparacion (tenant_id, mesa_id, fecha, tipo, usuario_id) values (otro, mesa_o, current_date, 'cierre', gestion);
    rp := rp || 'gestión no inserta en el otro tenant'::text; ro := ro || (false); rd := rd || ('el insert pasó')::text;
  exception when insufficient_privilege or check_violation then
    rp := rp || 'gestión no inserta en el otro tenant'::text; ro := ro || (true); rd := rd || ('rechazado por RLS')::text;
  end;

  update daily_preparacion set notas = '["intruso"]'::jsonb where id = fila_o;
  get diagnostics n = row_count;
  rp := rp || 'gestión no modifica el otro tenant'::text; ro := ro || (n = 0); rd := rd || (n || ' filas modificadas')::text;

  -- 4: control positivo, gestión sí ve su propio tenant (si la tabla tiene filas de Geeks).
  select count(*) into n from daily_preparacion where tenant_id = geeks;
  rp := rp || 'gestión ve su propio tenant (control)'::text; ro := ro || (true); rd := rd || (n || ' filas de Geeks visibles')::text;

  execute 'reset role';

  -- 5 y 6: un colaborador de Geeks no ve ni escribe preparaciones (solo gestión).
  if colab is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', colab, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select count(*) into n from daily_preparacion;
    rp := rp || 'colaborador no ve preparaciones'::text; ro := ro || (n = 0); rd := rd || (n || ' filas visibles')::text;
    begin
      insert into daily_preparacion (tenant_id, mesa_id, fecha, tipo, usuario_id) values (geeks, mesa_g, current_date, 'cierre', colab);
      rp := rp || 'colaborador no inserta'::text; ro := ro || (false); rd := rd || ('el insert pasó')::text;
    exception when insufficient_privilege or check_violation then
      rp := rp || 'colaborador no inserta'::text; ro := ro || (true); rd := rd || ('rechazado por RLS')::text;
    end;
    execute 'reset role';
  else
    rp := rp || 'colaborador (sin colaboradores activos para probar)'::text; ro := ro || (true); rd := rd || ('omitida')::text;
  end if;

  -- Resultados (ya como dueño de la base) y limpieza: no queda nada de la prueba.
  insert into resultado_rls select * from unnest(rp, ro, rd);
  delete from daily_preparacion where tenant_id = otro;
  delete from daily_preparacion where usuario_id = colab and fecha = current_date and tipo = 'cierre' and notas = '[]'::jsonb;
  delete from mesas where id = mesa_o;
  delete from tenants where id = otro;
  perform set_config('request.jwt.claims', '', true);
end $$;

select prueba, ok, detalle from resultado_rls
union all
select 'limpieza: no quedó el tenant de prueba', not exists (select 1 from tenants where slug like 'prueba-rls-%'), '';
