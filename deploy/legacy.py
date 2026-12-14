"""One-time read-only export of the previous deployment."""
import json
from pathlib import Path
import sqlite3
import sys

source, target = map(Path, sys.argv[1:3])
with sqlite3.connect(source.resolve().as_uri() + '?mode=ro', uri=True) as old:
    if target.exists():
        raise FileExistsError(target)
    with sqlite3.connect(target) as backup:
        old.backup(backup)
        if backup.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise ValueError('DB integrity check failed')
        if '--export' in sys.argv:
            backup.row_factory = sqlite3.Row
            tables = ['stores', 'admins', 'breads', 'business_days', 'inventory',
                      'production_batches', 'tickets', 'reservation_items', 'reservation_requests']
            json.dump({name: [dict(row) for row in backup.execute('SELECT * FROM ' + name)]
                       for name in tables}, sys.stdout)
