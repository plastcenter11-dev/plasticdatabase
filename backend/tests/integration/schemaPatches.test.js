// The columns and indexes added to an existing database when the server starts.

const { sequelize } = require('../../models');
const { syncDb } = require('../helpers/db');
const { applySchemaPatches } = require('../../utils/schemaPatches');

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });

const indexColumns = async (table, name) => {
  const [rows] = await sequelize.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = '${name}'`);
  return rows.sort((a, b) => a.Seq_in_index - b.Seq_in_index).map(r => r.Column_name);
};

test('a document\'s stock movements can be found without reading them all, and starting again adds nothing', async () => {
  const first = await applySchemaPatches(sequelize);
  expect(first).toContain('stock_movements index ix_movement_reference');
  expect(await indexColumns('stock_movements', 'ix_movement_reference')).toEqual(['reference', 'movement_type']);
  expect(await applySchemaPatches(sequelize)).toEqual([]);

  // the database really uses it for the search the program makes
  const [plan] = await sequelize.query("EXPLAIN SELECT * FROM stock_movements WHERE reference = '5' AND movement_type IN ('تحويل خارج', 'تحويل داخل')");
  expect(plan[0].key).toBe('ix_movement_reference');
});
