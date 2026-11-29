"""Saved time-series selection and safe values (SCRUM-216)."""
import json
from test_service import ServiceTestCase


class TestVariableValues(ServiceTestCase):
    def setUp(self):
        super().setUp()
        self.insert_run('run-a', 'Baseline')
        self.insert_run('run-b', 'Alternative')
        self.insert_series('run-a', 'S_SHSTA', None, None)
        self.insert_series('run-b', 'S_SHSTA', None, None)

    def values(self, variable_id=1):
        return self.call('read_variable_values', {'variableId': variable_id})

    def test_orders_real_dates_and_isolates_same_variable_in_other_run(self):
        self.connection.executemany('INSERT INTO series_values VALUES (?, ?, ?)', [
            (1, '2000-03-31', -2.5), (2, '2000-01-31', 999),
            (1, '2000-01-31', 0), (1, '2000-02-29', 123.75)])
        self.assertEqual(self.values()['result'], {
            'variableId': 1, 'units': 'TAF', 'points': [
                {'date': '2000-01-31', 'value': 0},
                {'date': '2000-02-29', 'value': 123.75},
                {'date': '2000-03-31', 'value': -2.5}]})
        self.assertEqual(self.values(2)['result']['points'][0]['value'], 999)

    def test_empty_series_does_not_generate_values(self):
        self.assertEqual(self.values()['result']['points'], [])

    def test_missing_nonfinite_and_invalid_calendar_dates_are_safe(self):
        self.connection.executemany('INSERT INTO series_values VALUES (?, ?, ?)', [
            (1, '2000-01-31', None), (1, '2000-02-29', float('inf')),
            (1, '2000-03-31', float('-inf')), (1, '2000-04-31', 99)])
        reply = self.values()
        self.assertEqual(reply['result']['points'], [
            {'date': '2000-01-31', 'value': None},
            {'date': '2000-02-29', 'value': None},
            {'date': '2000-03-31', 'value': None}])
        json.dumps(reply, allow_nan=False)

    def test_rejects_invalid_ids_without_querying_another_series(self):
        for value in (None, True, False, 0, -1, 1.0, '1', '1 OR 1=1', [], {}, 2**64):
            with self.subTest(value=value):
                self.assertEqual(self.call('read_variable_values', {'variableId': value})['error']['code'], 'invalid_args')
        self.assertEqual(self.call('read_variable_values')['error']['code'], 'invalid_args')

    def test_missing_deleted_or_not_ready_series_are_unavailable(self):
        self.assertEqual(self.values(999)['error']['code'], 'variable_not_found')
        self.connection.execute("UPDATE runs SET status = 'processing' WHERE id = 'run-a'")
        self.assertEqual(self.values()['error']['code'], 'variable_not_found')
        self.connection.execute("DELETE FROM runs WHERE id = 'run-b'")
        self.assertEqual(self.values(2)['error']['code'], 'variable_not_found')

    def test_database_failure_is_an_actionable_safe_error(self):
        self.connection.execute('DROP TABLE series_values')
        with self.assertLogs('calsim.service', level='ERROR'):
            reply = self.values()
        self.assertEqual(reply['error']['code'], 'database_unavailable')
        self.assertNotIn('no such table', reply['error']['message'])
