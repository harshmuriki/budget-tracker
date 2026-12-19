"""Minimal SQLite bridge for the D1 methods used by the integration tests."""
import json
import sqlite3
import sys

request = json.load(sys.stdin)
connection = sqlite3.connect(request['path'])
connection.row_factory = sqlite3.Row
results = []
try:
    for statement in request['statements']:
        before = connection.total_changes
        cursor = connection.execute(statement['sql'], statement['args'])
        rows = [dict(row) for row in cursor.fetchall()] if cursor.description else []
        results.append({'results': rows, 'success': True, 'meta': {
            'changes': connection.total_changes - before, 'last_row_id': cursor.lastrowid,
        }})
    connection.commit()
    json.dump({'results': results}, sys.stdout)
except Exception as error:
    connection.rollback()
    json.dump({'error': str(error)}, sys.stdout)
    sys.exit(1)
finally:
    connection.close()
