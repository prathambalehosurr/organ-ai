import assert from 'node:assert/strict';
import test from 'node:test';
import { serverErrorLogDetails } from '../utils/serverErrorLog.js';

test('server diagnostics retain exception details and stack while redacting sensitive values', () => {
    const error = new Error("Duplicate entry 'person@example.test' for key 'email' https://service.test/?apiKey=secret");
    error.code = 'ER_DUP_ENTRY';
    const details = serverErrorLogDetails(error);

    assert.equal(details.name, 'Error');
    assert.equal(details.code, 'ER_DUP_ENTRY');
    assert.match(details.message, /\[redacted\]/);
    assert.doesNotMatch(JSON.stringify(details), /person@example\.test|secret|service\.test/);
    assert.match(details.stack, /server-error-log\.test/);
});

test('SQL diagnostics expose only validated missing identifiers and SQLSTATE, never SQL text', () => {
    const columnError = Object.assign(new Error("Unknown column 'r.organization_id' in 'where clause'"), {
        code: 'ER_BAD_FIELD_ERROR', sqlState: '42S22', sql: 'SELECT password FROM users WHERE email = secret@example.test',
    });
    const tableError = Object.assign(new Error("Table 'obbs_demo.organizations' doesn't exist"), {
        code: 'ER_NO_SUCH_TABLE', sqlState: '42S02', sql: 'SELECT * FROM organizations WHERE token = secret',
    });
    const columnDetails = serverErrorLogDetails(columnError);
    const tableDetails = serverErrorLogDetails(tableError);

    assert.equal(columnDetails.missingColumn, 'r.organization_id');
    assert.equal(columnDetails.sqlState, '42S22');
    assert.equal(tableDetails.missingTable, 'organizations');
    assert.equal(tableDetails.sqlState, '42S02');
    assert.equal(tableDetails.missingDatabase, undefined);
    assert.doesNotMatch(JSON.stringify([columnDetails, tableDetails]), /obbs_demo|secret|password FROM|email =/);
    assert.equal(columnDetails.sql, undefined);
});
