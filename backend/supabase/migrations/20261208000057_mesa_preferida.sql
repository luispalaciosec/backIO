-- Migración 57 · 08/12/2026 · mesa preferida de cada persona (barra única de mesa y período, aprobada por Luis).
-- La mesa que alguien elige en una pantalla queda en su perfil y las demás pantallas abren en esa mesa, también en el
-- celular. Null = toda la agencia (o lo que cada pantalla muestre por defecto). No cambia políticas RLS: cada persona ya
-- puede actualizar su propia fila (usuarios_update_self) y esta columna no está entre las protegidas.
-- Correr completo, una vez.

alter table public.usuarios add column if not exists mesa_preferida uuid references public.mesas(id) on delete set null;

-- Control: debe dar 1 fila en true.
select exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'usuarios' and column_name = 'mesa_preferida'
) as columna_mesa_preferida;
