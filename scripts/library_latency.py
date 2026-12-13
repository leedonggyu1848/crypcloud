"""HTTP latency and PostgreSQL statement timings for the disposable CQRS fixture."""

import json
import time
import statistics


def database_times(sql, kind):
    # Use normalized statement prefixes only. Do not log SQL or user data.
    data = sql(
        """
        SELECT CASE
          WHEN query LIKE 'select "page".%' THEN 'page'
          WHEN query LIKE 'select "folder".%' THEN 'folders'
          WHEN query LIKE 'update "entry" %' THEN 'entry_update'
          WHEN query LIKE 'insert into "index_change" %' THEN 'index_write'
        END AS operation, calls, round(mean_exec_time::numeric, 3),
            round(max_exec_time::numeric, 3), round(wal_bytes/calls)
        FROM pg_stat_statements
        WHERE toplevel AND (query LIKE 'select "page".%' OR query LIKE 'select "folder".%'
                            OR query LIKE 'update "entry" %' OR query LIKE 'insert into "index_change" %')
        ORDER BY operation
    """
    )
    for line in data.splitlines():
        name, calls, mean, maximum, wal = line.split("|")
        print(
            f"{kind} sql={name} calls={calls} mean={mean}ms max={maximum}ms wal_bytes/call={wal}",
            flush=True,
        )


def measure(sql, client, latency):
    warmup, count = (30, 100) if latency else (10, 30)
    paths = ["browse", "scoped", "move"] if latency else ["browse", "move"]
    ids = sql("SELECT id FROM entry ORDER BY id LIMIT 500").splitlines()
    folder = sql("SELECT id FROM folder ORDER BY id LIMIT 1")
    for kind in paths:
        samples = []
        for i in range(warmup + count):
            if i == warmup:
                sql("SELECT pg_stat_statements_reset()")
            path = "library?trash=false" if kind == "scoped" else "library"
            body = None
            if kind == "move":
                path = "files/move" + ("" if i % 2 else "?folderId=" + folder)
                body = json.dumps([{"id": x, "revision": i} for x in ids])
            start = time.perf_counter()
            data = client.send(path, body)
            elapsed = (time.perf_counter() - start) * 1000
            result = json.loads(data)
            if kind != "move":
                expected_folders = 3000 if kind == "browse" else 0
                if (
                    len(result["folders"]) != expected_folders
                    or len(result["files"]) != 200
                ):
                    raise ValueError("Incomplete page")
            elif result != []:
                raise ValueError("Move returned failed entries")
            if i >= warmup:
                samples.append(elapsed)
        if latency:
            database_times(sql, kind)
        if (
            kind == "move"
            and sql(
                "SELECT to_regprocedure('mark_entry_updates()') IS NULL AND to_regclass('index_change') IS NOT NULL"
            )
            == "t"
        ):
            writes, rows = sql(
                """
              SELECT coalesce(sum(calls),0), coalesce(sum(rows),0) FROM pg_stat_statements
              WHERE toplevel AND query LIKE 'insert into "index_change" %'
            """
            ).split("|")
            if int(writes) != count or int(rows) != len(ids) * count:
                raise ValueError(
                    f"Expected one projection per move, got {writes} statements for {rows} rows"
                )
            print(
                f"projection statements/request=1 rows/request={len(ids)}", flush=True
            )
        selects, updates = sql(
            """
          SELECT coalesce(sum(calls) FILTER (WHERE query ~* '^select '),0),
            coalesce(sum(calls) FILTER (WHERE query ~* '^update "entry" '),0)
          FROM pg_stat_statements WHERE query NOT LIKE '%pg_stat_statements%'
        """
        ).split("|")
        print(
            f"{kind} samples={count} median={statistics.median(samples):.2f}ms p95={statistics.quantiles(samples,n=100,method='inclusive')[94]:.2f}ms "
            f"selects/request={int(selects)/count:.2f} entry_updates/request={int(updates)/count:.2f}",
            flush=True,
        )
    changed = sql(
        f"SELECT count(*) FROM entry WHERE revision={count+warmup} AND folder_id IS NULL"
    )
    if int(changed) != len(ids):
        raise ValueError("Unexpected final revisions")
