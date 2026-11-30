"""Database-backed catalog commands and legacy-schema preservation (SCRUM-213)."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from test_service import ServiceTestCase
import database


class TestVariables(ServiceTestCase):
    def test_empty_catalog(self):
        self.assertEqual(self.call('list_variables')['result'],
                         {'runs': [], 'variables': [], 'waterYearTypes': {}})

    def test_metadata_is_read_from_ready_runs_only(self):
        self.insert_run('run-ready', 'Saved baseline')
        self.insert_run('run-pending', 'Pending', status='processing')
        self.insert_series('run-ready', 'S_SHSTA', '2000-01-01', '2001-12-01')
        self.insert_series('run-pending', 'S_OTHER', None, None)
        self.connection.execute("UPDATE series SET description = ? WHERE run_id = ?",
                                ('Reservoir conservation', 'run-ready'))
        result = self.call('list_variables')['result']
        self.assertEqual([run['id'] for run in result['runs']], ['run-ready'])
        self.assertEqual(len(result['variables']), 1)
        self.assertEqual(result['variables'][0], {
            'id': 1, 'runId': 'run-ready', 'runName': 'Saved baseline',
            'pathname': '/CALSIM/S_SHSTA/STORAGE//1Month/L2020A/',
            'identifier': 'S_SHSTA', 'description': 'Reservoir conservation',
            'location': 'SHSTA', 'componentType': 'STORAGE', 'nodeCategory': 'Storage',
            'units': 'TAF', 'interval': '1Month', 'startMonth': '2000-01',
            'endMonth': '2001-12', 'source': 'database',
        })

    def test_unknown_metadata_is_empty_not_invented(self):
        self.insert_run()
        self.connection.execute("INSERT INTO series (run_id, pathname) VALUES (?, ?)",
                                ('run-1794268800000', '/UNKNOWN/////'))
        variable = self.call('list_variables')['result']['variables'][0]
        self.assertEqual(variable['identifier'], '/UNKNOWN/////')
        self.assertEqual(variable['pathname'], '/UNKNOWN/////')
        for field in ('description', 'location', 'units', 'interval', 'startMonth', 'endMonth'):
            self.assertEqual(variable[field], '')
        self.assertEqual(variable['nodeCategory'], 'Other')

    def test_database_failure_has_safe_message(self):
        self.connection.execute('DROP TABLE series')
        with self.assertLogs('calsim.service', level='ERROR'):
            reply = self.call('list_variables')
        self.assertEqual(reply['error']['code'], 'database_unavailable')
        self.assertNotIn('no such table', reply['error']['message'])


class TestLegacyCatalog(unittest.TestCase):
    def test_description_upgrade_preserves_existing_catalog_and_is_repeatable(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'calsim.db'
            old = sqlite3.connect(path)
            schema = database.SCHEMA_PATH.read_text().replace(
                "    description TEXT NOT NULL DEFAULT '', -- optional catalog description (SCRUM-212)\n", '')
            old.executescript(schema)
            old.execute("INSERT INTO runs (id,name,source_file_name,imported_at,status) VALUES ('run-a','Existing','x.dss','2026-11-01','ready')")
            old.execute("INSERT INTO series (run_id,pathname,part_b) VALUES ('run-a','/A/S_X/C//E/F/','S_X')")
            old.commit()
            old.close()
            for _ in range(2):
                connection = database.connect(path)
                try:
                    result = database.variable_catalog(connection)
                    self.assertEqual(result['variables'][0]['identifier'], 'S_X')
                    self.assertEqual(result['variables'][0]['description'], '')
                finally:
                    connection.close()
