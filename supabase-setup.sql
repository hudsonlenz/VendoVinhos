-- Estrutura do VendoVinhos: tabelas, regras de acesso, fotos e tempo real.
-- Rodar uma vez, em um projeto novo do Supabase.

create table public.wines (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  vintage text,
  category text not null default 'Malbec',
  description text,
  price numeric not null,
  image_url text,
  stock integer not null default 1,
  sold_out boolean,
  sort_order integer default 0,
  created_at timestamptz default now(),
  image_urls text[] default '{}'::text[],
  hidden boolean not null default false
);

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  wine_id uuid references public.wines(id) on delete cascade,
  wine_name text,
  sold_by text not null,
  sold_at timestamptz default now()
);

alter table public.wines enable row level security;
alter table public.sales enable row level security;

grant select on public.wines to anon;
grant select, insert, update on public.wines to authenticated;
grant select, insert on public.sales to authenticated;
grant all on public.wines, public.sales to service_role;

create policy "catalogo publico - leitura anonimos" on public.wines for select to anon using (stock > 0 and hidden = false);
create policy "catalogo completo - equipe" on public.wines for select to authenticated using (true);
create policy "staff pode cadastrar vinhos" on public.wines for insert to authenticated with check (true);
create policy "staff pode atualizar estoque" on public.wines for update to authenticated using (true) with check (true);
create policy "staff le o log de vendas" on public.sales for select to authenticated using (true);
create policy "staff registra vendas" on public.sales for insert to authenticated with check (true);

insert into storage.buckets (id, name, public) values ('wine-photos', 'wine-photos', true);
create policy "fotos - leitura publica" on storage.objects for select to public using (bucket_id = 'wine-photos');
create policy "fotos - staff pode enviar" on storage.objects for insert to authenticated with check (bucket_id = 'wine-photos');
create policy "fotos - staff pode atualizar" on storage.objects for update to authenticated using (bucket_id = 'wine-photos');
create policy "fotos - staff pode apagar" on storage.objects for delete to authenticated using (bucket_id = 'wine-photos');

-- Estoque atualizado ao vivo entre a equipe
alter publication supabase_realtime add table public.wines;
