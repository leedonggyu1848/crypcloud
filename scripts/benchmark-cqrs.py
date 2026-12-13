"""Compare local boot jars with identical fixtures, each on a disposable PostgreSQL 17."""

import argparse
import concurrent.futures
import threading
import http.client
import json
import os
import secrets
import socket
import statistics
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlencode

from verify_index import verify_index

WARMUP = 10
SAMPLES = 30

FIXTURE = """
CREATE EXTENSION pg_stat_statements;
INSERT INTO folder(id,owner_id,name,revision)
SELECT md5('dir'||i)::uuid,'admin','D'||i,0 FROM generate_series(1,3000)i;
INSERT INTO entry(id,owner_id,name,current_id,revision,modified)
SELECT md5('file'||i)::uuid,'admin','F'||i,md5('ver'||i)::uuid,0,now()
FROM generate_series(1,10000)i;
INSERT INTO original(id,owner_id,entry_id,expected,mode,size_bytes,mime,name,state,thumbnail_bytes)
SELECT current_id,'admin',id,0,'PLAIN',1,'text/plain',name,'ACTIVE',0 FROM entry;
UPDATE vault SET used_bytes=10000 WHERE owner_id='admin';
ANALYZE;
"""


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def local_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class Client:
    def __init__(self, port):
        self.http = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
        self.headers = {}

    def send(self, path, body=None, content="application/json", expected=200):
        self.http.request(
            "POST" if body else "GET",
            "/api/" + path,
            body,
            dict(self.headers, **{"Content-Type": content}),
        )
        res = self.http.getresponse()
        data = res.read()
        if res.status != expected:
            raise RuntimeError(f"{path} returned HTTP {res.status}")
        cookie = res.getheader("Set-Cookie")
        if cookie:
            self.headers["Cookie"] = cookie.split(";")[0]
        return data

    def login(self, password, server):
        for _ in range(120):
            if server.poll() is not None:
                raise RuntimeError("Server exited before login")
            try:
                session = json.loads(self.send("session"))
                break
            except ConnectionRefusedError:
                self.http.close()
                time.sleep(0.5)
        else:
            raise TimeoutError("Server startup timed out")
        self.headers["X-CSRF-TOKEN"] = session["csrf"]
        self.send(
            "login",
            urlencode({"username": "admin", "password": password}),
            "application/x-www-form-urlencoded",
            204,
        )
        self.headers["X-CSRF-TOKEN"] = json.loads(self.send("session"))["csrf"]


def measure(sql, client):
    sql(FIXTURE)
    ids = sql("SELECT id FROM entry ORDER BY id LIMIT 500").splitlines()
    folder = sql("SELECT id FROM folder ORDER BY id LIMIT 1")
    for kind in ["browse", "move"]:
        samples = []
        for i in range(WARMUP + SAMPLES):
            if i == WARMUP:
                sql("SELECT pg_stat_statements_reset()")
            path = "library"
            body = None
            if kind == "move":
                path = "files/move" + ("" if i % 2 else "?folderId=" + folder)
                body = json.dumps([{"id": x, "revision": i} for x in ids])
            start = time.perf_counter()
            data = client.send(path, body)
            elapsed = (time.perf_counter() - start) * 1000
            result = json.loads(data)
            if kind == "browse":
                if len(result["folders"]) != 3000 or len(result["files"]) != 200:
                    raise ValueError("Incomplete page")
            elif result != []:
                raise ValueError("Move returned failed entries")
            if i >= WARMUP:
                samples.append(elapsed)
        selects, updates = sql(
            """
          SELECT coalesce(sum(calls) FILTER (WHERE query ~* '^select '),0),
            coalesce(sum(calls) FILTER (WHERE query ~* '^update "entry" '),0)
          FROM pg_stat_statements WHERE query NOT LIKE '%pg_stat_statements%'
        """
        ).split("|")
        print(
            f"{kind} median={statistics.median(samples):.2f}ms p95={statistics.quantiles(samples,n=100,method='inclusive')[94]:.2f}ms "
            f"selects/request={int(selects)/SAMPLES:.2f} entry_updates/request={int(updates)/SAMPLES:.2f}",
            flush=True,
        )
    changed = sql(
        f"SELECT count(*) FROM entry WHERE revision={SAMPLES+WARMUP} AND folder_id IS NULL"
    )
    if int(changed) != len(ids):
        raise ValueError("Unexpected final revisions")

    contention(sql, client)


def contention(sql, client):
    workers = 8
    ids = sql("SELECT id FROM entry WHERE revision=0 ORDER BY id LIMIT 8").splitlines()
    barrier = threading.Barrier(workers, timeout=15)

    def favorite(index):
        conn = http.client.HTTPConnection(
            client.http.host, client.http.port, timeout=15
        )
        try:

            def change(file, version, enabled):
                url = f"/api/files/{file}/favorite?revision={version}&enabled={enabled}"
                conn.request("PUT", url, headers=client.headers)
                res = conn.getresponse()
                res.read()
                return res.status

            barrier.wait()
            status = change(ids[0], 0, "true")
            barrier.wait()
            times = []
            for i in range(20):
                start = time.perf_counter()
                result = change(
                    ids[index],
                    i + int(index == 0),
                    str((i + int(index == 0)) % 2 == 0).lower(),
                )
                if result != 200:
                    raise RuntimeError(f"Unexpected HTTP {result}")
                times.append(1000 * (time.perf_counter() - start))
            return status, times
        finally:
            conn.close()

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        results = list(pool.map(favorite, range(workers)))
    codes = sorted(code for code, _ in results)
    if codes != [200] + [409] * (workers - 1):
        raise ValueError(f"Stale favorite accepted: {codes}")
    if (
        sql(
            "SELECT count(*) FROM entry WHERE (revision=20 AND NOT favorite) OR (revision=21 AND favorite)"
        )
        != "8"
    ):
        raise ValueError("Concurrent writes lost")
    samples = [t for _, times in results for t in times]
    print(
        f"favorite workers={workers} conflicts={codes.count(409)} median={statistics.median(samples):.2f}ms p95={statistics.quantiles(samples,n=100,method='inclusive')[94]:.2f}ms",
        flush=True,
    )


def run(jar, work, verify):
    print(jar, flush=True)
    password = secrets.token_hex(24)
    db = docker(
        "run",
        "--rm",
        "-d",
        "-p",
        "127.0.0.1::5432",
        "-e",
        "POSTGRES_PASSWORD=" + password,
        "-e",
        "POSTGRES_USER=crypcloud",
        "postgres:17",
        "-c",
        "shared_preload_libraries=pg_stat_statements",
    )

    def sql(statement):
        return docker(
            "exec",
            db,
            "psql",
            "-U",
            "crypcloud",
            "-At",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            statement,
        )

    try:
        db_port = docker("port", db, "5432/tcp").split(":")[-1]
        port = local_port()
        env = dict(
            os.environ,
            DATABASE_URL=f"jdbc:postgresql://127.0.0.1:{db_port}/crypcloud",
            DB_USER="crypcloud",
            DB_PASSWORD=password,
            SERVER_PORT=str(port),
            SERVER_ADDRESS="127.0.0.1",
            COOKIE_SECURE="false",
            ADMIN_PASSWORD=password,
            DATA_DIR=work,
            STORAGE="local",
        )
        for _ in range(60):
            if (
                subprocess.run(
                    [
                        "docker",
                        "exec",
                        db,
                        "pg_isready",
                        "-h",
                        "127.0.0.1",
                        "-U",
                        "crypcloud",
                    ],
                    stdout=subprocess.DEVNULL,
                ).returncode
                == 0
            ):
                break
            time.sleep(0.5)
        else:
            raise TimeoutError("Database startup timed out")
        with subprocess.Popen(
            ["java", "-jar", str(jar.resolve())],
            env=env,
            cwd=work,
            stdout=subprocess.DEVNULL,
        ) as server:
            client = Client(port)
            try:
                client.login(password, server)
                measure(sql, client)
                if verify:
                    verify_index(sql, client, work, db)
            finally:
                client.http.close()
                server.terminate()
    finally:
        docker("stop", db)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-index", action="store_true")
    parser.add_argument("jars", type=Path, nargs="+")
    args = parser.parse_args()
    for jar in args.jars:
        with tempfile.TemporaryDirectory() as work:
            run(jar, work, args.verify_index)
