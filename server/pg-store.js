/**
 * Lưu dữ liệu vào PostgreSQL (thay cho Google Sheet khi đặt DATABASE_URL).
 *
 * App vẫn chạy truy vấn trên SQLite trong bộ nhớ (server/db.js); Postgres là nơi lưu bền vững dùng chung
 * cho mọi instance Vercel:
 * - Mỗi bảng của app có một bảng cùng tên trong Postgres, mọi cột kiểu TEXT, các trường nhạy cảm vẫn là
 *   bản mã "enc:v1:..." (server/crypto-fields.js). Thêm hai cột: _seq (số thứ tự thay đổi) và _deleted.
 * - Mỗi lần lưu là MỘT giao dịch, chỉ ghi các dòng đã đổi. Giao dịch khoá hàng lc_meta trước, nên các lần ghi
 *   nối đuôi nhau và _seq tăng dần đúng thứ tự commit: instance khác chỉ cần đọc các dòng có _seq lớn hơn
 *   số nó đã thấy. Dòng bị xoá thì xoá trắng mọi cột nội dung, chỉ giữ khoá + _seq + _deleted để instance khác
 *   biết mà xoá theo.
 * - Dữ liệu tài khoản khách: bảng lc_guests, mỗi khách một khối mã hoá, tự hết hạn sau 7 ngày.
 */

const { Pool } = require('pg');

const q = name => `"${String(name).replace(/"/g, '""')}"`;
const toText = v => (v === null || v === undefined ? null : String(v));
const seqIndex = table => `${table}__seq_idx`;

/** SSL: máy cục bộ thì không; dịch vụ online thì bật và kiểm tra chứng chỉ (DATABASE_SSL=no-verify để bỏ kiểm tra). */
function sslOption(url) {
  let host = '';
  try { host = new URL(url).hostname; } catch { /* để pg tự báo lỗi chuỗi kết nối */ }
  if (/^(localhost|127\.0\.0\.1|::1)$/.test(host) || process.env.DATABASE_SSL === 'disable') return false;
  return { rejectUnauthorized: process.env.DATABASE_SSL !== 'no-verify' };
}

class PostgresStore {
  constructor(url) {
    this.kind = 'postgres';
    this.url = url;
    // Bỏ sslmode trong chuỗi (nếu có): cấu hình SSL đặt ở sslOption để hành vi rõ ràng, không phụ thuộc phiên bản pg.
    let connectionString = url;
    try {
      const u = new URL(url);
      u.searchParams.delete('sslmode');
      connectionString = u.toString();
    } catch { /* giữ nguyên */ }
    // Vercel chạy nhiều instance nhỏ: mỗi instance chỉ giữ vài kết nối (nên dùng chuỗi kết nối qua pooler).
    this.pool = new Pool({ connectionString, ssl: sslOption(url), max: Number(process.env.DATABASE_POOL_MAX || 3), idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
    this.pool.on('error', err => console.warn('[LifeCare PG] Kết nối rảnh bị lỗi:', err.message));
  }

  describe() {
    try {
      const u = new URL(this.url);
      return `PostgreSQL ${u.hostname}${u.port ? ':' + u.port : ''}${u.pathname}`; // không in tài khoản / mật khẩu
    } catch {
      return 'PostgreSQL';
    }
  }

  async tx(fn) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Tạo bảng, cột, chỉ mục còn thiếu theo cấu trúc SQLite hiện tại. columns: { bảng: [cột] }, pkOf(bảng) -> cột khoá.
   * ALTER TABLE ... IF NOT EXISTS vẫn khoá độc quyền bảng dù cột đã có, và giữ khoá tới hết giao dịch: chặn mọi
   * lệnh đọc / ghi khác và có thể gây deadlock. Vì vậy phải xem trước, chỉ chạy lệnh cho phần thật sự thiếu.
   */
  async init(columns, pkOf) {
    this.columns = columns;
    this.pkOf = pkOf;
    let schema = await this.readSchema(this.pool);
    if (this.missingSchema(schema).length) {
      schema = await this.tx(async c => {
        // Nhiều instance khởi động cùng lúc: khoá để chỉ một instance tạo bảng. Có khoá rồi phải xem lại,
        // vì instance khác có thể vừa thêm xong.
        await c.query('SELECT pg_advisory_xact_lock(727274)');
        for (const statement of this.missingSchema(await this.readSchema(c))) await c.query(statement);
        return this.readSchema(c);
      });
    }
    // Mọi cột nội dung đang có trong Postgres, kể cả cột cũ mà bản code này không còn dùng:
    // khi xoá một dòng phải xoá trắng hết các cột này.
    this.contentColumns = Object.fromEntries(Object.keys(columns).map(t =>
      [t, [...schema.relations.get(t)].filter(col => col !== pkOf(t) && col !== '_seq' && col !== '_deleted')]));
  }

  /**
   * Những gì đang có trong Postgres: { relations: Map(tên bảng / chỉ mục -> Set(cột)), hasMeta: đã có hàng lc_meta }.
   * Chỉ đọc danh mục hệ thống và lc_meta nên không phải chờ, cũng không chặn lệnh nào trên các bảng dữ liệu.
   */
  async readSchema(c) {
    const tables = Object.keys(this.columns);
    const { rows } = await c.query(`SELECT r.relname AS name, a.attname AS col FROM pg_catalog.pg_class r
      JOIN pg_catalog.pg_namespace n ON n.oid = r.relnamespace
      LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE n.nspname = current_schema() AND r.relname = ANY($1::text[]) ORDER BY r.relname, a.attnum`,
    [['lc_meta', 'lc_guests', ...tables, ...tables.map(seqIndex)]]);
    const relations = new Map();
    for (const { name, col } of rows) {
      if (!relations.has(name)) relations.set(name, new Set());
      relations.get(name).add(col);
    }
    const hasMeta = relations.has('lc_meta') && (await c.query('SELECT 1 FROM lc_meta WHERE id = 1')).rowCount > 0;
    return { relations, hasMeta };
  }

  /** Các câu lệnh cần chạy để có đủ bảng, cột, chỉ mục. Mảng rỗng = đã đủ. */
  missingSchema({ relations, hasMeta }) {
    const out = [];
    if (!relations.has('lc_meta')) out.push('CREATE TABLE IF NOT EXISTS lc_meta (id INT PRIMARY KEY, seq BIGINT NOT NULL, version_ts BIGINT NOT NULL, version TEXT NOT NULL)');
    if (!hasMeta) out.push(`INSERT INTO lc_meta (id, seq, version_ts, version) VALUES (1, 0, 0, '') ON CONFLICT (id) DO NOTHING`);
    if (!relations.has('lc_guests')) out.push('CREATE TABLE IF NOT EXISTS lc_guests (id TEXT PRIMARY KEY, version TEXT NOT NULL, expires_at BIGINT NOT NULL, blob TEXT NOT NULL)');
    for (const [t, cols] of Object.entries(this.columns)) {
      const pk = this.pkOf(t);
      if (!relations.has(t)) out.push(`CREATE TABLE IF NOT EXISTS ${q(t)} (${q(pk)} TEXT PRIMARY KEY, _seq BIGINT NOT NULL DEFAULT 0, _deleted BOOLEAN NOT NULL DEFAULT FALSE)`);
      const add = cols.filter(col => col !== pk && !relations.get(t)?.has(col));
      if (add.length) out.push(`ALTER TABLE ${q(t)} ${add.map(col => `ADD COLUMN IF NOT EXISTS ${q(col)} TEXT`).join(', ')}`);
      if (!relations.has(seqIndex(t))) out.push(`CREATE INDEX IF NOT EXISTS ${q(seqIndex(t))} ON ${q(t)} (_seq)`);
    }
    return out;
  }

  /**
   * Dọn nội dung còn sót ở các dòng đã xoá (bản cũ chỉ đánh dấu _deleted mà giữ nguyên nội dung).
   * Chỉ khoá lc_meta khi thật sự có gì để dọn, để không chặn các lần ghi khác. Trả về số dòng đã dọn.
   */
  async eraseDeletedContent() {
    const leftover = cols => `_deleted AND num_nonnulls(${cols.map(q).join(', ')}) > 0`;
    const dirty = [];
    for (const [t, cols] of Object.entries(this.contentColumns)) {
      if (cols.length && (await this.pool.query(`SELECT 1 FROM ${q(t)} WHERE ${leftover(cols)} LIMIT 1`)).rowCount) dirty.push(t);
    }
    if (!dirty.length) return 0;
    return this.tx(async c => {
      await c.query('SELECT 1 FROM lc_meta WHERE id = 1 FOR UPDATE'); // xếp hàng cùng các lần ghi
      let erased = 0;
      for (const t of dirty) {
        const cols = this.contentColumns[t];
        erased += (await c.query(`UPDATE ${q(t)} SET ${cols.map(col => `${q(col)} = NULL`).join(', ')} WHERE ${leftover(cols)}`)).rowCount;
      }
      return erased;
    });
  }

  /**
   * Mã hoá các giá trị cũ còn đọc được, ở những cột mới được thêm vào danh sách mã hoá (các lần lưu sau chỉ
   * ghi dòng có thay đổi nên dòng cũ không tự được mã hoá). targets: { bảng: [cột] }.
   * Không đổi _seq vì nội dung thật không đổi. Trả về số giá trị đã mã hoá.
   */
  async encryptPlaintext(targets, encrypt, prefix) {
    const readable = col => `NOT _deleted AND ${q(col)} <> '' AND NOT starts_with(${q(col)}, $1)`;
    const pending = [];
    for (const [t, cols] of Object.entries(targets)) {
      for (const col of cols) {
        if ((await this.pool.query(`SELECT 1 FROM ${q(t)} WHERE ${readable(col)} LIMIT 1`, [prefix])).rowCount) pending.push([t, col]);
      }
    }
    if (!pending.length) return 0;
    return this.tx(async c => {
      await c.query('SELECT 1 FROM lc_meta WHERE id = 1 FOR UPDATE'); // xếp hàng cùng các lần ghi
      let count = 0;
      for (const [t, col] of pending) {
        const pk = q(this.pkOf(t));
        const { rows } = await c.query(`SELECT ${pk} AS pk, ${q(col)} AS value FROM ${q(t)} WHERE ${readable(col)}`, [prefix]);
        for (const r of rows) {
          await c.query(`UPDATE ${q(t)} SET ${q(col)} = $1 WHERE ${pk} = $2`, [encrypt(r.value), r.pk]);
        }
        count += rows.length;
      }
      return count;
    });
  }

  async getMeta() {
    const r = await this.pool.query('SELECT seq, version FROM lc_meta WHERE id = 1');
    return { seq: Number(r.rows[0]?.seq || 0), version: r.rows[0]?.version || null };
  }

  /** Chưa có dữ liệu nào (lần đầu chuyển sang Postgres). */
  async isEmpty() {
    const meta = await this.getMeta();
    if (meta.seq > 0) return false;
    for (const t of Object.keys(this.columns)) {
      const r = await this.pool.query(`SELECT 1 FROM ${q(t)} LIMIT 1`);
      if (r.rowCount) return false;
    }
    return true;
  }

  /** Mọi dòng còn hiệu lực, cùng dạng với GoogleSheetStore.load: { version, seq, tables: { bảng: { columns, rows } } }. */
  async loadAll() {
    return this.tx(async c => {
      // REPEATABLE READ: đọc meta và mọi bảng ở cùng một thời điểm
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const meta = (await c.query('SELECT seq, version FROM lc_meta WHERE id = 1')).rows[0];
      const tables = {};
      for (const [t, cols] of Object.entries(this.columns)) {
        const r = await c.query(`SELECT ${cols.map(q).join(', ')} FROM ${q(t)} WHERE NOT _deleted ORDER BY _seq, ${q(this.pkOf(t))}`);
        tables[t] = { columns: cols, rows: r.rows.map(row => cols.map(col => row[col])) };
      }
      return { version: meta.version || null, seq: Number(meta.seq), tables };
    });
  }

  /** Các dòng đổi trong khoảng (fromSeq, toSeq]: { bảng: [{ pk, row | null (đã xoá) }] } (row là bản mã, đủ cột). */
  async changesSince(fromSeq, toSeq) {
    const out = {};
    for (const [t, cols] of Object.entries(this.columns)) {
      const r = await this.pool.query(
        `SELECT ${cols.map(q).join(', ')}, _deleted FROM ${q(t)} WHERE _seq > $1 AND _seq <= $2 ORDER BY _seq`, [fromSeq, toSeq]);
      if (r.rowCount) {
        out[t] = r.rows.map(row => ({
          pk: row[this.pkOf(t)],
          row: row._deleted ? null : Object.fromEntries(cols.map(col => [col, row[col]]))
        }));
      }
    }
    return out;
  }

  /**
   * Ghi các thay đổi trong MỘT giao dịch: changes = { bảng: { upserts: [dòng đã mã hoá], deletes: [khoá] } }.
   * Trả về { seq, version } mới.
   */
  async writeChanges(changes, client = null) {
    if (!client) return this.tx(c => this.writeChanges(changes, c));
    const c = client;
    { // khối dưới chạy trong giao dịch của `client`
      // Khoá hàng meta: các lần ghi nối đuôi nhau, _seq tăng theo đúng thứ tự commit
      const m = (await c.query(`UPDATE lc_meta
        SET seq = seq + 1, version_ts = GREATEST(version_ts + 1, (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::BIGINT)
        WHERE id = 1 RETURNING seq, version_ts`)).rows[0];
      const seq = Number(m.seq);
      const version = `${m.version_ts}-${seq}`;
      await c.query('UPDATE lc_meta SET version = $1 WHERE id = 1', [version]);
      for (const [t, { upserts = [], deletes = [] }] of Object.entries(changes)) {
        const cols = this.columns[t];
        const pk = this.pkOf(t);
        if (upserts.length) {
          const all = [...cols, '_seq', '_deleted'];
          const updates = all.filter(col => col !== pk).map(col => `${q(col)} = EXCLUDED.${q(col)}`).join(', ');
          // Ghi theo lô để câu lệnh không quá dài
          for (let i = 0; i < upserts.length; i += 200) {
            const batch = upserts.slice(i, i + 200);
            const params = [];
            const values = batch.map(row => {
              const ph = cols.map(col => { params.push(toText(row[col])); return `$${params.length}`; });
              params.push(seq);
              return `(${ph.join(', ')}, $${params.length}, FALSE)`;
            });
            await c.query(`INSERT INTO ${q(t)} (${all.map(q).join(', ')}) VALUES ${values.join(', ')}
              ON CONFLICT (${q(pk)}) DO UPDATE SET ${updates}`, params);
          }
        }
        if (deletes.length) {
          // Xoá hẳn nội dung, không chỉ đánh dấu
          const erase = this.contentColumns[t].map(col => `${q(col)} = NULL`);
          await c.query(`UPDATE ${q(t)} SET ${[...erase, '_deleted = TRUE', '_seq = $1'].join(', ')}
            WHERE ${q(pk)} = ANY($2::text[])`, [seq, deletes.map(String)]);
        }
      }
      return { seq, version };
    }
  }

  /**
   * Lần đầu chuyển sang Postgres: nếu Postgres còn trống thì chép bản chụp cũ (Google Sheet / file JSON,
   * đã mã hoá sẵn) vào. Kiểm tra và chép nằm trong MỘT giao dịch có khoá: nhiều instance khởi động cùng lúc
   * thì chỉ instance đầu tiên chép, các instance sau thấy đã có dữ liệu và bỏ qua (không chép đè dữ liệu mới).
   * loadSource: async () => bản chụp | null. Trả về số dòng đã chép (0 nếu không chép).
   */
  async migrateIfEmpty(loadSource) {
    return this.tx(async c => {
      await c.query('SELECT pg_advisory_xact_lock(727275)');
      const meta = (await c.query('SELECT seq FROM lc_meta WHERE id = 1')).rows[0];
      if (Number(meta?.seq || 0) > 0) return 0;
      for (const t of Object.keys(this.columns)) {
        if ((await c.query(`SELECT 1 FROM ${q(t)} LIMIT 1`)).rowCount) return 0;
      }
      const snapshot = await loadSource();
      const changes = {};
      let count = 0;
      for (const [t, saved] of Object.entries(snapshot?.tables || {})) {
        if (!this.columns[t] || !saved?.rows?.length) continue;
        changes[t] = { upserts: saved.rows.map(r => Object.fromEntries(saved.columns.map((col, i) => [col, r[i] ?? null]))) };
        count += saved.rows.length;
      }
      if (count) await this.writeChanges(changes, c);
      return count;
    });
  }

  // ---------------------------------------------------------------- dữ liệu khách
  async listGuests() {
    const r = await this.pool.query('SELECT id, version, expires_at FROM lc_guests WHERE expires_at > $1', [Date.now()]);
    return r.rows.map(g => ({ id: g.id, version: g.version, expires_at: Number(g.expires_at) }));
  }

  async getGuests(ids) {
    const r = await this.pool.query('SELECT id, version, expires_at, blob FROM lc_guests WHERE id = ANY($1::text[])', [ids]);
    return r.rows.map(g => ({ ...g, expires_at: Number(g.expires_at) }));
  }

  /**
   * Lưu một khách trong giao dịch có khoá dòng: decide(current | null) trả về { version, expires_at, blob } để ghi,
   * hoặc null để bỏ qua. Hai instance cùng lưu một khách sẽ chạy lần lượt, instance sau thấy bản của instance trước.
   */
  async saveGuest(id, decide) {
    return this.tx(async c => {
      const r = await c.query('SELECT id, version, expires_at, blob FROM lc_guests WHERE id = $1 FOR UPDATE', [id]);
      const current = r.rows[0] ? { ...r.rows[0], expires_at: Number(r.rows[0].expires_at) } : null;
      const next = await decide(current);
      if (!next) return null;
      await c.query(`INSERT INTO lc_guests (id, version, expires_at, blob) VALUES ($1, $2, $3, $4)
        ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, expires_at = EXCLUDED.expires_at, blob = EXCLUDED.blob`,
      [id, next.version, next.expires_at, next.blob]);
      return next;
    });
  }

  async removeGuests(ids) {
    if (ids.length) await this.pool.query('DELETE FROM lc_guests WHERE id = ANY($1::text[])', [ids]);
    await this.pool.query('DELETE FROM lc_guests WHERE expires_at <= $1', [Date.now()]);
  }
}

module.exports = { PostgresStore };
