-- Zone5 · mapa do percurso no feed da comunidade
-- Guarda o percurso (já sem os primeiros e últimos 300 m) de cada atividade partilhada.
alter table public.activities add column if not exists route jsonb;
