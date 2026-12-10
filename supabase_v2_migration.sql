-- THE WEREWOLF LOBBY V2 — migration
-- Jalankan SETELAH schema V1 yang sudah dipakai aplikasi saat ini.
-- Jalankan seluruh script ini di Supabase Dashboard > SQL Editor.

-- 1) Izinkan status ended.
alter table public.werewolf_games drop constraint if exists werewolf_games_status_check;
alter table public.werewolf_games add constraint werewolf_games_status_check
  check (status in ('waiting','started','ended'));

-- 2) Catatan malam. Tidak ada akses tabel langsung dari anon/authenticated.
create table if not exists public.werewolf_night_notes (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.werewolf_games(id) on delete cascade,
  night_number integer not null check (night_number between 1 and 999),
  notes text not null default '',
  updated_at timestamptz not null default now(),
  unique(game_id, night_number)
);
alter table public.werewolf_night_notes enable row level security;
revoke all on public.werewolf_night_notes from anon, authenticated;

-- 3) Ganti lobby getter: role assignment hanya dikembalikan jika moderator token valid.
create or replace function public.get_werewolf_lobby(p_game_code text, p_moderator_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_game public.werewolf_games%rowtype; v_players jsonb;
begin
  select * into v_game from public.werewolf_games where game_code=upper(trim(p_game_code));
  if not found or v_game.moderator_token_hash <> encode(digest(coalesce(p_moderator_token,''),'sha256'),'hex') then
    raise exception 'Akses moderator tidak valid.';
  end if;
  select coalesce(jsonb_agg(
    case when v_game.status='started'
      then jsonb_build_object('name',player_name,'role',assigned_role)
      else jsonb_build_object('name',player_name)
    end order by joined_at
  ),'[]'::jsonb)
  into v_players from public.werewolf_players where game_id=v_game.id;
  return jsonb_build_object('status',v_game.status,'player_count',v_game.player_count,'players',v_players);
end; $$;

-- 4) Helper internal untuk mengacak ulang assignment role.
create or replace function public._assign_werewolf_roles(p_game_id uuid, p_roles jsonb)
returns void language plpgsql security definer set search_path=public,extensions as $$
declare v_player_ids uuid[]; v_roles jsonb[]; v_count integer; i integer;
begin
  select array_agg(id order by random()) into v_player_ids
  from public.werewolf_players where game_id=p_game_id;

  select array_agg(value order by random()) into v_roles
  from jsonb_array_elements(p_roles);

  v_count := coalesce(array_length(v_player_ids,1),0);
  if v_count=0 or v_count<>coalesce(array_length(v_roles,1),0) then
    raise exception 'Jumlah pemain dan role tidak sesuai.';
  end if;

  for i in 1..v_count loop
    update public.werewolf_players
    set assigned_role=v_roles[i]
    where id=v_player_ids[i];
  end loop;
end; $$;
revoke all on function public._assign_werewolf_roles(uuid,jsonb) from public,anon,authenticated;

-- 5) Start: randomisasi independen dari urutan join maupun urutan input role.
create or replace function public.start_werewolf_game(p_game_code text, p_moderator_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_game public.werewolf_games%rowtype;
begin
  select * into v_game from public.werewolf_games
  where game_code=upper(trim(p_game_code)) for update;
  if not found or v_game.moderator_token_hash <> encode(digest(coalesce(p_moderator_token,''),'sha256'),'hex') then
    raise exception 'Akses moderator tidak valid.';
  end if;
  if v_game.status <> 'waiting' then raise exception 'Game tidak berada dalam status waiting.'; end if;
  if (select count(*) from public.werewolf_players where game_id=v_game.id) <> v_game.player_count then
    raise exception 'Jumlah pemain belum terpenuhi.';
  end if;
  if jsonb_array_length(v_game.roles) <> v_game.player_count then raise exception 'Konfigurasi role tidak valid.'; end if;
  perform public._assign_werewolf_roles(v_game.id,v_game.roles);
  update public.werewolf_games set status='started' where id=v_game.id;
  return jsonb_build_object('status','started');
end; $$;

-- 6) Reset: pemain dan token tetap, assignment baru, notes malam dibersihkan.
create or replace function public.reset_werewolf_game(p_game_code text, p_moderator_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_game public.werewolf_games%rowtype;
begin
  select * into v_game from public.werewolf_games
  where game_code=upper(trim(p_game_code)) for update;
  if not found or v_game.moderator_token_hash <> encode(digest(coalesce(p_moderator_token,''),'sha256'),'hex') then
    raise exception 'Akses moderator tidak valid.';
  end if;
  if v_game.status='ended' then raise exception 'Session sudah diakhiri dan tidak bisa di-reset.'; end if;
  if (select count(*) from public.werewolf_players where game_id=v_game.id) <> v_game.player_count then
    raise exception 'Jumlah pemain tidak lengkap.';
  end if;
  perform public._assign_werewolf_roles(v_game.id,v_game.roles);
  delete from public.werewolf_night_notes where game_id=v_game.id;
  update public.werewolf_games set status='started' where id=v_game.id;
  return jsonb_build_object('status','started','reset',true);
end; $$;

-- 7) End session: terminal; role getter tidak lagi mengembalikan role.
create or replace function public.end_werewolf_game(p_game_code text, p_moderator_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_game public.werewolf_games%rowtype;
begin
  select * into v_game from public.werewolf_games
  where game_code=upper(trim(p_game_code)) for update;
  if not found or v_game.moderator_token_hash <> encode(digest(coalesce(p_moderator_token,''),'sha256'),'hex') then
    raise exception 'Akses moderator tidak valid.';
  end if;
  update public.werewolf_games set status='ended' where id=v_game.id;
  return jsonb_build_object('status','ended');
end; $$;

-- 8) Role pemain: token hanya bisa membaca role miliknya sendiri.
create or replace function public.get_my_werewolf_role(p_game_code text, p_player_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_game public.werewolf_games%rowtype; v_role jsonb;
begin
  select * into v_game from public.werewolf_games where game_code=upper(trim(p_game_code));
  if not found then raise exception 'Game tidak ditemukan.'; end if;
  select assigned_role into v_role from public.werewolf_players
  where game_id=v_game.id and player_token_hash=encode(digest(coalesce(p_player_token,''),'sha256'),'hex');
  if not found then raise exception 'Token pemain tidak valid.'; end if;
  if v_game.status='ended' then return jsonb_build_object('status','ended'); end if;
  if v_game.status<>'started' then return jsonb_build_object('status','waiting'); end if;
  return jsonb_build_object('status','started','role',v_role);
end; $$;

-- 9) Ambil/simpan notes: hanya moderator dengan token valid.
create or replace function public.get_werewolf_night_note(p_game_code text,p_moderator_token text,p_night_number integer)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_game public.werewolf_games%rowtype; v_notes text;
begin
  select * into v_game from public.werewolf_games where game_code=upper(trim(p_game_code));
  if not found or v_game.moderator_token_hash <> encode(digest(coalesce(p_moderator_token,''),'sha256'),'hex') then
    raise exception 'Akses moderator tidak valid.';
  end if;
  if p_night_number<1 or p_night_number>999 then raise exception 'Nomor malam tidak valid.'; end if;
  select notes into v_notes from public.werewolf_night_notes
  where game_id=v_game.id and night_number=p_night_number;
  return jsonb_build_object('night_number',p_night_number,'notes',coalesce(v_notes,''));
end; $$;

create or replace function public.save_werewolf_night_note(p_game_code text,p_moderator_token text,p_night_number integer,p_notes text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_game public.werewolf_games%rowtype;
begin
  select * into v_game from public.werewolf_games where game_code=upper(trim(p_game_code)) for update;
  if not found or v_game.moderator_token_hash <> encode(digest(coalesce(p_moderator_token,''),'sha256'),'hex') then
    raise exception 'Akses moderator tidak valid.';
  end if;
  if v_game.status<>'started' then raise exception 'Catatan hanya dapat diubah saat game berjalan.'; end if;
  if p_night_number<1 or p_night_number>999 then raise exception 'Nomor malam tidak valid.'; end if;
  if length(coalesce(p_notes,''))>50000 then raise exception 'Catatan terlalu panjang (maksimal 50.000 karakter).'; end if;
  insert into public.werewolf_night_notes(game_id,night_number,notes,updated_at)
  values(v_game.id,p_night_number,coalesce(p_notes,''),now())
  on conflict(game_id,night_number) do update set notes=excluded.notes,updated_at=now();
  return jsonb_build_object('saved',true);
end; $$;

-- 10) Hak eksekusi RPC.
revoke all on function public.get_werewolf_lobby(text,text) from public;
revoke all on function public.start_werewolf_game(text,text) from public;
revoke all on function public.reset_werewolf_game(text,text) from public;
revoke all on function public.end_werewolf_game(text,text) from public;
revoke all on function public.get_my_werewolf_role(text,text) from public;
revoke all on function public.get_werewolf_night_note(text,text,integer) from public;
revoke all on function public.save_werewolf_night_note(text,text,integer,text) from public;

grant execute on function public.get_werewolf_lobby(text,text) to anon,authenticated;
grant execute on function public.start_werewolf_game(text,text) to anon,authenticated;
grant execute on function public.reset_werewolf_game(text,text) to anon,authenticated;
grant execute on function public.end_werewolf_game(text,text) to anon,authenticated;
grant execute on function public.get_my_werewolf_role(text,text) to anon,authenticated;
grant execute on function public.get_werewolf_night_note(text,text,integer) to anon,authenticated;
grant execute on function public.save_werewolf_night_note(text,text,integer,text) to anon,authenticated;
