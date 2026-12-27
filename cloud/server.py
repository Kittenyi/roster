"""Opaque ciphertext storage. Run behind nginx on loopback only."""
import hashlib, re, sqlite3, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from contextlib import closing
from pathlib import Path

DB = Path("roster.sqlite")
LIMIT = 2 * 1024 * 1024
def init():
    with closing(sqlite3.connect(DB)) as db:
        db.executescript("""
        PRAGMA journal_mode=WAL;
        PRAGMA max_page_count=524288;
        CREATE TABLE IF NOT EXISTS blobs(
            id TEXT PRIMARY KEY, rev INTEGER, body BLOB, expires INTEGER
        );
        CREATE INDEX IF NOT EXISTS expiry ON blobs(expires);
        """)

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def reply(self,code,body=b'',rev=0):
        self.send_response(code)
        self.send_header("Cache-Control","no-store")
        self.send_header("Access-Control-Allow-Origin","*")
        self.send_header("Access-Control-Allow-Methods","POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers","Authorization, Content-Type, If-Match")
        self.send_header("Access-Control-Expose-Headers","X-Version")
        self.send_header("X-Version",str(rev))
        self.send_header("Content-Type","application/octet-stream")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_OPTIONS(self): self.reply(204)
    def do_POST(self):
        action=self.path.split('/')[-1]
        auth=self.headers.get('Authorization','')
        if action not in ('read','write','pair','claim','erase'): return self.reply(404)
        if not re.fullmatch(r'Bearer [0-9a-f]{64}',auth): return self.reply(401)
        pair=action in ('pair','claim')
        key=hashlib.sha256((str(pair)+auth).encode()).hexdigest()
        try:
            size=int(self.headers.get('Content-Length',0))
            expected=int(self.headers.get('If-Match',0))
        except ValueError: return self.reply(400)
        if not 0<=size<=(256 if pair else LIMIT): return self.reply(413)
        body=self.rfile.read(size)
        now=int(time.time())
        with closing(sqlite3.connect(DB)) as db, db:
            if action!='read':
                db.execute('BEGIN IMMEDIATE')
                db.execute('DELETE FROM blobs WHERE expires>0 AND expires<=?',(now,))
            row=db.execute('SELECT rev,body FROM blobs WHERE id=?',(key,)).fetchone()
            rev,data=row or (0,b'')
            if action=='read' and rev and expected==rev: return self.reply(204,rev=rev)
            if action=='claim':
                if not row: return self.reply(404)
                db.execute('DELETE FROM blobs WHERE id=?',(key,))
            elif action=='erase':
                if rev!=expected: return self.reply(409)
                db.execute('DELETE FROM blobs WHERE id=?',(key,))
                data=b''
            elif action in ('write','pair'):
                if rev!=expected: return self.reply(409)
                if len(body)<29 or len(body)!=size: return self.reply(400)
                if DB.stat().st_size>1800*1024*1024 and len(body)>len(data): return self.reply(507)
                rev+=1
                db.execute('INSERT OR REPLACE INTO blobs VALUES(?,?,?,?)',(key,rev,body,now+300 if pair else 0))
                data=b''
            db.commit()
        self.reply(200,data,rev)
if __name__=='__main__':
    init()
    ThreadingHTTPServer(('127.0.0.1',18743),Handler).serve_forever()
