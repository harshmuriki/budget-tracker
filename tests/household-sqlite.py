import json, sqlite3, sys

path = sys.argv[1]
request = json.load(sys.stdin)
conn = sqlite3.connect(path)
conn.row_factory = sqlite3.Row
try:
    results = []
    for statement in request:
        cursor = conn.execute(statement['sql'], statement.get('args', []))
        rows = [dict(row) for row in cursor.fetchall()] if cursor.description else []
        results.append({'results': rows, 'meta': {'changes': max(cursor.rowcount, 0)}})
    conn.commit()
    print(json.dumps(results))
except Exception as exc:
    conn.rollback()
    print(json.dumps({'error': str(exc)}))
    sys.exit(1)
finally:
    conn.close()
