import Database from 'better-sqlite3'

// catalog.db：可以重掃重建（書目、配對、粗對齊）
// user.db：不能重建（進度、畫線備註、手動配對、顯示設定）
export function openDbs(dir: string) {
  const catalog = new Database(`${dir}/catalog.db`)
  const user = new Database(`${dir}/user.db`)
  for (const db of [catalog, user]) {
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
  }
  catalog.exec(`
    create table if not exists files (
      path text primary key, size integer, mtime integer, hash text
    );
    create table if not exists versions (
      id text primary key,          -- 指紋（SHA-256 前 16 碼）
      kind text not null,           -- epub | md | audio
      path text not null,
      source text, sourceLabel text, category text,
      title text, author text, lang text, identifier text,
      cover text, added integer,
      meta text                     -- JSON：spine、音檔資訊、雙語等
    );
    create index if not exists versions_kind on versions(kind);
    create table if not exists autopairs (
      audio text primary key, text text, how text, score real
    );
    create table if not exists cuemap (
      audio text, text text, map text, rate real, primary key (audio, text)
    );
    create table if not exists probes (
      audio text, text text, hit integer, primary key (audio, text)
    );
    -- Hardcover 評分（查不到的也存一列，rating 為 null，免得每次重查）
    create table if not exists ratings (
      id text primary key, rating real, count integer not null default 0, slug text, fetched integer not null
    );
  `)
  // 每個人的資料都帶 user 欄：之後分享給家人時各自的進度、畫線分開
  user.exec(`
    create table if not exists progress (
      user text not null, id text not null, pos text not null, at integer not null, primary key (user, id)
    );
    create table if not exists progress_hist (
      user text, id text, pos text, at integer
    );
    create index if not exists progress_hist_ui on progress_hist(user, id);
    create table if not exists marks (
      id text primary key, user text not null, item text not null, ch integer, start integer, end integer,
      quote text, note text, color text, created integer, updated integer, deleted integer default 0
    );
    create index if not exists marks_item on marks(user, item);
    create table if not exists shares (
      code text primary key, user text not null, item text not null,
      marks integer not null, notes integer not null, s2t integer not null, created integer not null
    );
    create index if not exists shares_user on shares(user);
    create table if not exists settings (
      user text not null, id text not null, json text not null, primary key (user, id)
    );
    create table if not exists pairs (
      audio text primary key, text text   -- 全家共用；text 為 null＝手動解除配對
    );
    create table if not exists successors (
      old text primary key, new text
    );
    -- 書號 TND-001 起：照入庫先後編，編過就不變（catalog 可重建，所以放這裡）
    create table if not exists catno (
      id text primary key, no integer not null unique
    );
  `)
  return { catalog, user }
}
export type Dbs = ReturnType<typeof openDbs>
